// Microsoft Graph provider (Microsoft 365 mailboxes).
import { htmlToText, parseFrom } from "./parse.ts";
import { type InboundMail, type MailAttachment, MailAuthError, MailSendError, type SendRequest, type SentInfo } from "./types.ts";
import { b64Big } from "./mime.ts";

const API = "https://graph.microsoft.com/v1.0/me";
const PREFER = 'outlook.body-content-type="text", IdType="ImmutableId"';

async function call(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: PREFER,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (res.status === 401) throw new MailAuthError(body.error?.message ?? "Microsoft rejected the token");
  if (!res.ok) {
    const msg = body.error?.message ?? `Graph error ${res.status}`;
    throw new MailSendError(msg, res.status === 400, /5\.7\.\d/.exec(msg)?.[0] ?? null);
  }
  return body;
}

/**
 * Attach a file to a draft. Up to 3 MB goes in one request; anything bigger (the line sheet is about 7 MB)
 * through an upload session, in pieces of 3.125 MiB (a multiple of 320 KiB, as Graph requires).
 */
async function graphAttach(token: string, draftId: string, a: MailAttachment): Promise<void> {
  const path = `/messages/${encodeURIComponent(draftId)}/attachments`;
  if (a.bytes.length < 3 * 1024 * 1024) {
    await call(token, path, {
      method: "POST",
      body: JSON.stringify({ "@odata.type": "#microsoft.graph.fileAttachment", name: a.name, contentType: a.contentType, contentBytes: b64Big(a.bytes) }),
    });
    return;
  }
  const session = await call(token, `${path}/createUploadSession`, {
    method: "POST",
    body: JSON.stringify({ AttachmentItem: { attachmentType: "file", name: a.name, size: a.bytes.length, contentType: a.contentType } }),
  });
  const url = String(session.uploadUrl ?? "");
  if (!url) throw new MailSendError("Microsoft didn't open an upload for the attachment");
  const piece = 10 * 327_680;
  for (let start = 0; start < a.bytes.length; start += piece) {
    const chunk = a.bytes.subarray(start, Math.min(start + piece, a.bytes.length));
    // The upload URL carries its own authorisation: no Authorization header.
    const res = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "Content-Range": `bytes ${start}-${start + chunk.length - 1}/${a.bytes.length}` },
      body: chunk.slice().buffer as ArrayBuffer,
    });
    if (!res.ok && res.status !== 201 && res.status !== 200) {
      throw new MailSendError(`Attachment upload failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    }
    await res.body?.cancel();
  }
}

export async function graphSend(token: string, req: SendRequest): Promise<SentInfo> {
  let draft: { id: string; conversationId?: string; internetMessageId?: string };
  if (req.replyToExternalId) {
    // Reply inside the existing conversation (keeps In-Reply-To / References).
    draft = await call(token, `/messages/${encodeURIComponent(req.replyToExternalId)}/createReply`, { method: "POST", body: "{}" });
    await call(token, `/messages/${encodeURIComponent(draft.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        subject: req.subject,
        body: { contentType: "Text", content: req.text },
        toRecipients: [{ emailAddress: { address: req.to } }],
      }),
    });
  } else {
    draft = await call(token, "/messages", {
      method: "POST",
      body: JSON.stringify({
        subject: req.subject,
        body: { contentType: "Text", content: req.text },
        toRecipients: [{ emailAddress: { address: req.to } }],
      }),
    });
  }
  for (const a of req.attachments ?? []) await graphAttach(token, draft.id, a);
  await call(token, `/messages/${encodeURIComponent(draft.id)}/send`, { method: "POST", body: "{}" });
  let rfc = draft.internetMessageId ?? null;
  let conversation = draft.conversationId ?? null;
  if (!rfc || !conversation) {
    try {
      const m = await call(token, `/messages/${encodeURIComponent(draft.id)}?$select=internetMessageId,conversationId`);
      rfc = m.internetMessageId ?? rfc;
      conversation = m.conversationId ?? conversation;
    } catch {
      // the immutable id is enough to reply later
    }
  }
  return { externalId: draft.id, threadKey: conversation, rfcMessageId: rfc };
}

export async function graphListInbox(token: string, sinceMs: number, knownIds: (ids: string[]) => Promise<Set<string>>): Promise<InboundMail[]> {
  const since = new Date(sinceMs).toISOString();
  const select = "id,conversationId,internetMessageId,subject,from,receivedDateTime,body,internetMessageHeaders";
  const url = `/mailFolders/inbox/messages?$filter=receivedDateTime ge ${since}&$orderby=receivedDateTime asc&$top=50&$select=${select}`;
  const list = await call(token, url);
  const items: Record<string, unknown>[] = list.value ?? [];
  const known = await knownIds(items.map((m) => String(m.id)));
  const out: InboundMail[] = [];
  for (const m of items) {
    const id = String(m.id);
    if (known.has(id)) continue;
    const headers: Record<string, string> = {};
    for (const h of (m.internetMessageHeaders as { name: string; value: string }[] | undefined) ?? []) {
      headers[h.name.toLowerCase()] = h.value;
    }
    const fromAddr = (m.from as { emailAddress?: { address?: string; name?: string } } | undefined)?.emailAddress;
    const body = m.body as { contentType?: string; content?: string } | undefined;
    const text = body?.contentType?.toLowerCase() === "html" ? htmlToText(body.content ?? "") : (body?.content ?? "");
    const from = fromAddr?.address ? { email: fromAddr.address.toLowerCase(), name: fromAddr.name ?? null } : parseFrom(headers["from"] ?? "");
    out.push({
      externalId: id,
      threadKey: (m.conversationId as string) ?? null,
      rfcMessageId: (m.internetMessageId as string) ?? null,
      inReplyTo: headers["in-reply-to"] ?? null,
      references: headers["references"] ?? null,
      fromEmail: from.email,
      fromName: from.name,
      subject: String(m.subject ?? ""),
      text,
      receivedAt: String(m.receivedDateTime ?? new Date().toISOString()),
      headers,
      isReport: (headers["content-type"] ?? "").toLowerCase().includes("multipart/report"),
    });
  }
  return out;
}
