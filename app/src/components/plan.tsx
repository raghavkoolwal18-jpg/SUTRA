import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronRight, Info, Mail, MessageCircle, OctagonAlert, PauseCircle } from "lucide-react";
import { api } from "../lib/api";
import { ago, errorText, flag, num, place } from "../lib/format";
import { repliesWaiting, useCounts } from "../lib/hooks";
import { StackedDays, type StackSeries } from "./charts";
import { Badge, Button, Card, CardHeader, Empty, Loading, Progress, Segmented, cx } from "./ui";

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

/** "12m ago", "now" or a date. */
const since = (iso: string) => ago(iso).replace(/^\d+[mhd]$/, "$& ago");

function sendTime(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit" });
  return istDay(d) === istDay(new Date()) ? time : `${time} on ${dayLabel(istDay(d))}`;
}

/** The top of Home: what needs attention, today's live numbers, who is next, and the coming days. */
export function PlanTop() {
  const plan = useQuery({ queryKey: ["plan"], queryFn: () => api<Plan>("plan_overview"), refetchInterval: 60_000 });
  const p = plan.data;
  return (
    <>
      {p && p.alerts.length > 0 && <div className="space-y-2">{p.alerts.map((a) => <AlertCard key={a.key} a={a} />)}</div>}
      <LiveCounters />
      {p ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <GoingOut p={p} />
          <Forecast p={p} />
        </div>
      ) : plan.error ? (
        <Card><Empty title="Couldn't load the sending plan" sub={errorText(plan.error)} action={<Button onClick={() => plan.refetch()} loading={plan.isFetching}>Try again</Button>} /></Card>
      ) : <Card><Loading /></Card>}
    </>
  );
}

function AlertCard({ a }: { a: PlanAlert }) {
  const look = {
    bad: { box: "border-bad/40 bg-bad-soft/60", icon: <OctagonAlert className="size-5 shrink-0 text-bad" /> },
    warn: { box: "border-warn/40 bg-warn-soft/70", icon: <AlertTriangle className="size-5 shrink-0 text-warn" /> },
    info: { box: "border-line bg-paper", icon: <Info className="size-5 shrink-0 text-maroon" /> },
  }[a.level];
  const cls = cx("flex items-start gap-3 rounded-2xl border p-4 hover:border-maroon/40", look.box);
  const inner = (
    <>
      {look.icon}
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{a.title}</span>{a.body && <span className="mt-0.5 block text-sm text-ink/80">{a.body}</span>}</span>
      <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted" />
    </>
  );
  return /^https?:\/\//i.test(a.url)
    ? <a href={a.url} target="_blank" rel="noreferrer" className={cls}>{inner}</a>
    : <Link to={a.url || "/"} className={cls}>{inner}</Link>;
}

function LiveCounters() {
  const counts = useCounts();
  const c = counts.data?.live;
  const email = c && c.email_new + c.email_followup + c.email_reply;
  const wa = c && c.wa_new + c.wa_followup + c.wa_reply;
  return (
    <section aria-label="Live numbers">
      <div className="mb-1.5 flex items-center justify-end gap-1.5 text-xs text-muted">
        <span className={cx("size-2 rounded-full", counts.isError ? "bg-warn" : c ? "bg-ok motion-safe:animate-pulse" : "bg-line")} />
        {counts.isError ? "Not updating, trying again" : c ? "Live" : "Loading"}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Counter label="Replies today" value={c?.replies_today} to="/replies" sub={c && (c.last_reply_at ? `last one: ${since(c.last_reply_at)}` : "none yet")} />
        <Counter label="To answer" value={c && repliesWaiting(c)} to="/replies?range=week" strong sub={c && `${num(c.reply_drafts)} written, ready to check`} />
        <Counter label="Nudges" value={c?.nudge_drafts} to="/followups" strong sub="for quiet stores, need your yes" />
        <Counter label="Sent today" value={c && email! + wa!} sub={c && `${num(email)} email · ${num(wa)} WhatsApp`} />
      </div>
    </section>
  );
}

/** One live number. It lights up for a moment when it goes up. */
function Counter({ label, value, sub, to, strong }: { label: string; value: number | undefined; sub?: ReactNode; to?: string; strong?: boolean }) {
  const last = useRef(value);
  const [bump, setBump] = useState(0);
  useEffect(() => {
    if (value !== undefined && last.current !== undefined && value > last.current) setBump((b) => b + 1);
    if (value !== undefined) last.current = value;
  }, [value]);
  const body = (
    // A new key restarts the highlight.
    <Card key={bump} className={cx("h-full p-4", to && "hover:border-maroon/40", bump > 0 && "motion-safe:animate-bump")}>
      <div className="flex items-center justify-between text-xs text-muted">{label}{to && <ChevronRight className="size-3.5" />}</div>
      <div className={cx("mt-1 text-4xl font-semibold leading-none tracking-tight tabular-nums", strong && value ? "text-maroon" : "text-ink")}>{value === undefined ? "–" : num(value)}</div>
      {sub && <div className="mt-1.5 text-xs text-muted">{sub}</div>}
    </Card>
  );
  return to ? <Link to={to} className="block rounded-2xl">{body}</Link> : body;
}

const KIND = {
  new: { label: "New", tone: "maroon" }, followup: { label: "Follow-up", tone: "gold" }, reply: { label: "Reply", tone: "ok" },
} as const;
const FIRST = 8;

function GoingOut({ p }: { p: Plan }) {
  const [tab, setTab] = useState<"email" | "whatsapp">("email");
  const [all, setAll] = useState(false);
  const c = p[tab];
  const shown = all ? c.next : c.next.slice(0, FIRST);
  return (
    <Card>
      <CardHeader title="Going out next" sub="Who gets the next messages, in order" />
      <div className="space-y-3 px-4 pb-4">
        <Segmented value={tab} onChange={(t) => { setTab(t); setAll(false); }} options={[
          { value: "email", label: <span className="inline-flex items-center gap-1.5"><Mail className="size-4" />Email</span> },
          { value: "whatsapp", label: <span className="inline-flex items-center gap-1.5"><MessageCircle className="size-4" />WhatsApp</span> },
        ]} />
        <div className="grid grid-cols-2 gap-4">
          <DayBar label="New today" sent={c.new_sent} cap={c.new_cap} tone="maroon" />
          <DayBar label="Follow-ups today" sent={c.followup_sent} cap={c.followup_cap} tone="gold" />
        </div>
        {tab === "email" ? (
          p.email.paused
            ? <p className="flex gap-2 text-sm text-bad"><PauseCircle className="size-4 shrink-0 translate-y-0.5" /><span>Email is paused{p.email.pause_reason ? `: ${p.email.pause_reason}` : "."}</span></p>
            : p.email.next_send_at && <p className="text-sm">Next email around <b>{sendTime(p.email.next_send_at)}</b> <span className="text-muted">(India time)</span></p>
        ) : (
          <p className="text-sm text-muted">Duet or you send these from WhatsApp.{p.whatsapp.last_sent_at ? ` Last sent: ${since(p.whatsapp.last_sent_at)}.` : ""}</p>
        )}
        {c.next.length === 0 ? <p className="py-4 text-center text-sm text-muted">Nobody is waiting for {tab === "email" ? "an email" : "a WhatsApp message"} right now.</p> : (
          <ol className="divide-y divide-line">
            {shown.map((m, i) => (
              <li key={m.message_id} className="flex items-center gap-3 py-2">
                <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.store} {flag(m.country)}</span>
                  <span className="block truncate text-xs text-muted">{[m.what, place(m.city, m.country)].filter(Boolean).join(" · ")}</span>
                </span>
                <Badge tone={KIND[m.kind].tone}>{KIND[m.kind].label}</Badge>
              </li>
            ))}
          </ol>
        )}
        {c.next.length > FIRST && <Button size="sm" className="w-full" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${c.next.length}`}</Button>}
        {c.backlog_new + c.backlog_followup > 0 && <p className="text-xs text-muted">Waiting in total: {num(c.backlog_new)} new, {num(c.backlog_followup)} follow-up{c.backlog_followup === 1 ? "" : "s"}</p>}
      </div>
    </Card>
  );
}

function DayBar({ label, sent, cap, tone }: { label: string; sent: number; cap: number; tone: "maroon" | "gold" }) {
  return (
    <div>
      <div className="mb-1 flex justify-between gap-2 text-xs"><span>{label}</span><span className="tabular-nums text-muted">{sent} / {cap}</span></div>
      <Progress value={sent} max={cap} tone={tone} label={label} />
    </div>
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
  return (
    <Card>
      <CardHeader title="Next 14 days" sub="Messages planned per day, within the daily limits" />
      <div className="px-4 pb-4">
        {days.length === 0 ? <p className="py-6 text-center text-sm text-muted">Nothing planned yet.</p>
          : <StackedDays data={days} series={SERIES} title="Messages planned for each of the next 14 days" totalLabel="messages" />}
        <div className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
          <div className="font-medium">When everyone waiting has had their first message</div>
          <ClearBy icon={<Mail className="size-4 shrink-0 text-maroon" />} name="Email" date={p.clear_by.email} waiting={p.email.backlog_new} paused={p.email.paused} />
          <ClearBy icon={<MessageCircle className="size-4 shrink-0 text-ok" />} name="WhatsApp" date={p.clear_by.whatsapp} waiting={p.whatsapp.backlog_new} paused={p.whatsapp.paused} />
        </div>
      </div>
    </Card>
  );
}

function ClearBy({ icon, name, date, waiting, paused }: { icon: ReactNode; name: string; date: string | null; waiting: number; paused?: boolean }) {
  return (
    <div className="flex items-center gap-2">{icon}
      <span>{name}: {!date ? (paused ? "no date while it is paused" : "more than 14 days from now at today's limits") : date === istDay(new Date()) ? (waiting === 0 ? "nobody is waiting" : <b>today</b>) : <>by <b>{dayLabel(date)}</b></>}</span>
    </div>
  );
}
