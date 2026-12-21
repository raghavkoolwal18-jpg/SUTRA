import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, CheckCircle2, ExternalLink, MessageCircle, PauseCircle, Sparkles, ThumbsUp } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Draft } from "../lib/types";
import { ago, CHANNEL_LABEL, errorText, flag, place } from "../lib/format";
import { useStatus } from "../lib/hooks";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, ChannelIcon, CopyButton, Empty, Loading, Progress, Segmented, useToast, Instagram } from "../components/ui";

type Tab = "instagram" | "whatsapp" | "approvals";
interface QueueItem {
  message_id: string; lead_id: string; store: string; city: string | null; country: string | null; message: string; step_no: number | null; kind?: string; attach_line_sheet?: boolean;
  instagram_handle?: string; profile_url?: string; phone?: string; wa_link?: string;
}
interface Queue { paused_until: string | null; cap: number; sent_today: number; items: QueueItem[] }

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
      <PageHeader title="Queues" sub="Messages that need a human touch" />
      <Page className="space-y-4">
        <Segmented<Tab> value={tab} onChange={setTab} options={[
          ...(igOn ? [{ value: "instagram" as Tab, label: <span className="inline-flex items-center gap-1.5"><Instagram className="size-4" />DMs</span> }] : []),
          { value: "whatsapp" as Tab, label: <span className="inline-flex items-center gap-1.5"><MessageCircle className="size-4" />WhatsApp</span> },
          { value: "approvals" as Tab, label: <span className="inline-flex items-center gap-1.5"><ThumbsUp className="size-4" />Approvals</span>, count: counts.data },
        ]} />
        {tab === "approvals" ? <Approvals /> : <ManualQueue channel={tab} />}
      </Page>
    </>
  );
}

function ManualQueue({ channel }: { channel: "instagram" | "whatsapp" }) {
  const qc = useQueryClient();
  const toast = useToast();
  const queue = useQuery({ queryKey: ["queue", channel], queryFn: () => api<Queue>("queue", { channel }) });
  const done = useMutation({
    mutationFn: (item: QueueItem) => api("log_touch", { message_id: item.message_id, channel }),
    onSuccess: () => { toast.ok("Logged as sent"); qc.invalidateQueries({ queryKey: ["queue", channel] }); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const skip = useMutation({
    mutationFn: (item: QueueItem) => api("skip_queue_item", { message_id: item.message_id }),
    onSuccess: () => { toast.info("Skipped"); qc.invalidateQueries({ queryKey: ["queue", channel] }); },
    onError: (e) => toast.bad(errorText(e)),
  });
  if (queue.isLoading) return <Loading />;
  if (queue.error) return <Empty title="Couldn't load the queue" sub={errorText(queue.error)} />;
  const data = queue.data!;
  return (
    <div className="space-y-3">
      <Card className="p-4">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium">{channel === "instagram" ? "Instagram DMs today" : "WhatsApp (manual) today"}</span>
          <span className="text-muted">{data.sent_today} / {data.cap}</span>
        </div>
        <div className="mt-2"><Progress value={data.sent_today} max={data.cap} tone="gold" /></div>
        {data.paused_until && (
          <div className="mt-3 flex items-center gap-2 text-sm text-bad"><PauseCircle className="size-4" />
            Paused {/^\d{4}-/.test(data.paused_until) ? `until ${new Date(data.paused_until).toLocaleString("en-IN")}` : `(${data.paused_until})`}
          </div>
        )}
        {channel === "instagram" && (
          <p className="mt-3 flex gap-2 text-xs leading-relaxed text-muted"><Bot className="size-4 shrink-0 text-maroon" />
            Claude Duet can work this queue in its own browser (logged in to @sutra.jewelry) and log each DM here. Or send them yourself: open the profile, paste, send, then tap “Sent”.</p>
        )}
        {channel === "whatsapp" && (
          <p className="mt-3 text-xs leading-relaxed text-muted">“Open WhatsApp” opens the chat with the message filled in, from the WhatsApp on this phone (use the new SIM's WhatsApp Business). Send it, then tap “Sent”.</p>
        )}
      </Card>
      {data.items.length === 0 ? (
        <Empty icon={<CheckCircle2 className="size-8" />} title="Nothing due right now" sub={data.sent_today >= data.cap ? "Today's cap is reached. More tomorrow." : "New items appear as campaign steps come due."} />
      ) : data.items.map((item) => (
        <Card key={item.message_id} className="p-4">
          <div className="flex items-start gap-2">
            <ChannelIcon channel={channel} className="mt-0.5 size-5" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">{item.store} <span className="text-sm">{flag(item.country)}</span></div>
              <div className="text-xs text-muted">{[place(item.city, item.country), item.instagram_handle ? `@${item.instagram_handle}` : item.phone, item.step_no ? `step ${item.step_no}` : null].filter(Boolean).join(" · ")}</div>
            </div>
          </div>
          {item.attach_line_sheet && (
            <div className="mt-3 rounded-xl border border-gold/50 bg-gold-soft/60 p-2.5 text-sm">📎 Attach the <b>line sheet PDF</b> in this chat first, then paste this text as its caption.</div>
          )}
          <div className="mt-3 whitespace-pre-wrap rounded-xl bg-sand/50 p-3 text-sm leading-relaxed">{item.message}</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopyButton text={item.message} label="Copy text" />
            {channel === "instagram" && item.profile_url && (
              <a href={item.profile_url} target="_blank" rel="noreferrer"><Button size="sm"><ExternalLink className="size-4" />Open profile</Button></a>
            )}
            {channel === "whatsapp" && item.wa_link && (
              <a href={item.wa_link} target="_blank" rel="noreferrer" onClick={() => supabase.rpc("claim_manual_whatsapp", { p_message_id: item.message_id })}>
                <Button size="sm"><MessageCircle className="size-4" />Open WhatsApp</Button>
              </a>
            )}
            <Button size="sm" variant="primary" loading={done.isPending && done.variables?.message_id === item.message_id} onClick={() => done.mutate(item)}>Sent</Button>
            <Button size="sm" variant="ghost" onClick={() => skip.mutate(item)}>Skip</Button>
          </div>
        </Card>
      ))}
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
  if (drafts.isLoading) return <Loading />;
  if ((drafts.data ?? []).length === 0) return <Empty icon={<ThumbsUp className="size-8" />} title="No drafts waiting" sub="When Duet (or the AI) writes a reply, it waits here for your OK. You also get a notification." />;
  return (
    <Card className="divide-y divide-line">
      {drafts.data!.map((d) => (
        <button key={d.id} className="flex w-full gap-3 px-4 py-3 text-left hover:bg-sand/40" onClick={() => d.thread_id && nav(`/inbox?thread=${d.thread_id}`)}>
          <ChannelIcon channel={d.channel} className="mt-0.5 size-5" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm">
              <span className="truncate font-medium">{d.lead?.store_name}</span><span>{flag(d.lead?.country)}</span>
              <span className="ml-auto text-xs text-muted">{ago(d.created_at)}</span>
            </div>
            <div className="mt-0.5 line-clamp-2 text-[13px] text-ink/70">{d.body}</div>
            <div className="mt-1.5"><Badge tone="maroon">{d.created_by === "agent" ? <><Bot className="size-3" />Duet</> : <><Sparkles className="size-3" />AI</>} · {CHANNEL_LABEL[d.channel]}</Badge></div>
          </div>
        </button>
      ))}
    </Card>
  );
}
