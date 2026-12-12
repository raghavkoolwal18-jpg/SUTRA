// Microsoft Graph provider (Microsoft 365 mailboxes).
import { htmlToText, parseFrom } from "./parse.ts";
import { type InboundMail, MailAuthError, MailSendError, type SendRequest, type SentInfo } from "./types.ts";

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
