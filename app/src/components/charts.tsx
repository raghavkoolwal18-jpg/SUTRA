import { useState } from "react";
import { Table2 } from "lucide-react";
import { cx } from "./ui";

export interface DayBar {
  key: string;
  /** Short axis label, e.g. "12" or "Today". */
  label: string;
  /** Full label for the tooltip and table, e.g. "Sat 12 Dec". */
  fullLabel: string;
  value: number;
  target: number | null;
  details: { label: string; value: number }[];
}

/** Clean axis maximum: 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10ⁿ. */
function niceCeil(v: number): number {
  if (v <= 5) return 5;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * One series of daily columns with a dashed target line.
 * Single series, so no legend: the card title says what is plotted.
 * Every bar has a hover/focus tooltip, and the same numbers are in the table view.
 */
export function DailyBars({ data, valueLabel, targetLabel = "Target" }: { data: DayBar[]; valueLabel: string; targetLabel?: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const target = data.length ? data[data.length - 1].target : null;
  const top = niceCeil(Math.max(1, ...data.map((d) => Math.max(d.value, d.target ?? 0))) * 1.1);
  const ticks = [0, top / 2, top].filter((t) => Number.isInteger(t));
  const n = data.length;

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 h-10 lg:h-8 text-[13px] text-muted transition hover:bg-sand hover:text-ink">
          <Table2 className="size-3.5" />{table ? "Chart" : "Table"}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted">
            <th className="py-1 font-medium">Day</th>
            <th className="py-1 text-right font-medium">{valueLabel}</th>
            {data[0]?.details.map((d) => <th key={d.label} className="py-1 text-right font-medium">{d.label}</th>)}
            <th className="py-1 text-right font-medium">{targetLabel}</th>
          </tr></thead>
          <tbody className="tabular-nums">
            {[...data].reverse().map((d) => (
              <tr key={d.key} className="border-t border-line">
                <td className="py-1.5">{d.fullLabel}</td>
                <td className="py-1.5 text-right font-medium">{d.value}</td>
                {d.details.map((x) => <td key={x.label} className="py-1.5 text-right">{x.value}</td>)}
                <td className="py-1.5 text-right text-muted">{d.target ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="flex gap-2">
          {/* y-axis ticks */}
          <div className="relative h-44 w-6 shrink-0 text-right text-[11px] tabular-nums text-muted">
            {ticks.map((t) => (
              <span key={t} className="absolute right-0" style={{ bottom: `${(100 * t) / top}%`, transform: "translateY(50%)" }}>{t}</span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-44">
              {/* hairline gridlines, solid and recessive */}
              {ticks.map((t) => <div key={t} className="pointer-events-none absolute inset-x-0 h-px bg-line" style={{ bottom: `${(100 * t) / top}%` }} />)}
              {/* columns: the whole slot is the hit target */}
              <div className="absolute inset-0 flex items-end">
                {data.map((d, i) => (
                  <button key={d.key} type="button"
                    aria-label={`${d.fullLabel}: ${d.value} ${valueLabel.toLowerCase()}${d.target !== null ? `, ${targetLabel.toLowerCase()} ${d.target}` : ""}${d.details.map((x) => `, ${x.label.toLowerCase()} ${x.value}`).join("")}`}
                    onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}
                    onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                    onClick={() => setActive(active === i ? null : i)}
                    className="flex h-full flex-1 items-end justify-center px-[1px] outline-none focus-visible:bg-sand/50">
                    {d.value > 0 && (
                      <div className={cx("w-full max-w-[24px] rounded-t-[4px] bg-maroon transition-opacity", active !== null && active !== i && "opacity-45")}
                        style={{ height: `max(2px, ${(100 * d.value) / top}%)` }} />
                    )}
                  </button>
                ))}
              </div>
              {/* target: 1.5px dashed reference line over the bars, named at its end */}
              {target !== null && target > 0 && (
                <div className="pointer-events-none absolute inset-x-0 text-muted" style={{ bottom: `${(100 * target) / top}%` }}>
                  <div className="h-[1.5px] w-full" style={{ backgroundImage: "linear-gradient(to right, currentColor 6px, transparent 6px)", backgroundSize: "10px 1.5px", backgroundRepeat: "repeat-x" }} />
                  <span className="absolute -top-4 right-0 rounded bg-paper/90 px-1 text-[11px] leading-4">{targetLabel} {target}</span>
                </div>
              )}
              {/* tooltip: value first, then the details */}
              {active !== null && data[active] && (
                <div className={cx("pointer-events-none absolute top-0 z-10 min-w-36 rounded-xl bg-paper px-3 py-2.5 text-xs shadow-pop ring-1 ring-line",
                  active < 2 ? "translate-x-0" : active > n - 3 ? "-translate-x-full" : "-translate-x-1/2")}
                  style={{ left: `${(100 * (active < 2 ? active : active > n - 3 ? active + 1 : active + 0.5)) / n}%` }}>
                  <div className="text-muted">{data[active].fullLabel}</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="h-0.5 w-3 rounded bg-maroon" />
                    <span className="text-base font-semibold text-ink">{data[active].value}</span>
                    <span className="text-muted">{valueLabel.toLowerCase()}</span>
                  </div>
                  {data[active].details.map((x) => (
                    <div key={x.label} className="mt-0.5 flex justify-between gap-3"><span className="text-muted">{x.label}</span><span className="font-medium tabular-nums text-ink">{x.value}</span></div>
                  ))}
                  {data[active].target !== null && <div className="mt-0.5 flex justify-between gap-3"><span className="text-muted">{targetLabel}</span><span className="font-medium tabular-nums text-ink">{data[active].target}</span></div>}
                </div>
              )}
            </div>
            {/* x-axis labels sit inside the chart box */}
            <div className="mt-1 flex">
              {data.map((d, i) => (
                <div key={d.key} className={cx("flex-1 text-center text-[11px] tabular-nums text-muted", i === n - 1 && "font-medium text-ink")}>
                  {i === n - 1 || i % 2 === (n - 1) % 2 ? d.label : ""}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface StackSeries { key: string; label: string; /** Tailwind background class. */ color: string }
export interface StackDay { key: string; label: string; fullLabel: string; values: number[] }

/**
 * One stacked column per day, series bottom to top, with a legend. Every column has a hover/focus/tap
 * tooltip, and the same numbers are in the table view. `title` names the chart for screen readers.
 */
export function StackedDays({ data, series, title, totalLabel }: { data: StackDay[]; series: StackSeries[]; title: string; totalLabel: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const total = (d: StackDay) => d.values.reduce((a, b) => a + b, 0);
  const top = niceCeil(Math.max(1, ...data.map(total)));
  const ticks = [0, top / 2, top].filter((t) => Number.isInteger(t));
  const n = data.length;
  const hit = active !== null ? data[active] : undefined;
  return (
    <div>
      <div className="mb-3 flex items-start justify-between gap-2">
        <ul className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1.5 pt-1 text-xs text-ink/75 sm:gap-x-5">
          {series.map((s) => <li key={s.key} className="inline-flex items-center gap-1.5"><span className={cx("size-2.5 rounded-[3px]", s.color)} />{s.label}</li>)}
        </ul>
        <button type="button" aria-pressed={table} onClick={() => setTable(!table)} className="-mr-2 -mt-1 inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 h-10 lg:h-8 text-[13px] text-muted transition hover:bg-sand hover:text-ink">
          <Table2 className="size-3.5" />{table ? "Chart" : "Table"}
        </button>
      </div>
      {table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead><tr className="text-left text-[11px] tracking-tight text-muted sm:text-xs sm:tracking-normal">
              <th className="py-1 font-medium">Day</th>
              {series.map((s) => <th key={s.key} className="py-1 pl-1 text-right align-bottom sm:pl-2 font-medium">{s.label}</th>)}
              <th className="py-1 pl-1 text-right align-bottom sm:pl-2 font-medium">Total</th>
            </tr></thead>
            <tbody className="tabular-nums">
              {data.map((d) => (
                <tr key={d.key} className="border-t border-line">
                  <td className="whitespace-nowrap py-1.5">{d.label === "Today" ? d.label : d.fullLabel}</td>
                  {d.values.map((v, i) => <td key={series[i].key} className="py-1.5 text-right">{v}</td>)}
                  <td className="py-1.5 text-right font-medium">{total(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-2" role="group" aria-label={title}>
          <div className="relative h-44 w-7 shrink-0 text-right text-[11px] tabular-nums text-muted" aria-hidden="true">
            {ticks.map((t) => <span key={t} className="absolute right-0" style={{ bottom: `${(100 * t) / top}%`, transform: "translateY(50%)" }}>{t}</span>)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-44">
              {ticks.map((t) => <div key={t} className="pointer-events-none absolute inset-x-0 h-px bg-line" style={{ bottom: `${(100 * t) / top}%` }} />)}
              <div className="absolute inset-0 flex items-end">
                {data.map((d, i) => (
                  <button key={d.key} type="button"
                    aria-label={`${d.fullLabel}: ${total(d)} ${totalLabel}. ${series.map((s, j) => `${s.label} ${d.values[j]}`).join(", ")}`}
                    onPointerEnter={() => setActive(i)} onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
                    onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                    className="flex h-full min-w-0 flex-1 items-end justify-center px-[2px] outline-none focus-visible:bg-sand/50">
                    {total(d) > 0 && (
                      <div className={cx("flex w-full max-w-[24px] flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px] transition-opacity", active !== null && active !== i && "opacity-45")}
                        style={{ height: `max(4px, ${(100 * total(d)) / top}%)` }}>
                        {series.map((s, j) => d.values[j] > 0 && <div key={s.key} className={cx("min-h-[2px]", s.color)} style={{ flex: `${d.values[j]} 1 0px` }} />)}
                      </div>
                    )}
                  </button>
                ))}
              </div>
              {hit && active !== null && (
                <div className={cx("pointer-events-none absolute top-0 z-10 w-52 rounded-xl bg-paper px-3 py-2.5 text-xs shadow-pop ring-1 ring-line",
                  active < n / 3 ? "translate-x-0" : active >= (2 * n) / 3 ? "-translate-x-full" : "-translate-x-1/2")}
                  style={{ left: `${(100 * (active + 0.5)) / n}%` }} aria-hidden="true">
                  <div className="text-muted">{hit.fullLabel}</div>
                  <div className="mt-0.5"><span className="text-base font-semibold text-ink">{total(hit)}</span> <span className="text-muted">{totalLabel}</span></div>
                  {series.map((s, j) => (
                    <div key={s.key} className="mt-0.5 flex items-center gap-1.5">
                      <span className={cx("h-0.5 w-3 rounded", s.color)} /><span className="text-muted">{s.label}</span>
                      <span className="ml-auto pl-3 font-medium tabular-nums text-ink">{hit.values[j]}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-1 flex" aria-hidden="true">
              {data.map((d, i) => (
                <div key={d.key} className={cx("flex min-w-0 flex-1 justify-center whitespace-nowrap text-[11px] tabular-nums text-muted", i === 0 && "font-medium text-ink")}>
                  {i % 2 === 0 ? d.label : ""}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
