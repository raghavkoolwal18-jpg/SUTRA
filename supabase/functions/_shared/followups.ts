// The two daily views Raghav asked for, shared by the app, Duet and Claude Code:
//   repliesOverview:   who replied (today / yesterday / this week), what each store wants, the answer drafted
//                      for each, and a summary at the end. Nothing is sent until the owner says yes.
//   followupsOverview: today's numbers (new vs follow-ups, email and WhatsApp), the follow-ups going out today,
//                      the ones coming up, and every store that replied: who we're waiting on and when it gets
//                      a nudge.
// createNudges (hourly) drafts the nudge for a store that replied, got our answer and then went quiet.
import { db, maybe, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { notify } from "./notify.ts";
import { getSettings } from "./settings.ts";
import { tierLimit } from "./whatsapp.ts";

type Row = Record<string, unknown>;

const CLASS_WORD: Record<string, string> = {
  interested: "interested", question: "asked a question", not_now: "not now", wrong_person: "wrong person",
  unsubscribe: "said no / stop", other: "other",
};
const CHANNEL_WORD: Record<string, string> = { email: "email", whatsapp: "WhatsApp", instagram: "Instagram" };

/** Midnight in India, `daysAgo` days back, as an ISO time. */
function istDayStart(daysAgo = 0): string {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600_000 - daysAgo * 86_400_000).toISOString();
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function clip(t: unknown, n: number): string {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// ---------------------------------------------------------------------------
// Replies
// ---------------------------------------------------------------------------

export type ReplyRange = "today" | "yesterday" | "week";

export async function repliesOverview(range: ReplyRange = "today"): Promise<Row> {
  const from = range === "week" ? istDayStart(6) : range === "yesterday" ? istDayStart(1) : istDayStart(0);
  const to = range === "yesterday" ? istDayStart(0) : new Date(Date.now() + 60_000).toISOString();
  const inbound = await must<Row[]>(
    db().from("messages")
      .select("id, lead_id, thread_id, channel, subject, body, summary, classification, received_at, leads!inner(store_name, contact_name, city, country, stage, email, phone_e164, do_not_contact)")
      .eq("direction", "in").eq("status", "received").gte("received_at", from).lt("received_at", to)
      .order("received_at", { ascending: false }).limit(300),
  );
  const real = inbound.filter((m) => m.classification !== "auto_reply");
  const leadIds = [...new Set(real.map((m) => m.lead_id as string))];

  // What we sent each store after its latest reply, and the drafts waiting for the owner.
  const outs = leadIds.length
    ? await must<Row[]>(db().from("messages").select("lead_id, channel, sent_at, status, kind, actor, body")
      .in("lead_id", leadIds).eq("direction", "out").gte("created_at", from).in("kind", ["reply"]))
    : [];
  const drafts = leadIds.length
    ? await must<Row[]>(db().from("drafts").select("id, lead_id, thread_id, channel, subject, body, created_by, status, kind, sent_message_id, created_at, error, attach_line_sheet")
      .in("lead_id", leadIds).in("status", ["waiting", "approved", "failed"]).order("created_at", { ascending: false }))
    : [];

  const stores: Row[] = [];
  for (const leadId of leadIds) {
    const msgs = real.filter((m) => m.lead_id === leadId); // newest first
    const latest = msgs[0];
    const lead = latest.leads as Row;
    const latestAt = Date.parse(String(latest.received_at));
    const answered = outs.find((o) => o.lead_id === leadId && ["sent", "delivered", "read"].includes(String(o.status)) &&
      Date.parse(String(o.sent_at)) >= latestAt);
    const draft = drafts.find((d) => d.lead_id === leadId) ?? null;
    const classification = (latest.classification as string | null) ?? null;
    let state: string;
    if (classification === "unsubscribe" || lead.do_not_contact) state = "no_reply_needed";
    else if (answered) state = "answered";
    else if (draft?.status === "approved") state = "approved_waiting_to_send";
    else if (draft) state = "draft_waiting";
    else state = "needs_draft";
    stores.push({
      lead_id: leadId,
      thread_id: latest.thread_id,
      store: lead.store_name,
      contact_name: lead.contact_name,
      city: lead.city,
      country: lead.country,
      stage: lead.stage,
      phone: lead.phone_e164,
      channel: latest.channel,
      received_at: latest.received_at,
      classification,
      // What the store wants: the AI's one-line summary, or the start of what they wrote.
      wants: (latest.summary as string | null)?.trim() || clip(latest.body, 160),
      messages: msgs.slice().reverse().map((m) => ({ id: m.id, channel: m.channel, at: m.received_at, subject: m.subject, body: clip(m.body, 1500) })),
      state,
      answered_at: answered?.sent_at ?? null,
      draft: draft
        ? { id: draft.id, channel: draft.channel, subject: draft.subject, body: draft.body, by: draft.created_by, kind: draft.kind, status: draft.status, error: draft.error, message_id: draft.sent_message_id, attach_line_sheet: draft.attach_line_sheet }
        : null,
    });
  }

  const count = (k: string) => stores.filter((s) => s.state === k).length;
  const byClass: Record<string, number> = {};
  const byChannel: Record<string, number> = {};
  for (const s of stores) {
    const c = String(s.classification ?? "other");
    byClass[c] = (byClass[c] ?? 0) + 1;
    byChannel[String(s.channel)] = (byChannel[String(s.channel)] ?? 0) + 1;
  }
  const totals = {
    stores: stores.length,
    messages: real.length,
    auto_replies: inbound.length - real.length,
    by_classification: byClass,
    by_channel: byChannel,
    answered: count("answered"),
    drafts_waiting: count("draft_waiting"),
    approved_waiting_to_send: count("approved_waiting_to_send"),
    needs_draft: count("needs_draft"),
    no_reply_needed: count("no_reply_needed"),
  };

  const when = range === "today" ? "Today" : range === "yesterday" ? "Yesterday" : "This week";
  let text: string;
  if (!stores.length) {
    text = `${when}: no store has replied yet.${totals.auto_replies ? ` (${plural(totals.auto_replies, "auto-reply", "auto-replies")} ignored.)` : ""}`;
  } else {
    const ch = Object.entries(byChannel).map(([k, v]) => `${v} ${CHANNEL_WORD[k] ?? k}`).join(", ");
    const cl = Object.entries(byClass).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${CLASS_WORD[k] ?? k}`).join(", ");
    const parts = [`${when}: ${plural(stores.length, "store")} replied (${ch}): ${cl}.`];
    if (totals.drafts_waiting) parts.push(`${plural(totals.drafts_waiting, "answer is", "answers are")} drafted and waiting for your yes.`);
    if (totals.needs_draft) parts.push(`${plural(totals.needs_draft, "reply has", "replies have")} no draft yet.`);
    if (totals.approved_waiting_to_send) parts.push(`${plural(totals.approved_waiting_to_send, "approved WhatsApp answer is", "approved WhatsApp answers are")} waiting to be sent from WhatsApp.`);
    if (totals.answered) parts.push(`${totals.answered} already answered.`);
    if (totals.no_reply_needed) parts.push(`${totals.no_reply_needed} need no answer (said no / stop).`);
    const hot = stores.filter((s) => s.classification === "interested").map((s) => s.store);
    if (hot.length) parts.push(`Interested: ${hot.join(", ")}.`);
    text = parts.join(" ");
  }
  return { range, from, stores, totals, summary: text };
}

// ---------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------

export async function followupsOverview(): Promise<Row> {
  const settings = await getSettings();
  const endToday = istDayStart(-1);
  const in7 = istDayStart(-8);

  const [senders, waKinds, queued, upcoming, convos, steps] = await Promise.all([
    must<Row[]>(db().from("sender_stats").select("id, email, paused, pause_reason, cold_enabled, token_status, today_cap, new_sent_today, followup_cap_today, followup_sent_today, followup_cap, warmup_day")),
    must<{ new: number; followup: number; reply: number }>(db().rpc("sent_today_by_kind", { p_channel: "whatsapp" })),
    must<Row[]>(db().from("messages")
      .select("id, lead_id, channel, step_no, kind, status, scheduled_for, is_manual, subject, body, leads!inner(store_name, city, country, do_not_contact)")
      .eq("direction", "out").eq("status", "queued").eq("kind", "followup").lt("scheduled_for", endToday)
      .eq("leads.do_not_contact", false).order("scheduled_for").limit(500)),
    must<Row[]>(db().from("enrollments")
      .select("id, lead_id, campaign_id, email_step, email_due_at, chat_step, chat_due_at, leads!inner(store_name, city, country, do_not_contact, email, phone_e164)")
      .eq("status", "active").or(`and(email_due_at.gte.${endToday},email_due_at.lt.${in7}),and(chat_due_at.gte.${endToday},chat_due_at.lt.${in7})`)
      .limit(1000)),
    must<Row[]>(db().rpc("reply_conversations", { p_days: 60 })),
    must<Row[]>(db().from("sequence_steps").select("campaign_id, step_no, channel, day_offset")),
  ]);
  const step = (c: unknown, n: unknown) => steps.find((s) => s.campaign_id === c && s.step_no === n);
  const firstOnTrack = (c: unknown, n: unknown) => {
    const s = step(c, n);
    if (!s) return true;
    const lane = s.channel === "email" ? "email" : "chat";
    const first = steps.filter((x) => x.campaign_id === c && (x.channel === "email" ? "email" : "chat") === lane)
      .sort((a, b) => Number(a.step_no) - Number(b.step_no))[0];
    return first?.step_no === n;
  };

  const live = senders.filter((s) => s.cold_enabled && s.token_status === "ok");
  const sum = (k: string, rows = live) => rows.reduce((n, s) => n + Number(s[k] ?? 0), 0);
  const emailFuDue = queued.filter((m) => m.channel === "email").length;
  const waFuDue = queued.filter((m) => m.channel === "whatsapp").length;
  const waNewCap = Math.min(settings.wa_daily_cap, tierLimit(settings.whatsapp.messaging_limit));
  const paused = live.filter((s) => s.paused).map((s) => ({ email: s.email, reason: s.pause_reason }));

  const today = {
    email: {
      new_cap: sum("today_cap"), new_sent: sum("new_sent_today"),
      followup_cap: sum("followup_cap_today"), followup_sent: sum("followup_sent_today"),
      followups_due: emailFuDue,
      mailboxes: senders.map((s) => ({
        id: s.id, email: s.email, paused: s.paused, pause_reason: s.pause_reason, warmup_day: s.warmup_day,
        new_cap: s.today_cap, new_sent: s.new_sent_today, followup_cap: s.followup_cap_today, followup_sent: s.followup_sent_today,
        followup_cap_custom: s.followup_cap,
      })),
      paused_mailboxes: paused,
    },
    whatsapp: {
      new_cap: waNewCap, new_sent: waKinds.new, followup_cap: settings.wa_followup_cap, followup_sent: waKinds.followup,
      replies_sent: waKinds.reply, followups_due: waFuDue, mode: settings.whatsapp.send_mode,
    },
  };

  const label = (channel: unknown, c: unknown, n: unknown) => {
    const s = step(c, n);
    const ch = channel === "email" ? "Email" : channel === "whatsapp" ? "WhatsApp" : String(channel ?? "");
    return s ? `${ch} follow-up (day ${s.day_offset})` : `${ch} follow-up`;
  };
  const dueToday = queued.map((m) => {
    const lead = m.leads as Row;
    return {
      message_id: m.id, lead_id: m.lead_id, store: lead.store_name, city: lead.city, country: lead.country,
      channel: m.channel, step_no: m.step_no, what: label(m.channel, null, null), scheduled_for: m.scheduled_for,
      how: m.channel === "email" ? "sends by itself from the mailbox" : m.is_manual ? "in the WhatsApp queue for Duet" : "sends by itself",
      preview: clip(m.body, 160),
    };
  });
  // Name the step (day N) for the queued ones too.
  const msgCampaign = new Map<string, string>();
  if (queued.length) {
    const rows = await must<Row[]>(db().from("messages").select("id, campaign_id").in("id", queued.map((m) => m.id as string)));
    rows.forEach((r) => msgCampaign.set(String(r.id), String(r.campaign_id)));
  }
  dueToday.forEach((d) => { d.what = label(d.channel, msgCampaign.get(String(d.message_id)), d.step_no); });

  // A store that never had its first message on a channel gets that one in the follow-up's slot (see
  // sequence.ts), so it isn't a follow-up and isn't listed as one.
  const reached = new Set<string>();
  const upcomingLeads = [...new Set(upcoming.map((e) => e.lead_id as string))];
  for (let i = 0; i < upcomingLeads.length; i += 100) {
    const rows = await must<{ lead_id: string; channel: string }[]>(
      db().from("messages").select("lead_id, channel").eq("direction", "out").in("lead_id", upcomingLeads.slice(i, i + 100))
        .not("status", "in", "(cancelled,failed,bounced)"),
    );
    rows.forEach((r) => reached.add(`${r.lead_id}:${r.channel}`));
  }

  const next: Row[] = [];
  for (const e of upcoming) {
    const lead = e.leads as Row;
    if (lead.do_not_contact) continue;
    for (const [lane, stepNo, due] of [["email", e.email_step, e.email_due_at], ["chat", e.chat_step, e.chat_due_at]] as const) {
      if (!stepNo || !due || String(due) < endToday || String(due) >= in7) continue;
      if (firstOnTrack(e.campaign_id, stepNo)) continue; // a first message, not a follow-up
      const s = step(e.campaign_id, stepNo);
      const channel = lane === "email" ? "email" : (s?.channel === "instagram" ? "instagram" : "whatsapp");
      if (channel === "email" && !lead.email) continue;
      if (channel === "whatsapp" && !lead.phone_e164) continue;
      if (!reached.has(`${e.lead_id}:${channel}`)) continue;
      next.push({ lead_id: e.lead_id, store: lead.store_name, city: lead.city, country: lead.country, channel, step_no: stepNo, what: label(channel, e.campaign_id, stepNo), due_at: due });
    }
  }
  next.sort((a, b) => String(a.due_at).localeCompare(String(b.due_at)));
  const nextByDay: Record<string, number> = {};
  for (const n of next) {
    const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(String(n.due_at)));
    nextByDay[d] = (nextByDay[d] ?? 0) + 1;
  }

  // Stores that replied: the nudge drafts waiting go with them.
  const leadIds = convos.map((c) => c.lead_id as string);
  const drafts = leadIds.length
    ? await must<Row[]>(db().from("drafts").select("id, lead_id, channel, subject, body, kind, status, created_by, created_at, sent_message_id")
      .in("lead_id", leadIds).in("status", ["waiting", "approved"]).order("created_at", { ascending: false }))
    : [];
  const replied: Row[] = convos.map((c) => {
    const d = drafts.find((x) => x.lead_id === c.lead_id);
    return {
      ...c,
      draft: d ? { id: d.id, channel: d.channel, subject: d.subject, body: d.body, kind: d.kind, status: d.status, by: d.created_by, message_id: d.sent_message_id } : null,
    };
  });
  const waitingOnUs = replied.filter((r) => r.waiting_on === "us").length;
  const nudgesWaiting = replied.filter((r) => (r.draft as Row | null)?.kind === "nudge" && (r.draft as Row).status === "waiting").length;
  const closed = replied.filter((r) => r.waiting_on === "closed").length;
  const nudgesDue = replied.filter((r) => r.nudge_due_at && Date.parse(String(r.nudge_due_at)) <= Date.now() && !r.draft).length;

  const e = today.email;
  const w = today.whatsapp;
  const lines = [
    `Email today: ${e.new_sent}/${e.new_cap} new + ${e.followup_sent}/${e.followup_cap} follow-ups sent${e.followups_due ? `, ${e.followups_due} follow-up${e.followups_due === 1 ? "" : "s"} waiting to go` : ""}.`,
    `WhatsApp today: ${w.new_sent}/${w.new_cap} new + ${w.followup_sent}/${w.followup_cap} follow-ups${w.followups_due ? `, ${w.followups_due} follow-up${w.followups_due === 1 ? "" : "s"} in the queue` : ""}.`,
    `Next 7 days: ${plural(next.length, "follow-up")} scheduled.`,
    `Stores that replied: ${replied.length} (${waitingOnUs} waiting on us; ${nudgesWaiting} nudge${nudgesWaiting === 1 ? "" : "s"} drafted for your yes${nudgesDue ? `; ${nudgesDue} due a nudge` : ""}${closed ? `; ${closed} said no` : ""}).`,
  ];
  if (paused.length) lines.unshift(`Paused mailbox: ${paused.map((p) => `${p.email}${p.reason ? ` (${p.reason})` : ""}`).join("; ")}. Nothing goes from it until you resume it.`);

  return {
    today,
    due_today: dueToday,
    next_7_days: next.slice(0, 300),
    next_7_days_by_day: nextByDay,
    replied_stores: replied,
    settings: { nudge_after_days: settings.nudge_after_days, nudge_max: settings.nudge_max, wa_followup_cap: settings.wa_followup_cap },
    summary: lines.join(" "),
  };
}

// ---------------------------------------------------------------------------
// Nudges for stores that went quiet after our answer
// ---------------------------------------------------------------------------

function firstName(contact: unknown): string | null {
  const s = String(contact ?? "").trim().split(/\s+/)[0] ?? "";
  if (!s || s.length < 2 || /store|team|jewel|shop|owner|manager|info|sales/i.test(s)) return null;
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

export function nudgeText(p: { channel: "email" | "whatsapp"; contact_name?: unknown; stage?: unknown; nudges_sent: number; wholesale_link?: string }): string {
  const name = firstName(p.contact_name);
  const sheet = p.stage === "line_sheet_sent";
  const hi = name ? `Hi ${name}` : "Hi";
  if (p.channel === "whatsapp") {
    if (p.nudges_sent >= 1) {
      return `${hi}, just one last check-in from SUTRA. If any designs caught your eye, I'm happy to share more photos, prices or a small trial order to start. No pressure at all!`;
    }
    return sheet
      ? `${hi}! Just checking in from SUTRA. Did you get a chance to look at the line sheet? Happy to answer anything on designs, quantities or shipping, or send more photos of any piece.`
      : `${hi}! Just checking in from SUTRA on my last message. Happy to answer any questions or send photos of designs that would suit your store.`;
  }
  if (p.nudges_sent >= 1) {
    return `${hi},\n\nOne last check-in from my side. If any SUTRA designs caught your eye, I'm happy to share more photos and prices, or set up a small trial order so you can see the quality first-hand.\n\nEither way, thank you for your time.`;
  }
  return sheet
    ? `${hi},\n\nJust following up on my last email. Did you get a chance to look through the SUTRA line sheet${p.wholesale_link ? ` (${p.wholesale_link})` : ""}?\n\nI'm happy to answer any questions on designs, minimum quantities or shipping, or send more photos of any piece you like.`
    : `${hi},\n\nJust following up on my last email. I'm happy to answer any questions, or share photos and wholesale prices of designs that would suit your store.\n\nLooking forward to hearing from you.`;
}

/** Hourly: draft a nudge for each store that's due one. The owner approves each before anything is sent. */
export async function createNudges(limit = 30): Promise<{ drafted: number }> {
  const settings = await getSettings();
  if (settings.kill_switch) return { drafted: 0 };
  const due = await must<{ lead_id: string; channel: "email" | "whatsapp"; thread_id: string | null; nudges_sent: number; stage: string }[]>(
    db().rpc("due_nudges", { p_limit: limit }),
  );
  let drafted = 0;
  const names: string[] = [];
  for (const d of due) {
    const lead = await maybe<{ store_name: string; contact_name: string | null; email: string | null; phone_e164: string | null; do_not_contact: boolean }>(
      db().from("leads").select("store_name, contact_name, email, phone_e164, do_not_contact").eq("id", d.lead_id).maybeSingle(),
    );
    if (!lead || lead.do_not_contact) continue;
    if (d.channel === "email" && !lead.email) continue;
    if (d.channel === "whatsapp" && !lead.phone_e164) continue;
    const thread = d.thread_id
      ? await maybe<{ subject: string | null }>(db().from("threads").select("subject").eq("id", d.thread_id).maybeSingle())
      : null;
    const subject = d.channel === "email" ? `Re: ${(thread?.subject ?? "SUTRA wholesale").replace(/^re:\s*/i, "")}` : null;
    const body = nudgeText({ channel: d.channel, contact_name: lead.contact_name, stage: d.stage, nudges_sent: d.nudges_sent, wholesale_link: settings.wholesale_link });
    const { error } = await db().from("drafts").insert({
      thread_id: d.thread_id, lead_id: d.lead_id, channel: d.channel, subject, body, created_by: "ai", kind: "nudge",
    });
    if (error) {
      console.error("nudge draft failed", d.lead_id, error.message);
      continue;
    }
    await logEvent("nudge_drafted", "system", { channel: d.channel, nudge_no: d.nudges_sent + 1 }, d.lead_id);
    drafted++;
    names.push(lead.store_name);
  }
  if (drafted) {
    await notify({
      type: "draft_ready",
      title: `${plural(drafted, "follow-up")} ready for your OK`,
      body: `${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""} went quiet after our answer. Check the nudge and send it in Follow-ups.`,
      url: "/followups",
    });
  }
  return { drafted };
}
