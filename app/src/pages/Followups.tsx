import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, Clock, Mail, MessageCircle, Repeat, Settings2, Sparkles, Users } from "lucide-react";
import { api } from "../lib/api";
import { ago, CHANNEL_LABEL, dateTime, errorText, flag } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { DraftEditor, type DraftLite } from "../components/drafts";
import { Badge, Button, Card, ChannelIcon, Empty, Field, Input, Loading, Modal, Progress, Segmented, Sheet, useToast } from "../components/ui";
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

export default function FollowupsPage() {
  const [tab, setTab] = useState<Tab>("replied");
  const [open, setOpen] = useState<string | null>(null);
  const [limits, setLimits] = useState(false);
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ["followups"], queryFn: () => api<Overview>("followups_overview"), refetchInterval: 60_000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["followups"] }); qc.invalidateQueries({ queryKey: ["counts"] }); };
  const o = data.data;
  return (
    <>
      <PageHeader title="Follow-ups" sub="Email + WhatsApp, automatic, on each store's own schedule"
        right={<Button size="sm" onClick={() => setLimits(true)} disabled={!o}><Settings2 className="size-4" />Limits</Button>} />
      <Page className="space-y-4">
        {data.isLoading ? <Loading /> : data.error && !o ? <Empty title="Couldn't load follow-ups" sub={errorText(data.error)} /> : o && (
          <>
            {o.today.email.paused_mailboxes.length > 0 && (
              <Card className="flex gap-2 border-bad/40 bg-bad-soft/40 p-3 text-sm text-bad"><AlertTriangle className="size-4 shrink-0" />
                <span>Paused: {o.today.email.paused_mailboxes.map((p) => `${p.email}${p.reason ? ` (${p.reason})` : ""}`).join("; ")}. Nothing goes from it until you resume it in Settings.</span>
              </Card>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <TodayCard icon={<Mail className="size-4" />} title="Email today" newSent={o.today.email.new_sent} newCap={o.today.email.new_cap}
                fuSent={o.today.email.followup_sent} fuCap={o.today.email.followup_cap} due={o.today.email.followups_due} dueWord="waiting to go" />
              <TodayCard icon={<MessageCircle className="size-4" />} title="WhatsApp today" newSent={o.today.whatsapp.new_sent} newCap={o.today.whatsapp.new_cap}
                fuSent={o.today.whatsapp.followup_sent} fuCap={o.today.whatsapp.followup_cap} due={o.today.whatsapp.followups_due} dueWord="in the queue for Duet" />
            </div>
            <Card className="p-4 text-sm leading-relaxed"><div className="mb-1 flex items-center gap-2 font-semibold text-maroon"><Sparkles className="size-4" />Summary</div>{o.summary}</Card>

            <Segmented<Tab> value={tab} onChange={setTab} options={[
              { value: "replied", label: <span className="inline-flex items-center gap-1.5"><Users className="size-4" />Replied</span>, count: o.replied_stores.filter((r) => r.draft?.kind === "nudge" && r.draft.status === "waiting").length || undefined },
              { value: "today", label: <span className="inline-flex items-center gap-1.5"><Repeat className="size-4" />Today</span>, count: o.due_today.length || undefined },
              { value: "next", label: <span className="inline-flex items-center gap-1.5"><CalendarClock className="size-4" />Next 7 days</span> },
            ]} />

            {tab === "replied" && <Replied o={o} onOpen={setOpen} onDone={refresh} />}
            {tab === "today" && (o.due_today.length ? (
              <div className="space-y-2">
                <p className="text-xs text-muted">These go out by themselves within today's follow-up limits. Nothing to approve.</p>
                {o.due_today.map((m) => (
                  <Card key={m.message_id} className="p-3">
                    <div className="flex items-center gap-2 text-sm"><ChannelIcon channel={m.channel} className="size-4" /><span className="font-medium">{m.store}</span> {flag(m.country)}
                      <Badge className="ml-auto">{m.what}</Badge></div>
                    <div className="mt-1 text-xs text-muted">{m.how}</div>
                    <div className="mt-1 line-clamp-2 text-sm text-ink/80">{m.preview}</div>
                  </Card>
                ))}
              </div>
            ) : <Empty icon={<Repeat className="size-8" />} title="No follow-ups waiting right now" sub="New ones join as each store's day comes up." />)}
            {tab === "next" && (o.next_7_days.length ? (
              <div className="space-y-3">
                {Object.entries(o.next_7_days_by_day).map(([day, n]) => (
                  <div key={day}>
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">
                      {new Date(`${day}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} · {n}
                    </div>
                    <div className="space-y-1.5">
                      {o.next_7_days.filter((x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(x.due_at)) === day).map((x, i) => (
                        <Card key={`${x.lead_id}-${i}`} className="flex items-center gap-2 p-2.5 text-sm">
                          <ChannelIcon channel={x.channel} className="size-4" /><span className="truncate">{x.store}</span> {flag(x.country)}
                          <span className="ml-auto shrink-0 text-xs text-muted">{x.what}</span>
                        </Card>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : <Empty icon={<CalendarClock className="size-8" />} title="Nothing scheduled in the next 7 days" />)}
          </>
        )}
        <Sheet open={!!open} onClose={() => setOpen(null)} title="Conversation">{open && <ThreadView threadId={open} />}</Sheet>
        {o && <LimitsModal open={limits} onClose={() => setLimits(false)} o={o} onSaved={refresh} />}
      </Page>
    </>
  );
}

function TodayCard({ icon, title, newSent, newCap, fuSent, fuCap, due, dueWord }: { icon: React.ReactNode; title: string; newSent: number; newCap: number; fuSent: number; fuCap: number; due: number; dueWord: string }) {
  return (
    <Card className="space-y-2.5 p-4">
      <div className="flex items-center gap-2 text-sm font-semibold">{icon}{title}</div>
      <div>
        <div className="flex justify-between text-xs"><span>New</span><span className="text-muted">{newSent} / {newCap}</span></div>
        <Progress value={newSent} max={Math.max(1, newCap)} tone="maroon" />
      </div>
      <div>
        <div className="flex justify-between text-xs"><span>Follow-ups</span><span className="text-muted">{fuSent} / {fuCap}</span></div>
        <Progress value={fuSent} max={Math.max(1, fuCap)} tone="gold" />
      </div>
      {due > 0 && <div className="text-xs text-muted">{due} follow-up{due === 1 ? "" : "s"} {dueWord}</div>}
    </Card>
  );
}

function Replied({ o, onOpen, onDone }: { o: Overview; onOpen: (t: string) => void; onDone: () => void }) {
  if (!o.replied_stores.length) return <Empty icon={<Users className="size-8" />} title="No store has replied yet" />;
  const order = (r: Overview["replied_stores"][number]) =>
    (r.draft?.kind === "nudge" ? 0 : r.waiting_on === "us" ? 1 : r.waiting_on === "them" ? 2 : 3);
  const rows = [...o.replied_stores].sort((a, b) => order(a) - order(b));
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Stores that wrote back. When we've answered and they go quiet, a nudge is drafted {o.settings.nudge_after_days} days later (at most {o.settings.nudge_max}); it goes only when you say yes.</p>
      {rows.map((r) => (
        <Card key={r.lead_id} className="space-y-2 p-4">
          <div className="flex items-start justify-between gap-2">
            <button className="text-left font-semibold hover:underline" onClick={() => r.last_in_thread && onOpen(r.last_in_thread)}>{r.store_name} {flag(r.country)}</button>
            {r.waiting_on === "us"
              ? <Badge tone="maroon">Waiting on you</Badge>
              : r.waiting_on === "closed" ? <Badge tone="bad">Said no</Badge> : <Badge tone="neutral">Waiting on them</Badge>}
          </div>
          <div className="text-sm"><span className="text-muted">They said ({CHANNEL_LABEL[r.last_in_channel]}, {ago(r.last_in_at)}): </span>{r.last_in_summary || r.last_in_body}</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {r.last_out_at && <span>Our last answer: {ago(r.last_out_at)} by {CHANNEL_LABEL[r.last_out_channel ?? ""] ?? r.last_out_channel}</span>}
            {r.nudges_sent > 0 && <span>Nudged {r.nudges_sent}×</span>}
            {r.waiting_on === "them" && r.nudge_due_at && !r.draft && <span className="inline-flex items-center gap-1"><Clock className="size-3" />Nudge {Date.parse(r.nudge_due_at) <= Date.now() ? "due now" : `on ${dateTime(r.nudge_due_at)}`}</span>}
            {r.waiting_on === "them" && r.nudge_blocked && <span>No nudge: {r.nudge_blocked}</span>}
          </div>
          {/* Nudges are approved here; answers to what a store asked live in Replies. */}
          {r.draft?.kind === "nudge" && <DraftEditor d={r.draft} store={r.store_name} phone={r.phone_e164} onDone={onDone} />}
          {r.waiting_on === "us" && (
            <Link to="/replies" className="inline-block text-xs font-medium text-maroon underline">
              {r.draft ? "An answer is drafted: approve it in Replies" : "They're waiting for an answer: open Replies"}
            </Link>
          )}
        </Card>
      ))}
    </div>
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
        <p className="text-muted">Follow-ups are counted apart from new messages, so the warm-up cap is only for new emails. Answers to stores that wrote to you are never limited.</p>
        {o.today.email.mailboxes.map((m) => (
          <Field key={m.id} label={<>Email follow-ups a day: {m.email}</>} hint={`Empty = same as its warm-up cap (today ${m.new_cap}).`}>
            <Input type="number" min={0} max={200} value={boxes[m.id] ?? ""} placeholder={String(m.new_cap)} onChange={(e) => setBoxes({ ...boxes, [m.id]: e.target.value })} />
          </Field>
        ))}
        <Field label="WhatsApp follow-ups a day" hint={`On top of ${o.today.whatsapp.new_cap} new WhatsApp messages.`}>
          <Input type="number" min={0} max={200} value={wa} onChange={(e) => setWa(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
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
