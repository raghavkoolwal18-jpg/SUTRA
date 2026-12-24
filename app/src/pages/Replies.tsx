import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Ban, CheckCircle2, MessageSquareReply, MessagesSquare, PenLine, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { ago, CHANNEL_LABEL, CLASS_LABEL, dateTime, errorText, flag, place } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { DraftEditor, type DraftLite } from "../components/drafts";
import { SendAll, type SendAllItem } from "../components/sendAll";
import { Badge, Button, Card, cx, Empty, Notice, Segmented, Sheet, Skeleton, SkeletonList, StoreAvatar, useToast } from "../components/ui";
import { ThreadView } from "./Inbox";

type Range = "today" | "yesterday" | "week";
interface ReplyStore {
  lead_id: string; thread_id: string | null; store: string; phone: string | null; city: string | null; country: string | null; stage: string;
  channel: string; received_at: string; classification: string | null; wants: string;
  messages: { id: string; channel: string; at: string; subject: string | null; body: string }[];
  state: "answered" | "draft_waiting" | "approved_waiting_to_send" | "needs_draft" | "no_reply_needed";
  answered_at: string | null; draft: DraftLite | null;
}
interface Overview {
  stores: ReplyStore[];
  totals: { stores: number; drafts_waiting: number; needs_draft: number; answered: number; approved_waiting_to_send: number; auto_replies: number };
  summary: string;
}

const CLASS_TONE: Record<string, "ok" | "gold" | "warn" | "bad" | "neutral" | "maroon"> = {
  interested: "ok", question: "gold", not_now: "warn", wrong_person: "warn", unsubscribe: "bad", other: "neutral",
};
const isDone = (s: ReplyStore) => s.state === "answered" || s.state === "no_reply_needed";

export default function RepliesPage() {
  const [params] = useSearchParams();
  const [range, setRange] = useState<Range>(params.get("range") === "week" ? "week" : "today");
  // Drafts on this page with edits that are not saved: "Send all" would send the old text.
  const [dirty, setDirty] = useState<ReadonlySet<string>>(new Set());
  const onDirty = useCallback((id: string, on: boolean) => setDirty((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  }), []);
  const [open, setOpen] = useState<string | null>(null);
  const data = useQuery({ queryKey: ["replies", range], queryFn: () => api<Overview>("replies_overview", { range }), refetchInterval: 60_000 });
  const qc = useQueryClient();
  const refresh = () => { qc.invalidateQueries({ queryKey: ["replies"] }); qc.invalidateQueries({ queryKey: ["counts"] }); };
  const o = data.data;
  const loadReady = async () => readyToSend(await api<Overview>("replies_overview", { range }));

  // What still needs him comes first; both parts stay newest first.
  const todo = o?.stores.filter((s) => !isDone(s)) ?? [];
  const done = o?.stores.filter(isDone) ?? [];
  const rows = [...todo, ...done];
  // The conversation on the right (computer). It stays the same while the list refreshes.
  const [picked, setPicked] = useState<string | null>(params.get("store"));
  const current = rows.find((s) => s.lead_id === picked) ?? rows[0];
  const currentId = current?.lead_id;
  useEffect(() => { if (currentId) setPicked(currentId); }, [currentId]);
  const next = todo.find((s) => s.lead_id !== currentId);

  const panes = useRef<HTMLDivElement>(null);
  const pick = (id: string) => {
    setPicked(id);
    if (panes.current && panes.current.getBoundingClientRect().top < 0) panes.current.scrollIntoView({ block: "start" });
  };
  // Opened from a link to one store: on a phone, go to it.
  const asked = useRef(params.get("store"));
  const loaded = !!o;
  useEffect(() => {
    if (!loaded || !asked.current) return;
    if (window.innerWidth < 1024) document.getElementById(`reply-${asked.current}`)?.scrollIntoView({ block: "start" });
    asked.current = null;
  }, [loaded]);

  const ready = readyToSend(o);
  return (
    <>
      <PageHeader title="Replies" sub="Read what they said, check the answer, send" />
      <Page className={cx("space-y-4 lg:space-y-5", ready.length >= 2 && "pb-24 lg:pb-4")}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-5">
          <Segmented<Range> className="lg:w-80 lg:shrink-0" value={range} onChange={setRange} options={[
            { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "week", label: "7 days" },
          ]} />
          {/* Outside the list below, so its result stays on screen while the list refreshes. */}
          <div className="contents lg:ml-auto lg:block"><SendAll items={ready} loadReady={loadReady} hasUnsaved={dirty.size > 0} onDone={refresh} /></div>
        </div>
        {o && data.error && <Notice tone="warn" title="Couldn't refresh" action={<Button size="sm" onClick={() => data.refetch()}>Try again</Button>}>You see the last list that loaded.</Notice>}
        {data.isLoading ? <LoadingPanes /> : !o ? (
          <Card><Empty icon={<MessageSquareReply className="size-6" />} title="Couldn't load replies" sub={errorText(data.error)} action={<Button onClick={() => data.refetch()} loading={data.isFetching}>Try again</Button>} /></Card>
        ) : !rows.length ? (
          <Card><Empty icon={<MessageSquareReply className="size-6" />} title={range === "yesterday" ? "No replies yesterday" : range === "week" ? "No replies in the last 7 days" : "No replies yet today"}
            sub={o.totals.auto_replies ? `${autoReplies(o.totals.auto_replies)} not shown.` : "When a store writes back, you see it here with an answer to check."}
            action={range !== "week" && <Button onClick={() => setRange("week")}>See the last 7 days</Button>} /></Card>
        ) : (
          <>
            <SummaryLine o={o} />
            <div ref={panes} className="scroll-mt-6 lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-5">
              <Card className="hidden max-h-[calc(100vh-3rem)] overflow-y-auto scroll-thin lg:sticky lg:top-6 lg:block">
                <nav aria-label="Stores that replied">
                  <PickGroup title="To answer" rows={todo} current={currentId} dirty={dirty} onPick={pick} />
                  <PickGroup title="Done" rows={done} current={currentId} dirty={dirty} onPick={pick} />
                </nav>
              </Card>
              {/* Every conversation stays on the page, so text he changed is not lost when he looks at another store. */}
              <div className="space-y-4">
                {rows.map((s) => (
                  <Conversation key={s.lead_id} s={s} shown={s.lead_id === currentId} next={next} onNext={pick}
                    onOpen={() => setOpen(s.thread_id)} onDone={refresh} onDirty={onDirty} />
                ))}
              </div>
            </div>
          </>
        )}
        <Sheet open={!!open} onClose={() => setOpen(null)} title="Conversation">{open && <ThreadView threadId={open} />}</Sheet>
      </Page>
    </>
  );
}

/** Drafted answers that wait for the owner's yes: not the approved or failed ones. */
function readyToSend(o: Overview | undefined): SendAllItem[] {
  return (o?.stores ?? []).flatMap((s) => s.state === "draft_waiting" && s.draft?.status === "waiting" && s.draft.body.trim()
    ? [{ store: s.store, country: s.country, receivedAt: s.received_at, draft: s.draft }] : []);
}

const autoReplies = (n: number) => `${n} automatic ${n === 1 ? "reply" : "replies"}`;

/** "3m" says little alone: "3m ago". A clock that is a little off must not say "in 2m" about the past. */
function when(iso: string | null): string {
  const t = ago(iso);
  return t === "now" || t.startsWith("in ") ? "just now" : /^\d+[mhd]$/.test(t) ? `${t}\u00a0ago` : t;
}

/** What they want, or null when it only repeats what they wrote. */
function wantsLine(s: ReplyStore): string | null {
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const w = plain(s.wants);
  return !w || s.messages.some((m) => plain(m.body).startsWith(w)) ? null : s.wants;
}

function SummaryLine({ o }: { o: Overview }) {
  const t = o.totals;
  const no = o.stores.filter((s) => s.state === "no_reply_needed").length;
  const toAnswer = t.drafts_waiting + t.needs_draft;
  const rest = [
    t.needs_draft > 0 && `${t.needs_draft} without a draft`,
    t.approved_waiting_to_send > 0 && `${t.approved_waiting_to_send} to send from WhatsApp`,
    t.answered > 0 && `${t.answered} answered`,
    no > 0 && `${no} said no`,
    t.auto_replies > 0 && `${autoReplies(t.auto_replies)} not shown`,
  ].filter(Boolean);
  return (
    <p className="text-sm tabular-nums text-muted">
      <span className="font-semibold text-ink">{t.stores} {t.stores === 1 ? "store" : "stores"} replied, {toAnswer ? `${toAnswer} to answer` : "nothing left to answer"}.</span>
      {rest.length > 0 && ` ${rest.join(", ")}.`}
    </p>
  );
}

const STATE_TEXT: Record<ReplyStore["state"], string> = {
  draft_waiting: "Answer ready", needs_draft: "No answer yet", approved_waiting_to_send: "Send from WhatsApp", answered: "Answered", no_reply_needed: "Said no",
};

function PickGroup({ title, rows, current, dirty, onPick }: { title: string; rows: ReplyStore[]; current?: string; dirty: ReadonlySet<string>; onPick: (id: string) => void }) {
  if (!rows.length) return null;
  return (
    <div className="p-2 [&+&]:border-t [&+&]:border-line">
      <h2 className="flex justify-between px-3 pb-1.5 pt-2 text-[13px] font-medium text-muted">{title}<span className="tabular-nums">{rows.length}</span></h2>
      {rows.map((s) => {
        const on = s.lead_id === current;
        return (
          <button key={s.lead_id} type="button" aria-current={on || undefined} onClick={() => onPick(s.lead_id)}
            className={cx("flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition", on ? "bg-sand" : "hover:bg-sand/50")}>
            <StoreAvatar name={s.store} channel={s.channel} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2"><span className="min-w-0 flex-1 truncate text-sm font-semibold">{s.store} {flag(s.country)}</span><span className="shrink-0 text-xs text-muted">{when(s.received_at).replace("\u00a0ago", "")}</span></span>
              <span className="block truncate text-[13px] text-ink/75">{s.messages[s.messages.length - 1]?.body}</span>
              <span className={cx("mt-0.5 block text-xs", s.state === "draft_waiting" ? "font-medium text-maroon" : "text-muted")}>
                {s.draft && dirty.has(s.draft.id) ? "You changed the answer" : s.draft?.status === "failed" && !isDone(s) ? "Not sent, check it" : STATE_TEXT[s.state]}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Conversation({ s, shown, next, onNext, onOpen, onDone, onDirty }: {
  s: ReplyStore; shown: boolean; next?: ReplyStore; onNext: (id: string) => void; onOpen: () => void; onDone: () => void; onDirty: (id: string, dirty: boolean) => void;
}) {
  const toast = useToast();
  const write = useMutation({
    mutationFn: () => api("generate_draft", { thread_id: s.thread_id }),
    onSuccess: () => { toast.ok("Answer written. Check it before you send."); onDone(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const wants = wantsLine(s);
  const where = place(s.city, s.country);
  return (
    <Card id={`reply-${s.lead_id}`} className={cx("scroll-mt-24", !shown && "lg:hidden")}>
      <article aria-label={s.store}>
        <header className="flex items-start gap-3 border-b border-line px-4 py-3.5 sm:px-6 sm:py-4">
          <StoreAvatar name={s.store} channel={s.channel} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 className="min-w-0 text-base font-semibold leading-snug tracking-tight [overflow-wrap:anywhere] lg:text-lg">{s.store} {flag(s.country)}</h2>
              {s.classification && <Badge tone={CLASS_TONE[s.classification] ?? "neutral"}>{CLASS_LABEL[s.classification] ?? s.classification}</Badge>}
            </div>
            <p className="text-[13px] text-muted">{[where, CHANNEL_LABEL[s.channel] ?? s.channel, when(s.received_at)].filter(Boolean).join(" · ")}</p>
          </div>
          <Button variant="ghost" className="-mr-2 shrink-0 px-2.5 text-maroon lg:mr-0" onClick={onOpen} disabled={!s.thread_id} aria-label={`Whole conversation with ${s.store}`}>
            <MessagesSquare className="size-4" /><span className="hidden sm:inline">Whole conversation</span>
          </Button>
        </header>
        <div className="space-y-5 px-4 py-4 sm:px-6 sm:py-5">
          <div className="space-y-2">
            {s.messages.map((m, i) => (
              <div key={m.id} className="w-fit max-w-[88%] rounded-2xl rounded-bl-md bg-sand px-4 py-2.5 text-[15px] leading-relaxed lg:max-w-[36rem]">
                {m.channel === "email" && m.subject && m.subject !== s.messages[i - 1]?.subject && <div className="mb-1 text-[13px] font-semibold">{m.subject}</div>}
                <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</div>
                <div className="mt-0.5 text-xs text-muted">{dateTime(m.at)}</div>
              </div>
            ))}
            {wants && <p className="px-1 pt-1 text-sm"><span className="text-muted">What they want: </span>{wants}</p>}
          </div>
          {s.draft && !isDone(s) && <DraftEditor d={s.draft} store={s.store} phone={s.phone} onDone={onDone} onDirty={onDirty} />}
          {s.state === "needs_draft" && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <p className="w-full text-[13px] text-muted sm:mr-auto sm:w-auto">No answer is written yet.</p>
              <Button className="flex-1 sm:flex-none" onClick={onOpen} disabled={!s.thread_id}><PenLine className="size-4" />Reply myself</Button>
              <Button variant="primary" className="flex-1 sm:flex-none" onClick={() => write.mutate()} loading={write.isPending} disabled={!s.thread_id}>{!write.isPending && <Sparkles className="size-4" />}Write a draft</Button>
            </div>
          )}
          {isDone(s) && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              {s.state === "answered"
                ? <p className="flex items-center gap-2 font-medium text-ok"><CheckCircle2 className="size-4 shrink-0" />Answered {when(s.answered_at)}</p>
                : <p className="flex items-start gap-2 text-muted"><Ban className="mt-0.5 size-4 shrink-0" />No answer needed. They said no or stop, so they won't be contacted again.</p>}
              {next && <Button className="hidden lg:inline-flex" onClick={() => onNext(next.lead_id)}>Next: <span className="max-w-52 truncate">{next.store}</span><ArrowRight className="size-4" /></Button>}
            </div>
          )}
        </div>
      </article>
    </Card>
  );
}

function LoadingPanes() {
  return (
    <div className="lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-5">
      <Card><SkeletonList rows={5} /></Card>
      <Card className="hidden space-y-4 p-6 lg:block"><Skeleton className="h-10 w-2/5" /><Skeleton className="h-14 w-3/5 rounded-2xl" /><Skeleton className="ml-auto h-36 w-4/5 rounded-2xl" /></Card>
    </div>
  );
}
