// Mail-merge: merge fields, spintax and the footer.
import { countLinks, withoutLinks } from "./nolinks.ts";
import type { Lead } from "./types.ts";

export interface MergeContext {
  first_name: string;
  store: string;
  city: string;
  country: string;
  custom_line: string;
  segment: string;
  sender_name: string;
  sender_first_name: string;
  /** Always empty: stores never get a link. Kept so an old message that has the field doesn't show it. */
  wholesale_link: "";
}

export const MERGE_FIELDS = [
  "first_name", "store", "city", "country", "custom_line", "segment",
  "sender_name", "sender_first_name", "wholesale_link",
] as const;

/**
 * First name from "Priya Sharma" / "Mrs. Priya" / "priya@" style values; empty when unknown.
 * Empty is deliberate: most store listings have no contact person, and "Hi there" reads like bulk mail.
 * tidy() then closes the gap, so "{Hi|Hello} {first_name}!" becomes "Hello!" rather than "Hello there!".
 */
export function firstName(contact: string | null | undefined): string {
  if (!contact) return "";
  const cleaned = contact.replace(/^(mr|mrs|ms|miss|dr|shri|smt)\.?\s+/i, "").trim();
  const first = cleaned.split(/[\s,]+/)[0] ?? "";
  if (!first || first.includes("@") || first.length < 2 || /\d/.test(first)) return "";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

export function buildContext(
  lead: Pick<Lead, "contact_name" | "store_name" | "city" | "country" | "custom_line" | "segment">,
  sender: { display_name?: string | null } | null,
  opts: { owner_name?: string } = {},
): MergeContext {
  const senderName = sender?.display_name || opts.owner_name || "Raghav";
  return {
    first_name: firstName(lead.contact_name),
    store: lead.store_name,
    city: lead.city ?? "",
    country: lead.country ?? "",
    custom_line: lead.custom_line ?? "",
    segment: lead.segment ?? "",
    sender_name: senderName,
    sender_first_name: senderName.split(/\s+/)[0],
    wholesale_link: "",
  };
}

const MERGE_RE = new RegExp(`\\{(${MERGE_FIELDS.join("|")})\\}`, "gi");
const SPIN_RE = /\{([^{}]*\|[^{}]*)\}/;

/** Resolve merge fields first, then spintax ({Hi|Hello|Namaste}, nested allowed). */
export function render(template: string | null | undefined, ctx: MergeContext, rand: () => number = Math.random): string {
  if (!template) return "";
  let out = template.replace(MERGE_RE, (_m, key: string) => String(ctx[key.toLowerCase() as keyof MergeContext] ?? ""));
  for (let guard = 0; guard < 50; guard++) {
    const m = out.match(SPIN_RE);
    if (!m) break;
    const options = m[1].split("|");
    const pick = options[Math.floor(rand() * options.length)] ?? "";
    out = out.slice(0, m.index!) + pick + out.slice(m.index! + m[0].length);
  }
  return tidy(withoutLinks(out));
}

/** Collapse blank lines and punctuation left behind by an empty merge field, and trim spaces. */
export function tidy(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ {2,}/g, " ")
    .replace(/ ([,.!?:;])/g, "$1")
    // "Thank you, !" -> "Thank you!"
    .replace(/,\s*([.!?])/g, "$1")
    // A line left starting with punctuation ("​, one more idea") starts at its first word instead.
    .replace(/^[ \t]*[,;:]+[ \t]*(\p{L})/gmu, (_m, c: string) => c.toUpperCase())
    .trim();
}

export function withFooter(body: string, signature: string | null | undefined, footer: string | null | undefined): string {
  const parts = [body.trim()];
  if (signature?.trim()) parts.push(signature.trim());
  if (footer?.trim()) parts.push("--\n" + footer.trim());
  return parts.join("\n\n");
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Problems with a step's template, used before a campaign can be approved. */
export function lintStep(step: { step_no: number; channel: string; subject_template: string | null; body_template: string | null; is_followup_in_thread: boolean; wa_template_name?: string | null }): string[] {
  const issues: string[] = [];
  const body = step.body_template ?? "";
  if (step.channel === "email") {
    if (!step.is_followup_in_thread && !step.subject_template?.trim()) issues.push(`Step ${step.step_no}: email needs a subject`);
    if (!body.trim()) issues.push(`Step ${step.step_no}: email body is empty`);
    if (step.step_no === 1 || !step.is_followup_in_thread) {
      if (wordCount(body) > 130) issues.push(`Step ${step.step_no}: keep the first email under about 120 words (now ${wordCount(body)})`);
    }
  } else if (!body.trim() && !step.wa_template_name) {
    issues.push(`Step ${step.step_no}: message text is empty`);
  }
  if (countLinks(body) > 0 || /\{wholesale_link\}/i.test(body)) issues.push(`Step ${step.step_no}: take the link out. Stores never get links, only the message and the PDF`);
  const unknown = [...body.matchAll(/\{([a-z_]+)\}/gi)].map((m) => m[1].toLowerCase())
    .filter((k) => !(MERGE_FIELDS as readonly string[]).includes(k));
  if (unknown.length) issues.push(`Step ${step.step_no}: unknown merge field(s) ${[...new Set(unknown)].map((k) => `{${k}}`).join(", ")}`);
  return issues;
}

/** The mailbox's own name goes in last, when the mailbox is known (or for showing a waiting email as it will read). */
export function fillSender(text: string, senderName: string): string {
  return text.replace(/\{sender_name\}/gi, senderName).replace(/\{sender_first_name\}/gi, senderName.split(/\s+/)[0]);
}
