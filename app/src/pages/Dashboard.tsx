import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bell, ChartNoAxesColumn, ChevronRight, CloudOff, ListChecks, Mail, Megaphone } from "lucide-react";
import { q, supabase } from "../lib/supabase";
import { useStatus } from "../lib/hooks";
import { CHANNEL_LABEL, errorText, num, pct } from "../lib/format";
import { currentSubscription, pushSupported } from "../lib/push";
import { Page, PageHeader } from "../components/Layout";
import { OperatorStatus, type OperatorInfo } from "../components/operator";
import { LiveDot, PlanTop } from "../components/plan";
import { Badge, Button, Card, CardHeader, ChannelIcon, Empty, Progress, RowChevron, SectionTitle, Segmented, Skeleton, cx } from "../components/ui";

// deno-lint-ignore no-explicit-any
type Any = any;
type Range = "today" | "7d" | "30d" | "all";

export default function Dashboard() {
  const [range, setRange] = useState<Range>("7d");
  const stats = useQuery({
    queryKey: ["dashboard", range],
    queryFn: () => q<Any>(supabase.rpc("dashboard_stats", { p_range: range })),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const status = useStatus();
  const push = useQuery({ queryKey: ["push-sub"], queryFn: async () => !!(await currentSubscription()) });
  const s = stats.data;

  const checklist = (status.data?.checklist ?? []) as { done: boolean }[];
  const setupLeft = checklist.filter((c) => !c.done).length;

  const op = status.data?.operator as OperatorInfo | undefined;
  const askPush = pushSupported() && push.data === false;

  const quiet = (setupLeft > 0 || askPush || op) && (
    <Card className="divide-y divide-line">
      {op && <Link to="/settings#backup" aria-label="Who handles replies: open the backup settings" className={quietRow}><OperatorStatus op={op} className="w-full" right={<span className="self-center"><RowChevron /></span>} /></Link>}
      {askPush && <QuietRow to="/settings#notifications" icon={<Bell className="size-5" />} title="Turn on notifications" sub="A reply then reaches this device at once." />}
      {setupLeft > 0 && <QuietRow to="/settings#setup" icon={<ListChecks className="size-5" />} title="Finish the setup" sub={`${setupLeft} of ${checklist.length} steps left`} />}
    </Card>
  );

  return (
    <>
      <PageHeader title="Today" sub={new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })} right={<LiveDot />} />
      <Page className="space-y-4 lg:space-y-5">
        <PlanTop aside={quiet} />

        <SectionTitle className="pt-6 lg:pt-8" sub="Is the outreach working?" right={
          <Segmented<Range> value={range} onChange={setRange} className="w-full sm:w-auto" options={[
            { value: "today", label: "Today" }, { value: "7d", label: "7 days" }, { value: "30d", label: "30 days" }, { value: "all", label: "All" }]} />
        }>Results</SectionTitle>

        {!s ? (stats.error
          ? <Card><Empty icon={<CloudOff className="size-6" />} title="Could not load the results" sub={errorText(stats.error)} action={<Button onClick={() => stats.refetch()} loading={stats.isFetching}>Try again</Button>} /></Card>
          : <div role="status" aria-label="Loading" className="space-y-4"><Skeleton className="h-28 rounded-2xl" /><div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-80 rounded-2xl" /><Skeleton className="h-80 rounded-2xl" /></div></div>
        ) : (
          <div className={cx("space-y-4 transition-opacity lg:space-y-5", stats.isPlaceholderData && "opacity-60")}>
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line shadow-card lg:grid-cols-4">
              <Kpi label="Stores that replied" value={pct(s.cards.replied, s.cards.contacted)} sub={`${num(s.cards.replied)} of ${num(s.cards.contacted)} contacted`} />
              <Kpi label="Interested" value={pct(s.cards.positive, s.cards.contacted)} sub={`${num(s.cards.positive)} ${s.cards.positive === 1 ? "store" : "stores"}`} />
              <Kpi label="Orders won" value={num(s.cards.orders_won)} sub="Trial, full and repeat" />
              <Kpi label="Messages sent" value={num(s.cards.sent_in_range)} sub={range === "7d" ? "In the last 7 days" : `${num(s.cards.sent_7d)} in the last 7 days`} />
            </dl>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-5 lg:gap-5">
              <Funnel f={s.funnel} className="lg:col-span-3" />
              <Channels rows={s.channels as Any[]} className="lg:col-span-2" />
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:gap-5">
              <Mailboxes rows={s.senders as Any[]} />
              <RegionCard regions={s.regions} target={s.region_target} />
              <ResearchCard r={s.research} />
            </div>

            <Card className="grid divide-y divide-line lg:grid-cols-2 lg:divide-x lg:divide-y-0">
              <Best title="Best kinds of store" sub="By reply rate, stores first contacted in this time" empty="No store was contacted in this time."
                rows={(s.segments as Any[]).slice(0, 6).map((g) => ({ name: segmentName(g.segment), rate: pct(g.replied, g.contacted), sub: `${num(g.contacted)} contacted, ${num(g.positive)} interested` }))} />
              <Best title="Best subject lines" sub="First emails only" empty="No campaign email was sent in this time."
                rows={(s.subjects as Any[]).slice(0, 6).map((g) => ({ name: subjectText(g.subject), full: g.subject, rate: pct(g.replied, g.sent), sub: `${num(g.sent)} sent` }))} />
            </Card>
          </div>
        )}
        <Card className="lg:hidden"><QuietRow to="/campaigns" icon={<Megaphone className="size-5" />} title="Campaigns" sub="The message sequences" /></Card>
      </Page>
    </>
  );
}

const quietRow = "flex w-full items-center gap-3 px-4 py-3 text-left transition first:rounded-t-2xl last:rounded-b-2xl hover:bg-sand/50 sm:px-5";

function QuietRow({ to, icon, title, sub }: { to: string; icon: ReactNode; title: string; sub: string }) {
  return (
    <Link to={to} className={quietRow}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sand text-ink/70">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium leading-snug">{title}</span><span className="block text-[13px] text-muted">{sub}</span></span>
      <RowChevron />
    </Link>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="bg-paper px-4 py-4 sm:px-5">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-1 text-[32px] font-semibold leading-none tracking-tight tabular-nums">{value}</dd>
      <dd className="mt-2 text-xs text-muted">{sub}</dd>
    </div>
  );
}

/** Each step as a share of the stores contacted. */
function Funnel({ f, className }: { f: Any; className?: string }) {
  const steps = [
    ["Contacted", f.contacted], ["Replied", f.replied], ["Interested", f.interested], ["Line sheet sent", f.line_sheet_sent],
    ["Trial order", f.trial_order], ["Ordered", f.ordered], ["Reordered", f.reordered],
  ] as [string, number][];
  const max = Math.max(1, ...steps.map(([, n]) => n));
  return (
    <Card className={cx("flex flex-col", className)}>
      <CardHeader title="From first message to order" sub="Stores first contacted in this time" />
      {!f.contacted ? <Empty icon={<ChartNoAxesColumn className="size-6" />} title="No store was contacted in this time" sub="Choose a longer time above." /> : (
        <ol className="flex flex-1 flex-col justify-between gap-1 px-4 pb-4 sm:px-5 sm:pb-5">
          {steps.map(([label, n], i) => (
            <li key={label} className="grid grid-cols-[6.75rem_1fr_3rem] items-center gap-3 py-1 sm:grid-cols-[8rem_1fr_3.5rem]">
              <span className={cx("text-sm", !n && "text-muted")}>{label}</span>
              <span className="flex h-7 items-center gap-2">
                {n > 0 && <span className="h-full rounded-r-[4px] bg-maroon transition-[width] duration-300" style={{ width: `max(4px, calc((100% - 2.5rem) * ${n / max}))` }} />}
                <span className={cx("text-sm tabular-nums", n ? "font-semibold" : "text-muted")}>{num(n)}</span>
              </span>
              <span className="text-right text-[13px] tabular-nums text-muted">{i === 0 ? "" : pct(n, f.contacted)}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function Channels({ rows, className }: { rows: Any[]; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader title="Channels" sub="Which way reaches stores best" />
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((c) => {
          const high = c.sent > 20 && c.bounced_failed / c.sent > 0.03;
          // Some stores write more than once, so replies can be more than the stores contacted: then a share means nothing.
          const rate = c.replies <= c.leads_contacted ? pct(c.replies, c.leads_contacted) : "";
          return (
            <li key={c.channel} className="px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2 text-[15px] font-medium"><ChannelIcon channel={c.channel} className="size-[18px]" />{CHANNEL_LABEL[c.channel]}<span className="ml-auto text-sm font-normal tabular-nums text-muted">{num(c.sent)} sent</span></div>
              <dl className="mt-2.5 grid grid-cols-4 gap-2">
                <Fact label="Delivered" value={c.channel === "whatsapp" && c.sent > 0 && !c.delivered ? "–" : num(c.delivered)} />
                <Fact label="Bounced" value={num(c.bounced_failed)} bad={high} />
                <Fact label="Replies" value={num(c.replies)} extra={rate && rate !== "–" ? rate : ""} />
                <Fact label="Positive" value={num(c.positive)} />
              </dl>
              {high && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-bad"><AlertTriangle className="size-4 shrink-0" />{pct(c.bounced_failed, c.sent)} bounced. Above 3% is too high.</p>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Fact({ label, value, extra, bad }: { label: string; value: string; extra?: string; bad?: boolean }) {
  return <div className="flex flex-col-reverse justify-end"><dt className="text-xs text-muted">{label}</dt><dd className={cx("text-lg font-semibold leading-tight tabular-nums", bad && "text-bad")}>{value}{extra && <span className="ml-1 text-xs font-normal text-muted">{extra}</span>}</dd></div>;
}

function Mailboxes({ rows }: { rows: Any[] }) {
  return (
    <Card>
      <CardHeader title="Mailboxes" sub="Warm-up and today's limits" right={<Link to="/settings#mailboxes" className="-my-2 -mr-2 inline-flex h-10 items-center rounded-lg px-2 text-[13px] font-medium text-maroon hover:bg-sand">Manage</Link>} />
      {rows.length === 0 ? <Empty icon={<Mail className="size-6" />} title="No mailbox connected yet" sub="Emails start when you connect one." /> : (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((m) => (
            <li key={m.id} className="px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <span className="min-w-0 break-all text-sm font-medium">{m.email}</span>
                {m.paused ? <Badge tone="bad">Paused</Badge> : !m.cold_enabled ? <Badge>Warm-up only</Badge> : m.token_status !== "ok" ? <Badge tone="bad">Reconnect</Badge> : <Badge tone="ok">Sending</Badge>}
              </div>
              <div className="my-2.5"><Progress value={m.sent_today} max={Math.max(m.today_cap, m.sent_today, 1)} tone={m.paused ? "bad" : "maroon"} label="Sent today" /></div>
              <div className="flex flex-wrap justify-between gap-x-3 text-[13px] tabular-nums text-muted">
                <span>{num(m.sent_today)} sent today{m.today_cap > 0 ? `, limit ${num(m.today_cap)}` : ""}</span>
                <span>Day {m.warmup_day}</span>
                <span className={cx(m.bounce_rate > 3 && "font-medium text-bad")}>{m.bounce_rate}% bounced</span>
              </div>
              {m.paused && m.pause_reason && <div className="mt-1.5 break-words text-[13px] text-bad">{m.pause_reason}</div>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ResearchCard({ r }: { r: Any }) {
  return (
    <Link to="/stores" className="block rounded-2xl">
      <Card className="h-full transition hover:border-muted/50">
        <CardHeader title="Store research" sub="Finished today" right={<ChevronRight className="size-4 text-muted" />} />
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          <div className="flex items-baseline gap-1.5 tabular-nums"><span className="text-[32px] font-semibold leading-none tracking-tight">{num(r.completed_today)}</span><span className="text-sm text-muted">of {num(r.target_completed)}</span></div>
          <div className="mt-3"><Progress value={r.completed_today} max={r.target_completed} tone="gold" label="Stores finished today" /></div>
          <p className="mt-2 text-[13px] text-muted">{num(r.completed_today_india)} India, {num(r.completed_today_international)} international</p>
          <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3">
            <Fact label="To review" value={num(r.suspicious_waiting)} />
            <Fact label="To contact" value={num(r.waiting_to_contact)} />
            <Fact label="Found today" value={num(r.gathered_today)} />
          </dl>
        </div>
      </Card>
    </Link>
  );
}

function RegionCard({ regions, target }: { regions: Any[]; target: { india: number; international: number } }) {
  const india = regions.find((r) => r.region === "india") ?? { contacted: 0, replied: 0 };
  const intl = regions.find((r) => r.region === "international") ?? { contacted: 0, replied: 0 };
  const total = india.contacted + intl.contacted;
  const share = total ? Math.round((100 * india.contacted) / total) : 0;
  const row = (name: string, dot: string, r: Any, part: number, goal: number) => (
    <div className="flex items-start gap-2.5 py-3">
      <span className={cx("mt-1.5 size-2.5 shrink-0 rounded-[3px]", dot)} />
      <div className="min-w-0 flex-1"><div className="text-sm font-medium">{name}</div><div className="text-[13px] text-muted">{num(r.contacted)} contacted, {pct(r.replied, r.contacted)} replied</div></div>
      <div className="text-right tabular-nums"><div className="text-lg font-semibold leading-tight">{total ? `${part}%` : "–"}</div><div className="text-xs text-muted">target {goal}%</div></div>
    </div>
  );
  return (
    <Card>
      <CardHeader title="India and international" sub="Stores contacted. The mark is the target." />
      <div className="px-4 pb-2 sm:px-5">
        <div className="relative py-1.5">
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-sand">
            {total > 0 && <>{share > 0 && <div className="bg-maroon" style={{ width: `${share}%` }} />}{share < 100 && <div className="flex-1 bg-email-followup" />}</>}
          </div>
          <span title={`Target: ${target.india}% India`} className="absolute inset-y-0 w-0.5 rounded bg-ink ring-2 ring-paper" style={{ left: `calc(${target.india}% - 1px)` }} />
        </div>
        <div className="mt-1 divide-y divide-line">
          {row("India", "bg-maroon", india, share, target.india)}
          {row("International", "bg-email-followup", intl, 100 - share, target.international)}
        </div>
      </div>
    </Card>
  );
}

function Best({ title, sub, rows, empty }: { title: string; sub: string; empty: string; rows: { name: string; full?: string; rate: string; sub: string }[] }) {
  return (
    <div className="pb-2">
      <CardHeader title={title} sub={sub} />
      {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted sm:px-5">{empty}</p> : (
        <ol>
          {rows.map((g, i) => (
            <li key={i} className="flex items-start justify-between gap-4 px-4 py-2 sm:px-5" title={g.full}>
              <span className="min-w-0"><span className="block break-words text-sm font-medium">{g.name}</span><span className="block text-[13px] text-muted">{g.sub}</span></span>
              <span className="shrink-0 text-right"><span className="block text-sm font-semibold tabular-nums">{g.rate}</span><span className="block text-xs text-muted">replied</span></span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const segmentName = (s: string) => { if (/^unsegmented$/i.test(s)) return "Type not set"; const t = s.replace(/_/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };

/** A subject as a store sees it: the first of its versions, with the store's own details named in brackets. */
function subjectText(raw: string): string {
  const fields = (raw ?? "").replace(/\{(\w+)\}/g, (_, k: string) => `[${k.replace(/_/g, " ")}]`);
  return fields.replace(/\{([^{}|]*)\|[^{}]*\}/g, "$1");
}
