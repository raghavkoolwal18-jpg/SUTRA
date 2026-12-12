import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Bot, CheckCheck, Clock, ExternalLink, Inbox as InboxIcon, Search, Send, Sparkles, User, Wand2 } from "lucide-react";
import { q, supabase } from "../lib/supabase";
import { api } from "../lib/api";
import type { Channel, Draft, Lead, Message, Thread } from "../lib/types";
import { CLASSES } from "../lib/types";
import { ago, CHANNEL_LABEL, CLASS_LABEL, dateTime, errorText, fillTemplate, flag, place, STAGE_LABEL, windowLeft } from "../lib/format";
import { useStatus } from "../lib/hooks";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, ChannelIcon, Confirm, Empty, Input, Loading, Segmented, Select, Sheet, Textarea, cx, useToast } from "../components/ui";

type Filter = "needs" | "replied" | "all";
const LEAD_COLS = "id, store_name, contact_name, city, country, region, segment, stage, email, phone_e164, instagram_handle, do_not_contact";

const classTone = (c: string | null) =>
  c === "interested" ? "ok" : c === "unsubscribe" || c === "wrong_person" ? "bad" : c === "question" ? "gold" : c === "not_now" ? "warn" : "neutral";

export default function InboxPage() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("needs");
  const [channel, setChannel] = useState<"all" | Channel>("all");
  const [term, setTerm] = useState("");
  const openId = params.get("thread");

  const threads = useQuery({
    queryKey: ["threads", filter, channel, term],
    queryFn: async () => {
      let qy = supabase.from("threads").select(`*, lead:leads${term ? "!inner" : ""}(${LEAD_COLS})`)
        .order("last_message_at", { ascending: false, nullsFirst: false }).limit(150);
      if (filter === "needs") qy = qy.eq("needs_action", true);
      if (filter === "replied") qy = qy.not("last_inbound_at", "is", null);
      if (channel !== "all") qy = qy.eq("channel", channel);
      if (term) qy = qy.ilike("lead.store_name", `%${term}%`);
      return await q<Thread[]>(qy);
    },
  });
  const drafts = useQuery({
    queryKey: ["drafts", "waiting"],
    queryFn: () => q<Pick<Draft, "id" | "thread_id" | "lead_id" | "created_by">[]>(supabase.from("drafts").select("id, thread_id, lead_id, created_by").eq("status", "waiting")),
  });
  const draftByThread = useMemo(() => new Map((drafts.data ?? []).map((d) => [d.thread_id, d])), [drafts.data]);
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("thread", id); else next.delete("thread");
    setParams(next, { replace: !id });
  };

  const list = (
    <div className="space-y-3">
      <Segmented<Filter> value={filter} onChange={setFilter} options={[
        { value: "needs", label: "Needs reply" }, { value: "replied", label: "All replies" }, { value: "all", label: "Everything" }]} />
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="pl-9" placeholder="Search store" value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
        <Select className="w-36" value={channel} onChange={(e) => setChannel(e.target.value as "all" | Channel)} options={[
          { value: "all", label: "All channels" }, { value: "email", label: "Email" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram" }]} />
      </div>
      {threads.isLoading ? <Loading /> : (threads.data ?? []).length === 0 ? (
        <Empty icon={<InboxIcon className="size-8" />} title={filter === "needs" ? "All caught up" : "No conversations yet"}
          sub={filter === "needs" ? "New replies and Duet's drafts show up here, and on your phone as notifications." : "Replies to your emails, WhatsApp and Instagram messages appear here."} />
      ) : (
        <Card className="divide-y divide-line overflow-hidden">
          {threads.data!.map((t) => {
            const d = draftByThread.get(t.id);
            return (
              <button key={t.id} onClick={() => open(t.id)}
                className={cx("flex w-full gap-3 px-3.5 py-3 text-left hover:bg-sand/40", openId === t.id && "bg-maroon-soft/60")}>
                <div className="pt-0.5"><ChannelIcon channel={t.channel} className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cx("truncate text-sm", t.unread_count > 0 ? "font-semibold" : "font-medium")}>{t.lead?.store_name}</span>
                    <span className="text-xs">{flag(t.lead?.country)}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted">{ago(t.last_message_at)}</span>
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-[13px] text-ink/70">
                    {t.last_direction === "out" && <span className="text-muted">You: </span>}{t.last_snippet}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {t.status !== "new" && <Badge tone={classTone(t.status)}>{CLASS_LABEL[t.status] ?? t.status}</Badge>}
                    {d && <Badge tone="maroon">{d.created_by === "agent" ? <Bot className="size-3" /> : <Sparkles className="size-3" />} Draft ready</Badge>}
                    {t.unread_count > 0 && <span className="size-2 rounded-full bg-maroon" />}
                    {t.lead?.do_not_contact && <Badge tone="bad">Do not contact</Badge>}
                  </div>
                </div>
              </button>
            );
          })}
        </Card>
      )}
    </div>
  );

  return (
    <>
      <PageHeader title="Inbox" sub="Email, WhatsApp and Instagram in one place" />
      <Page>
        <div className="lg:grid lg:grid-cols-[380px_1fr] lg:gap-5">
          <div>{list}</div>
          <div className="hidden lg:block">
            {openId ? <Card className="sticky top-4 h-[calc(100vh-7rem)] overflow-hidden"><ThreadView threadId={openId} /></Card>
              : <Card className="flex h-[60vh] items-center justify-center text-sm text-muted">Pick a conversation</Card>}
          </div>
        </div>
      </Page>
      <div className="lg:hidden">
        <Sheet open={!!openId} onClose={() => open(null)} title="Conversation">
          {openId && <ThreadView threadId={openId} />}
        </Sheet>
      </div>
    </>
  );
}

export function ThreadView({ threadId }: { threadId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const thread = useQuery({
    queryKey: ["thread", threadId],
    queryFn: () => q<Thread & { lead: Lead }>(supabase.from("threads").select("*, lead:leads(*)").eq("id", threadId).single()),
  });
  const leadId = thread.data?.lead_id;
  const timeline = useQuery({
    queryKey: ["timeline", leadId],
    enabled: !!leadId,
    queryFn: () => q<Message[]>(supabase.from("messages").select("*").eq("lead_id", leadId!).neq("status", "cancelled").order("created_at").limit(300)),
  });
  const leadThreads = useQuery({
    queryKey: ["lead-threads", leadId],
    enabled: !!leadId,
    queryFn: () => q<Pick<Thread, "id" | "channel" | "last_inbound_at" | "subject">[]>(supabase.from("threads").select("id, channel, last_inbound_at, subject").eq("lead_id", leadId!)),
  });
  const drafts = useQuery({
    queryKey: ["drafts", "lead", leadId],
    enabled: !!leadId,
    queryFn: () => q<Draft[]>(supabase.from("drafts").select("*").eq("lead_id", leadId!).eq("status", "waiting").order("created_at", { ascending: false })),
  });

  useEffect(() => {
    if (thread.data && thread.data.unread_count > 0) {
      api("mark_read", { thread_id: threadId }).then(() => {
        qc.invalidateQueries({ queryKey: ["threads"] });
        qc.invalidateQueries({ queryKey: ["counts"] });
      }).catch(() => {});
    }
  }, [thread.data, threadId, qc]);

  const refresh = () => {
    for (const k of ["thread", "timeline", "drafts", "threads", "counts", "lead-threads"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const setStage = useMutation({
    mutationFn: (stage: string) => api("update_lead", { lead_id: leadId, patch: { stage } }),
    onSuccess: () => { toast.ok("Stage updated"); refresh(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const [dncAsk, setDncAsk] = useState(false);
  const dnc = useMutation({
    mutationFn: () => api("update_lead", { lead_id: leadId, patch: { do_not_contact: true } }),
    onSuccess: () => { toast.ok("Marked do-not-contact. All sequences stopped."); setDncAsk(false); refresh(); },
    onError: (e) => toast.bad(errorText(e)),
  });

  if (thread.isLoading) return <Loading />;
  if (!thread.data) return <Empty title="Conversation not found" />;
  const t = thread.data;
  const lead = t.lead;
  const windows = Object.fromEntries((leadThreads.data ?? []).map((x) => [x.channel, windowLeft(x.last_inbound_at)])) as Record<string, ReturnType<typeof windowLeft>>;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line bg-paper px-4 py-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-semibold">{lead.store_name}</h2><span>{flag(lead.country)}</span>
            </div>
            <div className="text-xs text-muted">{[lead.contact_name, place(lead.city, lead.country), lead.segment].filter(Boolean).join(" · ")}</div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {lead.email && <a className="text-maroon" href={`mailto:${lead.email}`}>{lead.email}</a>}
              {lead.phone_e164 && <a className="text-maroon" href={`https://wa.me/${lead.phone_e164.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">{lead.phone_e164}</a>}
              {lead.instagram_handle && <a className="text-maroon" href={`https://www.instagram.com/${lead.instagram_handle}/`} target="_blank" rel="noreferrer">@{lead.instagram_handle}</a>}
              {lead.website && <a className="inline-flex items-center gap-0.5 text-maroon" href={lead.website.startsWith("http") ? lead.website : `https://${lead.website}`} target="_blank" rel="noreferrer">site <ExternalLink className="size-3" /></a>}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <Select className="h-8 w-40 py-0 text-xs" value={lead.stage} onChange={(e) => setStage.mutate(e.target.value)}
              options={Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))} />
            {lead.do_not_contact ? <Badge tone="bad"><Ban className="size-3" /> Do not contact</Badge>
              : <button className="text-[11px] text-muted hover:text-bad" onClick={() => setDncAsk(true)}>Do not contact</button>}
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto bg-ivory px-3 py-4 scroll-thin">
        {(timeline.data ?? []).map((m) => <Bubble key={m.id} m={m} onClassified={refresh} />)}
        {timeline.data?.length === 0 && <div className="py-8 text-center text-sm text-muted">No messages yet.</div>}
      </div>

      <div className="border-t border-line bg-paper p-3 safe-bottom">
        {(drafts.data ?? []).map((d) => <DraftCard key={d.id} d={d} lead={lead} windows={windows} onDone={refresh} />)}
        {!lead.do_not_contact && <Composer thread={t} lead={lead} windows={windows} onSent={refresh} hasDraft={(drafts.data ?? []).length > 0} />}
      </div>

      <Confirm open={dncAsk} onClose={() => setDncAsk(false)} title="Stop all contact?" danger confirmLabel="Do not contact" loading={dnc.isPending}
        onConfirm={() => dnc.mutate()} body={<>No email, WhatsApp or DM will ever go to <b>{lead.store_name}</b> again, and their sequences stop now. Their email, phone and Instagram go on the do-not-contact list.</>} />
    </div>
  );
}

function Bubble({ m, onClassified }: { m: Message; onClassified: () => void }) {
  const toast = useToast();
  const inbound = m.direction === "in";
  const scheduled = m.status === "queued" || m.status === "sending";
  const at = m.received_at ?? m.sent_at ?? m.scheduled_for ?? m.created_at;
  const [menu, setMenu] = useState(false);
  const classify = useMutation({
    mutationFn: (c: string) => api("classify", { message_id: m.id, classification: c }),
    onSuccess: () => { setMenu(false); onClassified(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <div className={cx("flex", inbound ? "justify-start" : "justify-end")}>
      <div className={cx("max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm shadow-sm",
        inbound ? "rounded-bl-md bg-paper border border-line" : scheduled ? "rounded-br-md border border-dashed border-line bg-sand/40 text-ink/60" : "rounded-br-md bg-maroon-soft")}>
        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          <ChannelIcon channel={m.channel} className="size-3.5" />
          <span>{CHANNEL_LABEL[m.channel]}</span>
          {m.step_no && <span>· step {m.step_no}</span>}
          {!inbound && m.actor !== "system" && <span className="inline-flex items-center gap-0.5">· {m.actor === "agent" ? <><Bot className="size-3" />Duet</> : <><User className="size-3" />you</>}</span>}
          <span>· {scheduled ? `scheduled ${dateTime(m.scheduled_for)}` : dateTime(at)}</span>
        </div>
        {m.subject && m.channel === "email" && <div className="mb-1 font-medium">{m.subject}</div>}
        <div className="whitespace-pre-wrap break-words leading-relaxed">{m.body}</div>
        <div className="mt-1.5 flex items-center gap-2 text-[11px]">
          {!inbound && !scheduled && (
            <span className={cx(m.status === "bounced" || m.status === "failed" ? "text-bad" : "text-muted", "inline-flex items-center gap-1")}>
              {m.status === "read" || m.status === "delivered" ? <CheckCheck className="size-3.5" /> : m.status === "sent" ? <CheckCheck className="size-3.5 opacity-50" /> : <Clock className="size-3" />}
              {m.status}{m.error ? `: ${m.error}` : ""}
            </span>
          )}
          {scheduled && m.is_manual && <span className="text-muted">manual ({m.channel === "instagram" ? "DM queue" : "WhatsApp queue"})</span>}
          {inbound && (
            <div className="relative">
              <button onClick={() => setMenu(!menu)}><Badge tone={classTone(m.classification)}>{m.classification ? CLASS_LABEL[m.classification] : "Classify"} ▾</Badge></button>
              {menu && (
                <div className="absolute left-0 top-6 z-10 w-40 rounded-xl border border-line bg-paper p-1 shadow-lg">
                  {CLASSES.map((c) => (
                    <button key={c} className="block w-full rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-sand" onClick={() => classify.mutate(c)}>{CLASS_LABEL[c]}</button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DraftCard({ d, lead, windows, onDone }: { d: Draft; lead: Lead; windows: Record<string, { open: boolean; label: string }>; onDone: () => void }) {
  const toast = useToast();
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject ?? "");
  const [ask, setAsk] = useState(false);
  useEffect(() => { setBody(d.body); setSubject(d.subject ?? ""); }, [d.id, d.body, d.subject]);
  const w = d.channel !== "email" ? windows[d.channel] : null;
  const send = useMutation({
    mutationFn: () => api("send_draft", { draft_id: d.id, body: body !== d.body ? body : undefined, subject: subject !== (d.subject ?? "") ? subject : undefined }),
    onSuccess: () => { toast.ok("Sent"); setAsk(false); onDone(); },
    onError: (e) => { toast.bad(errorText(e)); setAsk(false); onDone(); },
  });
  const skip = useMutation({
    mutationFn: () => api("skip_draft", { draft_id: d.id }),
    onSuccess: () => { toast.info("Draft skipped"); onDone(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <div className="mb-3 rounded-2xl border border-maroon/30 bg-maroon-soft/40 p-3">
      <div className="mb-2 flex items-center gap-2 text-xs">
        <Badge tone="maroon">{d.created_by === "agent" ? <><Bot className="size-3" />Draft by Duet</> : d.created_by === "ai" ? <><Sparkles className="size-3" />Backup AI draft</> : "Your draft"}</Badge>
        <ChannelIcon channel={d.channel} className="size-3.5" /><span className="text-muted">{CHANNEL_LABEL[d.channel]} · {ago(d.created_at)}</span>
        {w && <span className={cx("ml-auto", w.open ? "text-ok" : "text-bad")}>{w.label}</span>}
      </div>
      {d.channel === "email" && <Input className="mb-2 h-9" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />}
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} />
      <div className="mt-2 flex gap-2">
        <Button variant="primary" className="flex-1" onClick={() => setAsk(true)} disabled={!body.trim() || (w !== null && !w.open)}><Send className="size-4" />Approve & send</Button>
        <Button onClick={() => skip.mutate()} loading={skip.isPending}>Skip</Button>
      </div>
      <Confirm open={ask} onClose={() => setAsk(false)} title="Send this reply?" confirmLabel="Send now" loading={send.isPending} onConfirm={() => send.mutate()}
        body={<>It goes to <b>{lead.store_name}</b> by {CHANNEL_LABEL[d.channel]}{d.channel === "email" ? ", in the same email thread, with your signature" : ""}.</>} />
    </div>
  );
}

function Composer({ thread, lead, windows, onSent, hasDraft }: { thread: Thread; lead: Lead; windows: Record<string, { open: boolean; label: string }>; onSent: () => void; hasDraft: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(!hasDraft);
  const [channel, setChannel] = useState<Channel>(thread.channel);
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState("");
  const [ask, setAsk] = useState(false);
  useEffect(() => setOpen(!hasDraft), [hasDraft]);
  const channels: { value: Channel; label: string }[] = [];
  if (lead.email && lead.email_status !== "invalid") channels.push({ value: "email", label: "Email" });
  if (lead.phone_e164) channels.push({ value: "whatsapp", label: `WhatsApp${windows.whatsapp?.open ? "" : " (window closed)"}` });
  if (lead.instagram_igsid) channels.push({ value: "instagram", label: `Instagram${windows.instagram?.open ? "" : " (window closed)"}` });
  const w = channel !== "email" ? windows[channel] ?? { open: false, label: "No message from them on this channel" } : null;
  const send = useMutation({
    mutationFn: () => api("send_reply", { lead_id: lead.id, channel, body, subject: subject || undefined }),
    onSuccess: () => { toast.ok("Sent"); setBody(""); setSubject(""); setAsk(false); onSent(); },
    onError: (e) => { toast.bad(errorText(e)); setAsk(false); },
  });
  const status = useStatus();
  const templates = (status.data?.settings?.reply_templates ?? []) as { id: string; label: string; body: string }[];
  const useTemplate = (body: string) => {
    const text = fillTemplate(body, lead, { wholesale_link: status.data?.settings?.wholesale_link });
    setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${text}` : text));
  };
  const gen = useMutation({
    mutationFn: () => api("generate_draft", { thread_id: thread.id }),
    onSuccess: () => { toast.ok("Draft written. Check it above."); onSent(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  if (!open) return <Button className="w-full" onClick={() => setOpen(true)}>Write my own reply instead</Button>;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <Select className="h-9 w-auto py-0 text-sm" value={channel} onChange={(e) => setChannel(e.target.value as Channel)} options={channels.length ? channels : [{ value: thread.channel, label: CHANNEL_LABEL[thread.channel] }]} />
        {w && <span className={cx("text-xs", w.open ? "text-ok" : "text-bad")}>{w.label}</span>}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => gen.mutate()} loading={gen.isPending}><Wand2 className="size-4" />AI draft</Button>
      </div>
      {channel === "email" && <Input className="mb-2 h-9" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={`Re: ${thread.subject ?? "(same subject)"}`} />}
      {templates.length > 0 && (
        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5 scroll-thin" role="group" aria-label="Quick replies">
          {templates.map((t) => (
            <button key={t.id} type="button" onClick={() => useTemplate(t.body)}
              className="shrink-0 rounded-full border border-line bg-paper px-2.5 py-1 text-xs text-ink/80 transition hover:border-maroon/40 hover:text-maroon">
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea rows={3} className="min-h-0" value={body} onChange={(e) => setBody(e.target.value)} placeholder={w && !w.open ? "WhatsApp and Instagram replies only work within 24 hours of their last message" : "Write a reply…"} />
        <Button variant="primary" className="h-11" disabled={!body.trim() || (w !== null && !w.open)} onClick={() => setAsk(true)} aria-label="Send"><Send className="size-4" /></Button>
      </div>
      <Confirm open={ask} onClose={() => setAsk(false)} title="Send this message?" confirmLabel="Send now" loading={send.isPending} onConfirm={() => send.mutate()}
        body={<>It goes to <b>{lead.store_name}</b> by {CHANNEL_LABEL[channel]} right away.</>} />
    </div>
  );
}
