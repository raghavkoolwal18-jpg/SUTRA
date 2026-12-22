// Local test only: the forecast arithmetic and the alerts. Run: deno run -A dev/plan-test.ts
import { simulate } from "../supabase/functions/_shared/forecast.ts";
import { buildAlerts, capOn, mostPerDay } from "../supabase/functions/_shared/plan.ts";
import { DEFAULT_SETTINGS } from "../supabase/functions/_shared/settings.ts";
let bad = 0;
const check = (n: string, ok: unknown, x?: unknown) => { console.log(`  ${ok ? "ok  " : "FAIL"} ${n}`, ok ? "" : JSON.stringify(x)); if (!ok) bad++; };

const ramp = { base_cap: 5, max_cap: 30, ramp_step: 5, ramp_every_days: 7, ramp_start_date: "2026-12-16" };
check("the ramp matches the plan: 5, then 10 from 23 Dec, 30 from 20 Jan", capOn(ramp, "2026-12-22") === 5 && capOn(ramp, "2026-12-23") === 10 && capOn(ramp, "2027-01-20") === 30 && capOn(ramp, "2027-06-01") === 30);

check("a 30-35 minute gap leaves room for 29 emails a day", mostPerDay({ min_gap_minutes: 30, max_gap_minutes: 35 }) === 29);
const g = simulate({ today: "2026-12-22", days: 14, queued: [{ channel: "email", kind: "new", n: 100 }, { channel: "email", kind: "followup", n: 20 }], due: [], followupDays: { email: [], whatsapp: [] }, cap: () => 30, total: () => 29 });
check("follow-ups go first and new emails use whatever room is left", g.days[0].email_followup === 20 && g.days[0].email_new === 9 && g.days[1].email_new === 29, g.days.slice(0, 2));

const f = simulate({ today: "2026-12-22", days: 14, queued: [{ channel: "whatsapp", kind: "new", n: 60 }], due: [{ day: "2026-12-27", channel: "whatsapp", kind: "new", n: 30 }],
  followupDays: { email: [3, 9, 14], whatsapp: [6] }, cap: (ch, k) => (ch === "email" ? 0 : k === "new" ? 25 : 15) });
check("WhatsApp: 25, 25, 10, then the 30 due on the 27th over two days", f.days.slice(0, 7).map((d) => d.wa_new).join() === "25,25,10,0,0,25,5", f.days);
check("follow-ups fall due 6 days later and spread over the 15 a day", f.days[6].wa_followup === 15 && f.days[7].wa_followup === 15 && f.days[8].wa_followup === 15, f.days);
check("clear date is when the last waiting store has had its first message", f.clear_by.whatsapp === "2026-12-28", f.clear_by);
check("nothing waiting on email is clear today", f.clear_by.email === "2026-12-22", f.clear_by);
const stuck = simulate({ today: "2026-12-22", days: 14, queued: [{ channel: "email", kind: "new", n: 5 }], due: [], followupDays: { email: [], whatsapp: [] }, cap: () => 0 });
check("a stopped channel has no clear date", stuck.clear_by.email === null, stuck.clear_by);

const live = { to_answer: 0, reply_drafts: 0, nudge_drafts: 0, replies_today: 0, wa_new: 0, wa_followup: 0, wa_reply: 0 };
const at = (ist: string) => Date.parse(`2026-12-22T${ist}:00+05:30`);
const settings = { ...DEFAULT_SETTINGS, wholesale_link: "x" };
const keysAt = (t: string, o: object = {}, seen: string | null = null) => buildAlerts({ settings, senders: [], live: { ...live, ...o }, waWaiting: 25, duetSeen: seen, now: at(t) }).map((a) => a.key).join();
check("WhatsApp not started is raised from noon, not in the morning or at night", keysAt("11:00") === "" && keysAt("12:30") === "wa_not_started" && keysAt("19:30") === "");
check("WhatsApp stalled when Duet goes quiet, not while it works", keysAt("15:00", { wa_new: 5 }, new Date(at("12:30")).toISOString()) === "wa_stalled" && keysAt("15:00", { wa_new: 5 }, new Date(at("14:30")).toISOString()) === "");
Deno.exit(bad ? 1 : 0);
