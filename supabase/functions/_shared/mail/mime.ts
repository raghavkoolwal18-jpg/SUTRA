// Build a plain-text RFC 5322 message (no HTML, no tracking, no attachments).
import { b64Encode, b64urlEncode, utf8 } from "../crypto.ts";

export interface MimeInput {
  from: string;
  fromName?: string | null;
  to: string;
  subject: string;
  text: string;
  messageId: string;
  inReplyTo?: string | null;
  references?: string | null;
  listUnsubscribe?: string | null;
}

function encodeHeader(value: string): string {
  // ASCII-only headers stay readable; anything else becomes an RFC 2047 encoded word.
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${b64Encode(utf8(value))}?=`;
}

function formatAddress(email: string, name?: string | null): string {
  if (!name) return `<${email}>`;
  const safe = name.replace(/["\\\r\n]/g, "");
  return /^[\x20-\x7e]*$/.test(safe) ? `"${safe}" <${email}>` : `${encodeHeader(safe)} <${email}>`;
}

function wrap76(s: string): string {
  return s.replace(/(.{76})/g, "$1\r\n");
}

export function newMessageId(fromEmail: string): string {
  const domain = fromEmail.split("@")[1] ?? "localhost";
  const rand = crypto.randomUUID().replace(/-/g, "");
  return `<${rand}@${domain}>`;
}

export function buildMime(m: MimeInput): string {
  const headers = [
    `From: ${formatAddress(m.from, m.fromName)}`,
    `To: <${m.to}>`,
    `Subject: ${encodeHeader(m.subject.replace(/[\r\n]+/g, " "))}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${m.messageId}`,
  ];
  if (m.inReplyTo) headers.push(`In-Reply-To: ${m.inReplyTo}`);
  if (m.references || m.inReplyTo) headers.push(`References: ${m.references ?? m.inReplyTo}`);
  if (m.listUnsubscribe) headers.push(`List-Unsubscribe: ${m.listUnsubscribe}`);
  headers.push(
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  );
  const body = wrap76(b64Encode(utf8(m.text.replace(/\r?\n/g, "\r\n"))));
  return headers.join("\r\n") + "\r\n\r\n" + body + "\r\n";
}

export function mimeToRaw(mime: string): string {
  return b64urlEncode(utf8(mime));
}
