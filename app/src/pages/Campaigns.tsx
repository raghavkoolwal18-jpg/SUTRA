import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Bot, CornerDownRight, Eye, Megaphone, Pause, PencilLine, Play, Plus, Rocket, RotateCcw, Save, Square, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Campaign, SegmentFilter, Sender, Step } from "../lib/types";
import { CHANNEL_LABEL, dateOnly, errorText, num, pct, STAGE_LABEL } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, ChannelIcon, Chips, Confirm, Empty, Field, IconButton, Input, Modal, Notice, Progress, RowChevron, SectionTitle, Select, Sheet, Skeleton, SkeletonList, Textarea, Toggle, cx, useToast } from "../components/ui";

const STATUS: Record<string, { label: string; tone: "ok" | "warn" | "neutral" | "gold" }> = {
  running: { label: "Running", tone: "ok" }, paused: { label: "Paused", tone: "warn" }, done: { label: "Finished", tone: "neutral" }, draft: { label: "Draft", tone: "neutral" }, approved: { label: "Approved", tone: "neutral" },
};
const StatusBadge = ({ status }: { status: string }) => <Badge tone={STATUS[status]?.tone ?? "neutral"}>{STATUS[status]?.label ?? status}</Badge>;
const DuetBadge = () => <Badge tone="maroon"><Bot className="size-3" />By Duet</Badge>;
const MERGE: [string, string][] = [
  ["first_name", "first name"], ["store", "store name"], ["city", "city"], ["country", "country"], ["custom_line", "own line for this store"], ["segment", "segment"],
  ["sender_name", "your name"], ["sender_first_name", "your first name"], ["wholesale_link", "wholesale link"],
];
const FIELD = Object.fromEntries(MERGE);
const isSoft = (m: string) => m.includes("keep the first email under");
const dayLabel = (d: number) => (d === 0 ? "Start" : `Day ${d}`);
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

const GROUPS: { title: string; sub: string; has: string[] }[] = [
  { title: "Live", sub: "Stores are in the sequence now", has: ["running", "paused"] },
  { title: "Drafts", sub: "Nothing is sent until you launch", has: ["draft", "approved"] },
  { title: "Finished", sub: "The sequence has ended", has: ["done"] },
];

export default function Campaigns() {
  const nav = useNavigate();
  const toast = useToast();
  const list = useQuery({ queryKey: ["campaigns"], queryFn: () => q<Campaign[]>(supabase.from("campaign_overview").select("*").order("created_at", { ascending: false })) });
  const create = useMutation({
    mutationFn: () => api<{ campaign: Campaign }>("create_campaign", { name: `Campaign ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`, segment_filter: { regions: ["india"], require_email: true } }),
    onSuccess: (r) => nav(`/campaigns/${r.campaign.id}`),
    onError: (e) => toast.bad(errorText(e)),
  });
  const all = list.data ?? [];
  return (
    <>
      <PageHeader title="Campaigns" sub="Message sequences by email, WhatsApp and Instagram" right={all.length > 0 && <Button size="sm" variant="primary" loading={create.isPending} onClick={() => create.mutate()}><Plus className="size-4" /><span>New<span className="hidden sm:inline"> campaign</span></span></Button>} />
      <Page className="space-y-7">
        {list.isError && <Notice tone={list.data ? "warn" : "bad"} title={list.data ? "Connection problem" : "Campaigns did not load"} action={<Button size="sm" loading={list.isFetching} onClick={() => void list.refetch()}>Try again</Button>}>{list.data ? "You see the last known numbers." : errorText(list.error)}</Notice>}
        {list.isLoading && <Card><SkeletonList rows={4} /></Card>}
        {list.data && all.length === 0 && (
          <Card><Empty icon={<Megaphone className="size-6" />} title="No campaigns yet" sub="A campaign sends the SUTRA 6-step sequence to a group of stores, spread out inside your daily limits. Nothing starts until you press Launch." action={<Button variant="primary" loading={create.isPending} onClick={() => create.mutate()}>Create the first one</Button>} /></Card>
        )}
        {GROUPS.map((g) => {
          const rows = all.filter((c) => g.has.includes(c.status));
          if (!rows.length) return null;
          return (
            <section key={g.title}>
              <SectionTitle sub={g.sub} className="mb-3">{g.title}</SectionTitle>
              <Card className="divide-y divide-line overflow-hidden">{rows.map((c) => <CampaignRow key={c.id} c={c} />)}</Card>
            </section>
          );
        })}
      </Page>
    </>
  );
}

function CampaignRow({ c }: { c: Campaign }) {
  const enrolled = c.enrolled ?? 0;
  const finished = enrolled - (c.active ?? 0);
  const started = c.status !== "draft" && c.status !== "approved";
  const live = c.status === "running" || c.status === "paused";
  return (
    <Link to={`/campaigns/${c.id}`} className="flex items-center gap-3 px-4 py-4 transition hover:bg-sand/40 sm:px-5">
      <div className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-8">
        <div className="min-w-0 lg:flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="break-words text-[15px] font-semibold leading-snug">{c.name}</span>{(live || c.status === "approved") && <StatusBadge status={c.status} />}{c.created_by === "agent" && <DuetBadge />}</div>
          <div className="mt-0.5 text-[13px] text-muted">{plural(c.step_count ?? 0, "message")}, {c.launched_at ? `launched ${dateOnly(c.launched_at)}` : `created ${dateOnly(c.created_at)}`}</div>
          {live && enrolled > 0 && (
            <div className="mt-3 max-w-md"><Progress value={finished} max={enrolled} label="Stores finished" /><div className="mt-1.5 text-[13px] text-muted"><span className="tabular-nums">{num(finished)} of {plural(enrolled, "store")}</span> done with the sequence</div></div>
          )}
        </div>
        {started && (
          <dl className="mt-3 grid grid-cols-4 gap-2 lg:mt-0 lg:w-[22rem] lg:text-right">
            <Figure n={num(enrolled)} label={enrolled === 1 ? "store" : "stores"} /><Figure n={num(c.sent)} label="sent" /><Figure n={num(c.replied)} label={c.replied ? `replied, ${pct(c.replied, enrolled)}` : "replied"} /><Figure n={num(c.queued)} label="waiting" />
          </dl>
        )}
      </div>
      <RowChevron />
    </Link>
  );
}

function Figure({ n, label }: { n: string; label: string }) {
  return <div className="flex flex-col-reverse justify-end"><dt className="text-xs leading-tight text-muted">{label}</dt><dd className="text-lg font-semibold leading-tight tracking-tight tabular-nums">{n}</dd></div>;
}

// ---------------------------------------------------------------------------
// How a message looks
// ---------------------------------------------------------------------------

/** Cuts a template at its outer braces, so {A for {store}|B} stays one piece. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{" && depth++ === 0) { out.push(text.slice(from, i)); from = i; }
    if (text[i] === "}" && depth > 0 && --depth === 0) { out.push(text.slice(from, i + 1)); from = i + 1; }
  }
  return [...out, text.slice(from)].filter(Boolean);
}

/** The choices of {A|B|C}, without cutting inside a nested {field}. */
function choices(inner: string): string[] {
  const out = [""];
  let depth = 0;
  for (const c of inner) {
    if (c === "{") depth++;
    if (c === "}") depth--;
    if (c === "|" && depth === 0) out.push(""); else out[out.length - 1] += c;
  }
  return out;
}

/** Template text with its gaps shown as words: {store} becomes "store name". Of {Hi|Hello} it shows the first choice and how many more there are. */
function Rich({ text }: { text: string }) {
  return <>{pieces(text).map((p, i) => {
    if (!(p.startsWith("{") && p.endsWith("}"))) return p;
    const inner = p.slice(1, -1);
    const all = choices(inner);
    if (all.length > 1) return all.every((x) => x.length <= 14)
      ? <span key={i} title="One of these is picked at random" className="rounded bg-sand px-1">{all.join(" / ")}</span>
      : <span key={i} title={all.join("\n")}><Rich text={all[0]} /> <span className="whitespace-nowrap rounded bg-sand px-1 text-[0.85em] font-normal text-muted">or {all.length - 1} more</span></span>;
    return <span key={i} className={cx("rounded px-1", FIELD[inner] ? "bg-maroon-soft text-maroon" : "bg-bad-soft text-bad")}>{FIELD[inner] ?? p}</span>;
  })}</>;
}

/** One message the way the store sees it: an email with its subject, or a chat bubble. */
function MessageLook({ channel, from, to, subject, children }: { channel: string; from?: ReactNode; to?: ReactNode; subject?: ReactNode; children: ReactNode }) {
  if (channel === "email") return (
    <div className="overflow-hidden rounded-2xl border border-line bg-paper">
      <div className="space-y-1 border-b border-line px-4 py-3">
        {subject && <div className="break-words text-[15px] font-semibold leading-snug">{subject}</div>}
        {(from || to) && <div className="break-words text-[13px] text-muted">{from && <>From {from}</>}{from && to && <br />}{to && <>To {to}</>}</div>}
      </div>
      <div className="whitespace-pre-wrap break-words px-4 py-4 text-[15px] leading-relaxed">{children}</div>
    </div>
  );
  return (
    <div className="rounded-2xl bg-sand/60 p-3">
      <div className={cx("ml-auto w-fit max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2.5 text-[15px] leading-relaxed", channel === "instagram" ? "bg-paper" : "bg-ok-soft")}>{children}</div>
    </div>
  );
}

const CHANNEL_HOW: Record<string, string> = {
  social: "WhatsApp if the store publishes a WhatsApp number, otherwise an Instagram DM (sent by hand from Queues)",
  instagram: "Goes to the DM queue: you or Duet send it by hand",
  whatsapp: "Cloud API with an approved template, otherwise the WhatsApp queue, sent by hand",
  email: "Sent by the app from your mailbox",
};

// ---------------------------------------------------------------------------
// The editor
// ---------------------------------------------------------------------------

export function CampaignEditor() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const campaign = useQuery({ queryKey: ["campaign", id], queryFn: () => q<Campaign>(supabase.from("campaigns").select("*").eq("id", id!).single()) });
  const stepsQ = useQuery({ queryKey: ["steps", id], queryFn: () => q<Step[]>(supabase.from("sequence_steps").select("*").eq("campaign_id", id!).order("step_no")) });
  const senders = useQuery({ queryKey: ["senders-cold"], queryFn: () => q<Sender[]>(supabase.from("sender_stats").select("*").order("email")) });
  const segOptions = useQuery({
    queryKey: ["segment-options"],
    queryFn: async () => [...new Set((await q<{ segment: string | null }[]>(supabase.from("leads").select("segment").not("segment", "is", null).limit(2000))).map((r) => r.segment!))].sort(),
  });
  const stats = useQuery({ queryKey: ["step-stats", id], queryFn: () => q<{ step_no: number; queued: number; sent: number; bounced: number; failed: number; replied: number }[]>(supabase.rpc("campaign_step_stats", { p_campaign_id: id })) });

  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [filter, setFilter] = useState<SegmentFilter>({});
  const [senderIds, setSenderIds] = useState<string[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [dirty, setDirty] = useState(false);
  const [lint, setLint] = useState<Record<number, string[]>>({});
  const [preview, setPreview] = useState<null | { matching: number; previews: { lead: { store_name: string; city: string | null }; sender: string | null; steps: { step_no: number; channel: string; subject: string | null; body: string; day_offset: number }[] }[] }>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [audience, setAudience] = useState(false);
  const [leaveAsk, setLeaveAsk] = useState(false);
  const [resetAsk, setResetAsk] = useState(false);
  const [launchAsk, setLaunchAsk] = useState(false);
  const [endAsk, setEndAsk] = useState(false);

  useEffect(() => {
    if (!campaign.data) return;
    setName(campaign.data.name);
    setNotes(campaign.data.notes ?? "");
    setFilter(campaign.data.segment_filter ?? {});
    setSenderIds(campaign.data.sender_ids ?? []);
  }, [campaign.data]);
  useEffect(() => { if (stepsQ.data) setSteps(stepsQ.data); }, [stepsQ.data]);

  const editable = campaign.data ? ["draft", "approved", "paused"].includes(campaign.data.status) : false;
  const filterKey = JSON.stringify(filter);
  // With no rules at all, the server takes only the stores that were added to this campaign.
  const byHand = filterKey === "{}";
  const matching = useQuery({ queryKey: ["matching", id, filterKey], queryFn: async () => {
    if (!byHand) return await q<number>(supabase.rpc("count_matching_leads", { p: filter }));
    const { count: added, error } = await supabase.from("enrollments").select("id", { count: "exact", head: true }).eq("campaign_id", id!).eq("status", "active");
    if (error) throw error;
    return added ?? 0;
  } });

  const runLint = async (s: Step[]) => {
    const r = await api<{ step_no: number; issues: string[] }[]>("lint_steps", { steps: s });
    setLint(Object.fromEntries(r.map((x) => [x.step_no, x.issues])));
    return r;
  };
  useEffect(() => { if (stepsQ.data?.length) runLint(stepsQ.data).catch(() => {}); }, [stepsQ.data]);

  const save = useMutation({
    mutationFn: async () => {
      const renumbered = steps.map((s, i) => ({ ...s, step_no: i + 1 }));
      await q(supabase.from("campaigns").update({ name: name.trim() || "Untitled campaign", notes: notes || null, segment_filter: filter, sender_ids: senderIds }).eq("id", id!));
      if (editable) {
        await q(supabase.from("sequence_steps").delete().eq("campaign_id", id!));
        if (renumbered.length) {
          await q(supabase.from("sequence_steps").insert(renumbered.map((s) => ({
            campaign_id: id, step_no: s.step_no, channel: s.channel, day_offset: s.day_offset,
            subject_template: s.subject_template || null, body_template: s.body_template || null,
            wa_template_name: s.wa_template_name || null, wa_template_lang: s.wa_template_lang || "en",
            wa_template_params: s.wa_template_params ?? [], is_followup_in_thread: s.is_followup_in_thread,
          }))));
        }
      }
      await runLint(renumbered);
    },
    onSuccess: () => {
      setDirty(false);
      qc.invalidateQueries({ queryKey: ["campaign", id] });
      qc.invalidateQueries({ queryKey: ["steps", id] });
      qc.invalidateQueries({ queryKey: ["campaigns"] });
    },
  });
  const saveThen = async (after?: () => Promise<void> | void) => {
    try {
      await save.mutateAsync();
      if (after) await after();
      else toast.ok("Saved");
    } catch (e) {
      toast.bad(errorText(e));
    }
  };
  const launch = useMutation({
    mutationFn: () => api<{ enrolled_now: number; active: number }>("launch_campaign", { campaign_id: id }),
    onSuccess: (r) => { toast.ok(`Launched: ${r.active} stores in the sequence. Sending starts within minutes, inside business hours.`); setLaunchAsk(false); qc.invalidateQueries(); },
    onError: (e) => { toast.bad(errorText(e)); setLaunchAsk(false); },
  });
  const setStatus = useMutation({
    mutationFn: (action: "pause_campaign" | "resume_campaign" | "end_campaign") => api(action, { campaign_id: id }),
    onSuccess: () => { toast.ok("Done"); setEndAsk(false); qc.invalidateQueries({ queryKey: ["campaign", id] }); qc.invalidateQueries({ queryKey: ["campaigns"] }); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const resetDefaults = async () => {
    const r = await api<{ steps: Step[] }>("default_steps");
    setSteps(r.steps.map((s) => ({ ...s, wa_template_name: s.wa_template_name ?? null, wa_template_lang: s.wa_template_lang ?? "en", wa_template_params: s.wa_template_params ?? [], subject_template: s.subject_template ?? null, body_template: s.body_template ?? null, is_followup_in_thread: !!s.is_followup_in_thread })));
    setDirty(true);
  };
  const upd = (i: number, patch: Partial<Step>) => { setSteps(steps.map((s, j) => (j === i ? { ...s, ...patch } : s))); setDirty(true); };
  const setF = (patch: Partial<SegmentFilter>) => { setFilter({ ...filter, ...patch }); setDirty(true); };
  const list = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
  const blocking = useMemo(() => Object.values(lint).flat().filter((m) => !m.includes("keep the first email under")), [lint]);

  // The browser asks before a reload or a closed tab throws away changes.
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [dirty]);

  if (campaign.isLoading || stepsQ.isLoading) return (
    <>
      <PageHeader title={<Skeleton className="h-7 w-52" />} />
      <Page><div role="status" aria-label="Loading" className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8 lg:space-y-0"><div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}</div><Skeleton className="h-64 rounded-2xl" /></div></Page>
    </>
  );
  if (!campaign.data || !stepsQ.data) return (
    <>
      <PageHeader title="Campaign" />
      <Page><Card><Empty icon={<Megaphone className="size-6" />} title="This campaign did not open" sub={errorText(campaign.error ?? stepsQ.error ?? "It may have been removed.")}
        action={<div className="flex gap-2"><Button onClick={() => nav("/campaigns")}>All campaigns</Button><Button variant="primary" loading={campaign.isFetching || stepsQ.isFetching} onClick={() => { void campaign.refetch(); void stepsQ.refetch(); }}>Try again</Button></div>} /></Card></Page>
    </>
  );
  const c = campaign.data;
  const statsBy = new Map((stats.data ?? []).map((s) => [s.step_no, s]));
  const started = c.status !== "draft" && c.status !== "approved";
  const count = matching.data;
  const cold = (senders.data ?? []).filter((s) => s.cold_enabled);
  const using = senderIds.length ? (senders.data ?? []).filter((s) => senderIds.includes(s.id)) : cold;
  const total = (stats.data ?? []).reduce((t, s) => ({ sent: t.sent + s.sent, replied: t.replied + s.replied, queued: t.queued + s.queued, bounced: t.bounced + s.bounced }), { sent: 0, replied: 0, queued: 0, bounced: 0 });
  const addStep = () => {
    const last = steps[steps.length - 1];
    setSteps([...steps, { step_no: steps.length + 1, channel: "email", day_offset: (last?.day_offset ?? 0) + 3, subject_template: null, body_template: "", wa_template_name: null, wa_template_lang: "en", wa_template_params: [], is_followup_in_thread: steps.length > 0 }]);
    setDirty(true);
    setEditing(steps.length);
  };
  const openPreview = () => saveThen(async () => setPreview(await api("preview_campaign", { campaign_id: id })));
  const askLaunch = () => saveThen(async () => {
    const r = await runLint(steps.map((s, i) => ({ ...s, step_no: i + 1 })));
    if (r.some((x) => x.issues.some((m) => !isSoft(m)))) { toast.bad("Fix the problems marked in red first"); return; }
    setLaunchAsk(true);
  });
  const step = editing !== null ? steps[editing] : undefined;

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-1.5"><IconButton label="All campaigns" className="-ml-2.5" onClick={() => (dirty ? setLeaveAsk(true) : nav("/campaigns"))}><ArrowLeft className="size-5" /></IconButton><span className="min-w-0 truncate text-lg lg:text-[28px]">{c.name}</span></span>}
        sub={<span className="flex items-center gap-2 lg:pl-9"><StatusBadge status={c.status} />{c.created_by === "agent" && <DuetBadge />}{c.launched_at && <span className="text-xs">Launched {dateOnly(c.launched_at)}</span>}</span>}
        right={dirty ? <Button size="sm" onClick={() => saveThen()} loading={save.isPending}><Save className="size-4" />Save</Button> : undefined} />
      <Page>
        <div className="space-y-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] lg:gap-x-8 lg:gap-y-6 lg:space-y-0">
          {/* Right on a computer, first on a phone: how it is going and who gets it */}
          <div className="space-y-6 lg:col-start-2 lg:row-start-1">
            {started && (
              <section>
                <SectionTitle className="mb-3">Results</SectionTitle>
                {stats.isError ? <Notice tone="warn" action={<Button size="sm" loading={stats.isFetching} onClick={() => void stats.refetch()}>Try again</Button>}>The numbers did not load.</Notice> : (
                  <Card className="px-4 py-4 sm:px-5"><dl className="grid grid-cols-4 gap-2 lg:grid-cols-2 lg:gap-y-4"><Figure n={num(total.sent)} label="sent" /><Figure n={num(total.replied)} label="replied" /><Figure n={num(total.queued)} label="waiting" /><Figure n={num(total.bounced)} label="bounced" /></dl></Card>
                )}
              </section>
            )}
            <section>
              <SectionTitle className="mb-3" right={<Button size="sm" variant="ghost" onClick={() => setAudience(true)}>{editable ? <><PencilLine className="size-4" />Change</> : "Details"}</Button>}>Who gets it</SectionTitle>
              <Card className="px-4 py-4 sm:px-5">
                {matching.isError ? <p className="text-sm text-bad">Could not count the stores. <button type="button" className="font-medium underline" onClick={() => void matching.refetch()}>Try again</button></p>
                  : <div className="flex items-baseline gap-2"><span className="text-3xl font-semibold leading-none tracking-tight tabular-nums">{count === undefined ? "…" : num(count)}</span><span className="text-sm text-muted">{byHand ? (count === 1 ? "store in the sequence" : "stores in the sequence") : count === 1 ? "store matches now" : "stores match now"}</span></div>}
                <p className="mt-3 text-sm leading-relaxed">{describe(filter)}</p>
                <p className="mt-1.5 text-[13px] leading-snug text-muted">{filter.include_contacted ? "Do-not-contact stores are left out." : "Do-not-contact and already contacted stores are left out."}</p>
              </Card>
            </section>
          </div>

          {/* The sequence */}
          <section className="lg:col-start-1 lg:row-span-2 lg:row-start-1">
            <SectionTitle className="mb-4" sub={steps.length ? `${plural(steps.length, "message")} over ${plural(Math.max(...steps.map((s) => s.day_offset)), "day")}. A reply stops it for that store.` : "A reply on any channel stops it for that store."}>Sequence</SectionTitle>
            {steps.length === 0 && <Card className="mb-4"><Empty title="No messages yet" sub={editable ? "Start from the SUTRA default, or add your own first message." : undefined} /></Card>}
            <ol className="relative">
              {steps.map((s, i) => (
                <StepRow key={i} s={s} i={i} last={i === steps.length - 1 && !editable} editable={editable} issues={lint[i + 1] ?? []} stat={started ? statsBy.get(i + 1) : undefined} onOpen={() => setEditing(i)} />
              ))}
              {editable && <li className="flex gap-3 sm:gap-4"><span className="flex w-10 shrink-0 justify-center"><span className="flex size-10 items-center justify-center rounded-full border border-dashed border-muted/60 text-muted"><Plus className="size-4" /></span></span><div className="-ml-3 flex flex-1 flex-wrap items-center justify-between"><Button size="sm" variant="ghost" className="h-10!" onClick={addStep}>Add a message</Button><Button size="sm" variant="ghost" onClick={() => (steps.length ? setResetAsk(true) : void resetDefaults().catch((e) => toast.bad(errorText(e))))}><RotateCcw className="size-4 text-muted" />Use SUTRA default</Button></div></li>}
            </ol>

            <div className="sticky bottom-[calc(68px+env(safe-area-inset-bottom))] z-10 mt-6 lg:bottom-4">
              <Card className="p-2.5 shadow-pop">
                {blocking.length > 0 && editable && <p className="flex items-center gap-1.5 px-1.5 pb-2 text-[13px] font-medium text-bad"><AlertTriangle className="size-4 shrink-0" />{blocking.length === 1 ? "1 problem" : `${blocking.length} problems`} to fix before launch</p>}
                <div className="flex items-center gap-2">
                  <Button className="flex-1 lg:flex-none" onClick={openPreview} loading={save.isPending}><Eye className="size-4" />Preview</Button>
                  {dirty && <span className="hidden text-[13px] text-muted sm:inline">Changes not saved yet</span>}
                  <span className="hidden flex-1 lg:block" />
                  {(c.status === "running" || c.status === "paused") && <Button variant="ghost" className="text-bad!" onClick={() => setEndAsk(true)}><Square className="size-4" />End</Button>}
                  {editable && c.status !== "paused" && <Button variant="primary" className="flex-1 lg:flex-none" disabled={steps.length === 0 || save.isPending} onClick={askLaunch}><Rocket className="size-4" />Review and launch</Button>}
                  {c.status === "running" && <Button className="flex-1 lg:flex-none" loading={setStatus.isPending} onClick={() => setStatus.mutate("pause_campaign")}><Pause className="size-4" />Pause</Button>}
                  {c.status === "paused" && <Button variant="primary" className="flex-1 lg:flex-none" loading={setStatus.isPending} onClick={() => saveThen(async () => { await setStatus.mutateAsync("resume_campaign"); })}><Play className="size-4" />Resume</Button>}
                </div>
              </Card>
            </div>
          </section>

          <div className="space-y-6 lg:col-start-2 lg:row-start-2">
            <section>
              <SectionTitle className="mb-3" sub={senderIds.length ? "Only the ticked ones send" : "None ticked: every mailbox with cold sending on"}>Mailboxes</SectionTitle>
              <Card className="divide-y divide-line px-4 sm:px-5">
                {senders.isError && !senders.data && <p className="py-4 text-sm text-bad">Mailboxes did not load. <button type="button" className="font-medium underline" onClick={() => void senders.refetch()}>Try again</button></p>}
                {senders.data?.length === 0 && <p className="py-4 text-sm text-muted">No mailbox connected yet. <Link to="/settings#mailboxes" className="font-medium text-maroon underline">Connect one</Link></p>}
                {(senders.data ?? []).map((s) => (
                  <label key={s.id} className="flex min-h-14 items-center gap-3 py-2.5 text-sm">
                    <input type="checkbox" className="size-5 shrink-0 accent-maroon" checked={senderIds.includes(s.id)} onChange={(e) => { setSenderIds(e.target.checked ? [...senderIds, s.id] : senderIds.filter((x) => x !== s.id)); setDirty(true); }} />
                    <span className="min-w-0 flex-1"><span className="block break-words">{s.email}</span><span className="block text-xs text-muted">{s.cold_enabled ? `${num(s.today_cap)} a day now` : "Cold sending is off"}</span></span>
                  </label>
                ))}
              </Card>
            </section>
            <section>
              <SectionTitle className="mb-3">Name and notes</SectionTitle>
              <Card className="space-y-4 px-4 py-4 sm:px-5">
                <Field label="Name"><Input value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
                <Field label="Notes (optional)"><Textarea rows={3} className="min-h-0" value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} /></Field>
              </Card>
            </section>
          </div>
        </div>
      </Page>

      {/* Edit one message */}
      <Sheet open={!!step} onClose={() => setEditing(null)} title={step && editing !== null ? `Message ${editing + 1}` : ""}
        footer={step && editing !== null && (editable ? (
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="text-bad!" onClick={() => { setSteps(steps.filter((_x, j) => j !== editing)); setDirty(true); setEditing(null); }}><Trash2 className="size-4" />Remove</Button>
            <span className="flex-1" />
            <Button onClick={() => setEditing(null)}>Close</Button>
            <Button variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => saveThen(() => { setEditing(null); toast.ok("Saved"); })}>Save</Button>
          </div>
        ) : undefined)}>
        {step && editing !== null && (
          <div className="space-y-5 p-4 sm:p-5">
            {!editable && <Notice>{c.status === "running" ? "Pause the campaign to change its messages." : "This campaign is finished. Its messages can't be changed."}</Notice>}
            {(lint[editing + 1] ?? []).length > 0 && <Issues list={lint[editing + 1]} />}
            {editable && (
              <>
                <div className="grid grid-cols-[1fr_7rem] gap-3">
                  <Field label="Channel"><Select value={step.channel} onChange={(e) => upd(editing, { channel: e.target.value as Step["channel"] })}
                    options={[{ value: "email", label: "Email" }, { value: "social", label: "WhatsApp or Instagram" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram DM" }]} /></Field>
                  <Field label="Days after start"><Input type="number" inputMode="numeric" min={0} value={step.day_offset} onChange={(e) => upd(editing, { day_offset: Math.max(0, Number(e.target.value)) })} /></Field>
                </div>
                <p className="-mt-2 text-[13px] leading-snug text-muted">{CHANNEL_HOW[step.channel]}.</p>
                {step.channel === "email" && editing > 0 && <Toggle checked={step.is_followup_in_thread} onChange={(v) => upd(editing, { is_followup_in_thread: v })} label="Reply in the same email thread" sub="Keeps the first subject (Re: …)" />}
                {step.channel === "email" && !(editing > 0 && step.is_followup_in_thread) && (
                  <Field label="Subject"><Input value={step.subject_template ?? ""} onChange={(e) => upd(editing, { subject_template: e.target.value })} /></Field>
                )}
                <Field label="Message"><Textarea rows={9} value={step.body_template ?? ""} onChange={(e) => upd(editing, { body_template: e.target.value })} /></Field>
                <Field label="Add a detail that changes for each store" group hint={<>It goes at the end of the text. Write {"{Hi|Hello|Namaste}"} to have one word picked at random. First emails stay plain: no links, under about 120 words.</>}>
                  <div className="flex flex-wrap gap-1.5">
                    {MERGE.map(([k, l]) => <button key={k} type="button" title={`{${k}}`} onClick={() => { const t = step.body_template ?? ""; upd(editing, { body_template: `${t}${t && !/\s$/.test(t) ? " " : ""}{${k}}` }); }} className="h-9 rounded-full border border-line bg-paper px-3 text-[13px] transition hover:border-muted/60">{l}</button>)}
                  </div>
                </Field>
              </>
            )}
            <div>
              <h3 className="mb-2 text-sm font-semibold">How it looks</h3>
              <MessageLook channel={step.channel} subject={step.channel === "email" ? subjectOf(steps, editing) : undefined}>{step.body_template?.trim() ? <Rich text={step.body_template} /> : <span className="text-muted">No text yet</span>}</MessageLook>
              <p className="mt-2 text-xs text-muted">The marked words are filled in for each store. Preview shows it with real stores.</p>
            </div>
                {editable && step.channel === "whatsapp" && (
                  <div className="grid grid-cols-2 gap-3 border-t border-line pt-5">
                    <Field label="Template name (Cloud API)"><Input value={step.wa_template_name ?? ""} onChange={(e) => upd(editing, { wa_template_name: e.target.value || null })} /></Field>
                    <Field label="Language"><Input value={step.wa_template_lang ?? "en"} onChange={(e) => upd(editing, { wa_template_lang: e.target.value })} /></Field>
                    <Field label="Template values, in order (comma separated)" className="col-span-2"><Input value={(step.wa_template_params ?? []).join(", ")} onChange={(e) => upd(editing, { wa_template_params: list(e.target.value) })} /></Field>
                  </div>
                )}
          </div>
        )}
      </Sheet>

      {/* Who gets it */}
      <Sheet open={audience} onClose={() => setAudience(false)} title="Who gets it"
        footer={<div className="flex items-center gap-3"><span className="flex-1 text-sm"><b className="font-semibold tabular-nums">{count === undefined ? "…" : num(count)}</b> {byHand ? (count === 1 ? "store added" : "stores added") : count === 1 ? "store matches" : "stores match"}</span>{editable && dirty ? <Button variant="primary" loading={save.isPending} onClick={() => saveThen(() => { setAudience(false); toast.ok("Saved"); })}>Save</Button> : <Button onClick={() => setAudience(false)}>Close</Button>}</div>}>
        <fieldset disabled={!editable} className="space-y-6 p-4 sm:p-5">
          <Field label="Where" group>
            <div className="flex flex-wrap gap-2">{(["india", "international"] as const).map((r) => { const on = (filter.regions ?? []).includes(r); return <Pick key={r} on={on} onClick={() => setF({ regions: on ? (filter.regions ?? []).filter((x) => x !== r) : [...(filter.regions ?? []), r] })}>{r === "india" ? "India" : "International"}</Pick>; })}</div>
          </Field>
          <Card className="divide-y divide-line px-4 py-1">
            <Toggle disabled={!editable} checked={!!filter.require_email} onChange={(v) => setF({ require_email: v })} label="Only stores with a verified email" />
            <Toggle disabled={!editable} checked={!!filter.require_whatsapp} onChange={(v) => setF({ require_whatsapp: v })} label="Only stores with WhatsApp" />
            <Toggle disabled={!editable} checked={!!filter.require_instagram} onChange={(v) => setF({ require_instagram: v })} label="Only stores with Instagram" />
            <Toggle disabled={!editable} checked={!!filter.include_contacted} onChange={(v) => setF({ include_contacted: v })} label="Include stores contacted before" sub="When off, only fresh stores" />
          </Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <ListInput label="Countries" value={filter.countries} onChange={(v) => setF({ countries: v })} parse={list} />
            <ListInput label="Cities" value={filter.cities} onChange={(v) => setF({ cities: v })} parse={list} />
            <ListInput label="Segments" value={filter.segments} onChange={(v) => setF({ segments: v })} parse={list} hint={segOptions.data?.length ? `Known: ${segOptions.data.slice(0, 8).join(", ")}` : undefined} />
            <Field label="Lowest fit score">
              <Select value={String(filter.min_fit ?? "")} onChange={(e) => setF({ min_fit: e.target.value === "" ? undefined : Number(e.target.value) })}
                options={[{ value: "", label: "Any" }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: n === 5 ? "5" : `${n} or more` }))]} />
            </Field>
          </div>
          <Field label="Stages (none picked: any)" group>
            <div className="flex flex-wrap gap-2">
              {Object.entries(STAGE_LABEL).map(([v, l]) => { const on = (filter.stages ?? []).includes(v); return <Pick key={v} on={on} onClick={() => setF({ stages: on ? (filter.stages ?? []).filter((x) => x !== v) : [...(filter.stages ?? []), v] })}>{l}</Pick>; })}
            </div>
          </Field>
        </fieldset>
      </Sheet>

      <PreviewSheet data={preview} onClose={() => setPreview(null)} />

      <Modal open={launchAsk} onClose={() => setLaunchAsk(false)} title="Launch this campaign?"
        footer={<><Button onClick={() => setLaunchAsk(false)}>Not yet</Button><Button variant="primary" loading={launch.isPending} onClick={() => launch.mutate()}><Rocket className="size-4" />{count === undefined ? "Launch" : `Launch to ${plural(count, "store")}`}</Button></>}>
        <dl className="divide-y divide-line text-sm">
          <Line label="Stores"><b className="font-semibold">{count === undefined ? "Counting" : `${plural(count, "store")}`}</b> {count === 1 ? "enters" : "enter"} the sequence now<span className="mt-0.5 block text-[13px] text-muted">{describe(filter)}</span></Line>
          <Line label="Messages">{steps.map((s) => `${dayLabel(s.day_offset)}: ${CHANNEL_LABEL[s.channel]}`).join(", ")}</Line>
          <Line label="From">{using.length ? using.map((s) => s.email).join(", ") : <span className="text-warn">No mailbox has cold sending on, so no email goes out yet</span>}</Line>
        </dl>
        {count === 0 && <Notice tone="warn" className="mt-3">No store matches right now, so nothing will be sent.</Notice>}
        <p className="mt-4 text-[13px] leading-relaxed text-muted">Emails go out one at a time from your warmed-up mailboxes, inside business hours and within today's limits (so a big list takes several days). WhatsApp and DMs follow the same daily limits. You can pause any time.</p>
      </Modal>
      <Confirm open={endAsk} onClose={() => setEndAsk(false)} danger title="End this campaign?" confirmLabel="End campaign" loading={setStatus.isPending} onConfirm={() => setStatus.mutate("end_campaign")}
        body="Every store still in the sequence stops, and queued messages are cancelled. Replies keep coming to the Inbox." />
      <Confirm open={leaveAsk} onClose={() => setLeaveAsk(false)} danger title="Leave without saving?" confirmLabel="Leave" onConfirm={() => nav("/campaigns")} body="Your changes to this campaign are not saved yet." />
      <Confirm open={resetAsk} onClose={() => setResetAsk(false)} title="Use the SUTRA default messages?" confirmLabel="Use the default" onConfirm={() => { setResetAsk(false); void resetDefaults().catch((e) => toast.bad(errorText(e))); }}
        body="The messages on this page are replaced. Nothing is saved until you press Save, Preview or Review and launch." />
    </>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex gap-4 py-3"><dt className="w-20 shrink-0 text-muted">{label}</dt><dd className="min-w-0 flex-1 break-words leading-relaxed">{children}</dd></div>;
}

/** The audience in one plain sentence. */
function describe(f: SegmentFilter): string {
  if (!Object.keys(f).length) return "Only stores added to this campaign from the Stores page or by Duet.";
  const regions = f.regions ?? [];
  const parts = [regions.length === 1 ? (regions[0] === "india" ? "Stores in India" : "International stores") : "Stores in India and abroad"];
  if (f.countries?.length) parts.push(`in ${f.countries.join(", ")}`);
  if (f.cities?.length) parts.push(`in ${f.cities.join(", ")}`);
  if (f.segments?.length) parts.push(`segment ${f.segments.join(" or ")}`);
  const need = [f.require_email && "a verified email", f.require_whatsapp && "WhatsApp", f.require_instagram && "Instagram"].filter(Boolean);
  if (need.length) parts.push(`with ${need.join(" and ")}`);
  if (f.min_fit) parts.push(`fit score ${f.min_fit}${f.min_fit < 5 ? " or more" : ""}`);
  if (f.stages?.length) parts.push(`stage ${f.stages.map((s) => STAGE_LABEL[s] ?? s).join(" or ")}`);
  if (f.tags?.length) parts.push(`tagged ${f.tags.join(" or ")}`);
  return `${parts.join(", ")}.`;
}

/** The subject a store sees: a follow-up in the same thread keeps the first one. */
function subjectOf(steps: Step[], i: number): ReactNode {
  const s = steps[i];
  if (!(i > 0 && s.is_followup_in_thread)) return s.subject_template?.trim() ? <Rich text={s.subject_template} /> : <span className="text-bad">No subject yet</span>;
  const first = steps.slice(0, i).reverse().find((x, k) => x.channel === "email" && (!x.is_followup_in_thread || i - 1 - k === 0));
  return first?.subject_template ? <>Re: <Rich text={first.subject_template} /></> : <>Re: the first subject</>;
}

function Issues({ list }: { list: string[] }) {
  return <ul className="space-y-1.5">{list.map((m) => <li key={m} className={cx("flex items-start gap-2 text-[13px] leading-snug", isSoft(m) ? "text-warn" : "text-bad")}><AlertTriangle className="mt-px size-4 shrink-0" />{m.replace(/^Step \d+: /, "").replace(/^./, (x) => x.toUpperCase())}</li>)}</ul>;
}

function StepRow({ s, i, last, editable, issues, stat, onOpen }: { s: Step; i: number; last: boolean; editable: boolean; issues: string[]; stat?: { queued: number; sent: number; replied: number }; onOpen: () => void }) {
  const inThread = s.channel === "email" && i > 0 && s.is_followup_in_thread;
  return (
    <li className="flex gap-3 sm:gap-4">
      <span className="relative flex w-10 shrink-0 justify-center">
        {!last && <span aria-hidden="true" className="absolute bottom-0 top-10 w-px bg-line" />}
        <span className="flex size-10 items-center justify-center rounded-full border border-line bg-paper shadow-card"><ChannelIcon channel={s.channel} className="size-[18px]" /></span>
      </span>
      <div className="min-w-0 flex-1 pb-6">
        <div className="mb-2 flex min-h-10 flex-wrap items-center gap-x-2 text-sm"><span className="font-semibold">{dayLabel(s.day_offset)}</span><span className="text-muted">{CHANNEL_LABEL[s.channel]}</span>
          {stat && <span className="w-full text-[13px] tabular-nums text-muted sm:ml-auto sm:w-auto">{num(stat.sent)} sent, {num(stat.replied)} replied, {num(stat.queued)} waiting</span>}</div>
        <Card className={cx("overflow-hidden", issues.some((m) => !isSoft(m)) && "border-bad/50")}>
          <button type="button" onClick={onOpen} aria-label={`${editable ? "Edit" : "Read"} message ${i + 1}`} className="block w-full px-4 pb-3 pt-4 text-left transition hover:bg-sand/30 sm:px-5">
            {s.channel === "email" && (inThread
              ? <span className="mb-1.5 flex items-center gap-1.5 text-[13px] text-muted"><CornerDownRight className="size-3.5" />Reply in the same thread</span>
              : <span className="mb-1.5 block break-words text-[15px] font-semibold leading-snug">{s.subject_template?.trim() ? <Rich text={s.subject_template} /> : "No subject yet"}</span>)}
            <span className="line-clamp-4 whitespace-pre-line break-words text-sm leading-relaxed text-ink/80">{s.body_template?.trim() ? <Rich text={s.body_template.trim().replace(/\n{2,}/g, "\n")} /> : <span className="text-muted">No text yet</span>}</span>
            <span className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-maroon">{editable ? <><PencilLine className="size-3.5" />Edit</> : <><Eye className="size-3.5" />Read all</>}</span>
          </button>
          {issues.length > 0 && <div className="border-t border-line px-4 py-3 sm:px-5"><Issues list={issues} /></div>}
        </Card>
      </div>
    </li>
  );
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={cx("h-10 rounded-full border px-4 text-sm font-medium transition disabled:opacity-60", on ? "border-transparent bg-ink text-ivory" : "border-line bg-paper text-ink/75 hover:border-muted/60")}>{children}</button>;
}

/** Values with commas between them. Keeps what you type, so a comma does not vanish. */
function ListInput({ label, value, onChange, parse, hint }: { label: string; value: string[] | undefined; onChange: (v: string[]) => void; parse: (v: string) => string[]; hint?: string }) {
  const outside = (value ?? []).join(", ");
  const [text, setText] = useState(outside);
  useEffect(() => { setText((t) => (parse(t).join(", ") === outside ? t : outside)); }, [outside]);
  return <Field label={`${label} (empty: all)`} hint={hint ?? "Put a comma between them."}><Input value={text} onChange={(e) => { setText(e.target.value); onChange(parse(e.target.value)); }} /></Field>;
}

type PreviewData = { matching: number; previews: { lead: { store_name: string; city: string | null }; sender: string | null; steps: { step_no: number; channel: string; subject: string | null; body: string; day_offset: number }[] }[] };

/** Every message with real stores filled in, exactly as it goes out. */
function PreviewSheet({ data, onClose }: { data: PreviewData | null; onClose: () => void }) {
  const [at, setAt] = useState("0");
  useEffect(() => setAt("0"), [data]);
  const p = data?.previews[Number(at)] ?? data?.previews[0];
  return (
    <Sheet open={!!data} onClose={onClose} wide title="Preview">
      <div className="p-4 sm:p-6">
        {!p ? <Empty icon={<Eye className="size-6" />} title="No store matches yet" sub="Change who gets it, or add leads, then look again." /> : (
          <>
            <p className="mb-3 text-sm text-muted">{plural(data!.matching, "store")} {data!.matching === 1 ? "matches" : "match"}. {data!.previews.length > 1 ? "See the messages for:" : ""}</p>
            {data!.previews.length > 1 && <Chips value={at} onChange={setAt} options={data!.previews.map((x, i) => ({ value: String(i), label: x.lead.store_name }))} className="mb-6" />}
            <ol className="space-y-6">
              {p.steps.map((s) => (
                <li key={s.step_no}>
                  <div className="mb-2 flex items-center gap-2 text-sm"><ChannelIcon channel={s.channel} /><span className="font-semibold">{dayLabel(s.day_offset)}</span><span className="text-muted">{CHANNEL_LABEL[s.channel]}</span></div>
                  <MessageLook channel={s.channel} from={p.sender ?? "a mailbox chosen at send time"} to={[p.lead.store_name, p.lead.city].filter(Boolean).join(", ")} subject={s.subject}>{s.body}</MessageLook>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </Sheet>
  );
}
