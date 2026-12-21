// Turns due sequence steps into queued messages (email, WhatsApp, Instagram DM queue).
import { db, maybe, must } from "./db.ts";
import { buildContext, render } from "./merge.ts";
import { aiStatus, openingLine } from "./ai.ts";
import { getSettings } from "./settings.ts";
import type { Lead, Step } from "./types.ts";
import { fillTemplate } from "./whatsapp.ts";

interface Due {
  enrollment_id: string;
  campaign_id: string;
  lead_id: string;
  step_no: number;
  sender_id: string | null;
}

/** Opening lines the free AI may write in one scheduler run (it runs every five minutes). */
const OPENING_LINES_PER_RUN = 8;
// The free Gemini tier allows only a few requests a minute: firing them back to back got refused and
// paused the whole run. Spaced 7 seconds apart, 8 lines a run (every 5 minutes) is about 95 an hour.
const OPENING_LINE_GAP_MS = 7_000;

// Sender fields are filled in at send time, when the mailbox is known.
const KEEP_SENDER = { display_name: "{sender_name}" };

function senderSafeContext(lead: Lead, wholesale: string) {
  const ctx = buildContext(lead, KEEP_SENDER, { wholesale_link: wholesale });
  ctx.sender_first_name = "{sender_first_name}";
  return ctx;
}

export type Resolved = "email" | "whatsapp" | "instagram" | null;

export function resolveChannel(step: Pick<Step, "channel">, lead: Lead): Resolved {
  const emailOk = !!lead.email && ["ok", "catch_all"].includes(lead.email_status);
  const waOk = !!lead.phone_e164 && lead.whatsapp_ok;
  const igOk = !!lead.instagram_handle;
  switch (step.channel) {
    case "email": return emailOk ? "email" : null;
    case "whatsapp": return waOk ? "whatsapp" : null;
    case "instagram": return igOk ? "instagram" : null;
    case "social":
      // WhatsApp only to numbers the business publishes itself; otherwise an Instagram DM.
      if (waOk && lead.published_whatsapp) return "whatsapp";
      if (igOk) return "instagram";
      return null;
  }
  return null;
}

export async function scheduleDueSteps(limit = 200): Promise<{ queued: number; skipped: number }> {
  const settings = await getSettings();
  const due = await must<Due[]>(db().rpc("claim_due_enrollments", { p_limit: limit }));
  let queued = 0;
  let skipped = 0;
  if (!due.length) return { queued, skipped };

  const leadIds = [...new Set(due.map((d) => d.lead_id))];
  const campaignIds = [...new Set(due.map((d) => d.campaign_id))];
  const leads = new Map<string, Lead>();
  for (let i = 0; i < leadIds.length; i += 100) {
    const rows = await must<Lead[]>(db().from("leads").select("*").in("id", leadIds.slice(i, i + 100)));
    rows.forEach((l) => leads.set(l.id, l));
  }
  const steps = await must<Step[]>(db().from("sequence_steps").select("*").in("campaign_id", campaignIds));
  const stepOf = (c: string, n: number) => steps.find((s) => s.campaign_id === c && s.step_no === n);
  // What each store has already had on each channel, whatever step it was filed under. A step is the
  // Nth message on its channel (WhatsApp intro = 1st WhatsApp, first email = 1st email); a store that has
  // already had N on that channel skips it, so a reordered sequence can never send an intro twice.
  const had = new Map<string, number>();
  for (let i = 0; i < leadIds.length; i += 100) {
    const rows = await must<{ lead_id: string; channel: string }[]>(
      db().from("messages").select("lead_id, channel").eq("direction", "out")
        .in("lead_id", leadIds.slice(i, i + 100)).not("status", "in", "(cancelled,failed,bounced)"),
    );
    rows.forEach((r) => had.set(`${r.lead_id}:${r.channel}`, (had.get(`${r.lead_id}:${r.channel}`) ?? 0) + 1));
  }
  // The first step of each channel in a campaign: a store that never got its intro on a channel (it was
  // dropped from the WhatsApp queue unsent, say) gets the intro in its follow-up's slot, never a
  // "following up on my message" it never received.
  const introOf = (c: string, ch: string) =>
    steps.filter((x) => x.campaign_id === c && x.channel === ch).sort((a, b) => a.step_no - b.step_no)[0];
  const ordinal = (st: Step) =>
    steps.filter((x) => x.campaign_id === st.campaign_id && x.channel === st.channel && x.step_no <= st.step_no).length;
  const templates = await must<{ name: string; language: string; body_text: string | null; status: string | null }[]>(
    db().from("wa_templates").select("name, language, body_text, status"),
  );

  // Personal opening lines are written by the free AI from each store's research notes. A few per run keeps
  // inside the free per-minute limits; a store whose turn has not come yet waits five minutes. With no AI
  // available the message simply goes without a personal line, rather than holding the sequence up.
  // WhatsApp steps take the AI's turns first: email can only send a few a day while the mailbox warms up,
  // so an email step waiting a little longer for its line costs nothing, while WhatsApp has 20 a day to fill.
  const stepChannel = (d: Due) => stepOf(d.campaign_id, d.step_no)?.channel;
  due.sort((a, b) => Number(stepChannel(a) !== "whatsapp") - Number(stepChannel(b) !== "whatsapp"));

  let lineBudget = OPENING_LINES_PER_RUN;
  let aiReady = (await aiStatus(settings)).ready;

  for (const d of due) {
    const lead = leads.get(d.lead_id);
    const step = stepOf(d.campaign_id, d.step_no);
    if (!lead || !step) {
      await db().rpc("advance_enrollment", { p_enrollment_id: d.enrollment_id, p_done_step: d.step_no, p_gap: "0 seconds" });
      skipped++;
      continue;
    }
    if (lead.do_not_contact) {
      await db().from("enrollments").update({ status: "stopped" }).eq("id", d.enrollment_id).eq("status", "active");
      skipped++;
      continue;
    }
    const channel = resolveChannel(step, lead);
    if (!channel || (had.get(`${lead.id}:${channel}`) ?? 0) >= ordinal(step)) {
      await db().rpc("advance_enrollment", { p_enrollment_id: d.enrollment_id, p_done_step: d.step_no, p_gap: "0 seconds" });
      skipped++;
      continue;
    }
    const firstOnChannel = (had.get(`${lead.id}:${channel}`) ?? 0) === 0;
    const intro = firstOnChannel && ordinal(step) > 1 ? introOf(d.campaign_id, step.channel) : null;
    const use: Step = intro ? { ...intro, step_no: step.step_no } : step;
    if (aiReady && /\{custom_line\}/i.test(use.body_template ?? "") && !lead.custom_line?.trim() && lead.fit_reason?.trim()) {
      if (lineBudget <= 0) {
        await db().rpc("delay_enrollment_step", { p_enrollment_id: d.enrollment_id, p_step_no: d.step_no, p_minutes: 5 });
        skipped++;
        continue;
      }
      if (lineBudget < OPENING_LINES_PER_RUN) await new Promise((r) => setTimeout(r, OPENING_LINE_GAP_MS));
      lineBudget--;
      try {
        const line = await openingLine(lead, lead.fit_reason);
        if (line) {
          lead.custom_line = line;
          await db().from("leads").update({ custom_line: line }).eq("id", lead.id);
        }
      } catch (e) {
        console.error("opening line failed", lead.store_name, e instanceof Error ? e.message : e);
        // Never hold the queue for a line: this store goes without one (Duet adds a personal touch when
        // typing it) and the rest of this run skips the AI, which gets a fresh try in five minutes.
        aiReady = false;
      }
    }
    const ctx = senderSafeContext(lead, settings.wholesale_link);
    const row: Record<string, unknown> = {
      lead_id: lead.id,
      channel,
      direction: "out",
      campaign_id: d.campaign_id,
      enrollment_id: d.enrollment_id,
      step_no: d.step_no,
      status: "queued",
      scheduled_for: new Date().toISOString(),
      actor: "system",
      // A store's first message on a channel is new; any later one is a follow-up (counted apart).
      kind: (had.get(`${lead.id}:${channel}`) ?? 0) >= 1 ? "followup" : "new",
    };

    if (channel === "email") {
      const enr = await maybe<{ sender_id: string | null; email_thread_key: string | null; email_subject: string | null; last_rfc_message_id: string | null }>(
        db().from("enrollments").select("sender_id, email_thread_key, email_subject, last_rfc_message_id").eq("id", d.enrollment_id).maybeSingle(),
      );
      const inThread = use.is_followup_in_thread && !!enr?.email_subject;
      row.to_address = lead.email;
      row.subject = inThread
        ? (/^re:/i.test(enr!.email_subject!) ? enr!.email_subject : `Re: ${enr!.email_subject}`)
        : render(use.subject_template, ctx);
      row.body = render(use.body_template, ctx);
      if (enr?.sender_id) row.sender_id = enr.sender_id; // follow-ups stay with the first mailbox
      if (inThread) {
        row.thread_key = enr!.email_thread_key;
        row.in_reply_to = enr!.last_rfc_message_id;
      }
    } else if (channel === "whatsapp") {
      row.to_address = lead.phone_e164;
      const params = (use.wa_template_params ?? []).map((p) => render(String(p), ctx).replace(/\{sender_(first_)?name\}/g, settings.owner_name));
      const tpl = use.wa_template_name
        ? templates.find((t) => t.name === use.wa_template_name && t.language === (use.wa_template_lang || "en"))
        : null;
      if (use.wa_template_name) {
        row.wa_template = { name: use.wa_template_name, lang: use.wa_template_lang || "en", params };
      }
      const text = use.body_template?.trim()
        ? render(use.body_template, ctx)
        : tpl?.body_text ? fillTemplate(tpl.body_text, params) : "";
      row.body = text.replace(/\{sender_(first_)?name\}/g, settings.owner_name);
      // Without an approved template (or in manual mode) it goes to the manual WhatsApp queue.
      row.is_manual = settings.whatsapp.send_mode !== "api" || !use.wa_template_name || (tpl?.status ?? "APPROVED") !== "APPROVED";
    } else {
      row.to_address = lead.instagram_handle;
      row.body = render(use.body_template, ctx).replace(/\{sender_(first_)?name\}/g, settings.owner_name);
      row.is_manual = true; // cold DMs are always sent by hand (DM queue)
    }

    const { error } = await db().from("messages").insert(row);
    if (error) {
      console.error("queue step failed", d.enrollment_id, error.message);
      // Give it back to the scheduler in 15 minutes.
      await db().rpc("delay_enrollment_step", { p_enrollment_id: d.enrollment_id, p_step_no: d.step_no, p_minutes: 15 });
      skipped++;
    } else {
      queued++;
      had.set(`${lead.id}:${channel}`, (had.get(`${lead.id}:${channel}`) ?? 0) + 1);
    }
  }
  return { queued, skipped };
}
