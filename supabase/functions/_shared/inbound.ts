// Everything that comes in: email replies and bounces, WhatsApp and Instagram messages.
import { db, maybe, must } from "./db.ts";
import { type Assist, type Classification, replyAssist, type ThreadLine } from "./ai.ts";
import { logEvent } from "./events.ts";
import { checkSenderBounces, pauseSender } from "./health.ts";
import { type InboundMail, listInbox, MailAuthError } from "./mail/index.ts";
import { isAutoReply, isDeliveryNotice, parseBounce, stripQuoted } from "./mail/parse.ts";
import { notify } from "./notify.ts";
import { draftAnswer, tellOwnerAboutReply } from "./replydraft.ts";
import { activeOperator, describeAiError, keywordClassify, noteAiFailure } from "./operator.ts";
import { getSettings } from "./settings.ts";
import type { Lead, Sender } from "./types.ts";

export interface InboundInput {
  leadId: string;
  channel: "email" | "whatsapp" | "instagram";
  body: string;
  subject?: string | null;
  externalId?: string | null;
  threadKey?: string | null;
  rfcMessageId?: string | null;
  inReplyTo?: string | null;
  fromAddress?: string | null;
  senderId?: string | null;
  receivedAt?: string | null;
  isAuto?: boolean;
  classification?: Classification | null;
}

export const CLASS_LABEL: Record<string, string> = {
  interested: "Interested", question: "Question", not_now: "Not now", wrong_person: "Wrong person",
  unsubscribe: "Unsubscribe", auto_reply: "Auto-reply", other: "Reply",
};

/** Plain "no" / "stop" / "unsubscribe" replies, as the footer invites. */
export function quickClassify(text: string, subject = ""): Classification | null {
  const first = text.trim().split(/\n/)[0]?.trim().toLowerCase().replace(/[.!]+$/, "") ?? "";
  if (/^(no|stop|unsubscribe|remove me|not interested|no thanks|no thank you|please stop)$/.test(first)) return "unsubscribe";
  if (/^\s*unsubscribe\s*$/i.test(subject)) return "unsubscribe";
  return null;
}

export async function history(leadId: string): Promise<ThreadLine[]> {
  const rows = await must<{ direction: "in" | "out"; channel: string; body: string | null; sent_at: string | null; received_at: string | null }[]>(
    db().from("messages").select("direction, channel, body, sent_at, received_at").eq("lead_id", leadId)
      .in("status", ["sent", "delivered", "read", "received"]).order("created_at", { ascending: false }).limit(12),
  );
  return rows.reverse().map((r) => ({ direction: r.direction, channel: r.channel, body: r.body, at: r.received_at ?? r.sent_at }));
}

type DraftThread = { id: string | null; channel: "email" | "whatsapp" | "instagram"; subject: string | null };

/** Sorts the latest reply and drafts an answer with the free backup AI (one call). Throws AiError. */
export async function writeAiDraft(thread: DraftThread, lead: Lead, lines: ThreadLine[]): Promise<{ assist: Assist; row: Record<string, unknown> | null }> {
  const assist = await replyAssist(lead, lines, thread.channel);
  if (thread.id && assist.summary?.trim()) {
    const last = await maybe<{ id: string }>(db().from("messages").select("id").eq("thread_id", thread.id).eq("direction", "in")
      .order("received_at", { ascending: false }).limit(1).maybeSingle());
    if (last) await db().from("messages").update({ summary: assist.summary.trim().slice(0, 300) }).eq("id", last.id);
  }
  return { assist, row: await saveAiDraft(thread, lead, assist) };
}

/** Saves the backup AI's draft (it replaces an older waiting draft on the thread). Null when it wrote none. */
export async function saveAiDraft(thread: DraftThread, lead: Lead, draft: Assist): Promise<Record<string, unknown> | null> {
  if (!draft.needs_reply || !draft.body) return null;
  let attach = false;
  if (thread.id) {
    // A rewrite keeps the line sheet the draft it replaces was carrying.
    const prev = await maybe<{ attach_line_sheet: boolean }>(db().from("drafts").select("attach_line_sheet").eq("thread_id", thread.id)
      .eq("status", "waiting").order("created_at", { ascending: false }).limit(1).maybeSingle());
    attach = !!prev?.attach_line_sheet;
    await db().from("drafts").update({ status: "skipped", updated_at: new Date().toISOString() }).eq("thread_id", thread.id).eq("status", "waiting");
  }
  const subject = thread.channel === "email"
    ? (draft.subject.trim() || (thread.subject ? `Re: ${thread.subject.replace(/^re:\s*/i, "")}` : null))
    : null;
  return await must<Record<string, unknown>>(db().from("drafts").insert({
    thread_id: thread.id, lead_id: lead.id, channel: thread.channel, subject, body: draft.body, created_by: "ai", attach_line_sheet: attach,
  }).select("*").single());
}

/**
 * Store an inbound message, sort it, notify, and (when the backup AI is the active operator) draft a reply.
 * While Duet is active the app leaves sorting and drafting to Duet. Returns null for duplicates.
 */
export async function recordInbound(input: InboundInput): Promise<{ message_id: string; classification: string | null } | null> {
  const settings = await getSettings();
  const initial: Classification | null = input.classification ?? (input.isAuto ? "auto_reply" : quickClassify(input.body, input.subject ?? ""));
  let classification = initial;
  const { data, error } = await db().from("messages").insert({
    lead_id: input.leadId,
    channel: input.channel,
    direction: "in",
    status: "received",
    subject: input.subject ?? null,
    body: input.body,
    external_id: input.externalId ?? null,
    thread_key: input.threadKey ?? null,
    rfc_message_id: input.rfcMessageId ?? null,
    in_reply_to: input.inReplyTo ?? null,
    from_address: input.fromAddress ?? null,
    sender_id: input.senderId ?? null,
    received_at: input.receivedAt ?? new Date().toISOString(),
    classification,
    actor: "system",
  }).select("id, thread_id").single();
  if (error) {
    if (error.code === "23505") return null; // already stored
    throw new Error(error.message);
  }
  const lead = await must<Lead>(db().from("leads").select("*").eq("id", input.leadId).single());
  await logEvent("message_received", "system", { channel: input.channel, message_id: data.id, classification }, lead.id);

  // The free backup AI (when it's the active operator) sorts the reply and drafts an answer in one call.
  const operator = await activeOperator(settings);
  let assist: Assist | null = null;
  const wantAi = operator === "backup" && (settings.ai.auto_classify || settings.ai.auto_draft) &&
    initial !== "unsubscribe" && initial !== "auto_reply";
  if (wantAi) {
    let attempted = true;
    try {
      assist = await replyAssist(lead, await history(lead.id), input.channel);
    } catch (e) {
      const kind = describeAiError(e).kind;
      if (kind === "account") await noteAiFailure(e);
      attempted = kind === "thread"; // busy or resting: the 5-minute backup run tries it again
    }
    if (attempted && data.thread_id) await db().from("threads").update({ backup_attempt_at: new Date().toISOString() }).eq("id", data.thread_id);
  }
  if (!classification && settings.ai.auto_classify && assist?.classification) classification = assist.classification;
  // No AI on this reply: sort the clear cases by keywords (Duet sorts its own).
  if (!classification && operator !== "duet") classification = keywordClassify(input.body);
  if (classification !== initial) await db().from("messages").update({ classification }).eq("id", data.id);
  // What the store wants, in one line, for the Replies page and the daily summary.
  if (assist?.summary?.trim()) await db().from("messages").update({ summary: assist.summary.trim().slice(0, 300) }).eq("id", data.id);

  if (classification === "auto_reply") return { message_id: data.id, classification };

  // The answer is drafted now: the backup AI's when it wrote one, otherwise the standard line-sheet reply.
  // Either way the line sheet goes with it (unless they already have it), and the owner is told.
  if (assist && settings.ai.auto_draft && classification !== "unsubscribe") {
    await saveAiDraft({ id: data.thread_id, channel: input.channel, subject: input.subject ?? null }, lead, assist);
  }
  let drafted: { attach: boolean } | null = null;
  try {
    drafted = await draftAnswer({ leadId: lead.id, channel: input.channel, threadId: data.thread_id, classification, receivedAt: new Date(Date.now() - 60_000).toISOString() });
  } catch (e) {
    console.error("auto draft failed", e instanceof Error ? e.message : e);
  }
  await tellOwnerAboutReply({ storeName: lead.store_name, country: lead.country, channel: input.channel, body: input.body, classification, threadId: data.thread_id, drafted });
  return { message_id: data.id, classification };
}

// ---------------------------------------------------------------------------
// Email polling
// ---------------------------------------------------------------------------

async function matchLead(mail: InboundMail): Promise<Lead | null> {
  if (mail.threadKey) {
    const t = await maybe<{ lead_id: string }>(
      db().from("threads").select("lead_id").eq("channel", "email").eq("thread_key", mail.threadKey).limit(1).maybeSingle(),
    );
    if (t) return await maybe<Lead>(db().from("leads").select("*").eq("id", t.lead_id).maybeSingle());
  }
  const refs = `${mail.inReplyTo ?? ""} ${mail.references ?? ""}`.match(/<[^>]+>/g) ?? [];
  if (refs.length) {
    const m = await maybe<{ lead_id: string }>(
      db().from("messages").select("lead_id").eq("channel", "email").in("rfc_message_id", refs.slice(-10)).limit(1).maybeSingle(),
    );
    if (m) return await maybe<Lead>(db().from("leads").select("*").eq("id", m.lead_id).maybeSingle());
  }
  if (mail.fromEmail) {
    const byEmail = await maybe<Lead>(db().from("leads").select("*").eq("email", mail.fromEmail.toLowerCase()).limit(1).maybeSingle());
    if (byEmail) return byEmail;
    const domain = mail.fromEmail.split("@")[1]?.toLowerCase();
    const freemail = await must<boolean>(db().rpc("is_freemail", { p_domain: domain ?? "" }));
    if (domain && !freemail) {
      const byDomain = await must<Lead[]>(db().from("leads").select("*").or(`email_domain.eq.${domain},website_domain.eq.${domain}`).limit(2));
      if (byDomain.length === 1) return byDomain[0];
    }
  }
  return null;
}

/**
 * Did another recipient's server also block this mailbox in its last 20 sends?
 * The same report is read again on the next polls (they overlap), so its own recipients don't count.
 */
async function hasOtherBlock(senderId: string, recipients: string[]): Promise<boolean> {
  const last = await must<{ to_address: string | null; status: string; error: string | null }[]>(
    db().from("messages").select("to_address, status, error").eq("channel", "email").eq("direction", "out").eq("sender_id", senderId)
      .not("sent_at", "is", null).order("sent_at", { ascending: false }).limit(20),
  );
  return last.some((m) => m.status === "bounced" && (m.error ?? "").startsWith("block") && !recipients.includes((m.to_address ?? "").toLowerCase()));
}

async function handleBounce(sender: Sender, mail: InboundMail): Promise<boolean> {
  if (isDeliveryNotice(mail)) return true; // nothing failed: neither a bounce nor a reply
  const bounce = parseBounce(mail);
  if (!bounce) return false;
  // Claimed before acting: the overlapping next check must not count the same report again.
  const { error: seen } = await db().from("bounce_reports").insert({ external_id: mail.externalId, sender_id: sender.id });
  if (seen?.code === "23505") return true;
  if (seen) throw new Error(`Couldn't record the bounce report: ${seen.message}`);
  for (const rcpt of bounce.recipients.length ? bounce.recipients : []) {
    const orig = await maybe<{ id: string; lead_id: string }>(
      db().from("messages").select("id, lead_id").eq("channel", "email").eq("direction", "out").eq("sender_id", sender.id)
        .ilike("to_address", rcpt).in("status", ["sent", "delivered"]).order("sent_at", { ascending: false }).limit(1).maybeSingle(),
    );
    if (!orig) continue;
    await db().from("messages").update({ status: "bounced", error: `${bounce.kind} bounce ${bounce.statusCode ?? ""} ${bounce.reason}`.trim().slice(0, 500) }).eq("id", orig.id);
    // A refusal is an answer too: writing to the same address again only bounces again. A full inbox may empty,
    // and a refusal of our own mailbox says nothing about the store.
    if (bounce.kind === "hard" || (bounce.kind === "block" && !bounce.senderBlocked)) await db().rpc("set_email_status", { p_kind: "lead", p_id: orig.lead_id, p_status: "invalid" });
    await logEvent("email_bounced", "system", { sender: sender.email, recipient: rcpt, kind: bounce.kind, code: bounce.statusCode, sender_blocked: bounce.senderBlocked }, orig.lead_id);
  }
  const code = bounce.statusCode ?? "no code";
  if (bounce.senderBlocked) {
    await pauseSender(sender.id, `Blocked by the receiving server (${code}): ${bounce.reason.slice(0, 160)}`);
  } else if ((bounce.kind === "block" || /^5\.7\./.test(bounce.statusCode ?? "")) && await hasOtherBlock(sender.id, bounce.recipients)) {
    await pauseSender(sender.id, `Second block in its last 20 emails (${code}): ${bounce.reason.slice(0, 160)}`);
  } else {
    await checkSenderBounces(sender.id);
  }
  return true;
}

export async function pollInboxes(): Promise<{ mailboxes: number; received: number; bounces: number; errors: string[] }> {
  const settings = await getSettings();
  const senders = await must<Sender[]>(db().from("senders").select("*").eq("token_status", "ok"));
  const own = new Set(senders.map((s) => s.email.toLowerCase()));
  const warmup = ((settings.warmup_filter as string[] | undefined) ?? []).map((x) => x.toLowerCase()).filter(Boolean);
  const out = { mailboxes: 0, received: 0, bounces: 0, errors: [] as string[] };

  for (const sender of senders) {
    const since = sender.last_polled_at ? new Date(sender.last_polled_at).getTime() - 10 * 60_000 : Date.now() - 24 * 3600_000;
    const startedAt = new Date().toISOString();
    try {
      const mails = await listInbox(sender, since);
      out.mailboxes++;
      for (const mail of mails) {
        if (own.has(mail.fromEmail)) continue; // our own mailboxes (warm-up between them, tests)
        const hay = `${mail.subject}\n${mail.text}`.toLowerCase();
        if (warmup.some((w) => hay.includes(w))) continue; // warm-up network emails
        if (await handleBounce(sender, mail)) {
          out.bounces++;
          continue;
        }
        let lead = await matchLead(mail);
        if (!lead && settings.email_capture_unknown && mail.fromEmail) {
          const created = await maybe<Lead>(db().from("leads").insert({
            store_name: mail.fromName || mail.fromEmail, email: mail.fromEmail, source: "inbound_email", tags: ["inbound"],
          }).select("*").single());
          lead = created;
        }
        if (!lead) continue;
        const rec = await recordInbound({
          leadId: lead.id,
          channel: "email",
          body: stripQuoted(mail.text) || mail.text.slice(0, 4000),
          subject: mail.subject,
          externalId: mail.externalId,
          threadKey: mail.threadKey,
          rfcMessageId: mail.rfcMessageId,
          inReplyTo: mail.inReplyTo,
          fromAddress: mail.fromEmail,
          senderId: sender.id,
          receivedAt: mail.receivedAt,
          isAuto: isAutoReply(mail),
        });
        if (rec) out.received++;
      }
      await db().from("senders").update({ last_polled_at: startedAt }).eq("id", sender.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      out.errors.push(`${sender.email}: ${msg}`);
      if (e instanceof MailAuthError) {
        await db().from("senders").update({ token_status: "error", token_error: msg }).eq("id", sender.id);
        await notify({ type: "auto_pause", title: `Mailbox disconnected: ${sender.email}`, body: "Reconnect it in Settings → Mailboxes.", url: "/settings#mailboxes" });
      }
    }
  }
  return out;
}
