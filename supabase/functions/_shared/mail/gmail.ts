// Gmail API provider.
import { buildMime, mimeToRaw, newMessageId } from "./mime.ts";
import { htmlToText, parseFrom } from "./parse.ts";
import { type InboundMail, MailAuthError, MailSendError, type SendRequest, type SentInfo } from "./types.ts";
import { b64urlDecode, fromUtf8 } from "../crypto.ts";

const API = "https://gmail.googleapis.com/gmail/v1/users/me";

async function call(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (res.status === 401) throw new MailAuthError(body.error?.message ?? "Gmail rejected the token");
  if (!res.ok) {
    const msg = body.error?.message ?? `Gmail error ${res.status}`;
    throw new MailSendError(msg, res.status === 400, /5\.7\.\d/.exec(msg)?.[0] ?? null);
  }
  return body;
}

export async function gmailSend(token: string, from: { email: string; name: string | null }, req: SendRequest): Promise<SentInfo> {
  const messageId = newMessageId(from.email);
  const mime = buildMime({
    from: from.email,
    fromName: from.name,
    to: req.to,
    subject: req.subject,
    text: req.text,
    messageId,
    inReplyTo: req.inReplyTo ?? null,
    listUnsubscribe: req.listUnsubscribe ?? null,
    attachments: req.attachments,
  });
  let sent: { id: string; threadId?: string };
  if (req.attachments?.length) {
    // With a file: the upload endpoint (messages up to 35 MB), the thread named in the metadata part.
    const boundary = `sutra-up-${crypto.randomUUID().replace(/-/g, "")}`;
    const meta = JSON.stringify(req.threadKey ? { threadId: req.threadKey } : {});
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n${mime}\r\n--${boundary}--`;
    const res = await fetch("https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
    const text = await res.text();
    const out = text ? JSON.parse(text) : {};
    if (res.status === 401) throw new MailAuthError(out.error?.message ?? "Gmail rejected the token");
    if (!res.ok) throw new MailSendError(out.error?.message ?? `Gmail error ${res.status}`, res.status === 400, null);
    sent = out;
  } else {
    const payload: Record<string, unknown> = { raw: mimeToRaw(mime) };
    if (req.threadKey) payload.threadId = req.threadKey;
    sent = await call(token, "/messages/send", { method: "POST", body: JSON.stringify(payload) });
  }
  // Read back the Message-ID Gmail actually used, for threading later replies.
  let rfc = messageId;
  try {
    const meta = await call(token, `/messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`);
    const h = (meta.payload?.headers ?? []).find((x: { name: string }) => x.name.toLowerCase() === "message-id");
    if (h?.value) rfc = h.value;
  } catch {
    // keep our own Message-ID
  }
  return { externalId: sent.id, threadKey: sent.threadId ?? null, rfcMessageId: rfc };
}

interface GmailPart {
  mimeType: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}

function decodePart(data?: string): string {
  if (!data) return "";
  return fromUtf8(b64urlDecode(data));
}

function collectText(part: GmailPart, out: { plain: string[]; html: string[]; report: string[] }) {
  if (part.mimeType === "text/plain") out.plain.push(decodePart(part.body?.data));
  else if (part.mimeType === "text/html") out.html.push(decodePart(part.body?.data));
  else if (part.mimeType === "message/delivery-status" || part.mimeType === "text/rfc822-headers") {
    out.report.push(decodePart(part.body?.data));
  }
  for (const p of part.parts ?? []) collectText(p, out);
}

export async function gmailListInbox(token: string, sinceMs: number, knownIds: (ids: string[]) => Promise<Set<string>>): Promise<InboundMail[]> {
  const q = encodeURIComponent(`in:inbox after:${Math.floor(sinceMs / 1000)}`);
  const list = await call(token, `/messages?q=${q}&maxResults=50`);
  const ids: string[] = (list.messages ?? []).map((m: { id: string }) => m.id);
  if (!ids.length) return [];
  const known = await knownIds(ids);
  const out: InboundMail[] = [];
  for (const id of ids) {
    if (known.has(id)) continue;
    const msg = await call(token, `/messages/${id}?format=full`);
    const headers: Record<string, string> = {};
    for (const h of msg.payload?.headers ?? []) headers[h.name.toLowerCase()] = h.value;
    const texts = { plain: [] as string[], html: [] as string[], report: [] as string[] };
    collectText(msg.payload as GmailPart, texts);
    const text = (texts.plain.join("\n") || htmlToText(texts.html.join("\n"))) + (texts.report.length ? "\n" + texts.report.join("\n") : "");
    const from = parseFrom(headers["from"] ?? "");
    out.push({
      externalId: msg.id,
      threadKey: msg.threadId ?? null,
      rfcMessageId: headers["message-id"] ?? null,
      inReplyTo: headers["in-reply-to"] ?? null,
      references: headers["references"] ?? null,
      fromEmail: from.email,
      fromName: from.name,
      subject: headers["subject"] ?? "",
      text,
      receivedAt: new Date(Number(msg.internalDate ?? Date.now())).toISOString(),
      headers,
      isReport: String(msg.payload?.mimeType ?? "").startsWith("multipart/report"),
    });
  }
  return out;
}
