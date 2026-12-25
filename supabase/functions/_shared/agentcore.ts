// Operations shared by the agent REST API and the Claude/Duet connector (MCP).
// Each one enforces the same rules: caps, do-not-contact, the owner's approval for launches.
import { refuseLinks } from "./nolinks.ts";
import { CLASSES } from "./ai.ts";
import { db, maybe, must } from "./db.ts";
import { DEFAULT_STEPS, type StepInput } from "./defaults.ts";
import { type Actor, logEvent } from "./events.ts";
import { HttpError } from "./http.ts";
import { importLeads, importStores, normalizeStore } from "./importer.ts";
import { lintStep } from "./merge.ts";
import { notify } from "./notify.ts";
import { operatorView } from "./operator.ts";
import { sendDraft } from "./send.ts";
import { draftAnswer, tellOwnerAboutReply } from "./replydraft.ts";
import { isChatGreeting } from "./mail/parse.ts";
import { driveFileId, HAS_LINE_SHEET } from "./linesheet.ts";
import { getSettings, setSetting } from "./settings.ts";
import { tierLimit, windowOpenUntil } from "./whatsapp.ts";

type Row = Record<string, unknown>;
const CHANNELS = ["email", "whatsapp", "instagram"] as const;
type Channel = typeof CHANNELS[number];

function clip(text: unknown, n: number): string | null {
  if (text === null || text === undefined) return null;
  const s = String(text);
  return s.length > n ? s.slice(0, n) + "…" : s;
}
function istEndOfToday(): string {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  ist.setUTCHours(24, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000).toISOString();
}
function asChannel(v: unknown): Channel {
  if (!CHANNELS.includes(v as Channel)) throw new HttpError(400, "channel must be email, whatsapp or instagram");
  return v as Channel;
}
function uuid(v: unknown, name = "id"): string {
  const s = String(v ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) throw new HttpError(400, `${name} must be a UUID`);
  return s;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export async function summary(): Promise<Row> {
  const stats = await must<Row>(db().rpc("dashboard_stats", { p_range: "today" }));
  const settings = await getSettings();
  const { count: unread } = await db().from("threads").select("id", { count: "exact", head: true }).gt("unread_count", 0);
  const dm = await queueItems("instagram", 500);
  const wa = await queueItems("whatsapp", 500);
  return {
    kill_switch: settings.kill_switch,
    channel_paused: settings.channel_paused,
    cards: stats.cards,
    today: stats.today,
    channels: stats.channels,
    unread_threads: unread ?? 0,
    queues: { instagram_due: dm.items.length, whatsapp_due: wa.items.length, dm_paused_until: dm.paused_until },
    research: stats.research,
    // Who handles replies: "duet", "backup" (the app's own AI drafted while Duet was away) or "manual".
    operator: await operatorView(settings),
  };
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

export async function listThreads(p: { needs_action?: boolean; channel?: string; unread_only?: boolean; region?: string; limit?: number; messages_per_thread?: number; body_chars?: number }): Promise<Row[]> {
  const limit = Math.min(Math.max(p.limit ?? 10, 1), 50);
  const per = Math.min(Math.max(p.messages_per_thread ?? 6, 1), 20);
  const chars = Math.min(Math.max(p.body_chars ?? 1200, 100), 4000);
  let q = db().from("threads")
    .select("id, lead_id, channel, status, needs_action, unread_count, subject, last_message_at, last_inbound_at, leads!inner(store_name, contact_name, city, country, region, segment, stage)")
    .order("last_inbound_at", { ascending: false, nullsFirst: false })
    .order("last_message_at", { ascending: false })
    .limit(limit);
  if (p.needs_action) q = q.eq("needs_action", true);
  if (p.unread_only) q = q.gt("unread_count", 0);
  if (p.channel) q = q.eq("channel", asChannel(p.channel));
  if (p.region) q = q.eq("leads.region", p.region);
  const threads = await must<Row[]>(q);
  if (!threads.length) return [];
  const ids = threads.map((t) => t.id as string);
  const msgs = await must<Row[]>(
    db().from("messages").select("id, thread_id, direction, channel, subject, body, status, classification, actor, sent_at, received_at, created_at")
      .in("thread_id", ids).neq("status", "cancelled").order("created_at", { ascending: false }).limit(limit * per * 2),
  );
  const drafts = await must<Row[]>(db().from("drafts").select("id, thread_id, body, subject, created_by, created_at").in("thread_id", ids).eq("status", "waiting"));
  return threads.map((t) => ({
    ...t,
    messages: msgs.filter((m) => m.thread_id === t.id).slice(0, per).reverse()
      .map((m) => ({ ...m, body: clip(m.body, chars) })),
    waiting_drafts: drafts.filter((d) => d.thread_id === t.id),
  }));
}

export async function getThread(threadId: string): Promise<Row> {
  const thread = await maybe<Row>(db().from("threads").select("*").eq("id", uuid(threadId, "thread_id")).maybeSingle());
  if (!thread) throw new HttpError(404, "Thread not found");
  const lead = await getLead(thread.lead_id as string, 60);
  const drafts = await must<Row[]>(db().from("drafts").select("*").eq("lead_id", thread.lead_id as string).eq("status", "waiting"));
  const waUntil = await windowOpenUntil(thread.lead_id as string, "whatsapp");
  const igUntil = await windowOpenUntil(thread.lead_id as string, "instagram");
  return {
    thread,
    lead: lead.lead,
    timeline: lead.timeline,
    waiting_drafts: drafts,
    reply_windows: { whatsapp_open_until: waUntil?.toISOString() ?? null, instagram_open_until: igUntil?.toISOString() ?? null },
  };
}

export async function classifyMessage(messageId: string, classification: string, actor: Actor, summary?: string): Promise<Row> {
  if (!(CLASSES as readonly string[]).includes(classification)) throw new HttpError(400, `classification must be one of ${CLASSES.join(", ")}`);
  const patch: Row = { classification };
  if (summary?.trim()) patch.summary = summary.trim().slice(0, 300);
  const row = await maybe<Row>(
    db().from("messages").update(patch).eq("id", uuid(messageId, "message_id")).eq("direction", "in").select("id, lead_id, classification").maybeSingle(),
  );
  if (!row) throw new HttpError(404, "Inbound message not found");
  await logEvent("message_classified", actor, { message_id: messageId, classification }, row.lead_id as string);
  if (classification === "interested") {
    const lead = await maybe<{ store_name: string }>(db().from("leads").select("store_name").eq("id", row.lead_id as string).maybeSingle());
    await notify({ type: "interested", title: `🔥 Interested: ${lead?.store_name ?? "a lead"}`, body: "Marked interested by the agent.", url: `/leads/${row.lead_id}` });
  }
  return row;
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export async function searchLeads(p: { q?: string; segment?: string; region?: string; stage?: string; email_status?: string; limit?: number; offset?: number }): Promise<Row[]> {
  const limit = Math.min(Math.max(p.limit ?? 50, 1), 200);
  let q = db().from("leads").select("id, store_name, contact_name, segment, region, country, city, email, email_status, phone_e164, whatsapp_ok, instagram_handle, website, stage, fit_score, do_not_contact, last_touch_at, last_reply_at, next_action_at, tags")
    .order("updated_at", { ascending: false }).range(p.offset ?? 0, (p.offset ?? 0) + limit - 1);
  if (p.segment) q = q.eq("segment", p.segment);
  if (p.region) q = q.eq("region", p.region);
  if (p.stage) q = q.eq("stage", p.stage);
  if (p.email_status) q = q.eq("email_status", p.email_status);
  if (p.q) {
    const term = p.q.replace(/[%,()]/g, " ").trim();
    if (term) q = q.or(`store_name.ilike.%${term}%,email.ilike.%${term}%,city.ilike.%${term}%,instagram_handle.ilike.%${term}%,contact_name.ilike.%${term}%`);
  }
  return await must<Row[]>(q);
}

export async function getLead(leadId: string, limit = 100): Promise<{ lead: Row; timeline: Row[]; deals: Row[]; enrollments: Row[] }> {
  const lead = await maybe<Row>(db().from("leads").select("*").eq("id", uuid(leadId, "lead_id")).maybeSingle());
  if (!lead) throw new HttpError(404, "Lead not found");
  const timeline = await must<Row[]>(
    db().from("messages").select("id, channel, direction, subject, body, status, classification, actor, step_no, scheduled_for, sent_at, received_at, error, is_manual")
      .eq("lead_id", leadId).order("created_at", { ascending: false }).limit(limit),
  );
  const deals = await must<Row[]>(db().from("deals").select("*").eq("lead_id", leadId));
  const enrollments = await must<Row[]>(db().from("enrollments").select("id, campaign_id, status, current_step, next_step_no, next_due_at, campaigns(name)").eq("lead_id", leadId));
  return { lead, timeline: timeline.reverse(), deals, enrollments };
}

const LEAD_EDITABLE = ["store_name", "contact_name", "segment", "country", "city", "timezone", "phone_e164", "whatsapp_ok", "published_whatsapp", "instagram_handle", "website", "fit_score", "fit_reason", "custom_line", "stage", "notes", "tags", "next_action_at", "email"];

export async function updateLead(leadId: string, patch: Row, actor: Actor): Promise<Row> {
  const clean: Row = {};
  for (const k of LEAD_EDITABLE) if (k in patch) clean[k] = patch[k];
  if (actor === "owner" && "do_not_contact" in patch) clean.do_not_contact = !!patch.do_not_contact;
  if (actor === "agent" && patch.do_not_contact === true) clean.do_not_contact = true; // the agent may stop contact, never restart it
  if (!Object.keys(clean).length) throw new HttpError(400, `Nothing to update. Editable: ${LEAD_EDITABLE.join(", ")}`);
  const row = await maybe<Row>(db().from("leads").update(clean).eq("id", uuid(leadId, "lead_id")).select("*").maybeSingle());
  if (!row) throw new HttpError(404, "Lead not found");
  await logEvent("lead_updated", actor, { fields: Object.keys(clean) }, leadId);
  return row;
}

export async function bulkLeads(rows: unknown, actor: Actor, source: string | null) {
  if (!Array.isArray(rows)) throw new HttpError(400, "leads must be an array");
  if (rows.length > 500) throw new HttpError(400, "At most 500 leads per call");
  return await importLeads(rows as Row[], actor, source);
}

// ---------------------------------------------------------------------------
// Queues (manual DMs and WhatsApp) and logging touches
// ---------------------------------------------------------------------------

export interface QueueResult {
  paused_until: string | null;
  /** New (first) messages: today's cap and how many went. */
  cap: number;
  sent_today: number;
  /** WhatsApp follow-ups have their own allowance; answers to stores that wrote to us have none. */
  followup_cap?: number;
  followup_sent_today?: number;
  replies_sent_today?: number;
  items: Row[];
}

export async function queueItems(channel: "instagram" | "whatsapp", max = 200): Promise<QueueResult> {
  const settings = await getSettings();
  const byKind = await must<{ new: number; followup: number; reply: number; total: number }>(db().rpc("sent_today_by_kind", { p_channel: channel }));
  const wa = channel === "whatsapp";
  const cap = wa ? Math.min(settings.wa_daily_cap, tierLimit(settings.whatsapp.messaging_limit)) : settings.dm_daily_cap;
  const fuCap = wa ? settings.wa_followup_cap : 0;
  const sentNew = wa ? byKind.new : byKind.total;
  const head = wa
    ? { cap, sent_today: sentNew, followup_cap: fuCap, followup_sent_today: byKind.followup, replies_sent_today: byKind.reply }
    : { cap, sent_today: sentNew };
  const pausedUntil = channel === "instagram" && settings.dm_paused_until && new Date(String(settings.dm_paused_until)).getTime() > Date.now()
    ? String(settings.dm_paused_until)
    : null;
  if (pausedUntil || settings.kill_switch || settings.channel_paused[channel]) {
    return { paused_until: pausedUntil ?? (settings.kill_switch ? "kill switch" : "channel paused"), ...head, items: [] };
  }
  let q = db().from("messages")
    .select("id, lead_id, body, step_no, kind, attach_line_sheet, campaign_id, scheduled_for, is_manual, wa_template, leads!inner(store_name, contact_name, city, country, region, instagram_handle, phone_e164, do_not_contact, fit_score)")
    .eq("channel", channel).eq("direction", "out").eq("status", "queued").lt("scheduled_for", istEndOfToday())
    .eq("leads.do_not_contact", false).order("scheduled_for").limit(1000);
  if (wa) q = q.eq("is_manual", true);
  const rows = await must<Row[]>(q);
  // Answers to stores first (no limit), then follow-ups (their allowance), then new intros (the daily cap).
  // Within each, the best-fit stores first (silver-focused retailers score highest), then the oldest.
  const rank = (r: Row) => (r.kind === "reply" ? 0 : r.kind === "followup" ? 1 : 2);
  const fit = (r: Row) => Number((r.leads as Row)?.fit_score ?? 0);
  rows.sort((a, b) => rank(a) - rank(b) || fit(b) - fit(a) || String(a.scheduled_for).localeCompare(String(b.scheduled_for)));
  let newLeft = Math.max(0, cap - sentNew);
  let fuLeft = wa ? Math.max(0, fuCap - byKind.followup) : 0;
  const picked: Row[] = [];
  for (const r of rows) {
    if (picked.length >= max) break;
    if (r.kind === "reply") picked.push(r);
    else if (wa && r.kind === "followup" && fuLeft > 0) { picked.push(r); fuLeft--; }
    else if ((r.kind !== "followup" || !wa) && newLeft > 0) { picked.push(r); newLeft--; }
  }
  const items = picked.map((r) => {
    const lead = r.leads as Row;
    const digits = String(lead.phone_e164 ?? "").replace(/\D/g, "");
    return {
      message_id: r.id,
      lead_id: r.lead_id,
      store: lead.store_name,
      city: lead.city,
      country: lead.country,
      message: r.body,
      step_no: r.step_no,
      campaign_id: r.campaign_id,
      kind: r.kind ?? "new",
      // Ask the owner to attach the line-sheet PDF in the chat; this text is its caption.
      attach_line_sheet: !!r.attach_line_sheet,
      ...(channel === "instagram"
        ? { instagram_handle: lead.instagram_handle, profile_url: `https://www.instagram.com/${lead.instagram_handle}/` }
        : { phone: lead.phone_e164, wa_link: `https://wa.me/${digits}?text=${encodeURIComponent(String(r.body ?? ""))}` }),
    };
  });
  return { paused_until: null, ...head, items };
}

/** Save the line sheet's Google Drive link (only a Drive file link is accepted). */
export async function setLineSheetLink(link: string, actor: Actor): Promise<Row> {
  const v = link.trim();
  const id = driveFileId(v);
  if (!/^https:\/\/drive\.google\.com\//.test(v) || !id) throw new HttpError(400, "Give the Google Drive file link of the PDF, like https://drive.google.com/file/d/<id>/view");
  const clean = `https://drive.google.com/file/d/${id}/view?usp=sharing`;
  await setSetting("wholesale_link", clean);
  await logEvent("line_sheet_link_set", actor, { file_id_start: id.slice(0, 6) });
  return { wholesale_link: clean, saved: true };
}

/** The store has the line sheet now (its stage moves on unless it is already further along). */
export async function markLineSheetSent(leadId: string): Promise<void> {
  await db().from("leads").update({ stage: "line_sheet_sent" }).eq("id", leadId)
    .not("stage", "in", `(${HAS_LINE_SHEET.join(",")},not_interested)`);
}

/** Log a DM or WhatsApp message that was sent by hand; it advances the sequence. */
export async function logTouch(p: { lead_id?: string; message_id?: string; channel: string; body?: string; sent_at?: string; external_id?: string }, actor: Actor): Promise<Row> {
  const channel = asChannel(p.channel);
  if (channel === "email") throw new HttpError(400, "Emails are logged automatically; use this for instagram or whatsapp");
  const sentAt = p.sent_at ? new Date(p.sent_at).toISOString() : new Date().toISOString();
  let queued: Row | null = null;
  if (p.message_id) {
    queued = await maybe<Row>(db().from("messages").select("id, lead_id, status").eq("id", uuid(p.message_id, "message_id")).eq("channel", channel).maybeSingle());
    if (!queued) throw new HttpError(404, "Queued message not found");
  } else if (p.lead_id) {
    // An answer waiting to go (an approved draft) comes before a sequence step.
    const waiting = await must<Row[]>(db().from("messages").select("id, lead_id, status, kind").eq("lead_id", uuid(p.lead_id, "lead_id")).eq("channel", channel)
      .eq("direction", "out").eq("status", "queued").order("scheduled_for").limit(10));
    queued = waiting.find((m) => m.kind === "reply") ?? waiting[0] ?? null;
  } else throw new HttpError(400, "Give lead_id or message_id");
  const leadId = (queued?.lead_id as string) ?? p.lead_id!;
  const lead = await maybe<{ do_not_contact: boolean }>(db().from("leads").select("do_not_contact").eq("id", leadId).maybeSingle());
  if (!lead) throw new HttpError(404, "Lead not found");

  if (queued && queued.status === "queued") {
    if (channel === "whatsapp") await db().rpc("claim_manual_whatsapp", { p_message_id: queued.id });
    const patch: Row = { status: "sent", sent_at: sentAt, actor, is_manual: true, error: null };
    if (p.body?.trim()) patch.body = p.body.trim();
    if (p.external_id) patch.external_id = p.external_id;
    const row = await must<Row>(db().from("messages").update(patch).eq("id", queued.id as string).eq("status", "queued").select("id, lead_id, status, step_no").single());
    // An approved draft waiting to be sent by hand is now sent.
    await db().from("drafts").update({ status: "sent", error: null, updated_at: new Date().toISOString() })
      .eq("sent_message_id", row.id as string).eq("status", "approved");
    const withSheet = await maybe<{ attach_line_sheet: boolean }>(db().from("messages").select("attach_line_sheet").eq("id", row.id as string).maybeSingle());
    if (withSheet?.attach_line_sheet) await markLineSheetSent(leadId);
    await logEvent("touch_logged", actor, { channel, message_id: row.id, step_no: row.step_no }, leadId);
    return row;
  }
  if (!p.body?.trim()) throw new HttpError(400, "body is required when nothing was queued for this lead");
  const row = await must<Row>(db().from("messages").insert({
    lead_id: leadId, channel, direction: "out", status: "sent", sent_at: sentAt, actor, body: p.body.trim(),
    is_manual: true, external_id: p.external_id ?? null,
  }).select("id, lead_id, status").single());
  // An answer sent by hand settles the draft that was waiting for this conversation.
  await db().from("drafts").update({ status: "skipped", error: "Answered by hand", updated_at: new Date().toISOString() })
    .eq("lead_id", leadId).eq("channel", channel).eq("status", "waiting");
  await logEvent("touch_logged", actor, { channel, message_id: row.id }, leadId);
  return row;
}

/**
 * A reply read by hand (WhatsApp Web, the Instagram app): recorded as an inbound message, so it counts in
 * the reply rate, opens a thread that needs action, and (by the messages trigger) stops every sequence for
 * the lead and cancels its queued messages. Logging the same text twice within a day is ignored.
 */
export async function logReply(p: { lead_id: string; channel: string; body: string; received_at?: string }, actor: Actor): Promise<Row> {
  const channel = asChannel(p.channel);
  if (channel === "email") throw new HttpError(400, "Email replies are picked up from the mailbox automatically");
  const leadId = uuid(p.lead_id, "lead_id");
  const body = p.body?.trim();
  if (!body) throw new HttpError(400, "body is required: the reply's text as the store wrote it");
  const at = p.received_at ? new Date(p.received_at) : new Date();
  if (Number.isNaN(at.getTime())) throw new HttpError(400, "received_at must be a date and time, e.g. 2026-12-16T09:23:00Z");
  if (at.getTime() > Date.now() + 5 * 60_000) throw new HttpError(400, "received_at is in the future");
  const lead = await maybe<{ id: string }>(db().from("leads").select("id").eq("id", leadId).maybeSingle());
  if (!lead) throw new HttpError(404, "Lead not found");
  const dup = await maybe<Row>(db().from("messages").select("id, lead_id, status, thread_id").eq("lead_id", leadId).eq("channel", channel)
    .eq("direction", "in").eq("body", body).gte("received_at", new Date(at.getTime() - 86_400_000).toISOString()).limit(1).maybeSingle());
  if (dup) return { ...dup, duplicate: true };
  const row = await must<Row>(db().from("messages").insert({
    lead_id: leadId, channel, direction: "in", status: "received", received_at: at.toISOString(), actor, body, is_manual: true,
    // A shop's automatic greeting isn't a reply: its follow-ups carry on and nothing is drafted.
    classification: isChatGreeting(body) ? "auto_reply" : null,
  }).select("id, lead_id, status, thread_id, classification").single());
  await logEvent("reply_logged", actor, { channel, message_id: row.id }, leadId);
  if (row.classification === "auto_reply") {
    return { ...row, note: "Automatic greeting: follow-ups carry on and no answer is drafted. If a person wrote it, call classify_reply with the right category." };
  }
  // Draft the answer (with the line sheet) and tell the owner on his phone, as for an email reply.
  const info = await maybe<{ store_name: string; country: string | null }>(db().from("leads").select("store_name, country").eq("id", leadId).maybeSingle());
  let drafted: { id: string; attach: boolean } | null = null;
  try {
    drafted = await draftAnswer({ leadId, channel, threadId: (row.thread_id as string | null) ?? null, classification: null, receivedAt: at.toISOString() });
  } catch (e) {
    console.error("auto draft failed", e instanceof Error ? e.message : e);
  }
  await tellOwnerAboutReply({ storeName: info?.store_name ?? "a store", country: info?.country, channel, body, classification: null, threadId: (row.thread_id as string | null) ?? null, drafted });
  return { ...row, draft_id: drafted?.id ?? null, line_sheet: drafted?.attach ?? false };
}

export async function skipQueued(messageId: string, actor: Actor): Promise<Row> {
  const row = await maybe<Row>(db().from("messages").update({ status: "cancelled", error: `Skipped by ${actor}` })
    .eq("id", uuid(messageId, "message_id")).eq("status", "queued").select("id, lead_id").maybeSingle());
  if (!row) throw new HttpError(404, "Queued message not found");
  await logEvent("queue_item_skipped", actor, { message_id: messageId }, row.lead_id as string);
  return row;
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export async function createDraft(p: { thread_id?: string; lead_id?: string; channel?: string; body: string; subject?: string; attach_line_sheet?: boolean }, actor: Actor): Promise<Row> {
  if (!p.body?.trim()) throw new HttpError(400, "body is required");
  refuseLinks(p.body, p.subject);
  let leadId = p.lead_id ? uuid(p.lead_id, "lead_id") : null;
  let channel = p.channel ? asChannel(p.channel) : null;
  let threadId: string | null = null;
  if (p.thread_id) {
    const t = await maybe<{ id: string; lead_id: string; channel: Channel }>(db().from("threads").select("id, lead_id, channel").eq("id", uuid(p.thread_id, "thread_id")).maybeSingle());
    if (!t) throw new HttpError(404, "Thread not found");
    threadId = t.id;
    leadId = t.lead_id;
    channel = channel ?? t.channel;
  }
  if (!leadId || !channel) throw new HttpError(400, "Give thread_id, or lead_id and channel");
  if (!threadId) {
    const t = await maybe<{ id: string }>(db().from("threads").select("id").eq("lead_id", leadId).eq("channel", channel).maybeSingle());
    threadId = t?.id ?? null;
  }
  // One waiting draft per thread: a new one replaces the old, and keeps its line sheet unless told otherwise.
  let attach = p.attach_line_sheet;
  if (threadId) {
    if (attach === undefined) {
      const prev = await maybe<{ attach_line_sheet: boolean }>(db().from("drafts").select("attach_line_sheet").eq("thread_id", threadId)
        .eq("status", "waiting").order("created_at", { ascending: false }).limit(1).maybeSingle());
      attach = !!prev?.attach_line_sheet;
    }
    await db().from("drafts").update({ status: "skipped", updated_at: new Date().toISOString() }).eq("thread_id", threadId).eq("status", "waiting");
  }
  if (channel === "instagram") attach = false;
  const draft = await must<Row>(db().from("drafts").insert({
    thread_id: threadId, lead_id: leadId, channel, subject: p.subject?.trim() || null, body: p.body.trim(),
    created_by: actor === "owner" ? "owner" : "agent", attach_line_sheet: !!attach,
  }).select("*").single());
  const lead = await maybe<{ store_name: string }>(db().from("leads").select("store_name").eq("id", leadId).maybeSingle());
  await logEvent("draft_created", actor, { draft_id: draft.id, channel }, leadId);
  if (actor !== "owner") {
    await notify({ type: "draft_ready", title: `Draft ready: ${lead?.store_name ?? "lead"}`, body: p.body.replace(/\s+/g, " ").slice(0, 120), url: `/inbox?thread=${threadId ?? ""}` });
  }
  return draft;
}

export async function agentSendDraft(draftId: string, approvedVia: string): Promise<Row> {
  const settings = await getSettings();
  if (settings.agent_send_mode === "app_only") {
    throw new HttpError(403, "The owner approves every send in the app (Settings → Agent & Duet). Ask him to tap Approve & send.");
  }
  if (approvedVia !== "chat") throw new HttpError(400, "approved_via must be 'chat': send only after the owner approved this draft");
  return { ...(await sendDraft(uuid(draftId, "draft_id"), "agent", "chat")) };
}

export async function skipDraft(draftId: string, actor: Actor): Promise<Row> {
  const row = await maybe<Row>(db().from("drafts").update({ status: "skipped", updated_at: new Date().toISOString() })
    .eq("id", uuid(draftId, "draft_id")).in("status", ["waiting", "approved", "failed"]).select("id, lead_id, sent_message_id").maybeSingle());
  // An approved WhatsApp answer still waiting in the queue is taken out of it.
  if (row?.sent_message_id) {
    await db().from("messages").update({ status: "cancelled", error: "Draft skipped" }).eq("id", row.sent_message_id as string).eq("status", "queued");
  }
  if (!row) throw new HttpError(404, "Draft not found or already handled");
  await logEvent("draft_skipped", actor, { draft_id: draftId }, row.lead_id as string);
  return row;
}

// ---------------------------------------------------------------------------
// Campaigns (agent creates drafts only; the owner launches)
// ---------------------------------------------------------------------------

/** The campaigns, so the agent can name one when pushing stores (campaign_overview adds the counts). */
export async function listCampaigns(): Promise<Row[]> {
  return await must<Row[]>(
    db().from("campaign_overview").select("id, name, status, enrolled, sent, replied, created_at").order("created_at", { ascending: false }).limit(50),
  );
}

export async function createCampaign(p: { name: string; segment_filter?: Row; sender_ids?: string[]; steps?: StepInput[]; notes?: string }, actor: Actor): Promise<Row> {
  if (!p.name?.trim()) throw new HttpError(400, "name is required");
  const steps = (p.steps?.length ? p.steps : DEFAULT_STEPS).map((s, i) => ({ ...s, step_no: s.step_no ?? i + 1 }));
  const issues = steps.flatMap((s) => lintStep({
    step_no: s.step_no, channel: s.channel, subject_template: s.subject_template ?? null, body_template: s.body_template ?? null,
    is_followup_in_thread: !!s.is_followup_in_thread, wa_template_name: s.wa_template_name ?? null,
  }));
  const campaign = await must<Row>(db().from("campaigns").insert({
    name: p.name.trim(), segment_filter: p.segment_filter ?? {}, sender_ids: p.sender_ids ?? [], status: "draft",
    created_by: actor === "owner" ? "owner" : "agent", notes: p.notes ?? null,
  }).select("*").single());
  await must(db().from("sequence_steps").insert(steps.map((s) => ({
    campaign_id: campaign.id, step_no: s.step_no, channel: s.channel, day_offset: s.day_offset ?? 0,
    subject_template: s.subject_template ?? null, body_template: s.body_template ?? null,
    wa_template_name: s.wa_template_name ?? null, wa_template_lang: s.wa_template_lang ?? "en",
    wa_template_params: s.wa_template_params ?? [], is_followup_in_thread: !!s.is_followup_in_thread,
  }))));
  const matching = await must<number>(db().rpc("count_matching_leads", { p: p.segment_filter ?? {} }));
  await logEvent("campaign_created", actor, { campaign_id: campaign.id, name: campaign.name, matching_leads: matching });
  return { campaign, matching_leads: matching, issues, note: "Draft only. The owner launches it from the app." };
}

// ---------------------------------------------------------------------------
// Pause / resume
// ---------------------------------------------------------------------------

export async function pause(p: { scope: string; id?: string; channel?: string; reason?: string; hours?: number }, actor: Actor): Promise<Row> {
  const reason = `${actor === "agent" ? "[agent] " : ""}${p.reason?.trim() || "Paused"}`;
  const settings = await getSettings();
  switch (p.scope) {
    case "sender":
      await must(db().from("senders").update({ paused: true, pause_reason: reason }).eq("id", uuid(p.id, "id")));
      break;
    case "domain":
      await must(db().from("domains").update({ paused: true, pause_reason: reason }).eq("id", uuid(p.id, "id")));
      break;
    case "channel": {
      const ch = asChannel(p.channel);
      await setSetting("channel_paused", { ...settings.channel_paused, [ch]: true });
      await setSetting("channel_paused_by", { ...(settings.channel_paused_by as Row ?? {}), [ch]: actor });
      break;
    }
    case "dm_queue": {
      const hours = Math.min(Math.max(p.hours ?? 48, 1), 24 * 14);
      await setSetting("dm_paused_until", new Date(Date.now() + hours * 3600_000).toISOString());
      break;
    }
    case "all":
      await setSetting("kill_switch", true);
      await setSetting("kill_switch_by", actor);
      break;
    default:
      throw new HttpError(400, "scope must be sender, domain, channel, dm_queue or all");
  }
  await logEvent("paused", actor, { scope: p.scope, id: p.id ?? null, channel: p.channel ?? null, reason });
  if (actor === "agent") await notify({ type: "auto_pause", title: `Paused by the agent: ${p.scope}${p.channel ? ` (${p.channel})` : ""}`, body: reason, url: "/settings" });
  return { ok: true, scope: p.scope };
}

export async function resume(p: { scope: string; id?: string; channel?: string; owner_approved?: boolean }, actor: Actor): Promise<Row> {
  const settings = await getSettings();
  const agentOnly = (r: unknown) => actor === "owner" || String(r ?? "").startsWith("[agent]");
  switch (p.scope) {
    case "sender": {
      const s = await maybe<{ pause_reason: string | null }>(db().from("senders").select("pause_reason").eq("id", uuid(p.id, "id")).maybeSingle());
      if (!s) throw new HttpError(404, "Mailbox not found");
      if (!agentOnly(s.pause_reason)) {
        // The owner can say yes in chat, except when a server has blocked our own address: that he checks himself.
        if (/^Blocked by the receiving server/i.test(s.pause_reason ?? "")) throw new HttpError(403, `Only the owner can resume this one, in the app: ${s.pause_reason}`);
        if (p.owner_approved !== true) throw new HttpError(403, `The system paused this mailbox: ${s.pause_reason ?? "no reason saved"}. Tell the owner the reason; resume only on his yes (owner_approved=true).`);
      }
      await must(db().from("senders").update({ paused: false }).eq("id", p.id!));
      break;
    }
    case "domain": {
      const d = await maybe<{ pause_reason: string | null }>(db().from("domains").select("pause_reason").eq("id", uuid(p.id, "id")).maybeSingle());
      if (!d) throw new HttpError(404, "Domain not found");
      if (!agentOnly(d.pause_reason)) throw new HttpError(403, "Only the owner can resume a domain the system paused");
      await must(db().from("domains").update({ paused: false }).eq("id", p.id!));
      break;
    }
    case "channel": {
      const ch = asChannel(p.channel);
      if (actor !== "owner" && (settings.channel_paused_by as Row | undefined)?.[ch] !== "agent") {
        throw new HttpError(403, "Only the owner can resume this channel");
      }
      await setSetting("channel_paused", { ...settings.channel_paused, [ch]: false });
      break;
    }
    case "dm_queue":
      await setSetting("dm_paused_until", null);
      break;
    case "all": {
      if (actor !== "owner") throw new HttpError(403, "Only the owner can turn the kill switch off");
      await setSetting("kill_switch", false);
      // "Resume everything" means everything: also lift channel pauses the owner set, so sending really
      // restarts. A channel the agent or the system paused for safety stays paused and is reported back.
      const by = (settings.channel_paused_by as Row | undefined) ?? {};
      const next = { ...settings.channel_paused };
      const kept: string[] = [];
      for (const ch of ["email", "whatsapp", "instagram"] as const) {
        if (!settings.channel_paused[ch]) continue;
        if (by[ch] === "owner" || by[ch] === undefined) next[ch] = false;
        else kept.push(ch);
      }
      await setSetting("channel_paused", next);
      await logEvent("resumed", actor, { scope: "all", still_paused: kept });
      return { ok: true, scope: "all", still_paused: kept };
    }
    default:
      throw new HttpError(400, "scope must be sender, domain, channel, dm_queue or all");
  }
  await logEvent("resumed", actor, { scope: p.scope, id: p.id ?? null, channel: p.channel ?? null });
  return { ok: true, scope: p.scope };
}

// ---------------------------------------------------------------------------
// Capacity and learning stats
// ---------------------------------------------------------------------------

export async function capacity(): Promise<Row> {
  const settings = await getSettings();
  const ctx = await must<Row>(db().rpc("email_dispatch_context"));
  const senders = await must<Row[]>(db().from("sender_stats").select("id, email, domain, paused, pause_reason, domain_paused, cold_enabled, warmup_status, warmup_day, today_cap, sent_today, new_sent_today, followup_cap_today, followup_sent_today, bounces_last100, sends_last100, token_status"));
  const domains = await must<Row[]>(db().from("domains").select("id, domain, is_primary, daily_cap, paused, pause_reason, spf_ok, dkim_ok, dmarc_ok, mx_ok"));
  const byDomain = domains.map((d) => ({
    ...d,
    sent_today: senders.filter((s) => s.domain === d.domain).reduce((n, s) => n + Number(s.sent_today ?? 0), 0),
  }));
  const wa = await must<{ new: number; followup: number; reply: number; total: number }>(db().rpc("sent_today_by_kind", { p_channel: "whatsapp" }));
  const ig = await must<number>(db().rpc("sent_today", { p_channel: "instagram" }));
  return {
    email: { ...ctx, mailboxes: senders, domains: byDomain },
    whatsapp: {
      sent_today: wa.total, new_sent_today: wa.new, cap: Math.min(settings.wa_daily_cap, tierLimit(settings.whatsapp.messaging_limit)),
      followup_sent_today: wa.followup, followup_cap: settings.wa_followup_cap, replies_sent_today: wa.reply,
      tier: settings.whatsapp.messaging_limit, quality: settings.whatsapp.quality_rating, mode: settings.whatsapp.send_mode,
    },
    instagram: { sent_today: ig, cap: settings.dm_daily_cap, paused_until: settings.dm_paused_until ?? null },
    region_target: settings.region_split,
    daily_touch_target: settings.daily_touch_target,
  };
}

export async function stats(p: { group_by?: string; range?: string }): Promise<Row> {
  const range = ["today", "7d", "30d", "all"].includes(p.range ?? "") ? p.range! : "30d";
  const s = await must<Row>(db().rpc("dashboard_stats", { p_range: range }));
  switch (p.group_by) {
    case "segment": return { range, segments: s.segments };
    case "subject": return { range, subjects: s.subjects };
    case "region": return { range, regions: s.regions, target: s.region_target };
    case "channel": return { range, channels: s.channels };
    case "step": {
      const campaigns = await must<{ id: string; name: string }[]>(db().from("campaigns").select("id, name").in("status", ["running", "paused", "done"]));
      const out = [];
      for (const c of campaigns) out.push({ campaign: c.name, steps: await must<Row[]>(db().rpc("campaign_step_stats", { p_campaign_id: c.id })) });
      return { range: "all", steps: out };
    }
    default:
      return { range, cards: s.cards, funnel: s.funnel, channels: s.channels, segments: s.segments, subjects: s.subjects, regions: s.regions };
  }
}

// ---------------------------------------------------------------------------
// Stores (research list)
// ---------------------------------------------------------------------------

const STORE_FIELDS_OWNER_ONLY = ["legit_override", "do_not_contact"];
const STORE_COMPUTED = ["legit_score", "legit_status", "ready_email", "ready_whatsapp", "ready_dm", "research_status", "completed_at", "rejected_at", "pushed_to_leads", "pushed_at", "lead_id", "email_status", "email_checked_at", "website_domain", "id", "created_at", "updated_at"];

export async function listStores(p: { status?: string; legit?: string; ready?: string; region?: string; q?: string; batch_date?: string; not_pushed?: boolean; limit?: number; offset?: number }): Promise<Row[]> {
  const limit = Math.min(Math.max(p.limit ?? 50, 1), 500);
  let q = db().from("stores").select("*").order("gathered_at", { ascending: false }).range(p.offset ?? 0, (p.offset ?? 0) + limit - 1);
  if (p.status) q = q.eq("research_status", p.status);
  if (p.legit) q = q.eq("legit_status", p.legit);
  if (p.region) q = q.eq("region", p.region);
  if (p.batch_date) q = q.eq("batch_date", p.batch_date);
  if (p.not_pushed) q = q.eq("pushed_to_leads", false);
  if (p.ready === "email") q = q.eq("ready_email", true);
  if (p.ready === "whatsapp") q = q.eq("ready_whatsapp", true);
  if (p.ready === "dm") q = q.eq("ready_dm", true);
  if (p.q) {
    const term = p.q.replace(/[%,()]/g, " ").trim();
    if (term) q = q.or(`name.ilike.%${term}%,city.ilike.%${term}%,website.ilike.%${term}%,instagram_handle.ilike.%${term}%`);
  }
  return await must<Row[]>(q);
}

export async function bulkStores(rows: unknown, actor: Actor) {
  if (!Array.isArray(rows)) throw new HttpError(400, "stores must be an array");
  if (rows.length > 500) throw new HttpError(400, "At most 500 stores per call");
  return await importStores(rows as Row[], actor, actor === "owner" ? "owner" : "agent");
}

export async function patchStore(storeId: string, patch: Row, actor: Actor): Promise<Row> {
  const existing = await maybe<Row>(db().from("stores").select("*").eq("id", uuid(storeId, "store_id")).maybeSingle());
  if (!existing) throw new HttpError(404, "Store not found");
  const normalized = normalizeStore({ name: existing.name, region: existing.region, country: existing.country, ...patch }, actor === "owner" ? "owner" : "agent");
  if (typeof normalized === "string") throw new HttpError(400, normalized);
  const clean: Row = {};
  for (const [k, v] of Object.entries(normalized)) {
    if (STORE_COMPUTED.includes(k) || k === "gathered_by") continue;
    if (k in patch || (k === "phone_type" && "phone_e164" in patch) || (k === "timezone" && ("country" in patch || "city" in patch))) clean[k] = v;
  }
  if ("legit_checks" in patch && clean.legit_checks) clean.legit_checks = { ...(existing.legit_checks as Row ?? {}), ...(clean.legit_checks as Row) };
  for (const k of STORE_FIELDS_OWNER_ONLY) {
    if (!(k in patch)) continue;
    if (actor !== "owner" && !(k === "do_not_contact" && patch[k] === true)) {
      throw new HttpError(403, k === "legit_override" ? "Only the owner can approve or reject a suspicious store" : "Only the owner can clear do-not-contact");
    }
    clean[k] = patch[k];
  }
  if ("research_status" in patch && patch.research_status === "in_progress") clean.research_status = "in_progress";
  if (!Object.keys(clean).length) throw new HttpError(400, "Nothing to update");
  const row = await must<Row>(db().from("stores").update(clean).eq("id", storeId).select("*").single());
  await logEvent("store_updated", actor, { store_id: storeId, fields: Object.keys(clean) });
  return row;
}

export async function storesTodo(limit = 50): Promise<Row[]> {
  return await must<Row[]>(db().rpc("stores_todo", { p_limit: Math.min(Math.max(limit, 1), 200) }));
}

export async function researchSummary(): Promise<Row> {
  return await must<Row>(db().rpc("research_summary"));
}

export async function checkStoreDuplicates(rows: unknown): Promise<Row[]> {
  if (!Array.isArray(rows)) throw new HttpError(400, "stores must be an array");
  if (rows.length > 500) throw new HttpError(400, "At most 500 per call");
  const normalized = (rows as Row[]).map((r) => normalizeStore(r, "agent")).map((n) => (typeof n === "string" ? {} : n));
  const matches = await must<{ idx: number; store_id: string; matched_on: string }[]>(db().rpc("find_store_matches", { p: normalized }));
  return (rows as Row[]).map((_r, i) => ({
    index: i,
    duplicate: matches.some((m) => m.idx === i),
    matches: matches.filter((m) => m.idx === i).map((m) => ({ store_id: m.store_id, matched_on: m.matched_on })),
  }));
}

export async function pushStores(storeIds: unknown, campaignId: string | null, actor: Actor): Promise<Row> {
  if (!Array.isArray(storeIds) || !storeIds.length) throw new HttpError(400, "store_ids must be a non-empty array");
  if (storeIds.length > 500) throw new HttpError(400, "At most 500 stores per call");
  const settings = await getSettings();
  if (campaignId) {
    const c = await maybe<{ status: string }>(db().from("campaigns").select("status").eq("id", uuid(campaignId, "campaign_id")).maybeSingle());
    if (!c) throw new HttpError(404, "Campaign not found");
    if (actor === "agent" && c.status === "running" && !settings.agent_can_enroll_running) {
      throw new HttpError(403, "Adding leads to a running campaign needs the owner (or turn on 'Let the agent add leads to running campaigns' in Settings)");
    }
  }
  const ids = storeIds.map((x) => uuid(x, "store_id"));
  const result = await must<Row>(db().rpc("push_stores_to_leads", { p_store_ids: ids, p_campaign_id: campaignId }));
  await logEvent("stores_pushed", actor, { count: ids.length, campaign_id: campaignId, result });
  return result;
}
