// One-to-one replies (owner or agent): email in the same thread, WhatsApp / Instagram inside the 24-hour window.
import { db, maybe, must } from "./db.ts";
import { type Actor, logEvent } from "./events.ts";
import { HttpError } from "./http.ts";
import { sendEmail } from "./mail/index.ts";
import { withFooter } from "./merge.ts";
import { refuseLinks, withoutLinks } from "./nolinks.ts";
import { getSettings } from "./settings.ts";
import type { Lead, Sender, Thread } from "./types.ts";
import { sendDocument, sendText, windowOpenUntil } from "./whatsapp.ts";
import { LINE_SHEET_NAME, lineSheetDownloadUrl, lineSheetFile } from "./linesheet.ts";
import { markLineSheetSent } from "./agentcore.ts";
import { sendDm } from "./instagram.ts";

export interface ReplyInput {
  leadId: string;
  channel: "email" | "whatsapp" | "instagram";
  body: string;
  subject?: string | null;
  actor: Actor;
  draftId?: string | null;
  approvedVia?: "app" | "chat" | null;
  /** Send the line-sheet PDF with it: attached to the email, or as the document this text captions on WhatsApp. */
  attachLineSheet?: boolean;
}

function reSubject(s: string | null | undefined): string {
  const base = (s ?? "").trim();
  if (!base) return "Hello from SUTRA";
  return /^re:/i.test(base) ? base : `Re: ${base}`;
}

async function pickSender(lead: Lead, thread: Thread | null): Promise<Sender> {
  if (thread?.sender_id) {
    const s = await maybe<Sender>(db().from("senders").select("*").eq("id", thread.sender_id).maybeSingle());
    if (s && s.token_status === "ok") return s;
  }
  const enr = await maybe<{ sender_id: string | null }>(
    db().from("enrollments").select("sender_id").eq("lead_id", lead.id).not("sender_id", "is", null)
      .order("enrolled_at", { ascending: false }).limit(1).maybeSingle(),
  );
  if (enr?.sender_id) {
    const s = await maybe<Sender>(db().from("senders").select("*").eq("id", enr.sender_id).maybeSingle());
    if (s && s.token_status === "ok") return s;
  }
  const any = await maybe<Sender>(
    db().from("senders").select("*").eq("token_status", "ok").eq("paused", false).order("created_at").limit(1).maybeSingle(),
  );
  if (!any) throw new HttpError(409, "No connected mailbox can send this email");
  return any;
}

export async function sendReply(input: ReplyInput): Promise<{ message_id: string }> {
  const settings = await getSettings();
  if (settings.kill_switch) throw new HttpError(409, "The kill switch is on. Turn it off to send anything.");
  if (settings.channel_paused[input.channel]) throw new HttpError(409, `${input.channel} sending is paused in Settings`);
  const body = input.body?.trim();
  if (!body) throw new HttpError(400, "The message is empty");
  refuseLinks(body, input.subject);
  const lead = await maybe<Lead>(db().from("leads").select("*").eq("id", input.leadId).maybeSingle());
  if (!lead) throw new HttpError(404, "Lead not found");
  if (lead.do_not_contact) throw new HttpError(409, "This lead is on the do-not-contact list");

  const thread = await maybe<Thread>(db().from("threads").select("*").eq("lead_id", lead.id).eq("channel", input.channel).maybeSingle());
  const row: Record<string, unknown> = {
    lead_id: lead.id,
    channel: input.channel,
    direction: "out",
    status: "sent",
    actor: input.actor,
    body,
    kind: "reply",
    sent_at: new Date().toISOString(),
  };

  if (input.channel === "email") {
    if (!lead.email) throw new HttpError(409, "This lead has no email address");
    const sender = await pickSender(lead, thread);
    const lastIn = await maybe<{ external_id: string | null; rfc_message_id: string | null; subject: string | null }>(
      db().from("messages").select("external_id, rfc_message_id, subject").eq("lead_id", lead.id).eq("channel", "email")
        .eq("direction", "in").order("received_at", { ascending: false }).limit(1).maybeSingle(),
    );
    const subject = input.subject?.trim() || reSubject(thread?.subject ?? lastIn?.subject);
    const text = withoutLinks(withFooter(body, sender.signature, null));
    // The PDF is fetched before anything is sent: if Drive can't give it, nothing goes and the owner is told why.
    const attachments = input.attachLineSheet ? [await lineSheetFile(settings)] : undefined;
    const sent = await sendEmail(sender, {
      attachments,
      to: lead.email,
      subject,
      text,
      threadKey: thread?.thread_key ?? null,
      inReplyTo: lastIn?.rfc_message_id ?? null,
      replyToExternalId: sender.provider === "microsoft365" && thread?.sender_id === sender.id ? lastIn?.external_id ?? null : null,
    });
    Object.assign(row, {
      sender_id: sender.id,
      to_address: lead.email,
      from_address: sender.email,
      subject,
      body: text,
      external_id: sent.externalId,
      thread_key: sent.threadKey,
      rfc_message_id: sent.rfcMessageId,
      in_reply_to: lastIn?.rfc_message_id ?? null,
    });
  } else if (input.channel === "whatsapp") {
    if (!lead.phone_e164) throw new HttpError(409, "This lead has no phone number");
    if (!(await windowOpenUntil(lead.id, "whatsapp"))) {
      throw new HttpError(409, "Outside WhatsApp's 24-hour window: they must message first, or send an approved template");
    }
    if (settings.whatsapp.send_mode !== "api") throw new HttpError(409, "The WhatsApp API is not connected; send it from WhatsApp and mark it sent");
    const pdf = input.attachLineSheet ? lineSheetDownloadUrl(settings) : null;
    if (input.attachLineSheet && !pdf) throw new HttpError(409, "The line-sheet link in Settings isn't a Google Drive file link");
    row.external_id = pdf ? await sendDocument(lead.phone_e164, pdf, LINE_SHEET_NAME, body) : await sendText(lead.phone_e164, body);
    row.to_address = lead.phone_e164;
  } else {
    if (!lead.instagram_igsid) throw new HttpError(409, "No Instagram conversation with this lead yet (they have to DM first)");
    if (!(await windowOpenUntil(lead.id, "instagram"))) throw new HttpError(409, "Outside Instagram's 24-hour reply window");
    row.external_id = await sendDm(lead.instagram_igsid, body);
    row.to_address = lead.instagram_handle;
  }

  if (input.attachLineSheet && input.channel !== "instagram") row.attach_line_sheet = true;
  const msg = await must<{ id: string }>(db().from("messages").insert(row).select("id").single());
  if (row.attach_line_sheet) await markLineSheetSent(lead.id);
  if (!input.draftId) {
    // Written by hand: the draft that was waiting for this conversation is no longer needed.
    await db().from("drafts").update({ status: "skipped", error: "Answered by hand", updated_at: new Date().toISOString() })
      .eq("lead_id", lead.id).eq("channel", input.channel).eq("status", "waiting");
  }
  if (input.draftId) {
    await db().from("drafts").update({
      status: "sent", sent_message_id: msg.id, approved_via: input.approvedVia ?? "app", error: null, updated_at: new Date().toISOString(),
    }).eq("id", input.draftId);
  }
  await logEvent("reply_sent", input.actor, { channel: input.channel, message_id: msg.id, draft_id: input.draftId ?? null, approved_via: input.approvedVia ?? null }, lead.id);
  return { message_id: msg.id };
}

export interface DraftSendResult {
  message_id: string;
  /** WhatsApp without the API: the approved text waits in the WhatsApp queue to be sent by hand. */
  queued_for_hand?: boolean;
  /** WhatsApp by hand: attach the line-sheet PDF in the chat and use the text as its caption. */
  attach_line_sheet?: boolean;
  wa_link?: string;
}

export async function sendDraft(draftId: string, actor: Actor, approvedVia: "app" | "chat", edits?: { body?: string | null; subject?: string | null }): Promise<DraftSendResult> {
  const draft = await maybe<{ id: string; lead_id: string; channel: "email" | "whatsapp" | "instagram"; subject: string | null; body: string; status: string; attach_line_sheet: boolean }>(
    db().from("drafts").select("id, lead_id, channel, subject, body, status, attach_line_sheet").eq("id", draftId).maybeSingle(),
  );
  if (!draft) throw new HttpError(404, "Draft not found");
  if (!["waiting", "approved", "failed"].includes(draft.status)) throw new HttpError(409, `This draft is already ${draft.status}`);
  const body = edits?.body?.trim() || draft.body;
  const subject = edits?.subject?.trim() || draft.subject;
  refuseLinks(body, subject);
  if (edits?.body || edits?.subject) {
    await db().from("drafts").update({ body, subject, updated_at: new Date().toISOString() }).eq("id", draft.id);
  }

  // WhatsApp in manual mode: approving puts the exact text in the WhatsApp queue (first in line, outside
  // the daily caps). Duet or the owner sends it from WhatsApp and marks it sent; the draft then shows as sent.
  if (draft.channel === "whatsapp") {
    const settings = await getSettings();
    if (settings.whatsapp.send_mode !== "api") {
      if (settings.kill_switch) throw new HttpError(409, "The kill switch is on. Turn it off to send anything.");
      const lead = await maybe<Lead>(db().from("leads").select("*").eq("id", draft.lead_id).maybeSingle());
      if (!lead) throw new HttpError(404, "Lead not found");
      if (lead.do_not_contact) throw new HttpError(409, "This lead is on the do-not-contact list");
      if (!lead.phone_e164) throw new HttpError(409, "This lead has no phone number");
      const prior = await maybe<{ sent_message_id: string | null }>(db().from("drafts").select("sent_message_id").eq("id", draft.id).maybeSingle());
      if (prior?.sent_message_id) await db().from("messages").update({ status: "cancelled", error: "Replaced by an edited draft" }).eq("id", prior.sent_message_id).eq("status", "queued");
      const msg = await must<{ id: string }>(db().from("messages").insert({
        lead_id: lead.id, channel: "whatsapp", direction: "out", status: "queued", actor, body, kind: "reply",
        attach_line_sheet: !!draft.attach_line_sheet,
        is_manual: true, to_address: lead.phone_e164, scheduled_for: new Date().toISOString(),
      }).select("id").single());
      await db().from("drafts").update({
        status: "approved", approved_via: approvedVia, sent_message_id: msg.id, error: null, updated_at: new Date().toISOString(),
      }).eq("id", draft.id);
      await logEvent("draft_approved", actor, { channel: "whatsapp", draft_id: draft.id, message_id: msg.id, approved_via: approvedVia }, lead.id);
      const digits = lead.phone_e164.replace(/\D/g, "");
      return {
        message_id: msg.id, queued_for_hand: true, attach_line_sheet: !!draft.attach_line_sheet,
        wa_link: `https://wa.me/${digits}?text=${encodeURIComponent(body)}`,
      };
    }
  }

  try {
    return await sendReply({ leadId: draft.lead_id, channel: draft.channel, body, subject, actor, draftId: draft.id, approvedVia, attachLineSheet: !!draft.attach_line_sheet });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("drafts").update({ status: "failed", error: msg, updated_at: new Date().toISOString() }).eq("id", draft.id);
    throw e;
  }
}
