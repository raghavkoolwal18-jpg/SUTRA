import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, ChevronRight, CircleCheck, CloudOff, Info, Mail, MessageCircle, OctagonAlert, PauseCircle } from "lucide-react";
import { api } from "../lib/api";
import { CHANNEL_LABEL, errorText, flag, num, place } from "../lib/format";
import { type LiveCounts, repliesWaiting, useCounts } from "../lib/hooks";
import { StackedDays, type StackSeries } from "./charts";
import { since } from "./operator";
import { Badge, Button, Card, CardHeader, Empty, Ring, RowChevron, Segmented, Skeleton, SkeletonList, StoreAvatar, cx } from "./ui";

interface PlanItem { message_id: string; lead_id: string; store: string; city: string | null; country: string | null; kind: "new" | "followup" | "reply"; what: string }
interface PlanAlert { key: string; level: "bad" | "warn" | "info"; title: string; body: string; url: string }
interface ChannelPlan { new_cap: number; new_sent: number; followup_cap: number; followup_sent: number; backlog_new: number; backlog_followup: number; next: PlanItem[] }
interface Plan {
  generated_at: string;
  alerts: PlanAlert[];
  email: ChannelPlan & { paused: boolean; pause_reason: string | null; next_send_at: string | null };
  whatsapp: ChannelPlan & { paused: boolean; replies_sent: number; last_sent_at: string | null };
  forecast: { date: string; email_new: number; email_followup: number; wa_new: number; wa_followup: number }[];
  clear_by: { email: string | null; whatsapp: string | null };
  summary: string;
}

const IST = "Asia/Kolkata";
const istDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: IST });

/** A date from the plan ("2026-12-22") as "Tue, 22 Dec", with the year when it isn't this year. */
function dayLabel(date: string): string {
  const d = new Date(date.length === 10 ? `${date}T12:00:00+05:30` : date);
  const otherYear = istDay(d).slice(0, 4) !== istDay(new Date()).slice(0, 4);
  return d.toLocaleDateString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short", year: otherYear ? "numeric" : undefined });
}

function sendTime(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit" });
  return istDay(d) === istDay(new Date()) ? time : `${time} on ${dayLabel(istDay(d))}`;
}

const URL_FIX: Record<string, string> = { "/settings#senders": "/settings#mailboxes" };

interface Need { key: string; level: PlanAlert["level"]; count?: number; title: string; body: string; url: string; button: string }

const buttonFor = (key: string) => key.startsWith("wa_") ? "Open the WhatsApp queue" : /^(token|paused|bounces|inbox)_/.test(key) ? "Open the mailbox" : key === "line_sheet" ? "Add the link" : "Open settings";

/** What needs the owner, most urgent first: something broken, then stores waiting, then the rest. */
function needsOf(p: Plan | undefined, live: LiveCounts | undefined): Need[] {
  const out: Need[] = [];
  const add = (level: PlanAlert["level"]) => {
    for (const a of p?.alerts ?? []) {
      // The live numbers are fresher than the plan, so replies and nudges come from them.
      if (a.level !== level || (live && (a.key === "replies" || a.key === "nudges"))) continue;
      const stopped = a.key === "kill_switch";
      out.push({ ...a, title: stopped ? "Everything is paused" : a.title, body: stopped ? "Nothing is sent on any channel until you start it again." : a.body, url: URL_FIX[a.url] ?? (a.url || "/"), button: a.key === "replies" ? "Open replies" : a.key === "nudges" ? "Open follow-ups" : buttonFor(a.key) });
    }
  };
  add("bad");
  const answer = repliesWaiting(live);
  if (live && answer) {
    const d = live.reply_drafts;
    out.push({
      key: "replies", level: "warn", count: answer, url: "/replies", button: d ? "Check the answers" : "Open replies",
      title: answer === 1 ? "store is waiting for your answer" : "stores are waiting for your answer",
      body: d ? `${num(d)} ${d === 1 ? "answer is" : "answers are"} written. Check ${d === 1 ? "it" : "them"}, then send.` : "No answer is written yet.",
    });
  }
  add("warn");
  if (live?.nudge_drafts) {
    const n = live.nudge_drafts;
    out.push({ key: "nudges", level: "info", count: n, url: "/followups", button: n === 1 ? "Check the nudge" : "Check the nudges", title: n === 1 ? "nudge is ready for your yes" : "nudges are ready for your yes", body: "For stores that got our answer and went quiet." });
  }
  add("info");
  return out;
}

function GoTo({ url, className, children }: { url: string; className: string; children: ReactNode }) {
  return /^https?:\/\//i.test(url)
    ? <a href={url} target="_blank" rel="noreferrer" className={className}>{children}</a>
    : <Link to={url} className={className}>{children}</Link>;
}

/** The top of Home: what needs him, today's live numbers, who is next, and the coming days. `aside` sits under the forecast. */
export function PlanTop({ aside }: { aside?: ReactNode }) {
  const plan = useQuery({ queryKey: ["plan"], queryFn: () => api<Plan>("plan_overview"), refetchInterval: 60_000 });
  const counts = useCounts();
  const p = plan.data;
  const live = counts.data?.live;
  const needs = needsOf(p, live);
  const ready = !!needs.length || ((p || plan.error) && (live || counts.error));
  const rest = needs.slice(1);
  return (
    <>
      <section aria-label="Today" className="grid overflow-hidden rounded-3xl bg-garnet text-white shadow-card dark:bg-garnet-2 lg:grid-cols-[1fr_auto]">
        <div className="flex flex-col items-start justify-center p-5 sm:p-8 lg:min-h-64">
          {!ready ? <HeroSkeleton /> : needs[0] ? <HeroNeed n={needs[0]} />
            : p && live ? <HeroCalm live={live} />
            : <HeroText title="Could not check everything" body="The app cannot reach some of its data right now."
                action={<button type="button" className={heroBtn} onClick={() => { plan.refetch(); counts.refetch(); }}>Try again</button>} />}
        </div>
        <TodayRings p={p} live={live} failed={!!plan.error} />
      </section>

      {rest.length > 0 && (
        <Card>
          <CardHeader title={needs.length === 2 ? "One more thing needs you" : `${rest.length} more things need you`} />
          <div className="divide-y divide-line border-t border-line">{rest.map((n) => <NeedRow key={n.key} n={n} />)}</div>
        </Card>
      )}

      <LiveStrip c={live} failed={!live && !!counts.error} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:gap-5">
        {p ? <><GoingOut p={p} /><div className="space-y-4 lg:space-y-5"><Forecast p={p} />{aside}</div></>
          : plan.error ? <><Card><Empty icon={<CloudOff className="size-6" />} title="Could not load the sending plan" sub={errorText(plan.error)} action={<Button onClick={() => plan.refetch()} loading={plan.isFetching}>Try again</Button>} /></Card>{aside}</>
          : <><Card><SkeletonList rows={6} /></Card><div className="space-y-4 lg:space-y-5"><Card className="p-5"><Skeleton className="h-5 w-32" /><Skeleton className="mt-5 h-44" /></Card>{aside}</div></>}
      </div>
    </>
  );
}

const heroBtn = "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-champagne px-6 text-base font-semibold text-garnet transition duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-champagne sm:w-auto";

function HeroText({ count, title, body, action }: { count?: number; title: ReactNode; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="w-full animate-rise">
      {count !== undefined && <div className="mb-2 text-[64px] font-semibold leading-none tracking-tighter tabular-nums text-champagne lg:text-[84px]">{num(count)}</div>}
      <h2 className="max-w-lg text-[22px] font-semibold leading-tight tracking-tight lg:text-[28px]">{title}</h2>
      {body && <p className="mt-2 max-w-lg break-words text-[15px] leading-relaxed text-white/75">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

function HeroNeed({ n }: { n: Need }) {
  return <HeroText key={n.key} count={n.count} title={n.title} body={n.body} action={<GoTo url={n.url} className={heroBtn}>{n.button}<ArrowRight className="size-5" /></GoTo>} />;
}

function HeroCalm({ live }: { live: LiveCounts }) {
  return (
    <HeroText title={<span className="flex items-center gap-3"><CircleCheck className="size-8 shrink-0 text-champagne" strokeWidth={1.7} />Nothing needs you right now</span>}
      body={live.replies_today ? `${num(live.replies_today)} ${live.replies_today === 1 ? "reply" : "replies"} came in today. None is waiting for you.` : "No store is waiting for an answer. A new reply will show here."} />
  );
}

function HeroSkeleton() {
  return <div role="status" aria-label="Loading" className="w-full animate-pulse space-y-3"><div className="h-16 w-24 rounded-xl bg-white/10" /><div className="h-7 w-4/5 max-w-sm rounded-lg bg-white/10" /><div className="h-12 w-44 rounded-xl bg-white/10" /></div>;
}

/** Today's sending against the daily limits: new and follow-up, for each channel. */
function TodayRings({ p, live, failed }: { p: Plan | undefined; live: LiveCounts | undefined; failed: boolean }) {
  // Without the plan the limits are unknown, but what was sent is not.
  const of = (ch: "email" | "whatsapp") => {
    const c = p?.[ch];
    const wa = ch === "whatsapp";
    return {
      paused: c?.paused,
      fresh: { sent: c?.new_sent ?? (wa ? live?.wa_new : live?.email_new), cap: c?.new_cap },
      follow: { sent: c?.followup_sent ?? (wa ? live?.wa_followup : live?.email_followup), cap: c?.followup_cap },
    };
  };
  return (
    <div className="grid grid-cols-2 content-center gap-2 border-t border-garnet-line bg-garnet-2/60 dark:bg-garnet/70 px-3 py-5 sm:px-8 lg:w-[400px] lg:border-l lg:border-t-0 lg:py-8">
      <h3 className="col-span-2 px-2 text-sm font-medium text-white/75 lg:text-[15px]">Sent today{failed && !p ? " (limits not loaded)" : ""}</h3>
      {(["email", "whatsapp"] as const).map((ch) => {
        const c = of(ch);
        const Icon = ch === "email" ? Mail : MessageCircle;
        return (
          <div key={ch} className="px-2 pt-2">
            <div className="flex h-6 items-center gap-1.5 text-sm font-semibold"><Icon className="size-4 text-champagne" />{ch === "email" ? "Email" : "WhatsApp"}
              {c.paused && <span className="inline-flex items-center gap-1 text-xs font-medium text-champagne"><PauseCircle className="size-3.5" />Paused</span>}</div>
            <div className="mt-3 flex justify-between gap-2 lg:gap-3">
              <DayRing label="New" what={`${CHANNEL_LABEL[ch]} new`} {...c.fresh} />
              <DayRing label="Follow-up" what={`${CHANNEL_LABEL[ch]} follow-ups`} {...c.follow} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DayRing({ label, what, sent, cap }: { label: string; what: string; sent: number | undefined; cap: number | undefined }) {
  // The limit can be lowered after some were sent: then the day is simply done, never "9 of 0".
  const n = sent ?? 0;
  const sub = sent === undefined ? "" : cap === undefined ? "sent" : cap > n ? `of ${num(cap)}` : n > 0 ? "done" : "none today";
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center text-center">
      <Ring value={n} max={Math.max(n, cap ?? n)} size={66} tone="champagne" label={`${what}: ${num(n)} sent, ${sub}`}><span className="text-lg">{sent === undefined ? "–" : num(n)}</span></Ring>
      <span className="mt-2 whitespace-nowrap text-xs font-medium">{label}</span>
      <span className="whitespace-nowrap text-xs tabular-nums text-white/65">{sub}&nbsp;</span>
    </div>
  );
}

function NeedRow({ n }: { n: Need }) {
  const icon = { bad: <OctagonAlert className="size-5 text-bad" />, warn: <AlertTriangle className="size-5 text-warn" />, info: <Info className="size-5 text-muted" /> }[n.level];
  return (
    <GoTo url={n.url} className="flex items-center gap-3 px-4 py-3 transition last:rounded-b-2xl hover:bg-sand/50 sm:px-5">
      <span className="shrink-0 self-start pt-0.5">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium leading-snug">{n.count !== undefined && `${num(n.count)} `}{n.title}</span>{n.body && <span className="mt-0.5 block break-words text-[13px] leading-relaxed text-muted">{n.body}</span>}</span>
      <RowChevron />
    </GoTo>
  );
}

/** Shows that the numbers update by themselves. */
export function LiveDot() {
  const counts = useCounts();
  const on = !!counts.data;
  return (
    <span className="flex items-center gap-1.5 text-[13px] text-muted">
      <span className={cx("size-2 rounded-full", counts.isError ? "bg-warn" : on ? "bg-ok motion-safe:animate-pulse" : "bg-line")} />
      {counts.isError ? "Not updating, trying again" : on ? "Live" : "Loading"}
    </span>
  );
}

function LiveStrip({ c, failed }: { c: LiveCounts | undefined; failed: boolean }) {
  const email = c && c.email_new + c.email_followup + c.email_reply;
  const wa = c && c.wa_new + c.wa_followup + c.wa_reply;
  return (
    <section aria-label="Live numbers" className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line shadow-card lg:grid-cols-4">
      <Counter failed={failed} label="Replies today" value={c?.replies_today} to="/replies" sub={c && (c.last_reply_at ? `Last one ${since(c.last_reply_at)}` : "None yet")} />
      <Counter failed={failed} label="To answer" value={c && repliesWaiting(c)} to="/replies?range=week" strong sub={c && (c.reply_drafts ? `${num(c.reply_drafts)} written to check` : "None written yet")} />
      <Counter failed={failed} label="Nudges to check" value={c?.nudge_drafts} to="/followups" strong sub="For quiet stores" />
      <Counter failed={failed} label="Sent today" value={c && email! + wa!} sub={c && `${num(email)} email, ${num(wa)} WhatsApp`} />
    </section>
  );
}

/** One live number. It lights up for a moment when it goes up. */
function Counter({ label, value, sub, to, strong, failed }: { failed: boolean; label: string; value: number | undefined; sub?: ReactNode; to?: string; strong?: boolean }) {
  const last = useRef(value);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (value !== undefined && last.current !== undefined && value > last.current) setBump((b) => b + 1);
    if (value !== undefined) last.current = value;
  }, [value]);
  const body = (
    // A new key restarts the highlight.
    <div key={bump} className={cx("h-full bg-paper px-4 py-4 transition-colors sm:px-5", to && "group-hover:bg-sand/50", bump > 0 && "motion-safe:animate-bump")}>
      <div className="flex items-center justify-between gap-1 text-[13px] text-muted">{label}{to && <ChevronRight className="size-4 shrink-0" />}</div>
      {value === undefined && !failed ? <Skeleton className="my-1 h-7 w-12" /> : <div className={cx("mt-1 text-[32px] font-semibold leading-none tracking-tight tabular-nums", strong && value ? "text-maroon" : "text-ink")}>{value === undefined ? "–" : num(value)}</div>}
      <div className="mt-1.5 text-xs text-muted">{sub}&nbsp;</div>
    </div>
  );
  return to ? <Link to={to} className="group block focus-visible:-outline-offset-2">{body}</Link> : body;
}

const KIND = {
  new: { label: "New", tone: "maroon" }, followup: { label: "Follow-up", tone: "gold" }, reply: { label: "Reply", tone: "ok" },
} as const;
/** Rows before "Show all": a phone shows two fewer. */
const FIRST = 8;
// The badge already says these.
const SAME = new Set(["Follow-up", "First message"]);

function GoingOut({ p }: { p: Plan }) {
  const [picked, setTab] = useState<"email" | "whatsapp" | null>(null);
  const [all, setAll] = useState(false);
  // Opens on the channel that has somebody waiting.
  const tab = picked ?? (!p.email.next.length && p.whatsapp.next.length ? "whatsapp" : "email");
  const c = p[tab];
  const shown = all ? c.next : c.next.slice(0, FIRST);
  const total = c.backlog_new + c.backlog_followup;
  return (
    <Card>
      <CardHeader title="Going out next" sub="Who gets the next messages, in order" />
      <div className="px-4 sm:px-5">
        <Segmented value={tab} onChange={(t) => { setTab(t); setAll(false); }} options={[
          { value: "email", label: <span className="inline-flex items-center gap-1.5"><Mail className="size-4" />Email</span> },
          { value: "whatsapp", label: <span className="inline-flex items-center gap-1.5"><MessageCircle className="size-4" />WhatsApp</span> },
        ]} />
        <div className="py-3 text-sm">
          {tab === "email" ? (
            p.email.paused
              ? <p className="flex gap-2 text-bad"><PauseCircle className="mt-0.5 size-4 shrink-0" /><span className="min-w-0 break-words">Email is paused{p.email.pause_reason ? `: ${p.email.pause_reason}` : "."}</span></p>
              : p.email.next_send_at && c.next.length > 0
                ? <p>{Date.parse(p.email.next_send_at) <= Date.now() ? <>Next email <b className="font-semibold">in a few minutes</b></> : <>Next email around <b className="font-semibold tabular-nums">{sendTime(p.email.next_send_at)}</b> <span className="text-muted">India time</span></>}</p>
                : <p className="text-muted">Emails go out by themselves.</p>
          ) : (
            <>
              {p.whatsapp.paused && <p className="mb-1 flex gap-2 text-bad"><PauseCircle className="mt-0.5 size-4 shrink-0" />WhatsApp is paused.</p>}
              <p className="text-muted">Duet or you send these from WhatsApp.{p.whatsapp.last_sent_at ? ` Last sent ${since(p.whatsapp.last_sent_at)}.` : ""}</p>
            </>
          )}
        </div>
      </div>
      {c.next.length === 0 ? <div className="border-t border-line"><Empty icon={tab === "email" ? <Mail className="size-6" /> : <MessageCircle className="size-6" />} title={`Nobody is waiting for ${tab === "email" ? "an email" : "a WhatsApp message"}`} sub="Add stores to a campaign and they show here." action={<Link to="/campaigns" className="inline-flex h-10 items-center rounded-xl px-3 text-sm font-medium text-maroon hover:bg-sand">See campaigns</Link>} /></div> : (
        <ol className="divide-y divide-line border-t border-line">
          {shown.map((m, i) => (
            <li key={m.message_id} className={cx("items-center gap-3 px-4 py-2.5 sm:px-5", !all && i >= FIRST - 2 ? "hidden lg:flex" : "flex")}>
              <StoreAvatar name={m.store} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium leading-snug">{m.store}{"\u00a0"}{flag(m.country)}</span>
                <span className="block text-[13px] text-muted">{[SAME.has(m.what) ? "" : m.what, place(m.city, m.country)].filter(Boolean).join(" · ")}</span>
              </span>
              <Badge tone={KIND[m.kind].tone}>{KIND[m.kind].label}</Badge>
            </li>
          ))}
        </ol>
      )}
      {(c.next.length > FIRST - 2 || total > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line py-2 pl-4 pr-2 sm:pl-5">
          <p className="py-1.5 text-[13px] text-muted">{total > 0 && <>{num(c.backlog_new)} new and {num(c.backlog_followup)} follow-up{c.backlog_followup === 1 ? "" : "s"} waiting</>}</p>
          {c.next.length > FIRST - 2 && <Button variant="ghost" size="sm" className={cx("h-10 text-maroon lg:h-9", c.next.length <= FIRST && "lg:hidden")} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${c.next.length}`}</Button>}
        </div>
      )}
    </Card>
  );
}

const SERIES: StackSeries[] = [
  { key: "email_new", label: "Email new", color: "bg-email-new" },
  { key: "email_followup", label: "Email follow-up", color: "bg-email-followup" },
  { key: "wa_new", label: "WhatsApp new", color: "bg-wa-new" },
  { key: "wa_followup", label: "WhatsApp follow-up", color: "bg-wa-followup" },
];

function Forecast({ p }: { p: Plan }) {
  const today = istDay(new Date());
  const days = p.forecast.slice(0, 14).map((d) => ({
    key: d.date,
    label: d.date === today ? "Today" : String(Number(d.date.slice(8, 10))),
    fullLabel: d.date === today ? `Today, ${dayLabel(d.date)}` : dayLabel(d.date),
    values: [d.email_new, d.email_followup, d.wa_new, d.wa_followup],
  }));
  const planned = days.reduce((n, d) => n + d.values.reduce((a, b) => a + b, 0), 0);
  return (
    <Card>
      <CardHeader title="Next 14 days" sub={planned ? `${num(planned)} messages planned, within the daily limits` : "Messages planned per day, within the daily limits"} />
      <div className="px-4 pb-4 sm:px-5 sm:pb-5">
        {planned === 0 ? <p className="py-6 text-center text-sm text-muted">Nothing planned yet.</p>
          : <StackedDays data={days} series={SERIES} title="Messages planned for each of the next 14 days" totalLabel="messages" />}
        <div className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
          <div className="font-medium">When will every waiting store have a first message?</div>
          <ClearBy icon={<Mail className="size-4 shrink-0 text-maroon" />} name="Email" date={p.clear_by.email} waiting={p.email.backlog_new} paused={p.email.paused} />
          <ClearBy icon={<MessageCircle className="size-4 shrink-0 text-ok" />} name="WhatsApp" date={p.clear_by.whatsapp} waiting={p.whatsapp.backlog_new} paused={p.whatsapp.paused} />
        </div>
      </div>
    </Card>
  );
}

function ClearBy({ icon, name, date, waiting, paused }: { icon: ReactNode; name: string; date: string | null; waiting: number; paused?: boolean }) {
  return (
    <div className="flex items-start gap-2 [&>svg]:mt-0.5">{icon}
      <span>{name}: {!date ? (paused ? "no date while it is paused" : "more than 14 days from now at today's limits") : date === istDay(new Date()) ? (waiting === 0 ? "nobody is waiting" : <b>today</b>) : <>by <b>{dayLabel(date)}</b></>}</span>
    </div>
  );
}
