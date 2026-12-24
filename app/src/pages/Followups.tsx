import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarClock, Repeat, Settings2, Users } from "lucide-react";
import { api } from "../lib/api";
import { addDays, ago, CHANNEL_LABEL, dateTime, errorText, flag, istToday } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { DraftEditor, type DraftLite } from "../components/drafts";
import { Badge, Button, Card, ChannelIcon, cx, Empty, Field, Input, Modal, Notice, Progress, SectionTitle, Segmented, Sheet, Skeleton, SkeletonList, StoreAvatar, useToast } from "../components/ui";
import { ThreadView } from "./Inbox";

type Tab = "replied" | "today" | "next";
interface Mailbox { id: string; email: string; paused: boolean; pause_reason: string | null; new_cap: number; new_sent: number; followup_cap: number; followup_sent: number; followup_cap_custom: number | null }
interface Overview {
  today: {
    email: { new_cap: number; new_sent: number; followup_cap: number; followup_sent: number; followups_due: number; mailboxes: Mailbox[]; paused_mailboxes: { email: string; reason: string | null }[] };
    whatsapp: { new_cap: number; new_sent: number; followup_cap: number; followup_sent: number; replies_sent: number; followups_due: number; mode: string };
  };
  due_today: { message_id: string; lead_id: string; store: string; country: string | null; channel: string; what: string; how: string; preview: string }[];
  next_7_days: { lead_id: string; store: string; country: string | null; channel: string; what: string; due_at: string }[];
  next_7_days_by_day: Record<string, number>;
  replied_stores: {
    lead_id: string; store_name: string; country: string | null; stage: string; phone_e164: string | null;
    last_in_at: string; last_in_channel: string; last_in_body: string; last_in_summary: string | null; last_in_thread: string | null;
    last_out_at: string | null; last_out_channel: string | null; waiting_on: "us" | "them" | "closed"; nudges_sent: number;
    nudge_due_at: string | null; nudge_blocked: string | null; draft: DraftLite | null;
  }[];
  settings: { nudge_after_days: number; nudge_max: number; wa_followup_cap: number };
  summary: string;
}

type Replied = Overview["replied_stores"][number];
const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

export default function FollowupsPage() {
  const [tab, setTab] = useState<Tab>("replied");
  const [open, setOpen] = useState<string | null>(null);
  const [limits, setLimits] = useState(false);
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["followups"], queryFn: () => api<Overview>("followups_overview"), refetchInterval: 60_000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["followups"] }); qc.invalidateQueries({ queryKey: ["counts"] }); };
  const o = data.data;
  const paused = o?.today.email.paused_mailboxes ?? [];
  return (
    <>
      <PageHeader title="Follow-ups" sub="Second messages and quiet stores"
        right={<Button size="sm" onClick={() => setLimits(true)} disabled={!o}><Settings2 className="size-4" />Limits</Button>} />
      <Page className="space-y-4 lg:space-y-5">
        {data.isLoading ? (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]"><Card className="order-2 lg:order-1"><SkeletonList rows={6} /></Card><Card className="order-1 space-y-4 p-5 lg:order-2"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-14" /><Skeleton className="h-14" /></Card></div>
        ) : !o ? (
          <Card><Empty icon={<Repeat className="size-6" />} title="Couldn't load follow-ups" sub={errorText(data.error)} action={<Button onClick={() => data.refetch()} loading={data.isFetching}>Try again</Button>} /></Card>
        ) : (
          <>
            {data.error && <Notice tone="warn" title="Couldn't refresh" action={<Button size="sm" onClick={() => data.refetch()}>Try again</Button>}>You see the last list that loaded.</Notice>}
            {paused.length > 0 && (
              <Notice tone="bad" title={paused.length === 1 ? "A mailbox is paused" : `${paused.length} mailboxes are paused`}>
                <p className="[overflow-wrap:anywhere]">{paused.map((p) => `${p.email}${p.reason ? ` (${p.reason})` : ""}`).join("; ")}. Nothing goes from {paused.length === 1 ? "it" : "them"} until you resume in Settings.</p>
                <Link to="/settings" className="inline-flex min-h-10 items-center font-medium text-bad underline">Open Settings</Link>
              </Notice>
            )}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-6">
              <TodayCard o={o} className="lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1" />
              <div className="space-y-5 lg:col-start-1 lg:row-start-1">
                <Segmented<Tab> value={tab} onChange={setTab} options={[
                  { value: "replied", label: "Replied", count: o.replied_stores.filter((r) => r.draft?.kind === "nudge" && r.draft.status === "waiting").length || undefined },
                  { value: "today", label: "Going out today", count: o.due_today.length || undefined },
                  { value: "next", label: "Next 7 days" },
                ]} />
                {tab === "replied" && <RepliedGroups o={o} onOpen={setOpen} onDone={refresh} />}
                {tab === "today" && <DueToday rows={o.due_today} />}
                {tab === "next" && <NextDays o={o} />}
              </div>
            </div>
          </>
        )}
        <Sheet open={!!open} onClose={() => setOpen(null)} title="Conversation">{open && <ThreadView threadId={open} />}</Sheet>
        {o && <LimitsModal open={limits} onClose={() => setLimits(false)} o={o} onSaved={refresh} />}
      </Page>
    </>
  );
}

/** Today's numbers for both channels in one card: side by side on a phone, one above the other on a computer. */
function TodayCard({ o, className }: { o: Overview; className?: string }) {
  const { email: e, whatsapp: w } = o.today;
  const next = Object.values(o.next_7_days_by_day).reduce((a, b) => a + b, 0);
  return (
    <Card className={className}>
      <h2 className="px-4 pt-3.5 text-[15px] font-semibold tracking-tight lg:px-5 lg:pt-4">Sent today</h2>
      <div className="grid grid-cols-2 divide-x divide-line py-3 lg:grid-cols-1 lg:divide-x-0 lg:divide-y lg:py-0">
        <ChannelToday channel="email" name="Email" newSent={e.new_sent} newCap={e.new_cap} fuSent={e.followup_sent} fuCap={e.followup_cap} due={e.followups_due} dueWord="waiting to go" />
        <ChannelToday channel="whatsapp" name="WhatsApp" newSent={w.new_sent} newCap={w.new_cap} fuSent={w.followup_sent} fuCap={w.followup_cap} due={w.followups_due} dueWord="in the queue for Duet" />
      </div>
      <p className="border-t border-line px-4 py-2.5 text-[13px] text-muted lg:px-5 lg:py-3"><span className="tabular-nums">{next || "No"}</span> follow-up{next === 1 ? "" : "s"} planned for the next 7 days</p>
    </Card>
  );
}

function ChannelToday({ channel, name, newSent, newCap, fuSent, fuCap, due, dueWord }: { channel: string; name: string; newSent: number; newCap: number; fuSent: number; fuCap: number; due: number; dueWord: string }) {
  return (
    <div className="space-y-2.5 px-4 lg:px-5 lg:py-4">
      <h3 className="flex items-center gap-2 text-sm font-medium"><ChannelIcon channel={channel} />{name}</h3>
      <Meter label="New" name={`${name}, new messages`} n={newSent} cap={newCap} tone="maroon" />
      <Meter label="Follow-ups" name={`${name}, follow-ups`} n={fuSent} cap={fuCap} tone="gold" />
      {due > 0 && <p className="text-xs text-muted">{due} follow-up{due === 1 ? "" : "s"} {dueWord}</p>}
    </div>
  );
}

function Meter({ label, name, n, cap, tone }: { label: string; name: string; n: number; cap: number; tone: "maroon" | "gold" }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[13px]"><span className="text-muted">{label}</span><span className="tabular-nums"><span className="font-semibold">{n}</span><span className="text-muted">{cap > 0 ? ` of ${cap}` : ", limit 0"}</span></span></div>
      <Progress value={n} max={Math.max(1, cap)} tone={tone} label={name} />
    </div>
  );
}

function RepliedGroups({ o, onOpen, onDone }: { o: Overview; onOpen: (t: string) => void; onDone: () => void }) {
  const all = o.replied_stores;
  if (!all.length) return <Card><Empty icon={<Users className="size-6" />} title="No store has replied yet" sub="When a store writes back, you see here who waits for whom." /></Card>;
  // Nudges are approved here; answers to what a store asked live in Replies.
  const nudges = all.filter((r) => r.draft?.kind === "nudge");
  const rest = all.filter((r) => r.draft?.kind !== "nudge");
  const rule = `When a store goes quiet after our answer, a nudge is written ${o.settings.nudge_after_days} days later, at most ${o.settings.nudge_max} per store. It goes only when you say yes.`;
  return (
    <div className="space-y-7">
      {nudges.length > 0 && (
        <section className="space-y-3">
          <SectionTitle sub="These stores got our answer and went quiet.">Nudges for your yes <Count n={nudges.length} /></SectionTitle>
          <Card className="divide-y divide-line">
            {nudges.map((r) => (
              <div key={r.lead_id} className="pb-4">
                <StoreRow r={r} onOpen={onOpen} />
                <div className="px-4 sm:px-5"><DraftEditor d={r.draft!} store={r.store_name} phone={r.phone_e164} onDone={onDone} /></div>
              </div>
            ))}
          </Card>
        </section>
      )}
      <Group title="Waiting for you" sub="They wrote last. Answer them first." rows={rest.filter((r) => r.waiting_on === "us")} onOpen={onOpen} />
      <Group title="Waiting for them" sub={rule} rows={rest.filter((r) => r.waiting_on === "them")} onOpen={onOpen} />
      <Group title="Said no" sub="We don't write to them again." rows={rest.filter((r) => r.waiting_on === "closed")} onOpen={onOpen} />
      {!rest.some((r) => r.waiting_on === "them") && <p className="text-[13px] leading-relaxed text-muted">{rule}</p>}
    </div>
  );
}

const Count = ({ n }: { n: number }) => <span className="ml-1 font-normal tabular-nums text-muted">{n}</span>;

const FIRST = 8;
function Group({ title, sub, rows, onOpen }: { title: string; sub: string; rows: Replied[]; onOpen: (t: string) => void }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const more = rows.length > FIRST + 2;
  return (
    <section className="space-y-3">
      <SectionTitle sub={sub}>{title} <Count n={rows.length} /></SectionTitle>
      <Card className="divide-y divide-line overflow-hidden">
        {(more && !all ? rows.slice(0, FIRST) : rows).map((r) => <StoreRow key={r.lead_id} r={r} onOpen={onOpen} />)}
        {more && <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="flex h-12 w-full items-center justify-center text-sm font-medium text-maroon transition hover:bg-sand/50">{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
      </Card>
    </section>
  );
}

/** "3m" says little alone: "3m ago". A clock that is a little off must not say "in 2m" about the past. */
function when(iso: string | null): string {
  const t = ago(iso);
  return t === "now" || t.startsWith("in ") ? "just now" : /^\d+[mhd]$/.test(t) ? `${t}\u00a0ago` : t;
}

/** One store: a tap on it opens the conversation. */
function StoreRow({ r, onOpen }: { r: Replied; onOpen: (t: string) => void }) {
  const facts = [
    r.last_out_at && `We answered ${when(r.last_out_at)} by ${CHANNEL_LABEL[r.last_out_channel ?? ""] ?? r.last_out_channel}`,
    r.nudges_sent > 0 && `Nudged ${r.nudges_sent === 1 ? "once" : `${r.nudges_sent} times`}`,
    r.waiting_on === "them" && r.nudge_blocked && `No nudge: ${r.nudge_blocked}`,
  ].filter(Boolean);
  const nudgeAt = r.waiting_on === "them" && r.nudge_due_at && !r.draft ? r.nudge_due_at : null;
  // Replies shows the last 7 days (India time). An older one is answered in its conversation.
  const inReplies = r.last_in_at && istDay(new Date(r.last_in_at)) >= addDays(istToday(), -6);
  const go = "ml-[52px] inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-maroon hover:underline sm:ml-0 sm:min-h-10 sm:w-36 sm:shrink-0 sm:justify-end sm:self-center";
  const goText = <>{r.draft ? "Check the answer" : "Answer"}<ArrowRight className="size-4" /></>;
  return (
    <div className={cx("flex flex-col px-4 sm:flex-row sm:gap-4 sm:px-5", r.waiting_on === "us" && r.draft?.kind !== "nudge" ? "pb-1 pt-3.5 sm:py-3.5" : "py-3.5")}>
      <button type="button" disabled={!r.last_in_thread} onClick={() => r.last_in_thread && onOpen(r.last_in_thread)} className="group flex min-w-0 flex-1 items-start gap-3 text-left">
        <StoreAvatar name={r.store_name} channel={r.last_in_channel} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere] group-enabled:group-hover:underline">{r.store_name} {flag(r.country)}</span>
            <span className="shrink-0 text-xs text-muted">{when(r.last_in_at)}</span>
          </span>
          <span className="mt-0.5 line-clamp-2 text-sm text-ink/80">{r.last_in_summary || r.last_in_body}</span>
          {(facts.length > 0 || nudgeAt) && (
            <span className="mt-1 block text-[13px] leading-snug text-muted">
              {facts.join(" · ")}{nudgeAt && <>{facts.length > 0 && " · "}<span className="font-medium text-gold">Nudge {Date.parse(nudgeAt) <= Date.now() ? "due now" : `on ${dateTime(nudgeAt)}`}</span></>}
            </span>
          )}
        </span>
      </button>
      {r.waiting_on === "us" && r.draft?.kind !== "nudge" && (inReplies || !r.last_in_thread
        ? <Link to={`/replies?range=week&store=${r.lead_id}`} aria-label={`${r.draft ? "Check the answer for" : "Answer"} ${r.store_name}`} className={go}>{goText}</Link>
        : <button type="button" onClick={() => onOpen(r.last_in_thread!)} aria-label={`${r.draft ? "Check the answer for" : "Answer"} ${r.store_name}`} className={go}>{goText}</button>)}
    </div>
  );
}

function DueToday({ rows }: { rows: Overview["due_today"] }) {
  if (!rows.length) return <Card><Empty icon={<Repeat className="size-6" />} title="No follow-ups waiting right now" sub="New ones join as each store's day comes up." /></Card>;
  return (
    <section className="space-y-3">
      <SectionTitle sub="These go by themselves, within today's follow-up limits. Nothing to approve.">Going out today <Count n={rows.length} /></SectionTitle>
      <Card className="divide-y divide-line">
        {rows.map((m) => (
          <div key={m.message_id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
            <StoreAvatar name={m.store} channel={m.channel} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><span className="min-w-0 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{m.store} {flag(m.country)}</span><Badge tone="gold">{m.what}</Badge></div>
              <p className="mt-0.5 line-clamp-2 text-sm text-ink/80">{m.preview}</p>
              <p className="mt-1 text-[13px] text-muted first-letter:uppercase">{m.how}</p>
            </div>
          </div>
        ))}
      </Card>
    </section>
  );
}

function NextDays({ o }: { o: Overview }) {
  if (!o.next_7_days.length) return <Card><Empty icon={<CalendarClock className="size-6" />} title="Nothing planned for the next 7 days" sub="Follow-ups appear here after new messages go out." /></Card>;
  return (
    <Card className="divide-y divide-line">
      {Object.entries(o.next_7_days_by_day).map(([day, n]) => (
        <section key={day} className="px-4 py-4 sm:grid sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-4 sm:px-5">
          <h2 className="mb-1 flex items-baseline gap-2 sm:mb-0 sm:block sm:pt-2">
            <span className="text-[15px] font-semibold">{new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</span>
            <span className="text-[13px] tabular-nums text-muted sm:block">{n} follow-up{n === 1 ? "" : "s"}</span>
          </h2>
          <ul>
            {o.next_7_days.filter((x) => istDay(new Date(x.due_at)) === day).map((x, i) => (
              <li key={`${x.lead_id}-${i}`} className="flex items-center gap-3 py-2">
                <StoreAvatar name={x.store} channel={x.channel} size="sm" />
                <span className="min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]">{x.store} {flag(x.country)}</span>
                <span className="shrink-0 text-[13px] text-muted">{x.what}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Card>
  );
}

function LimitsModal({ open, onClose, o, onSaved }: { open: boolean; onClose: () => void; o: Overview; onSaved: () => void }) {
  const toast = useToast();
  const [wa, setWa] = useState(String(o.settings.wa_followup_cap));
  const [days, setDays] = useState(String(o.settings.nudge_after_days));
  const [max, setMax] = useState(String(o.settings.nudge_max));
  const [boxes, setBoxes] = useState<Record<string, string>>(
    Object.fromEntries(o.today.email.mailboxes.map((m) => [m.id, m.followup_cap_custom === null ? "" : String(m.followup_cap_custom)])),
  );
  const save = useMutation({
    mutationFn: async () => {
      await api("set_followup_limits", { wa_followup_cap: Number(wa), nudge_after_days: Number(days), nudge_max: Number(max) });
      for (const m of o.today.email.mailboxes) {
        const v = boxes[m.id] ?? "";
        const before = m.followup_cap_custom === null ? "" : String(m.followup_cap_custom);
        if (v !== before) await api("set_followup_limits", { sender_id: m.id, followup_cap: v === "" ? null : Number(v) });
      }
    },
    onSuccess: () => { toast.ok("Saved"); onSaved(); onClose(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <Modal open={open} onClose={onClose} title="Follow-up limits"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="space-y-4 text-sm">
        <p className="leading-relaxed text-muted">Follow-ups are counted apart from new messages, so the warm-up limit is only for new emails. Answers to stores that wrote to you are never limited.</p>
        {o.today.email.mailboxes.map((m) => (
          <Field key={m.id} label={<>Email follow-ups a day: {m.email}</>} hint={`Leave empty to use its warm-up limit (today ${m.new_cap}).`}>
            <Input type="number" min={0} max={200} value={boxes[m.id] ?? ""} placeholder={String(m.new_cap)} onChange={(e) => setBoxes({ ...boxes, [m.id]: e.target.value })} />
          </Field>
        ))}
        <Field label="WhatsApp follow-ups a day" hint={`On top of ${o.today.whatsapp.new_cap} new WhatsApp messages.`}>
          <Input type="number" min={0} max={200} value={wa} onChange={(e) => setWa(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 items-start gap-3">
          <Field label="Nudge after (days)" hint="A store that replied and went quiet">
            <Input type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
          <Field label="Most nudges" hint="Per conversation">
            <Input type="number" min={0} max={5} value={max} onChange={(e) => setMax(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
