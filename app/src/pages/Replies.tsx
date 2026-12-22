import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MessageSquareReply, PenLine, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { ago, CHANNEL_LABEL, CLASS_LABEL, errorText, flag, place } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { DraftEditor, type DraftLite } from "../components/drafts";
import { SendAll, type SendAllItem } from "../components/sendAll";
import { Badge, Button, Card, ChannelIcon, Empty, Loading, Segmented, Sheet, useToast } from "../components/ui";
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
  return (
    <>
      <PageHeader title="Replies" sub="Who wrote back, what they want, and the answer ready for your yes" />
      <Page className="space-y-4">
        <Segmented<Range> value={range} onChange={setRange} options={[
          { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "week", label: "7 days" },
        ]} />
        {/* Outside the list below, so its result stays on screen while the list refreshes. */}
        <SendAll items={readyToSend(o)} loadReady={loadReady} hasUnsaved={dirty.size > 0} onDone={refresh} />
        {data.isLoading ? <Loading /> : data.error && !o ? <Empty title="Couldn't load replies" sub={errorText(data.error)} /> : !o?.stores.length ? (
          <Empty icon={<MessageSquareReply className="size-8" />} title="No replies yet" sub={o?.summary} />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <Card className="p-3"><div className="text-xl font-semibold">{o.totals.stores}</div><div className="text-muted">replied</div></Card>
              <Card className="p-3"><div className="text-xl font-semibold text-maroon">{o.totals.drafts_waiting + o.totals.needs_draft}</div><div className="text-muted">to answer</div></Card>
              <Card className="p-3"><div className="text-xl font-semibold text-ok">{o.totals.answered}</div><div className="text-muted">answered</div></Card>
            </div>
            {o.stores.map((s) => <ReplyCard key={s.lead_id} s={s} onOpen={() => setOpen(s.thread_id)} onDone={refresh} onDirty={onDirty} />)}
            <Card className="border-maroon/30 p-4">
              <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-maroon"><Sparkles className="size-4" />Summary</div>
              <p className="text-sm leading-relaxed">{o.summary}</p>
            </Card>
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

function ReplyCard({ s, onOpen, onDone, onDirty }: { s: ReplyStore; onOpen: () => void; onDone: () => void; onDirty: (id: string, dirty: boolean) => void }) {
  const toast = useToast();
  const write = useMutation({
    mutationFn: () => api("generate_draft", { thread_id: s.thread_id }),
    onSuccess: () => { toast.ok("Draft written: check it below"); onDone(); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button onClick={onOpen} className="truncate text-left font-semibold hover:underline">{s.store} <span>{flag(s.country)}</span></button>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <ChannelIcon channel={s.channel} className="size-3.5" />{CHANNEL_LABEL[s.channel]} · {ago(s.received_at)}{place(s.city, s.country) ? ` · ${place(s.city, s.country)}` : ""}
          </div>
        </div>
        {s.classification && <Badge tone={CLASS_TONE[s.classification] ?? "neutral"}>{CLASS_LABEL[s.classification] ?? s.classification}</Badge>}
      </div>
      <div className="space-y-1.5">
        {s.messages.map((m) => (
          <div key={m.id} className="whitespace-pre-wrap rounded-2xl rounded-tl-sm bg-sand/70 px-3 py-2 text-sm">{m.body}</div>
        ))}
      </div>
      <div className="text-sm"><span className="font-medium">What they want: </span>{s.wants}</div>
      {s.state === "answered" && <div className="flex items-center gap-2 text-sm text-ok"><CheckCircle2 className="size-4" />Answered {ago(s.answered_at)}</div>}
      {s.state === "no_reply_needed" && <div className="text-sm text-muted">No answer needed: they said no / stop, so they won't be contacted again.</div>}
      {s.draft && s.state !== "answered" && <DraftEditor d={s.draft} store={s.store} phone={s.phone} onDone={onDone} onDirty={onDirty} />}
      {s.state === "needs_draft" && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => write.mutate()} loading={write.isPending} disabled={!s.thread_id}><Sparkles className="size-4" />Write a draft</Button>
          <Button onClick={onOpen}><PenLine className="size-4" />Reply myself</Button>
        </div>
      )}
    </Card>
  );
}
