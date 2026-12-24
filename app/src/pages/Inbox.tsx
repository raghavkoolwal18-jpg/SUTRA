import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, Bot, Check, CheckCheck, ChevronDown, Clock, ExternalLink, Globe, Inbox as InboxIcon, Mail, MessageCircle, MessagesSquare, OctagonAlert, PanelRight, Search, Send, Sparkles, Wand2, X } from "lucide-react";
import { q, supabase } from "../lib/supabase";
import { api } from "../lib/api";
import type { Channel, Draft, Lead, Message, Thread } from "../lib/types";
import { CLASSES } from "../lib/types";
import { ago, CHANNEL_LABEL, CLASS_LABEL, dateTime, errorText, fillTemplate, flag, igUrl, place, STAGE_LABEL, waUrl, webUrl, windowLeft } from "../lib/format";
import { useCounts, useSettings, useStatus } from "../lib/hooks";
import { Badge, Button, ChannelIcon, Chips, Confirm, cx, Empty, IconButton, Input, Instagram, Modal, Segmented, Select, Skeleton, SkeletonList, StoreAvatar, Textarea, useToast } from "../components/ui";

type Filter = "needs" | "replied" | "all";
type Windows = Record<string, ReturnType<typeof windowLeft>>;
const LEAD_COLS = "id, store_name, contact_name, city, country, region, segment, stage, email, phone_e164, instagram_handle, do_not_contact";

const classTone = (c: string | null) =>
  c === "interested" ? "ok" : c === "unsubscribe" || c === "wrong_person" ? "bad" : c === "question" ? "gold" : c === "not_now" ? "warn" : "neutral";

function useMedia(query: string) {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

export default function InboxPage() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("needs");
  const [channel, setChannel] = useState<"all" | Channel>("all");
  const [term, setTerm] = useState("");
  const openId = params.get("thread");
  const desktop = useMedia("(min-width: 1024px)");
  const paused = useSettings().data?.kill_switch === true;
  const waiting = useCounts().data?.needsAction;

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
    placeholderData: keepPreviousData,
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
  const rows = threads.data ?? [];
  const narrowed = !!term || channel !== "all";

  return (
    <div className={cx("lg:-mb-12 lg:flex", paused ? "lg:h-[calc(100dvh-40px)]" : "lg:h-dvh")}>
      <section aria-label="Conversations" className="flex flex-col lg:w-[372px] lg:shrink-0 lg:border-r lg:border-line lg:bg-paper">
        <header className="sticky top-0 z-20 space-y-3 border-b border-line/70 bg-ivory/95 px-4 pb-3 pt-3 backdrop-blur-md safe-top lg:static lg:bg-transparent">
          <h1 className="pt-3 text-[22px] font-semibold leading-tight tracking-tight lg:pt-5 lg:text-[26px]">Inbox</h1>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input type="text" enterKeyHint="search" className="pl-10 pr-11" aria-label="Search by store name" placeholder="Search by store name" value={term} onChange={(e) => setTerm(e.target.value)} />
            {term && <IconButton label="Clear the search" className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => setTerm("")}><X className="size-4" /></IconButton>}
          </div>
          <Segmented<Filter> value={filter} onChange={setFilter} options={[
            { value: "needs", label: "Needs reply", count: waiting }, { value: "replied", label: "All replies" }, { value: "all", label: "Everything" }]} />
          <Chips<"all" | Channel> className="sm:flex-nowrap!" value={channel} onChange={setChannel} options={[
            { value: "all", label: "All" }, { value: "email", label: "Email" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram" }]} />
        </header>
        <div className="scroll-thin bg-paper lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {threads.isLoading ? <SkeletonList rows={8} /> : !threads.data ? (
            <Empty icon={<OctagonAlert className="size-6" />} title="The conversations did not load" sub={errorText(threads.error)} action={<Button onClick={() => threads.refetch()} loading={threads.isFetching}>Try again</Button>} />
          ) : rows.length === 0 ? (
            narrowed ? (
              <Empty icon={<Search className="size-6" />} title="No match" sub={filter === "all" ? "Try another name or channel." : "Nothing in this list matches. It may be in another list."}
                action={<Button onClick={() => { setTerm(""); setChannel("all"); }}>Clear search and filter</Button>} />
            ) : (
              <Empty icon={<InboxIcon className="size-6" />} title={filter === "needs" ? "All caught up" : "No conversations yet"}
                sub={filter === "needs" ? "New replies and Duet's drafts show up here, and on your phone as notifications." : "Replies to your emails, WhatsApp and Instagram messages appear here."}
                action={filter === "needs" ? <Button onClick={() => setFilter("replied")}>See all replies</Button> : undefined} />
            )
          ) : (
            <ul className={cx("divide-y divide-line transition-opacity", threads.isPlaceholderData && "opacity-50")}>
              {rows.map((t) => <li key={t.id}><Row t={t} draft={draftByThread.get(t.id)} on={openId === t.id} onOpen={() => open(t.id)} /></li>)}
            </ul>
          )}
        </div>
      </section>

      {desktop ? (
        <section aria-label="Conversation" className="min-w-0 flex-1">
          {openId ? <ThreadView key={openId} threadId={openId} side /> : <NoThread rows={filter === "needs" && !narrowed ? rows : []} waiting={waiting} onOpen={open} />}
        </section>
      ) : openId && <PhoneThread onClose={() => open(null)}><ThreadView key={openId} threadId={openId} onBack={() => open(null)} /></PhoneThread>}
    </div>
  );
}

function Row({ t, draft, on, onOpen }: { t: Thread; draft?: Pick<Draft, "created_by">; on: boolean; onOpen: () => void }) {
  const unread = t.unread_count > 0;
  const status = t.status !== "new";
  return (
    <button type="button" onClick={onOpen} aria-current={on || undefined}
      className={cx("flex w-full gap-3.5 px-4 py-3.5 text-left transition -outline-offset-2", on ? "bg-maroon-soft/80" : "hover:bg-sand/40")}>
      <span className="flex self-start"><StoreAvatar name={t.lead?.store_name} channel={t.channel} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className={cx("min-w-0 truncate text-[15px] lg:text-sm", unread ? "font-semibold" : "font-medium text-ink/85")}>{t.lead?.store_name}</span>
          <span className="shrink-0 text-xs">{flag(t.lead?.country)}</span>
          <span className={cx("ml-auto shrink-0 pl-1 text-xs tabular-nums", unread ? "font-medium text-maroon" : "text-muted")}>{ago(t.last_message_at)}</span>
        </span>
        <span className="mt-0.5 flex items-start gap-2">
          <span className={cx("line-clamp-2 min-w-0 flex-1 text-sm leading-snug lg:text-[13px]", unread ? "text-ink" : "text-muted")}>
            {t.last_direction === "out" && <span className="text-muted">You: </span>}{t.last_snippet}
          </span>
          {unread && <span aria-label={`${t.unread_count} unread`} className="mt-px min-w-[18px] shrink-0 rounded-full bg-maroon px-1 text-center text-[11px] font-semibold leading-[18px] text-white tabular-nums">{t.unread_count}</span>}
        </span>
        {(status || draft || t.lead?.do_not_contact) && (
          <span className="mt-2 flex flex-wrap items-center gap-1.5">
            {status && <Badge tone={classTone(t.status)}>{CLASS_LABEL[t.status] ?? t.status}</Badge>}
            {draft && <Badge tone="maroon">{draft.created_by === "agent" ? <Bot className="size-3" /> : <Sparkles className="size-3" />}Draft ready</Badge>}
            {t.lead?.do_not_contact && <Badge tone="bad"><Ban className="size-3" />Do not contact</Badge>}
          </span>
        )}
      </span>
    </button>
  );
}

function NoThread({ rows, waiting, onOpen }: { rows: Thread[]; waiting?: number; onOpen: (id: string) => void }) {
  const first = rows[0];
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 pb-10 text-center">
      {first ? (
        <div className="flex -space-x-3">{rows.slice(0, 4).map((t) => <span key={t.id} className="rounded-full ring-4 ring-ivory"><StoreAvatar name={t.lead?.store_name} size="lg" /></span>)}</div>
      ) : <div className="flex size-20 items-center justify-center rounded-full bg-sand text-maroon"><MessagesSquare className="size-8" strokeWidth={1.5} /></div>}
      <h2 className="mt-6 font-serif text-[34px] font-medium leading-tight">
        {waiting ? `${waiting} ${waiting === 1 ? "store is" : "stores are"} waiting for you` : waiting === 0 ? "Everyone has an answer" : "Your conversations"}
      </h2>
      <p className="mt-2 max-w-sm text-balance text-[15px] leading-relaxed text-muted">{first ? "Start with the newest, or pick any conversation on the left." : "Pick a conversation on the left to read it here."}</p>
      {first && <Button variant="primary" size="lg" className="mt-6 max-w-full" onClick={() => onOpen(first.id)}><span className="truncate">Open {first.lead?.store_name ?? "the newest"}</span></Button>}
    </div>
  );
}

/** The conversation over the whole phone screen. In the body, so that it lies above the bottom bar. */
function PhoneThread({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const main = document.getElementById("main");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    main?.setAttribute("inert", "");
    box.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const all = document.querySelectorAll("[data-dialog]");
      if (e.key === "Escape" && all[all.length - 1] === box.current) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      main?.removeAttribute("inert");
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div ref={box} data-dialog tabIndex={-1} role="dialog" aria-modal="true" aria-label="Conversation" className="fixed inset-x-0 top-0 z-50 h-dvh bg-ivory outline-none safe-top animate-slide-in">{children}</div>,
    document.body,
  );
}

const when = (m: Message) => m.received_at ?? m.sent_at ?? m.scheduled_for ?? m.created_at;
const isPlanned = (m: Message) => m.status === "queued" || m.status === "sending";
const plainSubject = (s: string | null) => (s ?? "").replace(/^(\s*(re|fwd?|aw)\s*:\s*)+/i, "").trim();
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
function dayLabel(iso: string) {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "long", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

/** One store's whole conversation with the answer box. `side`: the page has room for the details beside it. */
export function ThreadView({ threadId, onBack, side }: { threadId: string; onBack?: () => void; side?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const roomy = useMedia("(min-width: 1360px)") && !!side;
  const [panel, setPanel] = useState(true);
  const [sheet, setSheet] = useState(false);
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
    onSuccess: () => { toast.ok("Marked do not contact. All messages to them stopped."); setDncAsk(false); refresh(); },
    onError: (e) => toast.bad(errorText(e)),
  });

  const back = onBack && <IconButton label="Back to the list" className="-ml-2 size-11" onClick={onBack}><ArrowLeft className="size-5" /></IconButton>;
  if (thread.isLoading) return <ThreadSkeleton back={back} />;
  if (!thread.data) return (
    <div>{back && <div className="px-4 py-2">{back}</div>}
      <Empty icon={<MessagesSquare className="size-6" />} title="Conversation not found" sub="It may have been removed, or the connection dropped." action={<Button onClick={() => thread.refetch()} loading={thread.isFetching}>Try again</Button>} />
    </div>
  );
  const t = thread.data;
  const lead = t.lead;
  const windows: Windows = Object.fromEntries((leadThreads.data ?? []).map((x) => [x.channel, windowLeft(x.last_inbound_at)]));
  const waiting = drafts.data ?? [];
  const details = <Details lead={lead} stageBusy={setStage.isPending} onStage={(s) => setStage.mutate(s)} onDnc={() => { setSheet(false); setDncAsk(true); }} />;

  return (
    <div className="flex h-full">
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-line bg-paper px-4 py-2.5 lg:px-5 lg:py-3.5">
          {back}
          <StoreAvatar name={lead.store_name} channel={t.channel} />
          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-[15px] font-semibold leading-snug tracking-tight lg:text-base">{lead.store_name} <span className="text-sm">{flag(lead.country)}</span></h2>
            <div className="truncate text-xs text-muted lg:text-[13px]">
              {lead.do_not_contact ? <span className="font-medium text-bad">Do not contact</span> : STAGE_LABEL[lead.stage] ?? lead.stage}
              {[lead.contact_name, place(lead.city, lead.country)].filter(Boolean).map((x) => ` · ${x}`).join("")}
            </div>
          </div>
          <Button size="sm" variant="ghost" className={cx("h-10! shrink-0", roomy && panel && "bg-sand!")} aria-expanded={roomy ? panel : sheet} onClick={() => (roomy ? setPanel(!panel) : setSheet(true))}>
            <PanelRight className="size-4" />Details
          </Button>
        </header>
        <Timeline messages={timeline.data} error={timeline.error} retry={() => timeline.refetch()} onClassified={refresh} />
        <footer className="scroll-thin max-h-[64%] shrink-0 overflow-y-auto border-t border-line bg-paper">
          <div className="mx-auto max-w-3xl px-3 pt-3 lg:px-5 lg:pt-4">
            {waiting.map((d) => <DraftCard key={d.id} d={d} lead={lead} windows={windows} onDone={refresh} />)}
            {lead.do_not_contact
              ? <div className="flex items-center gap-2.5 py-1 text-sm text-muted"><Ban className="size-4 shrink-0 text-bad" />This store is on the do-not-contact list, so you cannot write to them.</div>
              : <Composer thread={t} lead={lead} windows={windows} onSent={refresh} hasDraft={waiting.length > 0} />}
            <div className="h-3 box-content safe-bottom lg:h-4" />
          </div>
        </footer>
      </div>
      {roomy && panel && <aside aria-label="Store details" className="scroll-thin w-[280px] shrink-0 overflow-y-auto border-l border-line bg-paper px-5 py-6">
        <div className="mb-5 text-center"><StoreAvatar name={lead.store_name} size="lg" /><div className="mt-3 font-semibold leading-snug tracking-tight">{lead.store_name}</div><div className="mt-0.5 text-[13px] text-muted">{place(lead.city, lead.country)}</div></div>
        {details}
      </aside>}
      <Modal open={sheet && !roomy} onClose={() => setSheet(false)} title={lead.store_name}>{details}</Modal>
      <Confirm open={dncAsk} onClose={() => setDncAsk(false)} title="Stop all contact?" danger confirmLabel="Do not contact" loading={dnc.isPending}
        onConfirm={() => dnc.mutate()} body={<>No email, WhatsApp or DM will ever go to <b>{lead.store_name}</b> again, and their planned messages stop now. Their email, phone and Instagram go on the do-not-contact list.</>} />
    </div>
  );
}

function Details({ lead, stageBusy, onStage, onDnc }: { lead: Lead; stageBusy: boolean; onStage: (s: string) => void; onDnc: () => void }) {
  const links = [
    lead.email && { icon: <Mail className="size-4 text-maroon" />, text: lead.email, what: "Email", href: `mailto:${lead.email}` },
    lead.phone_e164 && { icon: <MessageCircle className="size-4 text-ok" />, text: lead.phone_e164, what: "WhatsApp", href: waUrl(lead.phone_e164) },
    lead.instagram_handle && { icon: <Instagram className="size-4 text-insta" />, text: `@${lead.instagram_handle.replace(/^@/, "")}`, what: "Instagram", href: igUrl(lead.instagram_handle) },
    lead.website && { icon: <Globe className="size-4 text-muted" />, text: lead.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""), what: "Website", href: webUrl(lead.website) },
  ].filter((x) => !!x);
  const facts = [["Contact", lead.contact_name], ["Type", lead.segment], ["Place", place(lead.city, lead.country)], ["Last reply", lead.last_reply_at && dateTime(lead.last_reply_at)], ["Notes", lead.notes]].filter(([, v]) => !!v);
  return (
    <div className="space-y-5">
      <label className="block"><span className="mb-1.5 block text-[13px] text-muted">Stage</span>
        <Select value={lead.stage} disabled={stageBusy} onChange={(e) => onStage(e.target.value)} options={Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))} />
      </label>
      {links.length > 0 && <div className="-mx-2">
        {links.map((l) => (
          <a key={l.what} href={l.href} {...(l.what === "Email" ? {} : { target: "_blank", rel: "noreferrer" })} className="group flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 transition hover:bg-sand/60">
            <span className="shrink-0">{l.icon}</span>
            <span className="min-w-0 flex-1 break-words text-sm"><span className="sr-only">{l.what}: </span>{l.text}</span>
            <ExternalLink className="size-3.5 shrink-0 text-muted" />
          </a>
        ))}
      </div>}
      {facts.length > 0 && <dl className="space-y-3 border-t border-line pt-4 text-sm">
        {facts.map(([k, v]) => <div key={k}><dt className="text-[13px] text-muted">{k}</dt><dd className="mt-0.5 whitespace-pre-line break-words">{v}</dd></div>)}
      </dl>}
      <div className="border-t border-line pt-4">
        {lead.do_not_contact ? <Badge tone="bad"><Ban className="size-3" />Do not contact</Badge>
          : <Button variant="ghost" className="-ml-3 px-3 text-bad!" onClick={onDnc}><Ban className="size-4" />Stop all contact</Button>}
      </div>
    </div>
  );
}

function Timeline({ messages, error, retry, onClassified }: { messages?: Message[]; error: unknown; retry: () => void; onClassified: () => void }) {
  const [plannedOpen, setPlannedOpen] = useState(false);
  const { past, planned } = useMemo(() => {
    const all = [...(messages ?? [])].sort((a, b) => new Date(when(a)).getTime() - new Date(when(b)).getTime());
    return { past: all.filter((m) => !isPlanned(m)), planned: all.filter(isPlanned) };
  }, [messages]);
  let day = "";
  let subject = "";
  return (
    // Reversed column: the view starts at the newest message and stays there when the answer box grows.
    <div className="scroll-thin flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain bg-ivory" tabIndex={0} role="log" aria-label="Messages">
      <div className="mx-auto w-full max-w-3xl px-3 py-4 lg:px-5">
        {!messages ? (error ? <Empty title="The messages did not load" sub={errorText(error)} action={<Button onClick={retry}>Try again</Button>} /> : <BubblesSkeleton />)
          : messages.length === 0 && <div className="py-8 text-center text-sm text-muted">No messages yet.</div>}
        {past.map((m) => {
          const label = dayLabel(when(m));
          const newDay = label !== day;
          day = label;
          const s = m.channel === "email" ? plainSubject(m.subject) : "";
          const newSubject = !!s && s !== subject;
          if (s) subject = s;
          return (
            <div key={m.id}>
              {newDay && <div className="flex items-center gap-3 py-3 text-xs font-medium text-muted"><span className="h-px flex-1 bg-line" />{label}<span className="h-px flex-1 bg-line" /></div>}
              <Bubble m={m} showSubject={newSubject} onClassified={onClassified} />
            </div>
          );
        })}
        {planned.length > 0 && (
          <div className="pt-3">
            <button type="button" aria-expanded={plannedOpen} onClick={() => setPlannedOpen(!plannedOpen)} className="mx-auto flex min-h-10 items-center gap-2 rounded-full border border-dashed border-muted/50 px-4 py-1.5 text-left text-[13px] text-ink/75 transition hover:bg-sand/60">
              <Clock className="size-4 shrink-0 text-muted" />
              <span>{planned.length === 1 ? "1 message planned" : `${planned.length} messages planned`}, {planned[0].status === "sending" ? "sending now" : `next ${dateTime(planned[0].scheduled_for)}`}</span>
              <ChevronDown className={cx("size-4 shrink-0 text-muted transition-transform", plannedOpen && "rotate-180")} />
            </button>
            {plannedOpen && <div className="pt-3 animate-fade">{planned.map((m) => <Bubble key={m.id} m={m} showSubject={!!m.subject} onClassified={onClassified} />)}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { sent: "Sent", delivered: "Delivered", read: "Read", bounced: "Bounced", failed: "Not sent" };

function Bubble({ m, showSubject, onClassified }: { m: Message; showSubject: boolean; onClassified: () => void }) {
  const toast = useToast();
  const inbound = m.direction === "in";
  const planned = isPlanned(m);
  const broken = m.status === "bounced" || m.status === "failed";
  const [pick, setPick] = useState(false);
  const classify = useMutation({
    mutationFn: (c: string) => api("classify", { message_id: m.id, classification: c }),
    onSuccess: () => { setPick(false); onClassified(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const who = inbound || m.actor === "system" ? null : m.actor === "agent" ? "Duet" : "You";
  return (
    <div className={cx("mb-3 flex flex-col", inbound ? "items-start" : "items-end")}>
      <div className={cx("max-w-[88%] rounded-2xl px-4 py-2.5 text-[15px] lg:max-w-[80%] lg:text-sm",
        inbound ? "rounded-bl-md border border-line bg-paper shadow-card" : planned ? "rounded-br-md border border-dashed border-muted/50 text-ink/75" : "rounded-br-md bg-maroon-soft")}>
        {showSubject && m.channel === "email" && <div className={cx("mb-2 border-b pb-2 font-semibold leading-snug", inbound ? "border-line" : "border-maroon/15")}>{m.subject}</div>}
        <div className="whitespace-pre-wrap break-words leading-relaxed">{m.body}</div>
      </div>
      <div className={cx("mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 text-xs text-muted", !inbound && "justify-end text-right")}>
        <ChannelIcon channel={m.channel} className="size-3.5" />
        <span>{[CHANNEL_LABEL[m.channel], who, m.step_no && `step ${m.step_no}`, planned ? (m.status === "sending" ? "sending now" : `planned for ${dateTime(m.scheduled_for)}`) : clock(when(m))].filter(Boolean).join(" · ")}</span>
        {planned && m.is_manual && <span>· from the {m.channel === "instagram" ? "DM" : "WhatsApp"} queue</span>}
        {!inbound && !planned && (
          <span className={cx("inline-flex items-center gap-1", broken && "font-medium text-bad")}>
            {broken ? <OctagonAlert className="size-3.5" /> : m.status === "delivered" || m.status === "read" ? <CheckCheck className={cx("size-3.5", m.status === "read" && "text-ok")} /> : <Check className="size-3.5" />}
            {STATUS_LABEL[m.status] ?? m.status}{m.error ? `: ${m.error}` : ""}
          </span>
        )}
        {inbound && (
          <button type="button" onClick={() => setPick(true)} aria-haspopup="dialog" className="-my-2 rounded-full py-2" title="Change what kind of reply this is">
            <Badge tone={classTone(m.classification)}>{m.classification ? CLASS_LABEL[m.classification] ?? m.classification : "Choose type"}<ChevronDown className="size-3" /></Badge>
          </button>
        )}
      </div>
      <Modal open={pick} onClose={() => setPick(false)} title="What kind of reply is this?">
        <div className="divide-y divide-line">
          {CLASSES.map((c) => (
            <button key={c} type="button" disabled={classify.isPending} aria-pressed={m.classification === c} className="flex h-12 w-full items-center gap-3 text-left text-[15px] disabled:opacity-50" onClick={() => classify.mutate(c)}>
              <Badge tone={classTone(c)} className="px-3 py-1 text-[13px]">{CLASS_LABEL[c]}</Badge>
              {m.classification === c && <Check className="ml-auto size-5 text-ok" />}
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}

function WindowNote({ w }: { w: { open: boolean; label: string } }) {
  return <span className={cx("inline-flex min-w-0 items-center gap-1 text-xs", w.open ? "text-ok" : "text-bad")}><Clock className="size-3.5 shrink-0" />{w.label}</span>;
}

const growCls = "field-sizing-content resize-none";

function DraftCard({ d, lead, windows, onDone }: { d: Draft; lead: Lead; windows: Windows; onDone: () => void }) {
  const toast = useToast();
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject ?? "");
  const [ask, setAsk] = useState(false);
  useEffect(() => { setBody(d.body); setSubject(d.subject ?? ""); }, [d.id, d.body, d.subject]);
  const w = d.channel !== "email" ? windows[d.channel] : null;
  const closed = !!w && !w.open;
  const send = useMutation({
    mutationFn: () => api<{ queued_for_hand?: boolean } | null>("send_draft", { draft_id: d.id, body: body !== d.body ? body : undefined, subject: subject !== (d.subject ?? "") ? subject : undefined }),
    onSuccess: (r) => { toast.ok(r?.queued_for_hand ? "Approved. It is first in the WhatsApp queue, ready to send." : "Sent"); setAsk(false); onDone(); },
    onError: (e) => { toast.bad(errorText(e)); setAsk(false); onDone(); },
  });
  const skip = useMutation({
    mutationFn: () => api("skip_draft", { draft_id: d.id }),
    onSuccess: () => { toast.info("Draft skipped"); onDone(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <div className="mb-3 border-b border-line pb-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-maroon">
          {d.created_by === "agent" ? <><Bot className="size-4" />Duet's answer</> : d.created_by === "owner" ? "Your draft" : <><Sparkles className="size-4" />Suggested answer</>}
        </span>
        <span className="text-xs text-muted">{CHANNEL_LABEL[d.channel]} · {ago(d.created_at)}</span>
        {w && <span className="ml-auto"><WindowNote w={w} /></span>}
      </div>
      {d.channel === "email" && <Input className="mb-2" aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />}
      <Textarea aria-label="Answer" className={cx(growCls, "max-h-56 min-h-20 scroll-thin")} value={body} onChange={(e) => setBody(e.target.value)} rows={5} />
      <div className="mt-2 flex gap-2">
        <Button variant="primary" className="flex-1" onClick={() => setAsk(true)} disabled={!body.trim() || (!!w && !w.open)}><Send className="size-4" />Approve and send</Button>
        <Button onClick={() => skip.mutate()} loading={skip.isPending}>Skip</Button>
      </div>
      {closed && <p className="mt-2 text-xs leading-relaxed text-muted">{CHANNEL_LABEL[d.channel]} only allows answers within 24 hours of their last message.</p>}
      <Confirm open={ask} onClose={() => setAsk(false)} title="Send this reply?" confirmLabel="Send now" loading={send.isPending} onConfirm={() => send.mutate()}
        body={<>It goes to <b>{lead.store_name}</b> by {CHANNEL_LABEL[d.channel]}{d.channel === "email" ? ", in the same email thread, with your signature" : ""}.</>} />
    </div>
  );
}

function Composer({ thread, lead, windows, onSent, hasDraft }: { thread: Thread; lead: Lead; windows: Windows; onSent: () => void; hasDraft: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(!hasDraft);
  const [channel, setChannel] = useState<Channel>(thread.channel);
  const [body, setBody] = useState("");
  const [subject, setSubject] = useState("");
  const [ask, setAsk] = useState(false);
  useEffect(() => setOpen(!hasDraft), [hasDraft]);
  const channels: { value: Channel; label: string }[] = [];
  if (lead.email && lead.email_status !== "invalid") channels.push({ value: "email", label: "Email" });
  if (lead.phone_e164) channels.push({ value: "whatsapp", label: `WhatsApp${windows.whatsapp?.open || channel === "whatsapp" ? "" : " (closed)"}` });
  if (lead.instagram_igsid) channels.push({ value: "instagram", label: `Instagram${windows.instagram?.open || channel === "instagram" ? "" : " (closed)"}` });
  const w = channel !== "email" ? windows[channel] ?? { open: false, label: "No message from them on this channel" } : null;
  const closed = !!w && !w.open;
  const send = useMutation({
    mutationFn: () => api("send_reply", { lead_id: lead.id, channel, body, subject: subject || undefined }),
    onSuccess: () => { toast.ok("Sent"); setBody(""); setSubject(""); setAsk(false); onSent(); },
    onError: (e) => { toast.bad(errorText(e)); setAsk(false); },
  });
  const status = useStatus();
  const templates = (status.data?.settings?.reply_templates ?? []) as { id: string; label: string; body: string }[];
  const useTemplate = (text: string) => {
    const filled = fillTemplate(text, lead, { wholesale_link: status.data?.settings?.wholesale_link });
    setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${filled}` : filled));
  };
  const gen = useMutation({
    mutationFn: () => api("generate_draft", { thread_id: thread.id }),
    onSuccess: () => { toast.ok("Draft written. Check it above."); onSent(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  if (!open) return <Button variant="ghost" className="w-full text-ink/75" onClick={() => setOpen(true)}>Write my own reply instead</Button>;
  return (
    <div>
      {templates.length > 0 && (
        <div className="no-bar -mx-3 mb-2.5 flex gap-2 overflow-x-auto px-3 py-0.5 lg:mx-0 lg:flex-wrap lg:px-0" role="group" aria-label="Quick replies">
          {templates.map((t) => (
            <button key={t.id} type="button" onClick={() => useTemplate(t.body)}
              className="h-10 shrink-0 rounded-full border border-line bg-paper px-3.5 text-[13px] font-medium text-ink/80 transition hover:border-maroon/40 hover:text-maroon lg:h-8 lg:px-3 lg:text-xs">
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div className="rounded-2xl border border-line bg-paper transition focus-within:border-maroon focus-within:ring-3 focus-within:ring-maroon/15">
        {channel === "email" && (
          <label className="flex items-center gap-2 border-b border-line px-3.5 text-sm"><span className="shrink-0 text-muted">Subject</span>
            <input className="h-10 min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink/70" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={thread.subject ? `Re: ${plainSubject(thread.subject)}` : "Same as before"} />
          </label>
        )}
        <textarea rows={2} aria-label="Your reply" className={cx(growCls, "scroll-thin block max-h-48 min-h-[68px] w-full bg-transparent px-3.5 py-3 leading-relaxed outline-none placeholder:text-muted")} value={body} onChange={(e) => setBody(e.target.value)}
          placeholder={closed ? "WhatsApp and Instagram replies only work within 24 hours of their last message" : "Write a reply"} />
        <div className="flex items-center gap-1.5 p-2 pt-0">
          <Select aria-label="Send by" className={cx("h-10! w-auto! min-w-0 shrink border-transparent! bg-sand/70! py-0! pl-2.5! text-[13px]! font-medium")} value={channel} onChange={(e) => setChannel(e.target.value as Channel)} options={channels.length ? channels : [{ value: thread.channel, label: CHANNEL_LABEL[thread.channel] }]} />
          <Button size="sm" variant="ghost" className="h-10! shrink-0 px-2.5! text-maroon" onClick={() => gen.mutate()} loading={gen.isPending} title="The app writes a first draft for you to check">{!gen.isPending && <Wand2 className="size-4" />}AI draft</Button>
          <Button variant="primary" className="ml-auto h-10! shrink-0" disabled={!body.trim() || closed} onClick={() => setAsk(true)}><Send className="size-4" />Send</Button>
        </div>
      </div>
      {w && <div className="mt-2 px-1"><WindowNote w={w} /></div>}
      <Confirm open={ask} onClose={() => setAsk(false)} title="Send this message?" confirmLabel="Send now" loading={send.isPending} onConfirm={() => send.mutate()}
        body={<>It goes to <b>{lead.store_name}</b> by {CHANNEL_LABEL[channel]} right away.</>} />
    </div>
  );
}

function BubblesSkeleton() {
  return <div role="status" aria-label="Loading" className="space-y-4 py-2"><Skeleton className="ml-auto h-28 w-3/4 rounded-2xl" /><Skeleton className="h-14 w-1/2 rounded-2xl" /></div>;
}
function ThreadSkeleton({ back }: { back: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-line bg-paper px-4 py-3">{back}<Skeleton className="size-10 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-40" /><Skeleton className="h-3 w-28" /></div></div>
      <div className="flex-1 p-4"><BubblesSkeleton /></div>
    </div>
  );
}
