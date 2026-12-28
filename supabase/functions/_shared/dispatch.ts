// The senders: one email per mailbox per gap (7–16 min), WhatsApp templates through the Cloud API.
import { withoutLinks } from "./nolinks.ts";
import { cannotTakeMail } from "./verify.ts";
import { db, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { pauseSender } from "./health.ts";
import { MailAuthError, MailSendError, sendEmail } from "./mail/index.ts";
import { refusedUs } from "./mail/parse.ts";
import { fillSender, withFooter } from "./merge.ts";
import { notify } from "./notify.ts";
import { getSettings, setSetting } from "./settings.ts";
import type { Message } from "./types.ts";
import { qualityIsLow, sendTemplate, tierLimit, WhatsAppError } from "./whatsapp.ts";

interface EligibleSender {
  id: string;
  email: string;
  provider: "gmail" | "microsoft365" | "mock";
  display_name: string | null;
  min_gap_minutes: number;
  max_gap_minutes: number;
  today_cap: number;
  new_sent_today: number;
  followup_sent_today: number;
  followup_cap_today: number;
}

interface DispatchContext {
  at_global_cap: boolean;
  allow_india: boolean;
  allow_international: boolean;
  allow_catch_all: boolean;
}

const MAX_ATTEMPTS = 3;

function gapMinutes(min: number, max: number): number {
  return min + Math.random() * Math.max(0, max - min);
}

/** Has this address already sent an email back for good? (A full inbox, or a refusal of our own mailbox, doesn't count.) */
async function bouncedBefore(address: string): Promise<boolean> {
  const rows = await must<{ error: string | null }[]>(
    db().from("messages").select("error").eq("channel", "email").eq("direction", "out").eq("status", "bounced")
      .ilike("to_address", address.trim().replace(/[\\%_]/g, "\\$&")).limit(20),
  );
  return rows.some((m) => !/^soft\b/.test(m.error ?? "") && !refusedUs(m.error ?? ""));
}

export async function dispatchEmail(budgetMs = 100_000): Promise<{ sent: number; failed: number; reason?: string }> {
  const started = Date.now();
  const settings = await getSettings();
  if (settings.kill_switch) return { sent: 0, failed: 0, reason: "kill switch" };
  if (settings.channel_paused.email) return { sent: 0, failed: 0, reason: "email paused" };
  let ctx = await must<DispatchContext>(db().rpc("email_dispatch_context"));
  if (ctx.at_global_cap) return { sent: 0, failed: 0, reason: "global cap reached" };

  const senders = await must<EligibleSender[]>(db().rpc("eligible_senders"));
  let sent = 0;
  let failed = 0;
  for (const sender of senders) {
    if (Date.now() - started > budgetMs) break;
    const leased = await must<boolean>(db().rpc("lease_sender", { p_sender_id: sender.id, p_seconds: 300 }));
    if (!leased) continue;
    const claimed = await must<Message[]>(db().rpc("claim_next_email", {
      p_sender_id: sender.id,
      p_allow_india: ctx.allow_india,
      p_allow_international: ctx.allow_international,
      p_allow_catch_all: ctx.allow_catch_all,
      // New emails stay inside the warm-up cap; follow-ups have their own daily allowance.
      p_allow_new: sender.new_sent_today < sender.today_cap,
      p_allow_followup: sender.followup_sent_today < sender.followup_cap_today,
    }));
    const msg = claimed[0];
    if (!msg) {
      await db().from("senders").update({ next_send_at: new Date(Date.now() + 60_000).toISOString() }).eq("id", sender.id);
      continue;
    }

    // Checked again right before sending: a domain with no mail server would only bounce.
    const dead = !msg.to_address ? null
      : await bouncedBefore(msg.to_address) ? "Not sent: an earlier email to this address bounced"
      : await cannotTakeMail(msg.to_address) ? "Not sent: this store's domain has no mail server" : null;
    if (dead) {
      await must(db().rpc("set_email_status", { p_kind: "lead", p_id: msg.lead_id, p_status: "invalid" }));
      await must(db().from("messages").update({ status: "failed", error: dead }).eq("id", msg.id));
      await db().from("senders").update({ next_send_at: new Date().toISOString() }).eq("id", sender.id);
      await logEvent("email_not_sent", "system", { message_id: msg.id, reason: dead }, msg.lead_id);
      failed++;
      continue;
    }

    const full = await must<{ signature: string | null; display_name: string | null }>(
      db().from("senders").select("signature, display_name").eq("id", sender.id).single(),
    );
    const senderName = full.display_name || settings.owner_name || "Raghav";
    // Lead fields were merged when the step was queued; only the sender's name is filled in now.
    const subject = fillSender(msg.subject ?? "", senderName);
    const bodyText = withoutLinks(withFooter(fillSender(msg.body ?? "", senderName), full.signature, settings.footer_text));
    const unsubscribe = settings.unsubscribe_mailto?.startsWith("mailto:")
      ? `<${settings.unsubscribe_mailto}>`
      : `<mailto:${sender.email}?subject=unsubscribe>`;

    try {
      const info = await sendEmail(sender, {
        to: msg.to_address!,
        subject,
        text: bodyText,
        threadKey: msg.thread_key,
        inReplyTo: msg.in_reply_to,
        listUnsubscribe: unsubscribe,
      });
      await must(db().from("messages").update({
        status: "sent",
        sent_at: new Date().toISOString(),
        subject,
        body: bodyText,
        from_address: sender.email,
        external_id: info.externalId,
        thread_key: info.threadKey ?? msg.thread_key,
        rfc_message_id: info.rfcMessageId,
        error: null,
      }).eq("id", msg.id));
      await db().from("senders").update({
        next_send_at: new Date(Date.now() + gapMinutes(sender.min_gap_minutes, sender.max_gap_minutes) * 60_000).toISOString(),
      }).eq("id", sender.id);
      await logEvent("email_sent", "system", { message_id: msg.id, sender: sender.email, step: msg.step_no, campaign_id: msg.campaign_id }, msg.lead_id);
      sent++;
    } catch (e) {
      failed++;
      const err = e instanceof Error ? e.message : String(e);
      const followUp = msg.step_no !== null && msg.step_no > 1 && !!msg.thread_key;
      if (e instanceof MailAuthError) {
        await db().from("senders").update({ token_status: "error", token_error: err }).eq("id", sender.id);
        await notify({ type: "auto_pause", title: `Mailbox disconnected: ${sender.email}`, body: "Reconnect it in Settings → Mailboxes.", url: "/settings#senders" });
        await db().from("messages").update({ status: "queued", sender_id: followUp ? sender.id : null, error: err }).eq("id", msg.id);
      } else if (e instanceof MailSendError && e.smtpCode?.startsWith("5.7")) {
        await pauseSender(sender.id, `Sending blocked (${e.smtpCode}): ${err.slice(0, 160)}`);
        await db().from("messages").update({ status: "queued", sender_id: followUp ? sender.id : null, error: err }).eq("id", msg.id);
      } else if ((e instanceof MailSendError && e.permanent) || msg.attempts >= MAX_ATTEMPTS) {
        await db().from("messages").update({ status: "failed", error: err.slice(0, 500) }).eq("id", msg.id);
      } else {
        await db().from("messages").update({
          status: "queued",
          sender_id: followUp ? sender.id : null,
          error: err.slice(0, 500),
          scheduled_for: new Date(Date.now() + 10 * 60_000 * msg.attempts).toISOString(),
        }).eq("id", msg.id);
      }
      await db().from("senders").update({ next_send_at: new Date(Date.now() + 5 * 60_000).toISOString() }).eq("id", sender.id);
      await logEvent("email_send_failed", "system", { message_id: msg.id, sender: sender.email, error: err.slice(0, 300) }, msg.lead_id);
    }
    ctx = await must<DispatchContext>(db().rpc("email_dispatch_context"));
    if (ctx.at_global_cap) break;
  }
  return { sent, failed };
}

export async function dispatchWhatsApp(): Promise<{ sent: number; reason?: string }> {
  const settings = await getSettings();
  if (settings.kill_switch) return { sent: 0, reason: "kill switch" };
  if (settings.channel_paused.whatsapp) return { sent: 0, reason: "whatsapp paused" };
  if (settings.whatsapp.send_mode !== "api") return { sent: 0, reason: "manual mode" };
  if (qualityIsLow(settings.whatsapp.quality_rating)) {
    await setSetting("channel_paused", { ...settings.channel_paused, whatsapp: true });
    await notify({ type: "wa_quality", title: "WhatsApp paused", body: `Quality rating is ${settings.whatsapp.quality_rating}. Sending stopped until you resume it.`, url: "/settings#whatsapp" });
    return { sent: 0, reason: "quality low" };
  }
  if (settings.wa_next_send_at && new Date(settings.wa_next_send_at).getTime() > Date.now()) return { sent: 0, reason: "pacing" };
  const cap = Math.min(settings.wa_daily_cap, tierLimit(settings.whatsapp.messaging_limit));
  const sentToday = await must<number>(db().rpc("sent_today", { p_channel: "whatsapp" }));
  if (sentToday >= cap) return { sent: 0, reason: "daily cap" };

  const claimed = await must<Message[]>(db().rpc("claim_next_whatsapp"));
  const msg = claimed[0];
  if (!msg) return { sent: 0, reason: "nothing due" };
  const tpl = msg.wa_template!;
  try {
    const id = await sendTemplate(msg.to_address!, tpl.name, tpl.lang, tpl.params ?? []);
    await must(db().from("messages").update({ status: "sent", sent_at: new Date().toISOString(), external_id: id, error: null }).eq("id", msg.id));
    await logEvent("whatsapp_sent", "system", { message_id: msg.id, template: tpl.name }, msg.lead_id);
    await setSetting("wa_next_send_at", new Date(Date.now() + gapMinutes(4, 12) * 60_000).toISOString());
    return { sent: 1 };
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    if (e instanceof WhatsAppError && e.permanent) {
      await db().from("messages").update({ status: "failed", error: err }).eq("id", msg.id);
      if (/not on whatsapp/i.test(err)) await db().from("leads").update({ whatsapp_ok: false }).eq("id", msg.lead_id);
    } else if (msg.attempts >= MAX_ATTEMPTS) {
      await db().from("messages").update({ status: "failed", error: err }).eq("id", msg.id);
    } else {
      await db().from("messages").update({ status: "queued", error: err, scheduled_for: new Date(Date.now() + 15 * 60_000).toISOString() }).eq("id", msg.id);
    }
    await logEvent("whatsapp_send_failed", "system", { message_id: msg.id, error: err.slice(0, 300) }, msg.lead_id);
    return { sent: 0, reason: err };
  }
}
