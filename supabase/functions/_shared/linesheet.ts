// The wholesale line sheet: the PDF that goes with SUTRA's answer to a store that replied, and the
// standard message that carries it. The PDF itself lives in Google Drive (shared "anyone with the link");
// its link is the `wholesale_link` setting, so a new version only needs a new link there.
import { MOCK_PROVIDERS } from "./env.ts";
import type { MailAttachment } from "./mail/types.ts";
import type { Settings } from "./settings.ts";

export const LINE_SHEET_NAME = "SUTRA_Wholesale_Line_Sheet_2026.pdf";
/** Stages at which a store already has the line sheet (or is past needing it). */
export const HAS_LINE_SHEET = ["line_sheet_sent", "trial_order", "ordered", "reordered"];

/** The Drive file id in a share link (…/file/d/<id>/view, …?id=<id>), or null. */
export function driveFileId(link: string | null | undefined): string | null {
  const s = String(link ?? "");
  return /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(s)?.[1] ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s)?.[1] ?? null;
}

/** A direct download address for the PDF (WhatsApp's API sends documents by link). */
export function lineSheetDownloadUrl(settings: Settings): string | null {
  const id = driveFileId(settings.wholesale_link);
  return id ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` : null;
}

let cached: { link: string; file: MailAttachment } | null = null;

/** Download the line-sheet PDF from Drive (kept for the rest of this run). Throws a plain-English error. */
export async function lineSheetFile(settings: Settings): Promise<MailAttachment> {
  if (MOCK_PROVIDERS) {
    return { name: LINE_SHEET_NAME, contentType: "application/pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% local test line sheet\n%%EOF\n") };
  }
  if (cached && cached.link === settings.wholesale_link) return cached.file;
  const url = lineSheetDownloadUrl(settings);
  if (!url) throw new Error("The line-sheet link in Settings isn't a Google Drive file link, so the PDF can't be attached.");
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Google Drive didn't give the line sheet (${res.status}). Check it's shared "anyone with the link".`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 1000 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new Error("The line-sheet link didn't download a PDF. Check it's shared \"anyone with the link\".");
  }
  if (bytes.length > 20 * 1024 * 1024) throw new Error("The line sheet is over 20 MB, too big to email.");
  const file = { name: LINE_SHEET_NAME, contentType: "application/pdf", bytes };
  cached = { link: settings.wholesale_link, file };
  return file;
}

function firstName(contact: string | null | undefined): string | null {
  const s = String(contact ?? "").trim().split(/\s+/)[0] ?? "";
  if (s.length < 2 || /store|team|jewel|shop|owner|manager|info|sales|admin/i.test(s)) return null;
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/**
 * The standard answer to a store that replied, in Raghav's words. On WhatsApp it is the caption of the
 * PDF (attached in the chat by hand), so it has no link; by email the PDF is attached and the link added
 * in case their mail drops attachments.
 */
export function lineSheetMessage(p: { channel: "email" | "whatsapp" | "instagram"; contact_name?: string | null; attach: boolean; link: string }): string {
  const name = firstName(p.contact_name);
  if (p.channel === "email") {
    const intro = p.attach
      ? `Thank you for your reply! I've attached the SUTRA wholesale line sheet (PDF) with our current silver designs and wholesale prices.${p.link ? `\n\nYou can also open it here: ${p.link}` : ""}`
      : p.link
      ? `Thank you for your reply! Here's the SUTRA wholesale line sheet with our current silver designs and wholesale prices: ${p.link}`
      : `Thank you for your reply! I'll share the SUTRA wholesale line sheet with our current silver designs and wholesale prices.`;
    return `${name ? `Hi ${name}` : "Hello"},\n\n${intro}\n\nWe also take custom orders. More designs are launching soon and we'll keep updating it, so just reply here if you'd like to see what's new, or if you have any questions on designs, quantities or shipping.`;
  }
  const hi = name ? `Hi ${name}!` : "Hi!";
  const sheet = p.attach
    ? `Here's the SUTRA wholesale line sheet with our current silver designs and wholesale prices.`
    : p.link
    ? `Here's the SUTRA wholesale line sheet with our current silver designs and wholesale prices: ${p.link}`
    : `Thank you! I'll share the SUTRA wholesale line sheet with our current silver designs and wholesale prices.`;
  return `${hi} ${sheet}\nWe also take custom orders. More designs are launching soon and we'll keep updating this, so just message us here if you'd like to see what's new. If you'd rather talk, feel free to call us on this number anytime.`;
}
