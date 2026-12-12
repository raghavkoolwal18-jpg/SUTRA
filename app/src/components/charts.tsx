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
        <button type="button" onClick={() => setTable(!table)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted hover:bg-sand/70">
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
          <div className="relative h-36 w-6 shrink-0 text-right text-[10px] tabular-nums text-muted">
            {ticks.map((t) => (
              <span key={t} className="absolute right-0" style={{ bottom: `${(100 * t) / top}%`, transform: "translateY(50%)" }}>{t}</span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-36">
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
                      <div className={cx("w-full max-w-[24px] rounded-t-[4px] bg-maroon transition-opacity", active === i && "opacity-75")}
                        style={{ height: `max(2px, ${(100 * d.value) / top}%)` }} />
                    )}
                  </button>
                ))}
              </div>
              {/* target: 1.5px dashed reference line over the bars, named at its end */}
              {target !== null && target > 0 && (
                <div className="pointer-events-none absolute inset-x-0 text-muted" style={{ bottom: `${(100 * target) / top}%` }}>
                  <div className="h-[1.5px] w-full" style={{ backgroundImage: "linear-gradient(to right, currentColor 6px, transparent 6px)", backgroundSize: "10px 1.5px", backgroundRepeat: "repeat-x" }} />
                  <span className="absolute -top-4 right-0 rounded bg-paper/90 px-1 text-[10px] leading-4">{targetLabel} {target}</span>
                </div>
              )}
              {/* tooltip: value first, then the details */}
              {active !== null && data[active] && (
                <div className={cx("pointer-events-none absolute top-0 z-10 min-w-36 rounded-xl border border-line bg-paper/95 px-3 py-2 text-xs shadow-lg",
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
                <div key={d.key} className={cx("flex-1 text-center text-[10px] tabular-nums text-muted", i === n - 1 && "font-medium text-ink")}>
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
