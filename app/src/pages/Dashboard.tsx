import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight, Megaphone, Sparkles, Store as StoreIcon } from "lucide-react";
import { q, supabase } from "../lib/supabase";
import { useStatus } from "../lib/hooks";
import { CHANNEL_LABEL, num, pct } from "../lib/format";
import { currentSubscription, pushSupported } from "../lib/push";
import { Page, PageHeader } from "../components/Layout";
import { OperatorStatus, type OperatorInfo } from "../components/operator";
import { Badge, Card, CardHeader, ChannelIcon, Loading, Progress, Segmented, Stat, cx } from "../components/ui";

// deno-lint-ignore no-explicit-any
type Any = any;
type Range = "today" | "7d" | "30d" | "all";

export default function Dashboard() {
  const nav = useNavigate();
  const [range, setRange] = useState<Range>("7d");
  const stats = useQuery({
    queryKey: ["dashboard", range],
    queryFn: () => q<Any>(supabase.rpc("dashboard_stats", { p_range: range })),
    refetchInterval: 60_000,
  });
  const status = useStatus();
  const push = useQuery({ queryKey: ["push-sub"], queryFn: async () => !!(await currentSubscription()) });
  const s = stats.data;

  const todayTotal = s ? s.today.email + s.today.whatsapp + s.today.instagram : 0;
  const target = s?.cards.daily_touch_target ?? 500;
  const checklist = (status.data?.checklist ?? []) as { done: boolean }[];
  const setupLeft = checklist.filter((c) => !c.done).length;

  return (
    <>
      <PageHeader title="Today" sub={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
        right={<Segmented<Range> value={range} onChange={setRange} className="hidden sm:flex" options={[
          { value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "all", label: "All" }]} />} />
      <Page className="space-y-4">
        <Segmented<Range> value={range} onChange={setRange} className="sm:hidden" options={[
          { value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "all", label: "All" }]} />

        {setupLeft > 0 && (
          <Card className="flex items-center gap-3 border-gold/50 bg-gold-soft/60 p-4 cursor-pointer" onClick={() => nav("/settings")}>
            <Sparkles className="size-5 text-gold" />
            <div className="flex-1 text-sm"><b>Finish setup:</b> {setupLeft} of {checklist.length} steps left</div>
            <ChevronRight className="size-4 text-muted" />
          </Card>
        )}
        {pushSupported() && push.data === false && (
          <Card className="flex items-center gap-3 p-4 cursor-pointer" onClick={() => nav("/settings#notifications")}>
            <Bell className="size-5 text-maroon" />
            <div className="flex-1 text-sm">Turn on notifications on this phone so replies reach you instantly.</div>
            <ChevronRight className="size-4 text-muted" />
          </Card>
        )}

        {status.data?.operator && (
          <button type="button" className="block w-full text-left" onClick={() => nav("/settings#backup")} aria-label="Who handles replies: open the backup settings">
            <OperatorStatus op={status.data.operator as OperatorInfo} className="bg-paper" right={<ChevronRight className="mt-0.5 size-4 shrink-0 text-muted" />} />
          </button>
        )}

        {!s ? <Loading /> : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Card className="col-span-2 p-4">
                <div className="flex items-baseline justify-between">
                  <div className="text-xs text-muted">Touches today</div>
                  <div className="text-xs text-muted">target {num(target)}</div>
                </div>
                <div className="mt-1 text-5xl font-semibold leading-none tracking-tight">{num(todayTotal)}</div>
                <div className="mt-2"><Progress value={todayTotal} max={target} /></div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  {(["email", "whatsapp", "instagram"] as const).filter((c) => c !== "instagram" || (status.data?.settings?.dm_daily_cap ?? 0) > 0).map((c) => (
                    <div key={c} className="flex items-center gap-1.5">
                      <ChannelIcon channel={c} />
                      <span className="font-medium">{num(s.today[c])}</span>
                      <span className="text-muted">{c === "email" ? `· ${num(s.today.queued_email)} queued` : c === "instagram" ? "DMs" : ""}</span>
                    </div>
                  ))}
                </div>
              </Card>
              <Stat label="Waiting for you" value={num(s.cards.waiting_action)} sub={`${num(s.cards.drafts_waiting)} drafts to approve`} onClick={() => nav("/inbox")} />
              <Stat label="Replies today" value={num(s.cards.replies_today)} sub={`${num(s.cards.replies_in_range)} in range`} onClick={() => nav("/inbox")} />
              <Stat label="Reply rate" value={pct(s.cards.replied, s.cards.contacted)} sub={`${num(s.cards.replied)} of ${num(s.cards.contacted)} contacted`} />
              <Stat label="Interested" value={pct(s.cards.positive, s.cards.contacted)} sub={`${num(s.cards.positive)} stores`} />
              <Stat label="Orders won" value={num(s.cards.orders_won)} sub="trial + full + repeat" />
              <Stat label="Sent in range" value={num(s.cards.sent_in_range)} sub={`${num(s.cards.sent_7d)} in 7 days`} />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <ResearchCard r={s.research} onOpen={() => nav("/stores")} />
              <RegionCard regions={s.regions} target={s.region_target} />
            </div>

            <Card>
              <CardHeader title="Channels" sub="In the selected range" />
              <div className="overflow-x-auto px-4 pb-4">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted">
                    <tr className="text-left"><th className="py-1.5 font-medium">Channel</th><th className="font-medium">Sent</th><th className="font-medium">Delivered</th><th className="font-medium">Bounced</th><th className="font-medium">Replies</th><th className="font-medium">Positive</th></tr>
                  </thead>
                  <tbody>
                    {(s.channels as Any[]).map((c) => (
                      <tr key={c.channel} className="border-t border-line">
                        <td className="py-2"><span className="flex items-center gap-2"><ChannelIcon channel={c.channel} />{CHANNEL_LABEL[c.channel]}</span></td>
                        <td>{num(c.sent)}</td><td>{num(c.delivered)}</td>
                        <td className={cx(c.sent > 20 && c.bounced_failed / c.sent > 0.03 && "text-bad font-medium")}>{num(c.bounced_failed)}</td>
                        <td>{num(c.replies)} <span className="text-xs text-muted">{pct(c.replies, c.leads_contacted)}</span></td>
                        <td>{num(c.positive)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              <Funnel f={s.funnel} />
              <Card>
                <CardHeader title="Mailboxes" sub="Warm-up and today's caps" right={<button className="text-xs text-maroon" onClick={() => nav("/settings#mailboxes")}>Manage</button>} />
                <div className="divide-y divide-line px-4 pb-3">
                  {(s.senders as Any[]).length === 0 && <div className="py-6 text-center text-sm text-muted">No mailbox connected yet.</div>}
                  {(s.senders as Any[]).map((m) => (
                    <div key={m.id} className="py-2.5">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate">{m.email}</span>
                        {m.paused ? <Badge tone="bad">Paused</Badge> : !m.cold_enabled ? <Badge>Warm-up only</Badge> : m.token_status !== "ok" ? <Badge tone="bad">Reconnect</Badge> : <Badge tone="ok">Sending</Badge>}
                      </div>
                      <div className="mt-1.5 flex items-center gap-3 text-xs text-muted">
                        <div className="flex-1"><Progress value={m.sent_today} max={m.today_cap || 1} tone={m.paused ? "bad" : "maroon"} /></div>
                        <span>{m.sent_today}/{m.today_cap}</span>
                        <span>day {m.warmup_day}</span>
                        <span className={cx(m.bounce_rate > 3 && "text-bad font-medium")}>{m.bounce_rate}% bounce</span>
                      </div>
                      {m.paused && m.pause_reason && <div className="mt-1 text-xs text-bad">{m.pause_reason}</div>}
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Best segments" sub="Reply rate of stores first contacted in range" />
                <div className="px-4 pb-4 space-y-2">
                  {(s.segments as Any[]).slice(0, 6).map((g) => (
                    <div key={g.segment} className="flex items-center justify-between text-sm">
                      <span className="truncate">{g.segment}</span>
                      <span className="text-muted">{pct(g.replied, g.contacted)} · {g.contacted} sent · {g.positive} interested</span>
                    </div>
                  ))}
                  {(s.segments as Any[]).length === 0 && <div className="text-sm text-muted">Nothing sent in this range yet.</div>}
                </div>
              </Card>
              <Card>
                <CardHeader title="Best subject lines" sub="First emails only" />
                <div className="px-4 pb-4 space-y-2">
                  {(s.subjects as Any[]).slice(0, 6).map((g, i) => (
                    <div key={i} className="flex items-center justify-between gap-3 text-sm">
                      <span className="truncate">{g.subject}</span>
                      <span className="shrink-0 text-muted">{pct(g.replied, g.sent)} of {g.sent}</span>
                    </div>
                  ))}
                  {(s.subjects as Any[]).length === 0 && <div className="text-sm text-muted">No campaign emails in this range yet.</div>}
                </div>
              </Card>
            </div>

            <Card className="flex items-center gap-3 p-4 cursor-pointer lg:hidden" onClick={() => nav("/campaigns")}>
              <Megaphone className="size-5 text-maroon" />
              <div className="flex-1 text-sm font-medium">Campaigns</div>
              <ChevronRight className="size-4 text-muted" />
            </Card>
          </>
        )}
      </Page>
    </>
  );
}

function ResearchCard({ r, onOpen }: { r: Any; onOpen: () => void }) {
  return (
    <Card className="cursor-pointer" onClick={onOpen}>
      <CardHeader title={<span className="flex items-center gap-2"><StoreIcon className="size-4 text-gold" />Store research</span>} sub="Completed today vs target" right={<ChevronRight className="size-4 text-muted" />} />
      <div className="px-4 pb-4">
        <div className="flex items-baseline gap-2">
          <span className="text-3xl font-semibold leading-none">{r.completed_today}</span>
          <span className="text-sm text-muted">/ {r.target_completed}</span>
          <span className="ml-auto text-xs text-muted">🇮🇳 {r.completed_today_india} · 🌍 {r.completed_today_international}</span>
        </div>
        <div className="mt-2"><Progress value={r.completed_today} max={r.target_completed} tone="gold" /></div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-xl bg-sand/60 p-2"><div className="text-lg font-semibold">{r.suspicious_waiting}</div><div className="text-muted">to review</div></div>
          <div className="rounded-xl bg-sand/60 p-2"><div className="text-lg font-semibold">{r.waiting_to_contact}</div><div className="text-muted">ready to contact</div></div>
          <div className="rounded-xl bg-sand/60 p-2"><div className="text-lg font-semibold">{r.gathered_today}</div><div className="text-muted">gathered today</div></div>
        </div>
      </div>
    </Card>
  );
}

function RegionCard({ regions, target }: { regions: Any[]; target: { india: number; international: number } }) {
  const india = regions.find((r) => r.region === "india") ?? { contacted: 0, replied: 0 };
  const intl = regions.find((r) => r.region === "international") ?? { contacted: 0, replied: 0 };
  const total = india.contacted + intl.contacted;
  const indiaShare = total ? Math.round((100 * india.contacted) / total) : 0;
  return (
    <Card>
      <CardHeader title="India vs international" sub={`Target ${target.india}/${target.international}`} />
      <div className="px-4 pb-4">
        <div className="flex h-3 overflow-hidden rounded-full bg-sand">
          <div className="bg-maroon" style={{ width: `${total ? indiaShare : target.india}%`, opacity: total ? 1 : 0.25 }} />
          <div className="bg-gold" style={{ width: `${total ? 100 - indiaShare : target.international}%`, opacity: total ? 1 : 0.25 }} />
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><div className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-maroon" />India {total ? `${indiaShare}%` : ""}</div><div className="text-xs text-muted">{india.contacted} contacted · {pct(india.replied, india.contacted)} replied</div></div>
          <div><div className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-gold" />International {total ? `${100 - indiaShare}%` : ""}</div><div className="text-xs text-muted">{intl.contacted} contacted · {pct(intl.replied, intl.contacted)} replied</div></div>
        </div>
      </div>
    </Card>
  );
}

function Funnel({ f }: { f: Any }) {
  const steps = [
    ["Contacted", f.contacted], ["Replied", f.replied], ["Interested", f.interested], ["Line sheet sent", f.line_sheet_sent],
    ["Trial order", f.trial_order], ["Ordered", f.ordered], ["Reordered", f.reordered],
  ] as [string, number][];
  const max = Math.max(1, f.contacted);
  return (
    <Card>
      <CardHeader title="Funnel" sub="Stores first contacted in range" />
      <div className="space-y-2 px-4 pb-4">
        {steps.map(([label, n]) => (
          <div key={label} className="flex items-center gap-3 text-sm">
            <div className="w-28 shrink-0 text-xs text-muted">{label}</div>
            <div className="h-6 flex-1 overflow-hidden rounded-lg bg-sand/60">
              <div className="flex h-full items-center rounded-lg bg-maroon/85 px-2 text-xs text-white" style={{ width: `${Math.max(n ? 8 : 0, (100 * n) / max)}%` }}>{n || ""}</div>
            </div>
            <div className="w-10 shrink-0 text-right text-xs text-muted">{label === "Contacted" ? "" : pct(n, f.contacted)}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}
