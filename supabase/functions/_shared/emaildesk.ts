// Email for Duet, as closely as it knows WhatsApp: every email that went out and what became of it, what
// goes next, what bounced and why, and the owner's changes to an email before it leaves.
import { refuseLinks } from "./nolinks.ts";
import { db, maybe, must } from "./db.ts";
import { type Actor, logEvent } from "./events.ts";
import { HttpError } from "./http.ts";
import { fillSender } from "./merge.ts";
import { getSettings } from "./settings.ts";

type Row = Record<string, unknown>;
export type EmailRange = "today" | "yesterday" | "week";

function dayStart(daysAgo: number): string {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000 - daysAgo * 86_400_000).toISOString();
}
const time = (iso: unknown) => iso ? new Date(String(iso)).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
const clip = (t: unknown, n: number) => {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function emailReport(range: EmailRange = "today", withText = false): Promise<Row> {
  const from = dayStart(range === "week" ? 6 : range === "yesterday" ? 1 : 0);
  const to = range === "yesterday" ? dayStart(0) : new Date(Date.now() + 60_000).toISOString();
  const lead = "leads!inner(store_name, city, country, stage, do_not_contact, email_status, fit_score)";
  const [settings, boxes, sent, failed, inbound, queued] = await Promise.all([
    getSettings(),
    must<Row[]>(db().from("sender_stats").select("id, email, display_name, paused, pause_reason, token_status, today_cap, new_sent_today, followup_cap_today, followup_sent_today, next_send_at, last_polled_at, bounces_last100, sends_last100, min_gap_minutes, max_gap_minutes, cold_enabled")),
    must<Row[]>(db().from("messages").select(`id, lead_id, kind, step_no, to_address, from_address, subject, body, status, error, sent_at, attach_line_sheet, ${lead}`)
      .eq("channel", "email").eq("direction", "out").gte("sent_at", from).lt("sent_at", to).order("sent_at", { ascending: false }).limit(300)),
    must<Row[]>(db().from("messages").select(`id, lead_id, to_address, subject, error, created_at, ${lead}`)
      .eq("channel", "email").eq("direction", "out").eq("status", "failed").is("sent_at", null).gte("scheduled_for", from).lt("scheduled_for", to).limit(50)),
    must<Row[]>(db().from("messages").select(`id, lead_id, subject, body, summary, classification, received_at, ${lead}`)
      .eq("channel", "email").eq("direction", "in").gte("received_at", from).lt("received_at", to).order("received_at", { ascending: false }).limit(100)),
    must<Row[]>(db().from("messages").select(`id, lead_id, kind, step_no, to_address, subject, body, scheduled_for, ${lead}`)
      .eq("channel", "email").eq("direction", "out").eq("status", "queued").eq("leads.do_not_contact", false).in("leads.email_status", ["ok", "catch_all"])
      .order("scheduled_for").limit(1000)),
  ]);
  // The name is filled in when an email leaves; a waiting one is shown as the store will read it.
  const name = String(boxes.find((b) => b.cold_enabled)?.display_name || settings.owner_name || "Raghav");
  const store = (m: Row) => {
    const l = m.leads as Row;
    return { store: l.store_name, city: l.city, country: l.country };
  };
  const word = (k: unknown) => (k === "followup" ? "follow-up" : k === "reply" ? "answer" : "first email");
  const text = (b: unknown) => (withText ? String(b ?? "") : clip(b, 180));
  const fit = (m: Row) => Number((m.leads as Row).fit_score ?? 0);
  const now = new Date().toISOString();
  const ready = queued.filter((m) => String(m.scheduled_for) <= now)
    .sort((a, b) => Number(b.kind === "followup") - Number(a.kind === "followup") || fit(b) - fit(a) || String(a.scheduled_for).localeCompare(String(b.scheduled_for)));
  const held = queued.filter((m) => String(m.scheduled_for) > now);
  const bounced = sent.filter((m) => m.status === "bounced");
  const count = (k: string) => sent.filter((m) => (m.kind ?? "new") === k).length;
  const auto = inbound.filter((m) => m.classification === "auto_reply");
  const real = inbound.filter((m) => m.classification !== "auto_reply");
  const off = settings.kill_switch ? "everything is stopped (kill switch)" : settings.channel_paused.email ? "email is paused in Settings" : null;

  const lines = [`${range === "today" ? "Today" : range === "yesterday" ? "Yesterday" : "Last 7 days"}: ${plural(sent.length, "email")} sent (${count("new")} first, ${count("followup")} follow-ups, ${count("reply")} answers).`];
  lines.push(bounced.length ? `${bounced.length} bounced: ${bounced.map((m) => store(m).store).join(", ")}.` : "None bounced.");
  if (failed.length) lines.push(`${failed.length} could not be sent.`);
  lines.push(real.length ? `${plural(real.length, "email reply", "email replies")}: ${[...new Set(real.map((m) => store(m).store))].join(", ")}.` : "No email replies.");
  if (off) lines.push(`Nothing is going out: ${off}.`);
  for (const b of boxes.filter((x) => x.cold_enabled)) {
    if (b.token_status !== "ok") lines.push(`${b.email} is disconnected.`);
    else if (b.paused) lines.push(`${b.email} is paused: ${b.pause_reason ?? "no reason saved"}.`);
  }
  if (ready.length) lines.push(`${ready.length} wait to go; next: ${ready.slice(0, 3).map((m) => store(m).store).join(", ")}.`);

  return {
    range,
    mailboxes: boxes.map((b) => ({
      id: b.id, email: b.email, state: b.token_status !== "ok" ? "disconnected" : b.paused ? "paused" : "sending", pause_reason: b.paused ? b.pause_reason : null,
      first_emails: `${b.new_sent_today}/${b.today_cap} today`, follow_ups: `${b.followup_sent_today}/${b.followup_cap_today} today`,
      next_email_at: b.paused ? null : time(b.next_send_at), inbox_last_checked: time(b.last_polled_at),
      gap_minutes: `${b.min_gap_minutes}-${b.max_gap_minutes}`, bounced_recently: `${b.bounces_last100} of the last ${b.sends_last100}`,
    })),
    sent: sent.map((m) => ({
      message_id: m.id, lead_id: m.lead_id, ...store(m), to: m.to_address, type: word(m.kind), subject: m.subject, at: time(m.sent_at),
      result: m.status === "bounced" ? "bounced" : real.some((i) => i.lead_id === m.lead_id && String(i.received_at) > String(m.sent_at)) ? "replied" : "delivered to their server",
      why: m.status === "bounced" ? clip(m.error, 240) : undefined, line_sheet_attached: !!m.attach_line_sheet, text: text(m.body),
    })),
    failed: failed.map((m) => ({ message_id: m.id, ...store(m), to: m.to_address, subject: m.subject, why: clip(m.error, 240) })),
    replies: real.map((m) => ({ message_id: m.id, lead_id: m.lead_id, ...store(m), at: time(m.received_at), wants: m.summary || clip(m.body, 160), text: text(m.body), type: m.classification })),
    automatic_replies: auto.map((m) => ({ ...store(m), at: time(m.received_at), text: clip(m.body, 120) })),
    next: ready.slice(0, 20).map((m) => ({ message_id: m.id, lead_id: m.lead_id, ...store(m), to: m.to_address, type: word(m.kind), subject: fillSender(String(m.subject ?? ""), name), text: text(fillSender(String(m.body ?? ""), name)) })),
    waiting: ready.length, held: held.map((m) => ({ message_id: m.id, ...store(m), until: time(m.scheduled_for), subject: m.subject })).slice(0, 50),
    note: "Opens and clicks aren't tracked, on purpose: tracking pixels push cold emails into spam. 'Delivered to their server' means it didn't bounce.",
    summary: lines.join(" "),
  };
}

async function queuedEmail(messageId: string): Promise<Row> {
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) throw new HttpError(400, "message_id must be a UUID");
  const m = await maybe<Row>(db().from("messages").select("id, lead_id, status, subject, body, thread_key, in_reply_to").eq("id", messageId).eq("channel", "email").eq("direction", "out").maybeSingle());
  if (!m) throw new HttpError(404, "Email not found");
  if (m.status !== "queued") throw new HttpError(409, `This email can't be changed any more: it is ${m.status}`);
  return m;
}

/** The owner's new wording for an email that hasn't gone yet. */
export async function editQueuedEmail(p: { message_id: string; subject?: string; body?: string }, actor: Actor): Promise<Row> {
  const m = await queuedEmail(p.message_id);
  const patch: Row = {};
  if (p.subject?.trim()) {
    if (m.thread_key && p.subject.trim() !== m.subject) throw new HttpError(409, "This follow-up goes in the first email's thread, so its subject has to stay. Change the text only.");
    patch.subject = p.subject.trim().replace(/[\r\n]+/g, " ").slice(0, 200);
  }
  if (p.body?.trim()) patch.body = p.body.trim().slice(0, 10_000);
  if (!Object.keys(patch).length) throw new HttpError(400, "Give a new subject or body");
  refuseLinks(patch.subject as string, patch.body as string);
  const left = `${patch.subject ?? ""} ${patch.body ?? ""}`.match(/\{(?!sender_name\}|sender_first_name\})[a-z_]+\}/i);
  if (left) throw new HttpError(400, `${left[0]} would be sent as written. Put the real word there.`);
  const row = await maybe<Row>(db().from("messages").update(patch).eq("id", m.id as string).eq("status", "queued").select("id, lead_id, subject, body").maybeSingle());
  if (!row) throw new HttpError(409, "It has just been sent, so it can't be changed");
  await logEvent("queued_email_edited", actor, { message_id: m.id, fields: Object.keys(patch) }, m.lead_id as string);
  return row;
}

/** Hold an email back for some days (0 = ready to go again). It keeps its place among the ready ones afterwards. */
export async function holdQueuedEmail(p: { message_id: string; days: number }, actor: Actor): Promise<Row> {
  if (!(p.days >= 0 && p.days <= 60)) throw new HttpError(400, "days must be between 0 and 60");
  const m = await queuedEmail(p.message_id);
  const at = new Date(Date.now() + p.days * 86_400_000).toISOString();
  const row = await maybe<Row>(db().from("messages").update({ scheduled_for: at }).eq("id", m.id as string).eq("status", "queued").select("id, scheduled_for").maybeSingle());
  if (!row) throw new HttpError(409, "It has just been sent, so it can't be held");
  await logEvent("queued_email_held", actor, { message_id: m.id, days: p.days }, m.lead_id as string);
  return { message_id: row.id, goes_from: time(row.scheduled_for) };
}
