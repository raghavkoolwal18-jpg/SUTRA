// Build a plain-text RFC 5322 message (no HTML, no tracking); files such as the line sheet go as attachments.
import { b64Encode, b64urlEncode, utf8 } from "../crypto.ts";
import type { MailAttachment } from "./types.ts";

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
  attachments?: MailAttachment[];
}

/** Base64 of large files without building one huge intermediate string. */
export function b64Big(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 3 * 8192) parts.push(b64Encode(bytes.subarray(i, i + 3 * 8192)));
  return parts.join("");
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
  const textPart = wrap76(b64Encode(utf8(m.text.replace(/\r?\n/g, "\r\n"))));
  if (!m.attachments?.length) {
    headers.push(
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
    );
    return headers.join("\r\n") + "\r\n\r\n" + textPart + "\r\n";
  }
  const boundary = `sutra-${crypto.randomUUID().replace(/-/g, "")}`;
  headers.push("MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`);
  const parts = [
    `--${boundary}\r\nContent-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${textPart}\r\n`,
    ...m.attachments.map((a) => {
      const name = a.name.replace(/["\\\r\n]/g, "");
      return `--${boundary}\r\nContent-Type: ${a.contentType}; name="${name}"\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap76(b64Big(a.bytes))}\r\n`;
    }),
  ];
  return headers.join("\r\n") + "\r\n\r\n" + parts.join("") + `--${boundary}--\r\n`;
}

export function mimeToRaw(mime: string): string {
  return b64urlEncode(utf8(mime));
}
