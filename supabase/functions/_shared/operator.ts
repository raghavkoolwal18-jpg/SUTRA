// Who handles replies right now: Claude Duet, the backup AI, or the owner alone.
// Duet runs on the owner's Claude plan. When it goes quiet (usage limit reached, app closed,
// disconnected) while replies pile up, the backup AI takes over: it sorts replies and drafts
// answers with the owner's Anthropic API key, which is billed separately from the Claude plan.
// When Duet calls the connector again it takes back over. If the backup can't run either
// (no key, no credits), replies wait for the owner, sorted by keywords, with quick replies.
// Nothing is ever sent without the owner's approval, whichever of the three is active.
import type { Classification } from "./ai.ts";
import { db, maybe, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { notify } from "./notify.ts";
import { getSecret } from "./secrets.ts";
import { getSettings, type Settings, setSetting } from "./settings.ts";

export type OperatorName = "duet" | "backup" | "manual";
export type OperatorMode = Settings["operator"]["mode"];
export type OperatorState = Settings["operator_state"];

/** After a credits or key error, the backup AI tries again after this long (or at once when a new key is saved). */
export const BACKUP_RETRY_MINUTES = 60;

export function backupBlocked(st: OperatorState, now = Date.now()): boolean {
  return !!st.backup_error && !!st.backup_error_at && now - Date.parse(st.backup_error_at) < BACKUP_RETRY_MINUTES * 60_000;
}

export function pickActive(mode: OperatorMode, duetDown: boolean, backupOk: boolean): OperatorName {
  if (mode === "duet") return "duet";
  if (mode === "manual") return "manual";
  if (mode === "backup") return backupOk ? "backup" : "manual";
  return duetDown ? (backupOk ? "backup" : "manual") : "duet";
}

/** The operator that should handle a reply arriving now. */
export async function activeOperator(settings?: Settings): Promise<OperatorName> {
  const s = settings ?? await getSettings();
  const mode = s.operator.mode;
  if (mode === "duet" || mode === "manual") return mode;
  const backupOk = !!(await getSecret("anthropic_api_key")) && !backupBlocked(s.operator_state);
  const duetDown = mode === "auto" && (s.operator_state.failover || !(await getSecret("agent_api_key_hash")));
  return pickActive(mode, duetDown, backupOk);
}

/** When Duet last used the connector (every tool call is logged as agent_call). */
export async function duetLastSeen(): Promise<string | null> {
  const row = await maybe<{ created_at: string }>(
    db().from("events").select("created_at").eq("type", "agent_call").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  );
  return row?.created_at ?? null;
}

export interface WaitingThread {
  id: string;
  lead_id: string;
  channel: "email" | "whatsapp" | "instagram";
  subject: string | null;
  last_inbound_at: string;
  backup_attempt_at: string | null;
}

/** Conversations that need a reply and have no draft waiting, oldest reply first. */
export async function waitingThreads(limit = 100): Promise<WaitingThread[]> {
  const threads = await must<(WaitingThread & { leads?: unknown })[]>(
    db().from("threads").select("id, lead_id, channel, subject, last_inbound_at, backup_attempt_at, leads!inner(do_not_contact)")
      .eq("needs_action", true).eq("leads.do_not_contact", false).not("last_inbound_at", "is", null)
      .order("last_inbound_at", { ascending: true }).limit(Math.min(limit, 100)),
  );
  if (!threads.length) return [];
  const drafts = await must<{ thread_id: string }[]>(
    db().from("drafts").select("thread_id").in("thread_id", threads.map((t) => t.id)).in("status", ["waiting", "approved"]),
  );
  const drafted = new Set(drafts.map((d) => d.thread_id));
  return threads.filter((t) => !drafted.has(t.id)).map(({ leads: _leads, ...t }) => t);
}

export function minutesText(min: number): string {
  if (!Number.isFinite(min)) return "a long time";
  if (min < 90) return `${Math.max(1, Math.round(min))} min`;
  const h = min / 60;
  return h < 36 ? `${Math.round(h)} hours` : `${Math.round(h / 24)} days`;
}

/** What the app and Duet show about the operator. Reads only; the cron job makes the switches. */
export async function operatorView(settings?: Settings): Promise<Record<string, unknown>> {
  const s = settings ?? await getSettings();
  const st = s.operator_state;
  const mode = s.operator.mode;
  const [aiKey, agentKey, lastSeen, waiting] = await Promise.all([
    getSecret("anthropic_api_key"),
    getSecret("agent_api_key_hash"),
    duetLastSeen(),
    waitingThreads(),
  ]);
  const cutoff = Date.now() - s.operator.reply_wait_minutes * 60_000;
  const backupOk = !!aiKey && !backupBlocked(st);
  const duetDown = mode === "auto" && (st.failover || !agentKey);
  const active = pickActive(mode, duetDown, backupOk);
  const backupIssue = !aiKey ? "No Anthropic API key is saved for the backup AI." : backupBlocked(st) ? st.backup_error : null;
  let reason: string;
  if (mode === "duet") reason = "Set to Duet only: the backup never takes over.";
  else if (mode === "manual") reason = "Set to you only: no AI sorts or drafts replies.";
  else if (mode === "backup") reason = backupOk ? "Set to the backup AI." : `Set to the backup AI, but it can't run: ${backupIssue}`;
  else if (!agentKey) reason = "Duet isn't connected yet.";
  else if (st.failover) reason = st.reason || "Duet went quiet.";
  else reason = "Duet is connected and handles replies.";
  if (mode === "auto" && duetDown && !backupOk) reason += ` The backup AI can't run: ${backupIssue}`;
  return {
    mode,
    active,
    reason,
    since: st.since,
    duet_connected: !!agentKey,
    duet_last_seen: lastSeen,
    backup_key_saved: !!aiKey,
    backup_error: st.backup_error,
    backup_error_at: st.backup_error_at,
    backup_retry_at: st.backup_error && st.backup_error_at
      ? new Date(Date.parse(st.backup_error_at) + BACKUP_RETRY_MINUTES * 60_000).toISOString()
      : null,
    replies_without_draft: waiting.length,
    overdue_replies: waiting.filter((t) => Date.parse(t.last_inbound_at) <= cutoff).length,
    offline_after_minutes: s.operator.offline_after_minutes,
    reply_wait_minutes: s.operator.reply_wait_minutes,
  };
}

// ---------------------------------------------------------------------------
// State changes
// ---------------------------------------------------------------------------

export async function patchState(patch: Partial<OperatorState>): Promise<OperatorState> {
  const s = await getSettings();
  const next = { ...s.operator_state, ...patch };
  await setSetting("operator_state", next);
  return next;
}

/** Writes the new state only if failover still has the expected value, so two callers can't both switch (and both notify). */
export async function swapFailover(expected: boolean, next: OperatorState): Promise<boolean> {
  // (PostgREST can't combine or() with a JSON field in an UPDATE, so this matches the flag with eq only.)
  const { data, error } = await db().from("settings").update({ value: next, updated_at: new Date().toISOString() })
    .eq("key", "operator_state").eq("value->>failover", String(expected)).select("key");
  if (error) throw new Error(error.message);
  if (data?.length) return true;
  const row = await maybe<{ value: Record<string, unknown> | null }>(db().from("settings").select("value").eq("key", "operator_state").maybeSingle());
  if (row && typeof row.value?.failover === "boolean") return false; // someone else switched first
  await setSetting("operator_state", next); // no row yet, or an old one without the flag
  return true;
}

/** Called on every connector call: if the backup had taken over, Duet takes back over at once. */
export async function noteDuetActive(): Promise<void> {
  try {
    const s = await getSettings();
    if (s.operator.mode !== "auto" || !s.operator_state.failover) return;
    const next: OperatorState = { ...s.operator_state, failover: false, since: new Date().toISOString(), reason: "Duet is working again.", last_active: "duet" };
    if (!(await swapFailover(true, next))) return;
    await logEvent("operator_switched", "system", { from: s.operator_state.last_active, to: "duet", reason: "Duet used the connector again" });
    await notify({
      type: "operator",
      title: "Duet is back in charge",
      body: "Duet is working again, so the backup stopped. Any drafts the backup wrote are still waiting in the Inbox.",
      url: "/inbox",
    });
  } catch (e) {
    console.error("operator update failed", e);
  }
}

// ---------------------------------------------------------------------------
// Backup AI errors
// ---------------------------------------------------------------------------

export type AiErrorKind = "account" | "thread" | "transient";

/** account: credits, key or model problems that stop every call; thread: this one request was refused; transient: overload, network. */
export function describeAiError(e: unknown): { kind: AiErrorKind; message: string } {
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : 0;
  const raw = e instanceof Error ? e.message : String(e);
  if (/credit balance|purchase credits|plans? (&|and) billing|billing|spend(ing)? limit|usage limits?|quota/i.test(raw)) {
    return { kind: "account", message: "The Anthropic API account is out of credits or reached its spend limit. Add credits in the Claude Console (Billing)." };
  }
  if (status === 401) return { kind: "account", message: "The Anthropic API key was rejected. Paste a new key in Settings → Backup." };
  if (status === 403) return { kind: "account", message: "This Anthropic API key isn't allowed to use the model. Check its workspace in the Claude Console." };
  if (status === 404) return { kind: "account", message: "The model set in Settings → Backup isn't available to this key. Put the default back." };
  if (status === 400 || status === 413 || status === 422) return { kind: "thread", message: raw.slice(0, 300) };
  return { kind: "transient", message: raw.slice(0, 300) };
}

/** Records a failed backup AI call. Returns true when the backup has to stop (credits, key). */
export async function noteAiFailure(e: unknown): Promise<boolean> {
  const d = describeAiError(e);
  console.error("backup AI call failed:", d.kind, d.message);
  if (d.kind !== "account") return false;
  const before = (await getSettings()).operator_state;
  await patchState({ backup_error: d.message, backup_error_at: new Date().toISOString() });
  if (!before.backup_error) {
    await logEvent("backup_ai_error", "system", { error: d.message });
    await notify({
      type: "operator",
      title: "Backup AI stopped",
      body: `${d.message} Until then new replies wait for you, with quick replies ready in the Inbox. It tries again every hour, or as soon as you save a new key.`,
      url: "/settings#backup",
    });
  }
  return true;
}

/** A backup AI call worked: clear an old error. */
export async function noteAiSuccess(): Promise<void> {
  const s = await getSettings();
  if (!s.operator_state.backup_error) return;
  await patchState({ backup_error: null, backup_error_at: null });
  await logEvent("backup_ai_ok", "system", {});
}

// ---------------------------------------------------------------------------
// Keyword sorting (when no AI is available)
// ---------------------------------------------------------------------------

const NEGATIVE = /\b(not interested|no thanks|no thank you|no need|not required|don'?t (contact|message|email|write|send)|do not (contact|message|email|write|send)|unsubscribe|remove me|stop (messaging|emailing|sending|writing))\b/i;
const INTERESTED = [
  /\binterested\b/i,
  /\b(price ?list|rate ?list|line ?sheet|catalog(ue)?s?|look ?book|brochure)\b/i,
  /\b(send|share|mail|forward|whatsapp)\b.{0,30}\b(details|prices?|rates?|pics?|photos?|pictures|images|designs?|collection|samples?)\b/i,
  /\b(samples?|trial order|place an order|want to order|would like to order|wholesale prices?)\b/i,
  /\b(call me|let'?s (talk|connect|meet)|video call|visit (your|the) (shop|store|workshop))\b/i,
  /\b(rates?|prices?|catalog(ue)?|details|photos?|pics?|designs?)\b.{0,24}\b(bhej|bhejo|bhejiye|bhejna|batao|bataiye|dikhao|share karo)/i,
];
const QUESTION = /\?|\b(moq|minimum order|minimum quantity|shipping|courier|gst|hallmark(ed|ing)?|purity|delivery time|lead time|how much|payment terms|kitna|kitne)\b/i;

/**
 * Sorts a reply by keywords when no AI is running. It only ever says "interested" or "question":
 * a "no" is caught by the exact-match check when the message arrives, and anything unclear is
 * left for the owner, so a keyword can never put a store on the do-not-contact list.
 */
export function keywordClassify(text: string): Classification | null {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t || NEGATIVE.test(t)) return null;
  if (INTERESTED.some((r) => r.test(t))) return "interested";
  if (QUESTION.test(t)) return "question";
  return null;
}
