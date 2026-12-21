// Runs with the scheduler every 5 minutes: decides who handles replies (see operator.ts),
// tells the owner when that changes, and lets the backup catch up on replies Duet left waiting.
import { queueItems } from "./agentcore.ts";
import { aiStatus, replyAssist } from "./ai.ts";
import { db, maybe, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { history, saveAiDraft } from "./inbound.ts";
import { notify } from "./notify.ts";
import {
  describeAiError,
  duetLastSeen,
  keywordClassify,
  minutesText,
  noteAiFailure,
  type OperatorName,
  type OperatorState,
  patchState,
  pickActive,
  swapFailover,
  type WaitingThread,
  waitingThreads,
} from "./operator.ts";
import { getSecret } from "./secrets.ts";
import { getSettings, type Settings } from "./settings.ts";
import type { Lead } from "./types.ts";

/** Replies the backup AI handles per run: one free AI call each, which keeps well inside the free per-minute limits. */
const BATCH = 4;

export async function operatorWatch(): Promise<Record<string, unknown>> {
  const settings = await getSettings();
  const cfg = settings.operator;
  const st = settings.operator_state;
  const now = Date.now();
  const iso = new Date(now).toISOString();
  const [ai, agentKey, lastSeen, waiting] = await Promise.all([
    aiStatus(settings),
    getSecret("agent_api_key_hash"),
    duetLastSeen(),
    waitingThreads(),
  ]);
  const overdue = waiting.filter((t) => now - Date.parse(t.last_inbound_at) >= cfg.reply_wait_minutes * 60_000);

  let next: OperatorState = { ...st };
  let tell = true;
  if (cfg.mode === "auto") {
    if (!agentKey) {
      // Not connected (yet, or on purpose): no alert, the owner knows.
      if (!st.failover) next = { ...next, failover: true, since: iso, reason: "Duet isn't connected (no agent key)." };
      tell = false;
    } else if (st.failover) {
      if (lastSeen && Date.parse(lastSeen) > Date.parse(st.since ?? "1970-01-01")) {
        next = { ...next, failover: false, since: iso, reason: "Duet is working again." };
      }
    } else {
      const quiet = lastSeen ? (now - Date.parse(lastSeen)) / 60_000 : Infinity;
      if (quiet >= cfg.offline_after_minutes && overdue.length) {
        const n = overdue.length;
        next = {
          ...next,
          failover: true,
          since: iso,
          reason: `Duet has been quiet ${lastSeen ? `for ${minutesText(quiet)}` : "since it was connected"} and ${n} ${n === 1 ? "reply has" : "replies have"} waited over ${minutesText(cfg.reply_wait_minutes)}.`,
        };
      }
    }
  }

  const backupOk = ai.ready;
  const active = pickActive(cfg.mode, cfg.mode === "auto" && next.failover, backupOk);
  next.last_active = active;

  const failoverChanged = next.failover !== st.failover;
  if (failoverChanged || active !== st.last_active) {
    const applied = failoverChanged ? await swapFailover(st.failover, next) : (await patchState({ last_active: active }), true);
    if (applied && st.last_active && st.last_active !== active) {
      await logEvent("operator_switched", "system", { from: st.last_active, to: active, reason: next.reason });
    }
    if (applied && failoverChanged && tell) await tellOwner(next, active, ai.keys_saved > 0);
  }

  let work: Record<string, unknown> | null = null;
  if (active === "backup" && (settings.ai.auto_classify || settings.ai.auto_draft)) work = await backupWork(settings, waiting);
  else if (active === "manual") work = { keyword_sorted: await keywordPass(waiting) };
  return {
    mode: cfg.mode,
    active,
    failover: next.failover,
    reason: next.reason,
    duet_last_seen: lastSeen,
    replies_without_draft: waiting.length,
    overdue_replies: overdue.length,
    work,
  };
}

async function tellOwner(st: OperatorState, active: OperatorName, keySaved: boolean): Promise<void> {
  if (!st.failover) {
    await notify({
      type: "operator",
      title: "Duet is back in charge",
      body: "Duet is working again, so the backup stopped. Any drafts the backup wrote are still waiting in the Inbox.",
      url: "/inbox",
    });
    return;
  }
  let dm = "";
  try {
    const due = (await queueItems("instagram", 200)).items.length;
    if (due) dm = ` Duet also works the Instagram DM queue: ${due} ${due === 1 ? "DM is" : "DMs are"} due. Open Queues to send them by hand.`;
  } catch (e) {
    console.error("DM queue count failed", e);
  }
  if (active === "backup") {
    await notify({
      type: "operator",
      title: "Backup AI took over from Duet",
      body: `${st.reason} The free backup AI sorts replies and drafts answers for your OK; nothing is sent by itself.${dm}`,
      url: "/inbox",
    });
  } else {
    await notify({
      type: "operator",
      title: "Duet is offline: replies wait for you",
      body: `${st.reason} ${keySaved ? "The free backup AI is resting right now (see Settings → Backup)." : "Add a free Gemini key in Settings → Backup so the backup AI can draft for you."} Quick replies are ready in the Inbox.${dm}`,
      url: "/settings#backup",
    });
  }
}

/** The backup AI sorts and drafts replies that are waiting without a draft, oldest first. */
async function backupWork(settings: Settings, waiting: WaitingThread[]): Promise<Record<string, unknown>> {
  const todo = waiting.filter((t) => !t.backup_attempt_at || Date.parse(t.backup_attempt_at) < Date.parse(t.last_inbound_at)).slice(0, BATCH);
  const out = { sorted: 0, drafted: 0, skipped: 0, stopped: null as string | null, retry_later: false };
  for (const t of todo) {
    try {
      const r = await handleThread(t, settings);
      if (r.sorted) out.sorted++;
      if (r.drafted) out.drafted++;
      await db().from("threads").update({ backup_attempt_at: new Date().toISOString() }).eq("id", t.id);
    } catch (e) {
      const d = describeAiError(e);
      if (d.kind === "account") {
        if (await noteAiFailure(e)) {
          out.stopped = d.message;
          break;
        }
        out.retry_later = true; // another free key took over; try this one again next run
        break;
      }
      if (d.kind === "transient") {
        // Overloaded or unreachable: try again on the next run.
        out.retry_later = true;
        break;
      }
      // This one request was refused: don't try it again; the owner can still tap "AI draft".
      out.skipped++;
      await db().from("threads").update({ backup_attempt_at: new Date().toISOString() }).eq("id", t.id);
    }
  }
  if (out.stopped) await keywordPass(waiting);
  if (out.drafted) {
    await notify({
      type: "draft_ready",
      title: `Backup AI drafted ${out.drafted} ${out.drafted === 1 ? "reply" : "replies"}`,
      body: "Duet is away, so the backup wrote them. Check them in the Inbox and tap Approve & send.",
      url: "/inbox",
    });
  }
  return out;
}

async function handleThread(t: WaitingThread, settings: Settings): Promise<{ sorted: boolean; drafted: boolean }> {
  const lead = await maybe<Lead>(db().from("leads").select("*").eq("id", t.lead_id).maybeSingle());
  if (!lead) return { sorted: false, drafted: false };
  const last = await maybe<{ id: string; body: string | null; classification: string | null }>(
    db().from("messages").select("id, body, classification").eq("thread_id", t.id).eq("direction", "in")
      .order("received_at", { ascending: false }).limit(1).maybeSingle(),
  );
  const lines = await history(lead.id);
  let classification = last?.classification ?? null;
  const needSort = !!last && !classification && settings.ai.auto_classify;
  const needDraft = settings.ai.auto_draft && classification !== "unsubscribe" && classification !== "auto_reply";
  // One free AI call does both jobs.
  const assist = needSort || needDraft ? await replyAssist(lead, lines, t.channel) : null;
  let sorted = false;
  if (last && assist?.summary?.trim()) await db().from("messages").update({ summary: assist.summary.trim().slice(0, 300) }).eq("id", last.id);
  if (last && !classification) {
    classification = (needSort ? assist?.classification : null) ?? keywordClassify(last.body ?? "");
    if (classification) {
      await db().from("messages").update({ classification }).eq("id", last.id);
      sorted = true;
    }
  }
  let drafted = false;
  if (assist && needDraft && classification !== "unsubscribe" && classification !== "auto_reply") {
    drafted = !!(await saveAiDraft({ id: t.id, channel: t.channel, subject: t.subject }, lead, assist));
  }
  return { sorted, drafted };
}

/** Without any AI: sort the latest unsorted reply of each waiting conversation by keywords. */
async function keywordPass(waiting: WaitingThread[]): Promise<number> {
  const ids = waiting.slice(0, 60).map((t) => t.id);
  if (!ids.length) return 0;
  const msgs = await must<{ id: string; thread_id: string; body: string | null; classification: string | null }[]>(
    db().from("messages").select("id, thread_id, body, classification").in("thread_id", ids).eq("direction", "in")
      .order("received_at", { ascending: false }).limit(300),
  );
  const seen = new Set<string>();
  let n = 0;
  for (const m of msgs) {
    if (seen.has(m.thread_id)) continue;
    seen.add(m.thread_id); // only the latest reply in each conversation
    if (m.classification) continue;
    const c = keywordClassify(m.body ?? "");
    if (!c) continue;
    await db().from("messages").update({ classification: c }).eq("id", m.id);
    n++;
  }
  return n;
}
