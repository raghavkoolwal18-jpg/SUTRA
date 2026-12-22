// The command view: what needs attention, who gets a message next, and how the coming days look at today's
// limits. watchdog() runs every five minutes and tells the owner once a day about anything that has
// stopped, so a paused mailbox or an unworked WhatsApp queue can't sit unnoticed.
import { queueItems } from "./agentcore.ts";
import { db, must } from "./db.ts";
import { addDays, simulate, weekday } from "./forecast.ts";
import { notify } from "./notify.ts";
import { duetLastSeen } from "./operator.ts";
import { getSettings, setSetting, type Settings } from "./settings.ts";
import { tierLimit } from "./whatsapp.ts";

type Row = Record<string, unknown>;
export interface PlanAlert { key: string; level: "bad" | "warn" | "info"; title: string; body: string; url: string }

interface SenderRow {
  id: string; email: string; paused: boolean; pause_reason: string | null; paused_at: string | null; domain_paused: boolean;
  cold_enabled: boolean; token_status: string; next_send_at: string | null; last_polled_at: string | null;
  base_cap: number; max_cap: number; ramp_step: number; ramp_every_days: number; ramp_start_date: string | null;
  today_cap: number; new_sent_today: number; followup_sent_today: number; followup_cap_today: number; followup_cap: number | null;
  bounces_last100: number; sends_last100: number; min_gap_minutes: number; max_gap_minutes: number;
}
interface Live { to_answer: number; reply_drafts: number; nudge_drafts: number; replies_today: number; wa_new: number; wa_followup: number; wa_reply: number }

const SENDER_COLS = "id, email, paused, pause_reason, paused_at, domain_paused, cold_enabled, token_status, next_send_at, last_polled_at, base_cap, max_cap, ramp_step, ramp_every_days, ramp_start_date, today_cap, new_sent_today, followup_sent_today, followup_cap_today, followup_cap, bounces_last100, sends_last100, min_gap_minutes, max_gap_minutes";
const s1 = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Hour of the day in India, with minutes as a fraction. */
function istHour(now = Date.now()): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}
function istDate(now = Date.now()): string {
  return new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/** Hours a day in which some store is in its business hours: India's day, then Europe's and America's. */
const SENDING_HOURS = 16;
/** The most emails one mailbox's gap between sends leaves room for in a day, whatever its limits say. */
export function mostPerDay(s: Pick<SenderRow, "min_gap_minutes" | "max_gap_minutes">): number {
  return Math.floor((SENDING_HOURS * 60) / Math.max(1, (s.min_gap_minutes + s.max_gap_minutes) / 2));
}

/** A mailbox's new-email cap on a later day (the same ramp as sender_cap in the database). */
export function capOn(s: Pick<SenderRow, "base_cap" | "max_cap" | "ramp_step" | "ramp_every_days" | "ramp_start_date">, date: string): number {
  if (!s.ramp_start_date) return s.base_cap;
  const days = Math.max(0, Math.round((Date.parse(date) - Date.parse(s.ramp_start_date)) / 86_400_000));
  return Math.min(s.max_cap, s.base_cap + s.ramp_step * Math.floor(days / Math.max(1, s.ramp_every_days)));
}

export function buildAlerts(p: { settings: Settings; senders: SenderRow[]; live: Live; waWaiting: number; duetSeen: string | null; now?: number }): PlanAlert[] {
  const { settings, senders, live } = p;
  const now = p.now ?? Date.now();
  const hour = istHour(now);
  const out: PlanAlert[] = [];
  if (settings.kill_switch) out.push({ key: "kill_switch", level: "bad", title: "Everything is stopped", body: "The kill switch is on: nothing is sent on any channel.", url: "/settings" });
  for (const ch of ["email", "whatsapp"] as const) {
    if (settings.channel_paused[ch]) out.push({ key: `channel_${ch}`, level: "bad", title: `${ch === "email" ? "Email" : "WhatsApp"} is paused`, body: "Nothing goes out on it until you resume it in Settings.", url: "/settings" });
  }
  for (const s of senders.filter((x) => x.cold_enabled)) {
    if (s.token_status !== "ok") out.push({ key: `token_${s.id}`, level: "bad", title: "Mailbox disconnected", body: `${s.email} needs to be reconnected in Settings. No email is sent or received until then.`, url: "/settings#senders" });
    else if (s.paused || s.domain_paused) out.push({ key: `paused_${s.id}`, level: "bad", title: "Email has stopped", body: `${s.email} is paused${s.pause_reason ? `: ${s.pause_reason.slice(0, 180)}` : ""}. Check the reason, then resume it in Settings.`, url: "/settings#senders" });
    else if (s.bounces_last100 === 2) out.push({ key: `bounces_${s.id}`, level: "warn", title: "One more bounce will pause email", body: `${s.email}: 2 of its last ${s.sends_last100} emails bounced. It pauses itself at 3, to protect its reputation.`, url: "/settings#senders" });
    if (s.token_status === "ok" && s.last_polled_at && now - Date.parse(s.last_polled_at) > 20 * 60_000) {
      out.push({ key: `inbox_${s.id}`, level: "bad", title: "Email replies aren't being picked up", body: `The inbox of ${s.email} hasn't been checked since ${new Date(s.last_polled_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })}.`, url: "/settings#senders" });
    }
  }
  const answer = Math.max(live.to_answer, live.reply_drafts);
  if (answer) out.push({ key: "replies", level: "warn", title: `${s1(answer, "store is", "stores are")} waiting for your answer`, body: "Open Replies, check the drafted answer and send it.", url: "/replies" });
  if (live.nudge_drafts) out.push({ key: "nudges", level: "info", title: `${s1(live.nudge_drafts, "nudge")} ready for your yes`, body: "Stores that got our answer and went quiet.", url: "/followups" });
  const waSent = live.wa_new + live.wa_followup;
  if (settings.whatsapp.send_mode === "manual" && !settings.channel_paused.whatsapp && !settings.kill_switch && p.waWaiting > 0 && hour >= 12 && hour < 19) {
    if (!waSent) out.push({ key: "wa_not_started", level: "warn", title: "WhatsApp hasn't started today", body: `${s1(p.waWaiting, "message is", "messages are")} ready. Ask Duet to work the WhatsApp queue.`, url: "/queues" });
    else if (!p.duetSeen || now - Date.parse(p.duetSeen) > 2 * 3600_000) out.push({ key: "wa_stalled", level: "warn", title: "WhatsApp has stopped for now", body: `${waSent} sent, ${p.waWaiting} still to go today, and Duet has been quiet for over 2 hours.`, url: "/queues" });
  }
  if (!settings.wholesale_link?.trim()) out.push({ key: "line_sheet", level: "warn", title: "No line-sheet link", body: "Answers can't carry the PDF until the link is saved in Settings.", url: "/settings" });
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}

async function base() {
  const [settings, senders, live, wa, duetSeen] = await Promise.all([
    getSettings(),
    must<SenderRow[]>(db().from("sender_stats").select(SENDER_COLS)),
    must<Live>(db().rpc("live_counts")),
    queueItems("whatsapp", 200),
    duetLastSeen(),
  ]);
  return { settings, senders, live, wa, alerts: buildAlerts({ settings, senders, live, waWaiting: wa.items.length, duetSeen }) };
}

export async function planOverview(): Promise<Row> {
  const { settings, senders, live, wa, alerts } = await base();
  const [backlog, emails, lastWa, steps] = await Promise.all([
    must<{ today: string; queued: { channel: string; kind: string; n: number }[]; due: { day: string; channel: string; kind: string; n: number }[] }>(db().rpc("plan_backlog", { p_days: 14 })),
    must<Row[]>(db().from("messages")
      .select("id, lead_id, kind, step_no, campaign_id, scheduled_for, leads!inner(store_name, city, country, do_not_contact, email_status, fit_score)")
      .eq("channel", "email").eq("direction", "out").eq("status", "queued").lte("scheduled_for", new Date().toISOString())
      .eq("leads.do_not_contact", false).in("leads.email_status", ["ok", "catch_all"]).order("scheduled_for").limit(1000)),
    must<Row[]>(db().from("messages").select("sent_at").eq("channel", "whatsapp").eq("direction", "out").not("sent_at", "is", null).order("sent_at", { ascending: false }).limit(1)),
    must<{ campaign_id: string; step_no: number; channel: string; day_offset: number }[]>(db().from("sequence_steps").select("campaign_id, step_no, channel, day_offset, campaigns!inner(status)").eq("campaigns.status", "running").order("step_no")),
  ]);

  const mine = senders.filter((s) => s.cold_enabled);
  const sending = mine.filter((s) => !s.paused && !s.domain_paused && s.token_status === "ok");
  const emailOff = settings.kill_switch || settings.channel_paused.email || !sending.length;
  const waOff = settings.kill_switch || settings.channel_paused.whatsapp;
  const sum = (rows: SenderRow[], k: "today_cap" | "new_sent_today" | "followup_cap_today" | "followup_sent_today") => rows.reduce((n, s) => n + Number(s[k] ?? 0), 0);
  const waNewCap = Math.min(settings.wa_daily_cap, tierLimit(settings.whatsapp.messaging_limit));

  const offsets = (email: boolean) => {
    const days = steps.filter((s) => (s.channel === "email") === email).map((s) => s.day_offset);
    return [...new Set(days.slice(1).map((d) => d - days[0]).filter((d) => d > 0))];
  };
  // WhatsApp's limit goes up every Monday (settings.cap_ramp), the mailboxes' by their own ramp.
  const waCapOn = (date: string) => {
    const ramp = settings.cap_ramp;
    let cap = waNewCap;
    if (!ramp?.enabled) return cap;
    for (let d = addDays(backlog.today, 1); d <= date && cap < ramp.max_whatsapp; d = addDays(d, 1)) if (weekday(d) === 1) cap = Math.min(ramp.max_whatsapp, cap + ramp.step);
    return cap;
  };
  // The shorter gap the owner has booked for the warming mailboxes counts from its day.
  const booked = settings.warmup_gap_next;
  const gapOn = (s: SenderRow, date: string) =>
    booked.from && date >= booked.from && s.min_gap_minutes > booked.min && settings.warmup_gap_senders.some((t) => t.sender_id === s.id)
      ? { min_gap_minutes: booked.min, max_gap_minutes: booked.max }
      : s;
  const forecast = simulate({
    today: backlog.today, days: 14, queued: backlog.queued, due: backlog.due,
    followupDays: { email: offsets(true), whatsapp: offsets(false) },
    total: (ch, date, i) => ch === "whatsapp" ? Infinity
      : sending.reduce((n, s) => n + Math.max(0, mostPerDay(gapOn(s, date)) - (i === 0 ? s.new_sent_today + s.followup_sent_today : 0)), 0),
    cap: (ch, kind, date, i) => {
      if (ch === "whatsapp") {
        if (waOff) return 0;
        if (kind === "followup") return settings.wa_followup_cap - (i === 0 ? live.wa_followup : 0);
        return waCapOn(date) - (i === 0 ? live.wa_new : 0);
      }
      if (emailOff || weekday(date) === 0) return 0; // stores are emailed Monday to Saturday
      return sending.reduce((n, s) => {
        const cap = kind === "new" || s.followup_cap === null ? capOn(s, date) : s.followup_cap;
        return n + Math.max(0, cap - (i === 0 ? (kind === "new" ? s.new_sent_today : s.followup_sent_today) : 0));
      }, 0);
    },
  });

  const dayOf = (c: unknown, n: unknown) => steps.find((s) => s.campaign_id === c && s.step_no === n)?.day_offset;
  const what = (kind: unknown, c: unknown, n: unknown) => {
    if (kind === "reply") return "Your answer";
    if (kind !== "followup") return "First message";
    const d = dayOf(c, n);
    return d ? `Follow-up (day ${d})` : "Follow-up";
  };
  const fit = (m: Row) => Number((m.leads as Row).fit_score ?? 0);
  const email = emails.sort((a, b) => Number(b.kind === "followup") - Number(a.kind === "followup") || fit(b) - fit(a) || String(a.scheduled_for).localeCompare(String(b.scheduled_for)));
  const count = (ch: string, k: string) => backlog.queued.find((q) => q.channel === ch && q.kind === k)?.n ?? 0;
  // One mailbox sends next; a mailbox whose day is used up doesn't count.
  const nextAt = sending.filter((s) => s.new_sent_today < s.today_cap || s.followup_sent_today < s.followup_cap_today).map((s) => s.next_send_at).filter(Boolean).sort()[0] ?? null;
  const pausedBox = mine.find((s) => s.paused || s.domain_paused);

  const e = { new_cap: sum(mine, "today_cap"), new_sent: sum(mine, "new_sent_today"), followup_cap: sum(mine, "followup_cap_today"), followup_sent: sum(mine, "followup_sent_today") };
  const lines = [
    ...alerts.filter((a) => a.level !== "info").map((a) => `${a.title}.`),
    `Email today: ${e.new_sent}/${e.new_cap} new, ${e.followup_sent}/${e.followup_cap} follow-ups${emailOff ? " (stopped)" : ""}; ${count("email", "new")} stores wait for their first email.`,
    `WhatsApp today: ${live.wa_new}/${waNewCap} new, ${live.wa_followup}/${settings.wa_followup_cap} follow-ups; ${count("whatsapp", "new")} stores wait for their first WhatsApp.`,
    `Replies today: ${live.replies_today}.`,
  ];
  return {
    generated_at: new Date().toISOString(),
    alerts,
    live,
    email: {
      paused: emailOff, pause_reason: pausedBox?.pause_reason ?? null, ...e,
      next_send_at: emailOff ? null : nextAt,
      backlog_new: count("email", "new"), backlog_followup: count("email", "followup"),
      next: email.slice(0, 40).map((m) => {
        const l = m.leads as Row;
        return { message_id: m.id, lead_id: m.lead_id, store: l.store_name, city: l.city, country: l.country, kind: m.kind ?? "new", what: what(m.kind, m.campaign_id, m.step_no) };
      }),
    },
    whatsapp: {
      paused: waOff, new_cap: waNewCap, new_sent: live.wa_new, followup_cap: settings.wa_followup_cap, followup_sent: live.wa_followup, replies_sent: live.wa_reply,
      last_sent_at: lastWa[0]?.sent_at ?? null,
      backlog_new: count("whatsapp", "new"), backlog_followup: count("whatsapp", "followup"),
      next: wa.items.map((m) => ({ message_id: m.message_id, lead_id: m.lead_id, store: m.store, city: m.city, country: m.country, kind: m.kind, what: what(m.kind, m.campaign_id, m.step_no) })),
    },
    forecast: forecast.days,
    clear_by: forecast.clear_by,
    summary: lines.join(" "),
  };
}

/** One phone alert per problem per day, between 9:00 and 20:00 in India. Replies have their own reminder. */
export async function watchdog(now = Date.now()): Promise<{ told: string[] }> {
  const hour = istHour(now);
  if (hour < 9 || hour >= 20) return { told: [] };
  const { settings, senders, alerts } = await base();
  const today = istDate(now);
  const state = (settings.watchdog_state ?? {}) as Record<string, string>;
  const fresh = alerts.filter((a) => {
    if (a.level === "info" || a.key === "replies" || a.key === "kill_switch" || state[a.key] === today) return false;
    // A pause sends its own alert when it happens; this one is for a mailbox still stopped an hour later.
    const box = senders.find((s) => a.key === `paused_${s.id}`);
    return !(box?.paused_at && now - Date.parse(box.paused_at) < 3600_000);
  });
  if (!fresh.length) return { told: [] };
  // Written first: if the alert fails half-way, one missed alert beats one every five minutes.
  await setSetting("watchdog_state", Object.fromEntries([...Object.entries(state).filter(([, d]) => d === today), ...fresh.map((a) => [a.key, today])]));
  for (const a of fresh) await notify({ type: "auto_pause", title: a.title, body: a.body, url: a.url, tag: `watch-${a.key}` });
  return { told: fresh.map((a) => a.key) };
}
