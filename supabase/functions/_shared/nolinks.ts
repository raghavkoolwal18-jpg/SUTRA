// Raghav's rule (25 Dec 2026): stores never get a link, on any channel. They get the written message, with the
// line-sheet PDF attached. Everything that writes or sends a store message goes through here.
import { HttpError } from "./http.ts";

// http(s)://…, www.…, or a bare address with a path (drive.google.com/file/…). A plain domain such as a
// store called "Prade.in", an email address and a date like 25/12 are not links.
const TAIL = String.raw`[^\s<>]*[^\s<>.,;:!?)\]]`;
const LINK = new RegExp(String.raw`(?:https?:\/\/|www\.)${TAIL}|(?<![@\w.-])(?:[a-z0-9-]+\.)+[a-z]{2,}\/${TAIL}`, "i");
const all = () => new RegExp(LINK.source, "gi");

export const hasLink = (text: string | null | undefined): boolean => LINK.test(text ?? "");
export const countLinks = (text: string): number => (text.match(all()) ?? []).length;

/** For text a person or an agent wrote: refuse it, so what was approved is exactly what goes. */
export function refuseLinks(...texts: (string | null | undefined)[]): void {
  if (texts.some(hasLink)) {
    throw new HttpError(400, "Links are never sent to stores. Take the link out: the line sheet goes as an attached PDF.");
  }
}

/** For text the system or the backup AI made: take the link out, with its brackets or its "You can open it here:". */
export function withoutLinks(text: string): string {
  if (!hasLink(text)) return text;
  const link = `(?:${LINK.source})`;
  return text
    .replace(new RegExp(String.raw`[ \t]*[(\[][ \t]*${link}[ \t]*[)\]]`, "gi"), "")
    .replace(new RegExp(String.raw`(?:you can (?:also )?|please )?(?:open|see|view|download|find|visit)(?: (?:it|them|us|more))?(?: (?:here|at|on))?[ \t]*:?[ \t]*${link}[.!]?`, "gi"), "")
    .replace(new RegExp(String.raw`[ \t]*[:–-]?[ \t]*${link}`, "gi"), "")
    .replace(/[ \t]+$/gm, "")
    .replace(/ {2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
