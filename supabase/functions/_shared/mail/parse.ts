// Reading inbound mail: auto-replies, bounces and quoted text.
import type { InboundMail } from "./types.ts";

const AUTO_SUBJECT = /^(auto(matic)?[ -]?(reply|response|antwort|respuesta)|out of (the )?office|ooo\b|away from (the )?office|on leave|on vacation|vacation reply|i am away|autosvar|automatische antwort|r[ée]ponse automatique|abwesenheit)/i;
const AUTO_SUBJECT_ANYWHERE = /(automatic reply|auto[- ]reply|out of (the )?office|autoreply|auto response)/i;
const AUTO_BODY = /(i am|i'm|i will be) (currently )?(out of (the )?office|away|on leave|on vacation|travell?ing)|will be back (on|by)|limited access to (my )?email|thank you for (your )?(e-?mail|message)[^.]{0,60}(we|i) will (get back|respond|reply)/i;

export function isAutoReply(mail: Pick<InboundMail, "subject" | "text" | "headers">): boolean {
  const h = mail.headers;
  const autoSubmitted = (h["auto-submitted"] ?? "").toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  if (h["x-autoreply"] || h["x-autorespond"] || h["x-autoresponder"]) return true;
  const precedence = (h["precedence"] ?? h["x-precedence"] ?? "").toLowerCase();
  if (["auto_reply", "auto-reply", "junk", "bulk"].includes(precedence)) return true;
  if ((h["x-auto-response-suppress"] ?? "").length > 0 && AUTO_SUBJECT_ANYWHERE.test(mail.subject)) return true;
  if (AUTO_SUBJECT.test(mail.subject.replace(/^(re|fw|fwd|aw):\s*/i, ""))) return true;
  if (AUTO_SUBJECT_ANYWHERE.test(mail.subject) && AUTO_BODY.test(mail.text.slice(0, 1500))) return true;
  return false;
}

const BOUNCE_FROM = /^(mailer-daemon|postmaster|mail-daemon|microsoftexchange[0-9a-f]+)@/i;
const BOUNCE_SUBJECT = /(undeliver|delivery status notification|delivery (has )?fail|returned mail|failure notice|mail delivery (failed|subsystem)|non-?delivery|could not be delivered|message not delivered|address not found)/i;

export interface BounceInfo {
  recipients: string[];
  statusCode: string | null;
  kind: "hard" | "soft" | "block";
  reason: string;
}

export function parseBounce(mail: InboundMail): BounceInfo | null {
  const looksLike = BOUNCE_FROM.test(mail.fromEmail) || mail.isReport || BOUNCE_SUBJECT.test(mail.subject);
  if (!looksLike || !(BOUNCE_FROM.test(mail.fromEmail) || mail.isReport || /daemon|postmaster|exchange/i.test(mail.fromEmail))) {
    return null;
  }
  const text = mail.text;
  const recipients = new Set<string>();
  for (const m of text.matchAll(/(?:final|original)-recipient:\s*rfc822;\s*<?([^\s<>;]+@[^\s<>;]+)>?/gi)) {
    recipients.add(m[1].toLowerCase());
  }
  if (recipients.size === 0) {
    for (const m of text.matchAll(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
      const addr = m[0].toLowerCase();
      if (!BOUNCE_FROM.test(addr) && addr !== mail.fromEmail.toLowerCase()) recipients.add(addr);
    }
  }
  const status = text.match(/\b([245])\.(\d{1,3})\.(\d{1,3})\b/);
  const statusCode = status ? status[0] : null;
  const smtp = text.match(/\b(5\d\d|4\d\d)\b/);
  let kind: BounceInfo["kind"] = "hard";
  const lower = text.toLowerCase();
  if (statusCode?.startsWith("5.7") || /(blocked|spam|blacklist|blocklist|policy|rejected for policy|reputation|access denied)/.test(lower)) {
    kind = "block";
  }
  if (statusCode?.startsWith("4") || (!statusCode && smtp?.[1].startsWith("4")) || /(temporar|mailbox full|quota|try again later|deferred)/.test(lower)) {
    kind = "soft";
  }
  if (statusCode?.startsWith("5.1") || /(does not exist|doesn't exist|no such user|user unknown|unknown user|address not found|recipient not found|invalid recipient|mailbox unavailable|account (has been )?disabled)/.test(lower)) {
    kind = "hard";
  }
  const reasonLine = text.split(/\r?\n/).find((l) => /(does not exist|wasn't delivered|could not be delivered|rejected|blocked|unknown|not found|full|denied)/i.test(l));
  return { recipients: [...recipients], statusCode, kind, reason: (reasonLine ?? mail.subject).trim().slice(0, 300) };
}

/** Keep only the new part of a reply: drop quoted history and signatures' separators. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (/^On .{4,200}wrote:$/i.test(t) || /^On .{4,120}$/i.test(t) && /wrote:$/i.test((lines[i + 1] ?? "").trim())) break;
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(t)) break;
    if (/^_{10,}$/.test(t)) break;
    if (/^From:\s.+/i.test(t) && /^(Sent|Date):\s.+/i.test((lines[i + 1] ?? "").trim())) break;
    if (/^>/.test(t)) continue;
    out.push(line);
  }
  const cleaned = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return (cleaned || text.trim()).slice(0, 10000);
}

export function parseFrom(value: string): { email: string; name: string | null } {
  const m = value.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { email: m[2].trim().toLowerCase(), name: m[1].trim() || null };
  return { email: value.trim().replace(/[<>]/g, "").toLowerCase(), name: null };
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
