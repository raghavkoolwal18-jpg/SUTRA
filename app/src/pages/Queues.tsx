import { type ReactNode, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, CheckCircle2, CircleHelp, ExternalLink, MessageCircle, Paperclip, Sparkles, ThumbsUp } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Draft } from "../lib/types";
import { ago, CHANNEL_LABEL, errorText, flag, place } from "../lib/format";
import { useStatus } from "../lib/hooks";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, CopyButton, cx, Disclosure, Empty, Instagram, Notice, Ring, RowChevron, Segmented, Skeleton, SkeletonList, StoreAvatar, useToast } from "../components/ui";

type Tab = "instagram" | "whatsapp" | "approvals";
interface QueueItem {
  message_id: string; lead_id: string; store: string; city: string | null; country: string | null; message: string; step_no: number | null; kind?: string; attach_line_sheet?: boolean;
  instagram_handle?: string; profile_url?: string; phone?: string; wa_link?: string;
}
interface Queue {
  paused_until: string | null; cap: number; sent_today: number; items: QueueItem[];
  /** WhatsApp only: follow-ups have their own daily limit. */
  followup_cap?: number; followup_sent_today?: number; replies_sent_today?: number;
}

export default function Queues() {
  const status = useStatus();
  // Instagram is off while its daily cap is zero: hide the DM queue rather than offer a dead tab.
  const igOn = (status.data?.settings?.dm_daily_cap ?? 0) > 0;
  const [tab, setTab] = useState<Tab>("whatsapp");
  const counts = useQuery({
    queryKey: ["drafts", "count"],
    queryFn: async () => (await supabase.from("drafts").select("id", { count: "exact", head: true }).eq("status", "waiting")).count ?? 0,
  });
  return (
    <>
      <PageHeader title="Queues" sub="Messages you send or approve yourself" />
      <Page className="space-y-4 lg:space-y-5">
        <Segmented<Tab> className="lg:max-w-md" value={tab} onChange={setTab} options={[
          ...(igOn ? [{ value: "instagram" as Tab, label: <span className="inline-flex items-center gap-1.5"><Instagram className="size-4" />DMs</span> }] : []),
          { value: "whatsapp" as Tab, label: <span className="inline-flex items-center gap-1.5"><MessageCircle className="size-4" />WhatsApp</span> },
          { value: "approvals" as Tab, label: <span className="inline-flex items-center gap-1.5"><ThumbsUp className="size-4" />Approvals</span>, count: counts.data },
        ]} />
        {tab === "approvals" ? <Approvals /> : <ManualQueue key={tab} channel={tab} />}
      </Page>
    </>
  );
}

const kindLabel = (i: QueueItem) => (i.kind === "reply" ? "Your answer" : i.kind === "followup" ? "Follow-up" : "New store");

function ManualQueue({ channel }: { channel: "instagram" | "whatsapp" }) {
  const qc = useQueryClient();
  const toast = useToast();
  const key = ["queue", channel];
  const queue = useQuery({ queryKey: key, queryFn: () => api<Queue>("queue", { channel }) });
  const [currentId, setCurrentId] = useState<string | null>(null);
  // Chats he opened already: for these, "Mark as sent" becomes the main button.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const top = useRef<HTMLDivElement>(null);
  const toTop = () => {
    if (top.current && top.current.getBoundingClientRect().top < 70) top.current.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  /** Takes a finished message out of the list at once and moves on to the one after it. */
  const next = (item: QueueItem, sent: boolean) => {
    const items = qc.getQueryData<Queue>(key)?.items ?? [];
    const at = items.findIndex((x) => x.message_id === item.message_id);
    setCurrentId((id) => (id === null || id === item.message_id ? (items[at + 1] ?? items[0])?.message_id ?? null : id));
    qc.setQueryData<Queue>(key, (old) => old && {
      ...old,
      items: old.items.filter((x) => x.message_id !== item.message_id),
      sent_today: old.sent_today + (sent && (channel === "instagram" || !item.kind || item.kind === "new") ? 1 : 0),
      followup_sent_today: old.followup_sent_today === undefined ? undefined : old.followup_sent_today + (sent && item.kind === "followup" ? 1 : 0),
    });
    qc.invalidateQueries({ queryKey: key });
    toTop();
  };
  const done = useMutation({
    mutationFn: (item: QueueItem) => api("log_touch", { message_id: item.message_id, channel }),
    onSuccess: (_, item) => { toast.ok(`${item.store}: marked as sent`); next(item, true); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const skip = useMutation({
    mutationFn: (item: QueueItem) => api("skip_queue_item", { message_id: item.message_id }),
    onSuccess: (_, item) => { toast.info(`${item.store}: skipped`); next(item, false); },
    onError: (e) => toast.bad(errorText(e)),
  });

  if (queue.isLoading) return <QueueSkeleton />;
  if (!queue.data) return <Card><Empty icon={<MessageCircle className="size-6" />} title="The queue did not load" sub={errorText(queue.error)} action={<Button onClick={() => queue.refetch()} loading={queue.isFetching}>Try again</Button>} /></Card>;
  const data = queue.data;
  const items = data.items;
  const current = items.find((x) => x.message_id === currentId) ?? items[0];
  const busy = done.isPending || skip.isPending;
  const pick = (id: string) => { setCurrentId(id); toTop(); };

  const help = (
    <Disclosure icon={<CircleHelp className="size-5" />} title="How this works">
      <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-ink/80">
        {channel === "whatsapp" ? <>
          <li>Tap <b>Open WhatsApp</b>. The chat opens on this phone or computer with the message already written. Use the WhatsApp Business of the new SIM.</li>
          <li>Send the message in WhatsApp.</li>
          <li>Come back here and tap <b>Mark as sent</b>. The next message comes up.</li>
        </> : <>
          <li>Tap <b>Open profile</b> and start a message to the store.</li>
          <li>Paste the text you copied here, and send it.</li>
          <li>Come back and tap <b>Mark as sent</b>. The next message comes up.</li>
        </>}
      </ol>
      {channel === "instagram" && (
        <p className="mt-3 flex gap-2 text-sm leading-relaxed text-muted"><Bot className="mt-0.5 size-4 shrink-0 text-maroon" />
          Duet can also do this for you, in its own browser logged in to @sutra.jewelry. It marks each DM here.</p>
      )}
    </Disclosure>
  );

  return (
    <div className="space-y-4 lg:space-y-5">
      <Today data={data} channel={channel} />
      {data.paused_until && <Paused until={data.paused_until} />}

      {!current ? (
        <Card><Empty icon={<CheckCircle2 className="size-6" />} title={data.paused_until ? "Nothing to send while paused" : "Nothing to send right now"}
          sub={data.paused_until ? "The messages come back when sending is turned on again."
            : data.cap > 0 && data.sent_today >= data.cap ? "Today's limit is reached. More messages come tomorrow." : "New messages appear here when their day comes."}
          action={<Button onClick={() => queue.refetch()} loading={queue.isFetching}>Check again</Button>} /></Card>
      ) : (
        <div ref={top} className="scroll-mt-20 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6 lg:scroll-mt-6">
          <div className="space-y-4"><Current key={current.message_id} item={current} channel={channel} position={items.indexOf(current) + 1} total={items.length}
            opened={opened.has(current.message_id)} onOpen={() => setOpened((s) => new Set(s).add(current.message_id))}
            busy={busy} sending={done.isPending} skipping={skip.isPending} onSent={() => done.mutate(current)} onSkip={() => skip.mutate(current)} />{help}</div>
          {items.length > 1 && (
            <Card className="mt-5 overflow-hidden lg:sticky lg:top-6 lg:mt-0">
              <h2 className="flex items-baseline justify-between px-4 pb-2 pt-4 text-[15px] font-semibold tracking-tight">In the queue<span className="text-[13px] font-normal text-muted tabular-nums">{items.length} messages</span></h2>
              <ul className="scroll-thin divide-y divide-line border-t border-line lg:max-h-[calc(100dvh-8.5rem)] lg:overflow-y-auto">
                {items.map((item) => {
                  const on = item.message_id === current.message_id;
                  return (
                    <li key={item.message_id}>
                      <button type="button" aria-current={on || undefined} onClick={() => pick(item.message_id)}
                        className={cx("flex w-full items-center gap-3 px-4 py-2.5 text-left transition -outline-offset-2", on ? "bg-maroon-soft/70" : "hover:bg-sand/50")}>
                        <StoreAvatar name={item.store} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className={cx("block truncate text-sm", on ? "font-semibold" : "font-medium")}>{item.store}</span>
                          <span className="block truncate text-xs text-muted">{[kindLabel(item), place(item.city, item.country)].filter(Boolean).join(" · ")}</span>
                        </span>
                        {on ? <span className="shrink-0 text-xs font-medium text-maroon">Now</span>
                          : opened.has(item.message_id) ? <span className="shrink-0 text-xs text-muted">Opened</span> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      )}
      {!current && help}
    </div>
  );
}

function Today({ data, channel }: { data: Queue; channel: "instagram" | "whatsapp" }) {
  const n = data.items.length;
  const more = [
    data.followup_cap !== undefined && `${data.followup_sent_today ?? 0} of ${data.followup_cap} follow-ups`,
    !!data.replies_sent_today && `${data.replies_sent_today} ${data.replies_sent_today === 1 ? "answer" : "answers"}`,
  ].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center gap-4">
      <Ring value={data.sent_today} max={data.cap} size={60} label={`${data.sent_today} of ${data.cap} sent today`}>{data.sent_today}</Ring>
      <div className="min-w-0 flex-1">
        <div className="text-[17px] font-semibold tracking-tight">{n === 0 ? (data.paused_until ? "Sending is paused" : "Queue is empty") : `${n} ${n === 1 ? "message" : "messages"} to send`}</div>
        <div className="mt-0.5 text-[13px] leading-snug text-muted tabular-nums">
          Sent today: {data.sent_today} of {data.cap} {channel === "instagram" ? "DMs" : "new stores"}{more && ` · ${more}`}
        </div>
      </div>
    </div>
  );
}

function Paused({ until }: { until: string }) {
  const at = /^\d{4}-/.test(until) ? new Date(until).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : null;
  return (
    <Notice tone="bad" title={at ? `Paused until ${at}` : "Paused"}>
      {at ? "Do not send from this queue before then." : until === "kill switch" ? "All sending is stopped in Settings." : until === "channel paused" ? "This channel is paused in Settings." : until}
    </Notice>
  );
}

function Current({ item, channel, position, total, opened, onOpen, busy, sending, skipping, onSent, onSkip }: {
  item: QueueItem; channel: "instagram" | "whatsapp"; position: number; total: number; opened: boolean; onOpen: () => void;
  busy: boolean; sending: boolean; skipping: boolean; onSent: () => void; onSkip: () => void;
}) {
  const link = channel === "whatsapp" ? item.wa_link : item.profile_url;
  const sent = (
    <Button size="lg" variant={opened || !link ? "primary" : "secondary"} className="w-full" loading={sending} disabled={busy} onClick={onSent}>
      {!sending && <Check className="size-5" />}Mark as sent
    </Button>
  );
  return (
    <Card className="animate-rise">
      <div className="p-4 sm:p-6">
        <div className="flex items-center gap-3.5">
          <StoreAvatar name={item.store} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-snug tracking-tight sm:text-xl">{item.store} <span className="text-base">{flag(item.country)}</span></h2>
            <div className="mt-0.5 text-[13px] leading-snug text-muted">{place(item.city, item.country)}</div>
            <div className="text-[13px] leading-snug text-muted tabular-nums">{item.instagram_handle ? `@${item.instagram_handle}` : item.phone}</div>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-2 text-[13px] text-muted">
          <Badge tone={item.kind === "followup" ? "gold" : item.kind === "reply" ? "maroon" : "neutral"}>{kindLabel(item)}</Badge>
          {!!item.step_no && <span>Step {item.step_no}</span>}
          <span className="ml-auto tabular-nums">{position} of {total}</span>
        </div>
        {item.attach_line_sheet && (
          <div className="mt-3 flex gap-3 rounded-2xl bg-warn-soft px-4 py-3 text-sm leading-relaxed">
            <Paperclip className="mt-0.5 size-5 shrink-0 text-warn" />
            <span><b>Attach the line sheet PDF first.</b> Add it in this chat, then paste this text as its caption.</span>
          </div>
        )}
        <div className="mt-3 whitespace-pre-wrap break-words rounded-2xl rounded-tl-md bg-sand/60 px-4 py-3.5 text-base leading-relaxed sm:px-5 sm:py-4">{item.message}</div>
      </div>
      {/* Stays in reach above the phone's bottom bar while this card is on the screen. */}
      <div className="sticky bottom-[calc(60px+env(safe-area-inset-bottom))] rounded-b-2xl border-t border-line bg-paper p-3 sm:px-6 sm:py-4 lg:static">
        <div className="flex flex-col gap-2 sm:flex-row">
          {link && (
            <OpenLink href={link} primary={!opened} onClick={() => {
              onOpen();
              // The request only leaves when it is awaited. It keeps the automatic sender off this message.
              if (channel === "whatsapp") supabase.rpc("claim_manual_whatsapp", { p_message_id: item.message_id }).then(() => {}, () => {});
            }}>
              {channel === "whatsapp" ? <><MessageCircle className="size-5" />{opened ? "Open WhatsApp again" : "Open WhatsApp"}</> : <><ExternalLink className="size-5" />{opened ? "Open profile again" : "Open profile"}</>}
            </OpenLink>
          )}
          {sent}
        </div>
        <div className="mt-1.5 grid grid-cols-2 gap-2 sm:mt-2.5 sm:flex sm:justify-end">
          <span className="[&>button]:h-10 [&>button]:w-full [&>button]:border-transparent [&>button]:shadow-none"><CopyButton text={item.message} label="Copy text" /></span>
          <Button size="sm" variant="ghost" className="h-10! text-muted" loading={skipping} disabled={busy} onClick={onSkip}>Skip this one</Button>
        </div>
      </div>
    </Card>
  );
}

function OpenLink({ href, primary, onClick, children }: { href: string; primary: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" onClick={onClick}
      className={cx("inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl border px-5 text-base font-medium shadow-card transition duration-150 active:scale-[0.98]",
        primary ? "border-transparent bg-maroon text-white hover:bg-maroon-dark" : "border-line bg-paper text-ink hover:border-muted/50 hover:bg-sand/50")}>
      {children}
    </a>
  );
}

function QueueSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="space-y-5">
      <div className="flex items-center gap-4"><Skeleton className="size-[60px] rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-44" /><Skeleton className="h-3 w-56" /></div></div>
      <Card className="space-y-4 p-5"><div className="flex items-center gap-4"><Skeleton className="size-14 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></div></div><Skeleton className="h-36 rounded-2xl" /><Skeleton className="h-12 rounded-xl" /></Card>
    </div>
  );
}

function Approvals() {
  const nav = useNavigate();
  const drafts = useQuery({
    queryKey: ["drafts", "approvals"],
    queryFn: () => q<(Draft & { lead: { store_name: string; country: string | null } })[]>(
      supabase.from("drafts").select("*, lead:leads(store_name, country)").eq("status", "waiting").order("created_at", { ascending: false }).limit(100),
    ),
  });
  if (drafts.isLoading) return <Card><SkeletonList rows={4} /></Card>;
  if (!drafts.data) return <Card><Empty icon={<ThumbsUp className="size-6" />} title="The drafts did not load" sub={errorText(drafts.error)} action={<Button onClick={() => drafts.refetch()} loading={drafts.isFetching}>Try again</Button>} /></Card>;
  const n = drafts.data.length;
  if (n === 0) return <Card><Empty icon={<ThumbsUp className="size-6" />} title="Nothing to approve" sub="When Duet or the backup AI writes an answer, it waits here for your yes. You also get a notification." action={<Button onClick={() => nav("/inbox")}>Open the inbox</Button>} /></Card>;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-[17px] font-semibold tracking-tight">{n} {n === 1 ? "answer waits" : "answers wait"} for your yes</h2>
        <p className="mt-0.5 text-[13px] text-muted">Tap one to read the conversation, change the text, and send. Nothing goes out before that.</p>
      </div>
      <Card className="divide-y divide-line overflow-hidden">
        {drafts.data.map((d) => (
          <button key={d.id} type="button" disabled={!d.thread_id} className="flex w-full items-start gap-3.5 px-4 py-4 text-left transition -outline-offset-2 enabled:hover:bg-sand/40 sm:px-5" onClick={() => d.thread_id && nav(`/inbox?thread=${d.thread_id}`)}>
            <span className="flex self-start"><StoreAvatar name={d.lead?.store_name} channel={d.channel} /></span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 truncate text-[15px] font-semibold">{d.lead?.store_name}</span><span className="text-sm">{flag(d.lead?.country)}</span>
                <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{ago(d.created_at)}</span>
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-[13px] text-muted">
                {d.created_by === "agent" ? <><Bot className="size-3.5" />Written by Duet</> : d.created_by === "owner" ? "Written by you" : <><Sparkles className="size-3.5" />Written by the app</>} · {CHANNEL_LABEL[d.channel]}
              </span>
              <span className="mt-1.5 line-clamp-2 whitespace-pre-line text-sm leading-relaxed text-ink/80 lg:max-w-3xl">{d.body.replace(/\n\s*\n/g, "\n")}</span>
            </span>
            {d.thread_id && <span className="hidden shrink-0 items-center gap-1 self-center text-sm font-medium text-maroon sm:inline-flex">Read and send<RowChevron /></span>}
          </button>
        ))}
      </Card>
    </div>
  );
}
