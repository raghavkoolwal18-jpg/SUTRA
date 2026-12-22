// The next days' messages, simulated from today's limits: pure arithmetic, no database.
export type Kind = "new" | "followup";

export interface ForecastInput {
  /** Today in India, yyyy-mm-dd. */
  today: string;
  days: number;
  queued: { channel: string; kind: string; n: number }[];
  due: { day: string; channel: string; kind: string; n: number }[];
  /** Room for a channel on a day; `index` 0 is today, where what already went is taken off. */
  cap: (channel: "email" | "whatsapp", kind: Kind, date: string, index: number) => number;
  /** The most a channel can send in a day whatever the limits say (a mailbox's gap between emails). */
  total?: (channel: "email" | "whatsapp", date: string, index: number) => number;
  /** Days after a store's first message on a channel that its follow-ups fall due. */
  followupDays: { email: number[]; whatsapp: number[] };
}

export interface ForecastDay { date: string; email_new: number; email_followup: number; wa_new: number; wa_followup: number }
export interface Forecast { days: ForecastDay[]; clear_by: { email: string | null; whatsapp: string | null } }

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function weekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
}

/** Runs a year ahead to find when the last store waiting now has had its first message; shows the first `days`. */
export function simulate(p: ForecastInput): Forecast {
  const out: ForecastDay[] = [];
  const clear: Forecast["clear_by"] = { email: null, whatsapp: null };
  const result = (["email", "whatsapp"] as const).map((ch) => {
    const inQueue = (k: Kind) => p.queued.filter((q) => q.channel === ch && q.kind === k).reduce((n, q) => n + q.n, 0);
    const wait: Record<Kind, number> = { new: inQueue("new"), followup: inQueue("followup") };
    const arriving = new Map<string, Record<Kind, number>>();
    const add = (day: string, k: Kind, n: number) => {
      const row = arriving.get(day) ?? { new: 0, followup: 0 };
      row[k] += n;
      arriving.set(day, row);
    };
    for (const d of p.due) if (d.channel === ch && (d.kind === "new" || d.kind === "followup")) add(d.day, d.kind, d.n);
    let lastNewArrival = p.today;
    for (const d of p.due) if (d.channel === ch && d.kind === "new" && d.day > lastNewArrival) lastNewArrival = d.day;
    if (wait.new === 0 && !p.due.some((d) => d.channel === ch && d.kind === "new")) clear[ch] = p.today;
    const rows: Record<Kind, number>[] = [];
    for (let i = 0; i < 366; i++) {
      const date = addDays(p.today, i);
      const a = arriving.get(date);
      if (a) { wait.new += a.new; wait.followup += a.followup; }
      const sent = { new: 0, followup: 0 };
      let room = p.total ? Math.max(0, Math.floor(p.total(ch, date, i))) : Infinity;
      for (const k of ["followup", "new"] as const) {
        sent[k] = Math.min(wait[k], room, Math.max(0, Math.floor(p.cap(ch, k, date, i))));
        wait[k] -= sent[k];
        room -= sent[k];
      }
      for (const after of p.followupDays[ch]) add(addDays(date, after), "followup", sent.new);
      if (i < p.days) rows.push(sent);
      if (!clear[ch] && wait.new === 0 && date >= lastNewArrival) clear[ch] = date;
      if (clear[ch] && i >= p.days) break;
    }
    return rows;
  });
  for (let i = 0; i < p.days; i++) {
    out.push({
      date: addDays(p.today, i),
      email_new: result[0][i].new, email_followup: result[0][i].followup,
      wa_new: result[1][i].new, wa_followup: result[1][i].followup,
    });
  }
  return { days: out, clear_by: clear };
}
