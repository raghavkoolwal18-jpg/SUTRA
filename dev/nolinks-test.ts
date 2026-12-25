// Stores never get a link: deno run -A dev/nolinks-test.ts
import { hasLink, refuseLinks, withoutLinks } from "../supabase/functions/_shared/nolinks.ts";
import { lineSheetMessage } from "../supabase/functions/_shared/linesheet.ts";
import { nudgeText } from "../supabase/functions/_shared/followups.ts";
import { lintStep } from "../supabase/functions/_shared/merge.ts";

let failed = 0;
const check = (name: string, ok: boolean, got?: unknown) => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}`, ok ? "" : JSON.stringify(got)); };
const D = "https://drive.google.com/file/d/x/view?a=b";
for (const [text, want] of [
  [`Hi,\n\nThanks.\n\nYou can also open it here: ${D}\n\nBye`, "Hi,\n\nThanks.\n\nBye"],
  [`Did you see the line sheet (${D})?`, "Did you see the line sheet?"],
  [`Here's the line sheet: ${D}`, "Here's the line sheet"],
  [`We make silver. Visit ${D}. Shall I send it?`, "We make silver. Shall I send it?"],
  ["Our sheet drive.google.com/file/d/1 is new.", "Our sheet is new."],
]) check(JSON.stringify(text), hasLink(text) && withoutLinks(text) === want, withoutLinks(text));
for (const text of ["Mail a@b.com, 25/12, w/o a deposit, and/or Prade.in", "925 silver.We ship"]) check(`not a link: ${text}`, !hasLink(text) && withoutLinks(text) === text);
let refused = false;
try { refuseLinks("ok", `see ${D}`); } catch { refused = true; }
check("a hand-written link is refused", refused);
for (const channel of ["email", "whatsapp", "instagram"] as const) for (const attach of [true, false]) check(`line-sheet answer, ${channel}, attach ${attach}`, !hasLink(lineSheetMessage({ channel, attach })));
for (const channel of ["email", "whatsapp"] as const) for (const nudges_sent of [0, 1]) check(`nudge ${nudges_sent}, ${channel}`, !hasLink(nudgeText({ channel, stage: "line_sheet_sent", nudges_sent })));
const step = { step_no: 2, channel: "email", subject_template: null, is_followup_in_thread: true };
check("a campaign step with a link can't launch", lintStep({ ...step, body_template: `See ${D}` }).length > 0 && lintStep({ ...step, body_template: "See {wholesale_link}" }).length > 0 && lintStep({ ...step, body_template: "Hello" }).length === 0);
console.log(failed ? `\n${failed} FAILED` : "\nNo links to stores: all checks passed");
if (failed) Deno.exit(1);
