import { type ReactNode, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Papa from "papaparse";
import { AlertTriangle, Ban, Check, ChevronRight, Download, ExternalLink, FileSpreadsheet, Globe, MapPin, Minus, Pencil, SearchX, ShieldCheck, ShieldX, Store as StoreIcon, Undo2, Upload, Users, X } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Campaign, Store } from "../lib/types";
import { addDays, dateOnly, dateTime, errorText, flag, igUrl, istToday, num, place, waUrl, webUrl } from "../lib/format";
import { download, toCsv, toXlsx } from "../lib/exportFiles";
import { Page, PageHeader } from "../components/Layout";
import { DailyBars, type DayBar } from "../components/charts";
import { Badge, Button, Card, CardHeader, ChannelIcon, Confirm, Empty, Field, Input, Modal, Notice, Progress, Ring, RowChevron, SectionTitle, Segmented, Select, Sheet, Skeleton, SkeletonList, StoreAvatar, Textarea, Toggle, cx, useToast } from "../components/ui";
import { Block, DetailSkeleton, EMAIL_STATUS, FilterBar, LoadError, Pager, SheetHero, nice } from "./Leads";

// deno-lint-ignore no-explicit-any
type Any = any;
type Tab = "today" | "list" | "suspicious" | "export" | "push";

const CHECKS: { key: string; label: string; points: string }[] = [
  { key: "website_store", label: "Website loads and is clearly a store", points: "20" },
  { key: "listing_address", label: "Google Maps or another listing with an address", points: "20" },
  { key: "instagram_active", label: "Instagram posted in the last 90 days", points: "20" },
  { key: "jewellery_retailer", label: "Sells jewellery to shoppers", points: "20" },
  { key: "contact_official", label: "Contacts are on its own website or profile", points: "10" },
  { key: "not_manufacturer", label: "Not a manufacturer, wholesaler or marketplace", points: "10" },
];
const RESEARCH_LABEL: Record<string, string> = { gathered: "Gathered", in_progress: "In progress", completed: "Completed", rejected: "Rejected" };
const SILVER_LABEL: Record<string, string> = { yes: "Yes", likely: "Probably", unknown: "No sign of it yet", no: "No" };
const WA_LABEL: Record<string, string> = { not_found: "Not found", likely: "Probably on WhatsApp", listed: "Listed as WhatsApp", confirmed: "WhatsApp confirmed", not_on_whatsapp: "Not on WhatsApp" };
const IG_LABEL: Record<string, string> = { not_found: "Not found", found: "Found", verified_active: "Active", inactive: "Not active", dms_closed: "Does not accept messages" };
const OPTION_LABEL: Record<string, Record<string, string>> = { whatsapp_status: WA_LABEL, instagram_status: IG_LABEL, sells_silver: SILVER_LABEL, region: { india: "India", international: "International" } };
const REGIONS = [{ value: "", label: "India and international" }, { value: "india", label: "India" }, { value: "international", label: "International" }];
const LIST_COLS = "id, name, segment, region, country, city, legit_score, legit_status, legit_override, research_status, ready_email, ready_whatsapp, ready_dm, pushed_to_leads, do_not_contact, batch_date, gathered_by, gathered_at, fit_score, reject_reason";

/** One plain word for where a store stands. */
function status(st: Store): { label: string; tone: "ok" | "warn" | "bad" | "neutral" } {
  if (st.do_not_contact) return { label: "Do not contact", tone: "bad" };
  if (st.pushed_to_leads) return { label: "In outreach", tone: "neutral" };
  if (st.legit_status === "rejected" || st.research_status === "rejected") return { label: "Rejected", tone: "bad" };
  if (st.legit_status === "suspicious") return { label: "Needs your review", tone: "warn" };
  if (st.research_status === "completed") return { label: "Ready", tone: "ok" };
  return { label: st.research_status === "in_progress" ? "In progress" : "Still checking", tone: "neutral" };
}

export default function Stores() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "today";
  const openId = params.get("store");
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: k === "tab" || !v });
  };
  const summary = useQuery({ queryKey: ["research-summary"], queryFn: () => q<Any>(supabase.rpc("research_summary")), refetchInterval: 60_000 });
  const [importing, setImporting] = useState(false);

  const waiting = summary.data?.suspicious_waiting;

  return (
    <>
      <PageHeader title="Stores" sub="Research, for your eyes only"
        right={<Button size="sm" onClick={() => setImporting(true)}><Upload className="size-4" />Import<span className="hidden lg:inline">CSV</span></Button>} />
      <Page className="space-y-5">
        <Segmented<Tab> value={tab} onChange={(v) => set("tab", v)} className="[&>button]:max-lg:min-h-10 [&>button]:max-sm:px-1.5 [&>button]:max-sm:text-[13px]" options={[
          { value: "today", label: "Today" },
          { value: "list", label: "List" },
          { value: "suspicious", label: "Review", count: waiting },
          { value: "export", label: "Export" },
          { value: "push", label: "Outreach" },
        ]} />
        {tab === "today" && (summary.error ? <LoadError error={summary.error} retry={() => summary.refetch()} /> : <Today summary={summary.data} onOpen={(id) => set("store", id)} onTab={(t) => set("tab", t)} />)}
        {tab === "list" && <List onOpen={(id) => set("store", id)} />}
        {tab === "suspicious" && <Suspicious onOpen={(id) => set("store", id)} />}
        {tab === "export" && <ExportTab />}
        {tab === "push" && <PushTab onOpen={(id) => set("store", id)} />}
      </Page>
      <>
        {openId && <StoreDetail key={openId} id={openId} onClose={() => set("store", null)} />}
        <ImportStores open={importing} onClose={() => setImporting(false)} />
      </>
    </>
  );
}

// ---------------------------------------------------------------------------
// Today
// ---------------------------------------------------------------------------

function Today({ summary, onOpen, onTab }: { summary: Any; onOpen: (id: string) => void; onTab: (t: Tab) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const today = istToday();
  const days = useQuery({
    queryKey: ["research-days"],
    queryFn: () => q<Any[]>(supabase.from("research_days").select("*").gte("batch_date", addDays(today, -13)).order("batch_date")),
    refetchInterval: 120_000,
  });
  const batch = useQuery({
    queryKey: ["stores-batch", today],
    queryFn: () => q<Store[]>(supabase.from("stores").select(LIST_COLS).eq("batch_date", today).order("gathered_at", { ascending: false }).limit(200) as never),
  });
  const [editTarget, setEditTarget] = useState(false);
  const [targetVal, setTargetVal] = useState("");
  const saveTarget = useMutation({
    mutationFn: async () => {
      const n = Math.max(0, Math.min(1000, Math.round(Number(targetVal))));
      await q(supabase.from("research_targets").upsert({ batch_date: today, target_completed: n }));
    },
    onSuccess: () => { setEditTarget(false); qc.invalidateQueries({ queryKey: ["research-summary"] }); qc.invalidateQueries({ queryKey: ["research-days"] }); toast.ok("Today's target saved"); },
    onError: (e) => toast.bad(errorText(e)),
  });

  if (!summary) return <div role="status" aria-label="Loading" className="space-y-4"><Skeleton className="h-64 rounded-2xl" /><Skeleton className="h-20 rounded-2xl" /><Skeleton className="h-60 rounded-2xl" /></div>;
  const s = summary;
  const split = s.split_target ?? { india: 65, international: 35 };
  const indiaTarget = Math.round((s.target_completed * split.india) / 100);
  const intlTarget = s.target_completed - indiaTarget;
  const bars: DayBar[] = (days.data ?? []).map((d) => {
    const dt = new Date(`${d.batch_date}T00:00:00Z`);
    return {
      key: d.batch_date,
      label: d.batch_date === today ? "Today" : String(dt.getUTCDate()),
      fullLabel: dt.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }),
      value: d.completed_count,
      target: d.target_completed,
      details: [
        { label: "Gathered", value: d.gathered_count },
        { label: "India", value: d.india_count },
        { label: "International", value: d.international_count },
        { label: "Rejected", value: d.rejected_count },
      ],
    };
  });

  const left = s.gap_to_target;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Card className="flex flex-col p-5 sm:p-6">
          <div className="flex flex-1 items-center gap-5 sm:gap-6">
            <Ring value={s.completed_today} max={s.target_completed} size={132} tone={left > 0 ? "gold" : "ok"} label={`${s.completed_today} of ${s.target_completed} stores completed today`}>
              <span className="flex flex-col items-center"><span className="text-4xl leading-none tracking-tight">{num(s.completed_today)}</span><span className="mt-1.5 text-[13px] font-normal text-muted">of {num(s.target_completed)}</span></span>
            </Ring>
            <div className="min-w-0">
              <h2 className="text-xl font-semibold leading-tight tracking-tight">{left > 0 ? `${num(left)} more to go today` : "Today's target is reached"}</h2>
              <p className="mt-1.5 text-[13px] leading-snug text-muted">A store counts when it is a real shop and we can reach it on at least one channel.</p>
              <Button size="sm" variant="ghost" className="-ml-3 mt-1 !text-maroon" onClick={() => { setTargetVal(String(s.target_completed)); setEditTarget(true); }}><Pencil className="size-3.5" />Change target</Button>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-6 border-t border-line pt-4">
            {[{ label: "India", n: s.completed_today_india, of: indiaTarget }, { label: "International", n: s.completed_today_international, of: intlTarget }].map((x) => (
              <div key={x.label}>
                <div className="mb-2 flex items-baseline justify-between gap-2 text-sm"><span>{x.label}</span><span className="tabular-nums text-muted"><b className="font-semibold text-ink">{num(x.n)}</b> of {num(x.of)}</span></div>
                <Progress tone={x.n >= x.of ? "ok" : "gold"} value={x.n} max={x.of} label={`${x.label} completed today`} />
              </div>
            ))}
          </div>
        </Card>
      {(s.suspicious_waiting > 0 || s.waiting_to_contact > 0) && (
          <Card className="overflow-hidden lg:order-3 lg:col-span-2 divide-y divide-line sm:flex sm:divide-x sm:divide-y-0">
            {s.suspicious_waiting > 0 && <TodoRow icon={<AlertTriangle className="size-5 text-warn" />} n={s.suspicious_waiting} title={s.suspicious_waiting === 1 ? "store needs your review" : "stores need your review"} sub="Approve or reject" onClick={() => onTab("suspicious")} />}
            {s.waiting_to_contact > 0 && <TodoRow icon={<Users className="size-5 text-maroon" />} n={s.waiting_to_contact} title={s.waiting_to_contact === 1 ? "store ready for outreach" : "stores ready for outreach"} sub="Add them to your leads" onClick={() => onTab("push")} />}
          </Card>
        )}
        <Card>
          <CardHeader title="Completed per day" sub="Last 14 days. Tap a bar for details." />
          <div className="px-4 pb-4 sm:px-5">{days.error ? <LoadError error={days.error} retry={() => days.refetch()} /> : days.isLoading ? <Skeleton className="h-44" /> : bars.length === 0 ? <p className="py-8 text-center text-sm text-muted">No research days yet.</p> : <DailyBars data={bars} valueLabel="Completed" />}</div>
        </Card>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_280px]">
        <Card>
          <CardHeader title="Found today" sub={`${num(s.gathered_today)} found, ${num(s.rejected_today)} rejected`} />
          {batch.error ? <div className="p-4"><LoadError error={batch.error} retry={() => batch.refetch()} /></div> : batch.isLoading ? <SkeletonList /> : (batch.data ?? []).length === 0 ? (
            <Empty icon={<StoreIcon className="size-6" />} title="No stores found yet today" sub="Duet adds stores as it researches. You can also import a CSV." action={<Button onClick={() => onTab("list")}>See all stores</Button>} />
          ) : <div className="border-t border-line"><StoreRows rows={batch.data!} onOpen={onOpen} compact /></div>}
        </Card>
        <Block title="All research so far">
          <dl className="divide-y divide-line text-sm">
            {([["Found", s.gathered_total], ["Still being checked", s.todo], ["Completed", s.completed_total], ["Completed, India", s.completed_india], ["Completed, international", s.completed_international], ["Ready for email", s.ready_email], ["Ready for WhatsApp", s.ready_whatsapp], ["Ready for Instagram", s.ready_dm]] as [string, number][]).map(([label, n]) => (
              <div key={label} className="flex justify-between gap-3 py-2 first:pt-0 last:pb-0"><dt className="text-muted">{label}</dt><dd className="font-semibold tabular-nums">{num(n)}</dd></div>
            ))}
          </dl>
        </Block>
      </div>

      <>
        <Modal open={editTarget} onClose={() => setEditTarget(false)} title="Today's target"
          footer={<><Button onClick={() => setEditTarget(false)}>Cancel</Button><Button variant="primary" disabled={!targetVal.trim()} loading={saveTarget.isPending} onClick={() => saveTarget.mutate()}>Save target</Button></>}>
          <Field label="Stores to complete today" hint={`Split ${split.india}% India, ${split.international}% international. Changes today only.`}>
            <Input type="number" inputMode="numeric" min={0} max={1000} value={targetVal} onChange={(e) => setTargetVal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && targetVal.trim()) saveTarget.mutate(); }} autoFocus />
          </Field>
        </Modal>
      </>
    </div>
  );
}

function TodoRow({ icon, n, title, sub, onClick }: { icon: ReactNode; n: number; title: string; sub: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full flex-1 items-center gap-3.5 px-4 py-3.5 text-left transition hover:bg-sand/40 sm:px-5">
      {icon}
      <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold tracking-tight"><span className="tabular-nums">{num(n)}</span> {title}</span><span className="block text-[13px] text-muted">{sub}</span></span>
      <RowChevron />
    </button>
  );
}

function ReadyIcons({ st }: { st: Store }) {
  const on = ([["email", st.ready_email, "email"], ["whatsapp", st.ready_whatsapp, "WhatsApp"], ["instagram", st.ready_dm, "Instagram"]] as const).filter((x) => x[1]);
  if (!on.length) return null;
  const words = `Ready for ${on.map((x) => x[2]).join(", ")}`;
  return <span className="inline-flex items-center gap-1.5" title={words}><span className="sr-only">{words}</span>{on.map((x) => <ChannelIcon key={x[0]} channel={x[0]} />)}</span>;
}

function StoreRows({ rows, onOpen, selectable, selected, onToggle, compact }: {
  rows: Store[]; onOpen: (id: string) => void; selectable?: boolean; selected?: Set<string>; onToggle?: (id: string) => void; compact?: boolean;
}) {
  return (
    <div className="divide-y divide-line">
      {rows.map((st) => {
        const s = status(st);
        return (
          <div key={st.id} className={cx("flex items-stretch transition-colors last:rounded-b-2xl hover:bg-sand/40", selected?.has(st.id) && "bg-maroon-soft/50")}>
            {selectable && <label className="flex w-12 shrink-0 cursor-pointer items-center justify-end lg:w-14"><input type="checkbox" className="size-5 accent-maroon lg:size-4" checked={selected?.has(st.id) ?? false} onChange={() => onToggle?.(st.id)} aria-label={`Select ${st.name}`} /></label>}
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left sm:px-5" onClick={() => onOpen(st.id)}>
              <StoreAvatar name={st.name} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium leading-snug lg:text-sm">{st.name}</span>
                <span className="mt-0.5 block text-[13px] leading-snug text-muted">{flag(st.country)} {[place(st.city, st.country), nice(st.segment)].filter(Boolean).join(" · ") || "No place yet"}</span>
              </span>
              {!compact && <span className="hidden w-32 text-[13px] text-muted lg:block">Found {dateOnly(st.gathered_at)}</span>}
              <span className={cx("flex shrink-0 flex-col items-end gap-2 lg:flex-row lg:items-center lg:gap-4", !compact && "lg:w-80 lg:justify-between")}>
                <span className={cx("max-lg:order-2", !compact && "lg:w-20")}><ReadyIcons st={st} /></span>
                <span className={cx("hidden whitespace-nowrap text-[13px] tabular-nums text-muted", !compact && "lg:block")}>Score {st.legit_score}</span>
                <span className={cx(!compact && "lg:flex lg:w-36 lg:justify-end")}><Badge tone={s.tone}>{s.label}</Badge></span>
              </span>
              <span className="hidden lg:block"><RowChevron /></span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

const PAGE = 50;

function List({ onOpen }: { onOpen: (id: string) => void }) {
  const [term, setTerm] = useState("");
  const [region, setRegion] = useState("");
  const [status, setStatus] = useState("");
  const [legit, setLegit] = useState("");
  const [ready, setReady] = useState("");
  const [pushed, setPushed] = useState("");
  const [page, setPage] = useState(0);
  const list = useQuery({
    queryKey: ["stores", term, region, status, legit, ready, pushed, page],
    queryFn: async () => {
      let qy = supabase.from("stores").select(LIST_COLS, { count: "exact" }).order("gathered_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      const t = term.replace(/[%,()*]/g, " ").trim();
      if (t) qy = qy.or(`name.ilike.%${t}%,city.ilike.%${t}%,email.ilike.%${t}%,instagram_handle.ilike.%${t}%,website.ilike.%${t}%,segment.ilike.%${t}%`);
      if (region) qy = qy.eq("region", region);
      if (status) qy = qy.eq("research_status", status);
      if (legit) qy = qy.eq("legit_status", legit);
      if (ready) qy = qy.eq(ready, true);
      if (pushed) qy = qy.eq("pushed_to_leads", pushed === "yes");
      const { data, error, count } = await qy;
      if (error) throw new Error(error.message);
      return { rows: data as unknown as Store[], count: count ?? 0 };
    },
    placeholderData: (prev) => prev,
  });
  const first = (set: (v: string) => void) => (v: string) => { set(v); setPage(0); };
  const filtered = !!(term || region || status || legit || ready || pushed);
  const clearAll = () => { for (const set of [setTerm, setRegion, setStatus, setLegit, setReady, setPushed]) set(""); setPage(0); };
  return (
    <div className="space-y-4">
      <FilterBar term={term} onTerm={first(setTerm)} placeholder="Search name, city, email, website" count={list.data?.count} filters={[
        { key: "region", label: "Region", value: region, set: first(setRegion), options: [{ value: "", label: "All regions" }, { value: "india", label: "India" }, { value: "international", label: "International" }] },
        { key: "status", label: "Research", value: status, set: first(setStatus), options: [{ value: "", label: "Any research step" }, ...Object.entries(RESEARCH_LABEL).map(([value, label]) => ({ value, label }))] },
        { key: "legit", label: "Is it a real shop", value: legit, set: first(setLegit), options: [{ value: "", label: "Any check result" }, { value: "pending", label: "Still checking" }, { value: "legit", label: "Real shop" }, { value: "suspicious", label: "Not sure" }, { value: "rejected", label: "Check: rejected" }] },
        { key: "ready", label: "Ready to contact by", value: ready, set: first(setReady), options: [{ value: "", label: "Any channel" }, { value: "ready_email", label: "Email ready" }, { value: "ready_whatsapp", label: "WhatsApp ready" }, { value: "ready_dm", label: "Instagram ready" }] },
        { key: "pushed", label: "Outreach", value: pushed, set: first(setPushed), options: [{ value: "", label: "In outreach or not" }, { value: "no", label: "Not in outreach yet" }, { value: "yes", label: "Already in outreach" }] },
      ]} />
      {list.data && <p className="text-[13px] tabular-nums text-muted" aria-live="polite">{num(list.data.count)} {list.data.count === 1 ? "store" : "stores"}</p>}
      {list.error ? <LoadError error={list.error} retry={() => list.refetch()} /> : (
        <Card className={cx("transition-opacity", list.isPlaceholderData && "opacity-60")}>
          {list.isLoading ? <SkeletonList rows={8} /> : (list.data?.rows ?? []).length === 0 ? (
            filtered ? <Empty icon={<SearchX className="size-6" />} title="No store matches" sub="Try another word, or remove the filters." action={<Button onClick={clearAll}>Clear search and filters</Button>} />
              : <Empty icon={<StoreIcon className="size-6" />} title="No stores yet" sub="Duet adds stores as it researches. You can also import a CSV." />
          ) : <StoreRows rows={list.data!.rows} onOpen={onOpen} />}
        </Card>
      )}
      <Pager page={page} count={list.data?.count ?? 0} size={PAGE} onPage={setPage} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Review (suspicious)
// ---------------------------------------------------------------------------

const REASONS = ["Only sells gold", "Wholesaler or manufacturer", "Imitation jewellery", "Not a jewellery shop", "Closed"];

function RejectModal({ name, open, onClose, reason, setReason, loading, onReject }: { name: string; open: boolean; onClose: () => void; reason: string; setReason: (v: string) => void; loading: boolean; onReject: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={`Reject ${name}?`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={loading} onClick={onReject}>Reject store</Button></>}>
      <p className="mb-4 text-sm text-ink/80">It will not be exported or contacted. You can undo this later.</p>
      <Field label="Reason (optional)" group>
        <div className="mb-3 mt-1.5 flex flex-wrap gap-2">
          {REASONS.map((r) => <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(reason === r ? "" : r)} className={cx("h-10 rounded-full border px-3.5 text-[13px] font-medium transition", reason === r ? "border-transparent bg-ink text-ivory" : "border-line text-ink/80 hover:border-muted/60")}>{r}</button>)}
        </div>
        <Input aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Or write your own" />
      </Field>
    </Modal>
  );
}

/** Every check with its answer, failures first when `sorted`. */
function CheckList({ st, points, sorted }: { st: Store; points?: boolean; sorted?: boolean }) {
  const rows = CHECKS.map((c) => ({ ...c, v: st.legit_checks?.[c.key] as boolean | null | undefined }));
  if (sorted) { const rank = (v: unknown) => (v === false ? 0 : v === true ? 2 : 1); rows.sort((a, b) => rank(a.v) - rank(b.v)); }
  const silver = st.sells_silver === "yes" || st.sells_silver === "likely" ? true : st.sells_silver === "no" ? false : null;
  const silverRow = <CheckRow key="silver" v={silver} warn={silver === null} label={<>Shows silver jewellery: {(SILVER_LABEL[st.sells_silver] ?? nice(st.sells_silver)).toLowerCase()}{st.silver_evidence_url && <> <ExtLink href={webUrl(st.silver_evidence_url)}>See it</ExtLink></>}</>} />;
  return (
    <ul className="space-y-2.5 text-sm">
      {sorted && silver !== true && silverRow}
      {rows.map((c) => <CheckRow key={c.key} v={c.v} label={c.label} points={points ? c.points : undefined} earned={c.v === true && (c.key !== "jewellery_retailer" || silver === true)} />)}
      {(!sorted || silver === true) && silverRow}
    </ul>
  );
}

function CheckRow({ v, label, points, earned, warn }: { v: boolean | null | undefined; label: ReactNode; points?: string; earned?: boolean; warn?: boolean }) {
  const none = v !== true && v !== false;
  return (
    <li className="flex items-start gap-2.5">
      <span className={cx("mt-px flex size-5 shrink-0 items-center justify-center rounded-full", v === true ? "bg-ok-soft text-ok" : v === false ? "bg-bad-soft text-bad" : warn ? "bg-warn-soft text-warn" : "bg-sand text-muted")}>
        {v === true ? <Check className="size-3.5" strokeWidth={2.5} aria-label="Yes" /> : v === false ? <X className="size-3.5" strokeWidth={2.5} aria-label="No" /> : <Minus className="size-3.5" strokeWidth={2.5} aria-label="Not known" />}
      </span>
      <span className={cx("min-w-0 flex-1 leading-snug", none && !warn && "text-muted")}>{label}{none && !warn && ": not checked"}</span>
      {points && <span className="shrink-0 text-xs tabular-nums text-muted">{earned ? points : 0} of {points}</span>}
    </li>
  );
}

const linkName = (u: string) => { try { const x = new URL(webUrl(u)!); return (x.hostname.replace(/^www\./, "") + x.pathname).replace(/\/$/, ""); } catch { return "Link"; } };

/** Every page where the owner can see the proof himself. */
function EvidenceLinks({ st }: { st: Store }) {
  const main = [
    { icon: <Globe className="size-4 text-muted" />, title: "Website", url: webUrl(st.website), text: st.website && linkName(st.website) },
    { icon: <MapPin className="size-4 text-muted" />, title: "Google Maps", url: webUrl(st.google_maps_url), text: st.address ?? "See the listing" },
    { icon: <ChannelIcon channel="instagram" />, title: "Instagram", url: igUrl(st.instagram_handle), text: st.instagram_handle && [`@${st.instagram_handle}`, st.instagram_followers !== null && `${num(st.instagram_followers)} followers`].filter(Boolean).join(", ") },
    { icon: <Check className="size-4 text-muted" />, title: "Silver range", url: webUrl(st.silver_evidence_url), text: st.silver_evidence_url && linkName(st.silver_evidence_url) },
  ].filter((x) => x.url);
  const seen = new Set(main.map((x) => x.url));
  const more = (st.evidence_urls ?? []).filter((u) => { const w = webUrl(u); if (!w || seen.has(w)) return false; seen.add(w); return true; })
    .map((u) => ({ icon: <ExternalLink className="size-4 text-muted" />, title: "Other proof", url: webUrl(u), text: linkName(u) }));
  const all = [...main, ...more];
  if (!all.length) return <p className="text-sm text-muted">No links saved for this store.</p>;
  return (
    <ul className="-my-1">
      {all.map((x) => (
        <li key={x.url}>
          <a href={x.url} target="_blank" rel="noopener noreferrer" className="-mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 py-1.5 text-sm transition hover:bg-sand/60">
            {x.icon}<span className="min-w-0 flex-1"><span className="block font-medium">{x.title}</span><span className="block break-words text-[13px] leading-snug text-muted">{x.text}</span></span><ExternalLink className="size-3.5 shrink-0 text-muted" />
          </a>
        </li>
      ))}
    </ul>
  );
}

function Suspicious({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ["stores-suspicious"],
    queryFn: () => q<Store[]>(supabase.from("stores").select("*").eq("legit_status", "suspicious").is("legit_override", null).order("legit_score", { ascending: false }).limit(100)),
  });
  const [undo, setUndo] = useState<{ id: string; name: string; what: "approved" | "rejected" } | null>(null);
  const [rejecting, setRejecting] = useState<Store | null>(null);
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: ({ id, override, reject_reason }: { id: string; name: string; override: "approved" | "rejected"; reject_reason?: string }) =>
      api("update_store", { store_id: id, patch: { legit_override: override, ...(reject_reason ? { reject_reason } : {}) } }),
    onSuccess: (_r, v) => {
      toast.ok(v.override === "approved" ? "Approved: it now counts as legit" : "Rejected");
      setUndo({ id: v.id, name: v.name, what: v.override });
      setRejecting(null);
      setReason("");
      qc.invalidateQueries({ queryKey: ["stores-suspicious"] });
      qc.invalidateQueries({ queryKey: ["research-summary"] });
      qc.invalidateQueries({ queryKey: ["stores"] });
    },
    onError: (e) => toast.bad(errorText(e)),
  });
  const undoIt = useMutation({
    mutationFn: (id: string) => api("update_store", { store_id: id, patch: { legit_override: null } }),
    onSuccess: () => {
      toast.ok("Decision undone");
      setUndo(null);
      for (const k of ["stores-suspicious", "research-summary", "stores"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast.bad(errorText(e)),
  });
  const undoBar = undo && (
    <Notice tone="ok" action={<Button size="sm" loading={undoIt.isPending} onClick={() => undoIt.mutate(undo.id)}><Undo2 className="size-4" />Undo</Button>}>
      <b className="font-semibold">{undo.name}</b> is {undo.what}.
    </Notice>
  );
  return (
    <div className="space-y-4">
      <SectionTitle sub="These may not be real silver jewellery shops. They scored 40 to 69, or show no silver. They cannot be contacted until you approve them.">Is this a real shop for us?</SectionTitle>
      {undoBar}
      {list.error ? <LoadError error={list.error} retry={() => list.refetch()} /> : list.isLoading ? <Card><SkeletonList rows={3} /></Card>
        : !(list.data ?? []).length ? <Card><Empty icon={<ShieldCheck className="size-6" />} title="Nothing to review" sub="When Duet is not sure about a store, it waits here for your decision." /></Card>
        : list.data!.map((st) => {
          const busy = decide.isPending && decide.variables?.id === st.id;
          return (
            <Card key={st.id} className="animate-rise">
              <div className="flex items-start gap-3 p-4 sm:p-5">
                <StoreAvatar name={st.name} />
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold leading-snug tracking-tight">{st.name}</h3>
                  <p className="mt-0.5 text-[13px] text-muted">{flag(st.country)} {[place(st.city, st.country), nice(st.segment)].filter(Boolean).join(" · ") || "No place yet"}</p>
                </div>
                <span className="shrink-0 text-right"><span className="text-xl font-semibold leading-none tabular-nums text-warn">{st.legit_score}</span><span className="text-[13px] text-muted"> of 100</span></span>
              </div>
              <div className="grid gap-5 border-t border-line p-4 sm:p-5 md:grid-cols-2 md:gap-8">
                <div><h4 className="mb-3 text-[13px] font-medium text-muted">What we checked</h4><CheckList st={st} sorted /></div>
                <div><h4 className="mb-2 text-[13px] font-medium text-muted">Look for yourself</h4><EvidenceLinks st={st} />
                  {st.fit_notes && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-ink/80">{st.fit_notes}</p>}</div>
              </div>
              <div className="flex flex-wrap gap-2 border-t border-line p-4 sm:px-5">
                <Button variant="primary" className="max-sm:flex-1" disabled={decide.isPending} loading={busy && decide.variables?.override === "approved"} onClick={() => decide.mutate({ id: st.id, name: st.name, override: "approved" })}><ShieldCheck className="size-4" />Approve</Button>
                <Button className="max-sm:flex-1" disabled={decide.isPending} onClick={() => { setReason(""); setRejecting(st); }}><ShieldX className="size-4" />Reject</Button>
                <Button variant="ghost" className="sm:ml-auto" onClick={() => onOpen(st.id)}>Details</Button>
              </div>
            </Card>
          );
        })}
      <>
        <RejectModal open={!!rejecting} name={rejecting?.name ?? ""} onClose={() => setRejecting(null)} reason={reason} setReason={setReason} loading={decide.isPending}
          onReject={() => rejecting && decide.mutate({ id: rejecting.id, name: rejecting.name, override: "rejected", reject_reason: reason.trim() || undefined })} />
      </>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const SHEETS = [
  { key: "email", name: "Email ready", columns: ["store", "contact_name", "email", "city", "country", "segment", "fit_note", "website"] },
  { key: "whatsapp", name: "WhatsApp ready", columns: ["store", "phone_e164", "wa_link", "city", "country", "segment", "fit_note"] },
  { key: "dm", name: "DM ready", columns: ["store", "instagram_handle", "profile_link", "followers", "city", "country", "segment", "fit_note"] },
] as const;

function ExportTab() {
  const toast = useToast();
  const [region, setRegion] = useState("");
  const [segment, setSegment] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [onlyNew, setOnlyNew] = useState(true);
  const segments = useQuery({
    queryKey: ["store-segments"],
    queryFn: async () => [...new Set((await q<{ segment: string | null }[]>(supabase.from("stores").select("segment").not("segment", "is", null).limit(5000))).map((r) => r.segment!))].sort(),
  });
  const data = useQuery({
    queryKey: ["stores-export", region, segment, from, to, onlyNew],
    queryFn: () => q<Record<string, Record<string, unknown>[]>>(supabase.rpc("stores_export", {
      p_region: region || null, p_segment: segment || null, p_batch_from: from || null, p_batch_to: to || null, p_only_uncontacted: onlyNew,
    })),
  });
  const stamp = istToday();
  const xlsx = () => {
    if (!data.data) return;
    const bytes = toXlsx(SHEETS.map((s) => ({ name: s.name, columns: [...s.columns], rows: data.data![s.key] ?? [] })));
    download(`sutra-stores-${stamp}.xlsx`, bytes as BlobPart, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    toast.ok("Excel file downloaded");
  };
  const csv = (key: (typeof SHEETS)[number]["key"]) => {
    const s = SHEETS.find((x) => x.key === key)!;
    download(`sutra-${s.name.toLowerCase().replace(/\s+/g, "-")}-${stamp}.csv`, "﻿" + toCsv(data.data?.[key] ?? [], [...s.columns]), "text/csv;charset=utf-8");
  };
  const filtered = !!(region || segment || from || to || !onlyNew);
  const total = SHEETS.reduce((a, x) => a + (data.data?.[x.key]?.length ?? 0), 0);
  return (
    <div className="space-y-4">
      <SectionTitle sub="Take your ready stores out as a file, for Excel or Google Sheets.">Download store lists</SectionTitle>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Block title="Which stores" right={filtered && <Button size="sm" variant="ghost" className="-mr-2" onClick={() => { setRegion(""); setSegment(""); setFrom(""); setTo(""); setOnlyNew(true); }}>Reset</Button>}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            <Field label="Region" className="max-lg:col-span-2 sm:max-lg:col-span-1"><Select value={region} onChange={(e) => setRegion(e.target.value)} options={REGIONS} /></Field>
            <Field label="Kind of store" className="max-lg:col-span-2 sm:max-lg:col-span-1"><Select value={segment} onChange={(e) => setSegment(e.target.value)} options={[{ value: "", label: "All kinds" }, ...(segments.data ?? []).map((x) => ({ value: x, label: nice(x) }))]} /></Field>
            <Field label="Found from"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Found until"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
            <div className="col-span-full"><Toggle checked={onlyNew} onChange={setOnlyNew} label="Only stores not contacted yet" sub="Leaves out stores you have already written to" /></div>
          </div>
        </Block>
        {data.error ? <LoadError error={data.error} retry={() => data.refetch()} /> : (
          <Card className={cx("transition-opacity", data.isFetching && data.data && "opacity-60")}>
            {data.isLoading ? <SkeletonList rows={3} /> : (
              <div className="divide-y divide-line">
                {SHEETS.map((x) => {
                  const n = data.data?.[x.key]?.length ?? 0;
                  return (
                    <div key={x.key} className="flex items-center gap-3.5 px-4 py-4 sm:px-5">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-sand"><ChannelIcon channel={x.key === "dm" ? "instagram" : x.key} /></span>
                      <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium">{x.key === "dm" ? "Instagram ready" : x.name}</span><span className="block text-[13px] tabular-nums text-muted">{num(n)} {n === 1 ? "store" : "stores"}</span></span>
                      <Button size="sm" className="max-lg:h-10" aria-label={`Download ${x.name} as CSV`} disabled={!n} onClick={() => csv(x.key)}><Download className="size-4" />CSV</Button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="border-t border-line p-4 sm:p-5">
              <Button variant="primary" className="w-full sm:w-auto" onClick={xlsx} disabled={!data.data}><FileSpreadsheet className="size-4" />Download all as Excel</Button>
              <p className="mt-3 text-[13px] leading-relaxed text-muted">{data.data && total === 0 ? "No store matches these choices, so the file would be empty. " : "One file with three sheets, one for each channel. "}Only completed stores are included. To use Google Sheets, choose File, then Import, and pick this file. It does not update by itself.</p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Push to outreach
// ---------------------------------------------------------------------------

function PushTab({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const [region, setRegion] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<null | { created: number; linked: number; enrolled: number; skipped: { name: string; reason: string }[] }>(null);
  const list = useQuery({
    queryKey: ["stores-pushable", region],
    queryFn: async () => {
      let qy = supabase.from("stores").select(LIST_COLS).eq("research_status", "completed").eq("legit_status", "legit").eq("pushed_to_leads", false).eq("do_not_contact", false)
        .order("fit_score", { ascending: false }).limit(500);
      if (region) qy = qy.eq("region", region);
      return q<Store[]>(qy as never);
    },
  });
  const campaigns = useQuery({
    queryKey: ["campaigns-open"],
    queryFn: () => q<Pick<Campaign, "id" | "name" | "status">[]>(supabase.from("campaigns").select("id, name, status").in("status", ["draft", "approved", "paused", "running"]).order("created_at", { ascending: false })),
  });
  const rows = list.data ?? [];
  const split = useMemo(() => ({ india: rows.filter((r) => selected.has(r.id) && r.region === "india").length, intl: rows.filter((r) => selected.has(r.id) && r.region === "international").length }), [rows, selected]);
  const push = useMutation({
    mutationFn: () => api("push_stores", { store_ids: [...selected], campaign_id: campaignId || null }),
    onSuccess: (r) => {
      setAsking(false);
      setResult(r);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["stores-pushable"] });
      qc.invalidateQueries({ queryKey: ["research-summary"] });
      qc.invalidateQueries({ queryKey: ["leads"] });
      toast.ok(`${r.created} new leads, ${r.linked} matched to existing leads${campaignId ? `, ${r.enrolled} added to the campaign` : ""}`);
    },
    onError: (e) => toast.bad(errorText(e)),
  });
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const chosen = campaigns.data?.find((c) => c.id === campaignId);
  const running = chosen?.status === "running";
  const all = rows.length > 0 && selected.size === rows.length;
  return (
    <div className="space-y-4">
      <SectionTitle sub="These stores are checked and ready. Add them to your leads, and to a campaign if you like.">Move stores into outreach</SectionTitle>
      {result && (
        <Notice tone="ok" title={`${num(result.created)} new ${result.created === 1 ? "lead" : "leads"} added`} action={<Button size="sm" onClick={() => nav(campaignId ? `/campaigns/${campaignId}` : "/leads")}>{campaignId ? "Open campaign" : "Open leads"}</Button>}>
          {result.linked > 0 && <div>{num(result.linked)} matched to leads you already had.</div>}
          {result.enrolled > 0 && <div>{num(result.enrolled)} added to the campaign.</div>}
          {result.skipped.length > 0 && <div className="mt-1 text-[13px]">{result.skipped.slice(0, 20).map((x, i) => <div key={i}>Skipped {x.name}: {x.reason}</div>)}{result.skipped.length > 20 && <div>And {result.skipped.length - 20} more skipped.</div>}</div>}
        </Notice>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="lg:sticky lg:top-6 lg:order-2">
          <Block title="Where they go">
            <div className="space-y-4">
              <Field label="Region"><Select value={region} onChange={(e) => { setRegion(e.target.value); setSelected(new Set()); }} options={REGIONS} /></Field>
              <Field label="Campaign (optional)" hint={running ? undefined : chosen ? "This campaign is not running, so nothing is sent until you start it." : "Without a campaign they are only added as leads. Nothing is sent."}>
                <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} options={[{ value: "", label: "No campaign, only leads" }, ...(campaigns.data ?? []).map((c) => ({ value: c.id, label: `${c.name} (${c.status})` }))]} />
              </Field>
              {running && <Notice tone="warn">This campaign is running. These stores start to get messages within minutes, inside your daily limits.</Notice>}
              <div className="hidden lg:block">
                <PushButton n={selected.size} split={split} loading={push.isPending} onClick={() => (running ? setAsking(true) : push.mutate())} />
              </div>
            </div>
          </Block>
        </div>
        <Card>
          {rows.length > 0 && (
            <div className="flex min-h-14 items-center justify-between gap-3 border-b border-line px-4 sm:px-5">
              <span className="text-sm tabular-nums"><b className="font-semibold">{num(rows.length)}</b> {rows.length === 1 ? "store" : "stores"} ready</span>
              <Button size="sm" variant="ghost" className="-mr-3 !text-maroon max-lg:h-10" onClick={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))}>{all ? "Clear selection" : `Select all ${num(rows.length)}`}</Button>
            </div>
          )}
          {list.error ? <div className="p-4"><LoadError error={list.error} retry={() => list.refetch()} /></div> : list.isLoading ? <SkeletonList /> : rows.length === 0 ? (
            <Empty icon={<Check className="size-6" />} title="No stores are waiting" sub="Completed stores that are not in outreach yet show up here. Stores Duet is not sure about need your approval first." />
          ) : <StoreRows rows={rows} onOpen={onOpen} selectable selected={selected} onToggle={toggle} compact />}
        </Card>
      </div>
      {selected.size > 0 && (
        <div className="sticky bottom-[calc(60px+env(safe-area-inset-bottom)+12px)] z-10 rounded-2xl border border-line bg-paper p-3 shadow-pop animate-rise lg:hidden">
          <PushButton n={selected.size} split={split} loading={push.isPending} onClick={() => (running ? setAsking(true) : push.mutate())} />
        </div>
      )}
      <>
        <Confirm open={asking} onClose={() => setAsking(false)} title={`Add ${num(selected.size)} ${selected.size === 1 ? "store" : "stores"} to a running campaign?`} confirmLabel="Add to campaign" loading={push.isPending} onConfirm={() => push.mutate()}
          body={<><b>{chosen?.name}</b> is running. These stores start to get its messages within minutes, inside your daily limits.</>} />
      </>
    </div>
  );
}

function PushButton({ n, split, loading, onClick }: { n: number; split: { india: number; intl: number }; loading: boolean; onClick: () => void }) {
  return (
    <>
      <Button variant="primary" className="w-full" disabled={!n} loading={loading} onClick={onClick}><Users className="size-4" />{n ? `Add ${num(n)} to outreach` : "Add to outreach"}</Button>
      <p className="mt-2 text-center text-xs tabular-nums text-muted">{n ? `${num(split.india)} India, ${num(split.intl)} international` : "Select stores first"}</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Store detail and editing
// ---------------------------------------------------------------------------

const EDIT_FIELDS: { key: string; label: string; type?: "number" | "date" | "area"; options?: string[]; wide?: boolean }[] = [
  { key: "name", label: "Store name", wide: true },
  { key: "segment", label: "Segment" },
  { key: "store_type", label: "Store type", options: ["", "jewellery_store", "silver_jewellery_store", "indian_ethnic_jeweller", "fine_demi_fine", "online_jeweller"] },
  { key: "region", label: "Region", options: ["india", "international"] },
  { key: "country", label: "Country" },
  { key: "state", label: "State" },
  { key: "city", label: "City" },
  { key: "address", label: "Address", wide: true },
  { key: "website", label: "Website" },
  { key: "google_maps_url", label: "Google Maps link" },
  { key: "contact_name", label: "Contact name" },
  { key: "email", label: "Email" },
  { key: "email_source_url", label: "Where the email was found" },
  { key: "phone_e164", label: "Phone (with country code)" },
  { key: "phone_type", label: "Phone type", options: ["", "mobile", "landline", "unknown"] },
  { key: "whatsapp_status", label: "WhatsApp", options: ["", "not_found", "likely", "listed", "confirmed", "not_on_whatsapp"] },
  { key: "whatsapp_source_url", label: "Where the WhatsApp number was found" },
  { key: "instagram_handle", label: "Instagram handle" },
  { key: "instagram_status", label: "Instagram", options: ["", "not_found", "found", "verified_active", "inactive", "dms_closed"] },
  { key: "instagram_followers", label: "Instagram followers", type: "number" },
  { key: "instagram_last_post_date", label: "Last Instagram post", type: "date" },
  { key: "sells_silver", label: "Sells silver", options: ["yes", "likely", "unknown", "no"] },
  { key: "silver_evidence_url", label: "Silver evidence link" },
  { key: "fit_score", label: "Fit score (0–100)", type: "number" },
  { key: "fit_notes", label: "Fit notes", type: "area", wide: true },
  { key: "notes", label: "Notes", type: "area", wide: true },
];

const EDIT_GROUPS: { title: string; keys: string[] }[] = [
  { title: "The store", keys: ["name", "segment", "store_type", "region", "country", "state", "city", "address", "website", "google_maps_url"] },
  { title: "How to reach them", keys: ["contact_name", "email", "email_source_url", "phone_e164", "phone_type", "whatsapp_status", "whatsapp_source_url", "instagram_handle", "instagram_status", "instagram_followers", "instagram_last_post_date"] },
  { title: "Fit for SUTRA", keys: ["sells_silver", "silver_evidence_url", "fit_score", "fit_notes", "notes"] },
];

function StoreDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const store = useQuery({ queryKey: ["store", id], queryFn: () => q<Store & Record<string, unknown>>(supabase.from("stores").select("*").eq("id", id).single()) });
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, "" | "true" | "false">>({});
  const [dncAsk, setDncAsk] = useState(false);
  const [rejectAsk, setRejectAsk] = useState(false);
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api("update_store", { store_id: id, patch }),
    onSuccess: () => {
      toast.ok("Saved");
      setEditing(false);
      setDncAsk(false);
      setRejectAsk(false);
      for (const k of ["store", "stores", "stores-suspicious", "stores-pushable", "research-summary", "stores-batch"]) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast.bad(errorText(e)),
  });
  const sheet = (children: ReactNode, footer?: ReactNode, title: ReactNode = "Store") => <Sheet open onClose={onClose} title={title} wide footer={footer}>{children}</Sheet>;
  if (store.error) return sheet(<div className="p-4"><LoadError error={store.error} retry={() => store.refetch()} /></div>);
  if (store.isLoading) return sheet(<DetailSkeleton />);
  if (!store.data) return sheet(<Empty icon={<StoreIcon className="size-6" />} title="Store not found" />);
  const st = store.data;
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

  const startEdit = () => {
    setForm(Object.fromEntries(EDIT_FIELDS.map((f) => [f.key, str(st[f.key])])));
    setChecks(Object.fromEntries(CHECKS.map((c) => {
      const v = st.legit_checks?.[c.key];
      return [c.key, v === true ? "true" : v === false ? "false" : ""];
    })) as Record<string, "" | "true" | "false">);
    setEditing(true);
  };
  const submit = () => {
    const patch: Record<string, unknown> = {};
    for (const f of EDIT_FIELDS) {
      const v = (form[f.key] ?? "").trim();
      if (v === str(st[f.key]).trim() || v === "") continue;
      patch[f.key] = f.type === "number" ? Number(v) : v;
    }
    const lc: Record<string, boolean> = {};
    for (const c of CHECKS) {
      const v = checks[c.key];
      const old = st.legit_checks?.[c.key];
      if (v === "") continue;
      if ((v === "true") !== old || old === undefined || old === null) lc[c.key] = v === "true";
    }
    if (Object.keys(lc).length) patch.legit_checks = lc;
    if (!Object.keys(patch).length) { setEditing(false); return; }
    save.mutate(patch);
  };

  if (editing) {
    return sheet(
      <div className="space-y-4 p-4 sm:p-6">
        {EDIT_GROUPS.map((g) => (
          <Block key={g.title} title={g.title}>
            <div className="grid gap-4 sm:grid-cols-2">
              {g.keys.map((k) => EDIT_FIELDS.find((f) => f.key === k)!).map((f) => (
                <Field key={f.key} label={f.label} className={f.wide ? "sm:col-span-2" : undefined}>
                  {f.options ? (
                    <Select value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} options={f.options.map((o) => ({ value: o, label: o ? OPTION_LABEL[f.key]?.[o] ?? nice(o) : "Not set" }))} />
                  ) : f.type === "area" ? (
                    <Textarea rows={3} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                  ) : (
                    <Input type={f.type ?? "text"} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
                  )}
                </Field>
              ))}
            </div>
          </Block>
        ))}
        <Block title="Is it a real shop">
          <div className="-my-2 divide-y divide-line">
            {CHECKS.map((c) => (
              <label key={c.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">{c.label} <span className="text-xs text-muted">({c.points} points{c.key === "jewellery_retailer" && ", if it also sells silver"})</span></span>
                <Select className="!w-36 shrink-0" value={checks[c.key] ?? ""} onChange={(e) => setChecks({ ...checks, [c.key]: e.target.value as "" | "true" | "false" })}
                  options={[{ value: "", label: "Not checked" }, { value: "true", label: "Yes" }, { value: "false", label: "No" }]} />
              </label>
            ))}
          </div>
        </Block>
        <p className="text-[13px] text-muted">If you empty a field, it keeps its old value. The score and the ready marks are worked out from these answers.</p>
      </div>,
      <div className="flex gap-2"><Button onClick={() => setEditing(false)}>Cancel</Button><Button variant="primary" className="flex-1" loading={save.isPending} onClick={submit}>Save changes</Button></div>,
      `Edit ${st.name}`,
    );
  }

  const s = status(st);
  const canApprove = (st.legit_status === "suspicious" || st.legit_status === "pending") && !st.legit_override;
  const canReject = st.legit_status !== "rejected" && !st.pushed_to_leads;
  const reject = canReject && <Button className={canApprove ? "flex-1 sm:flex-none" : undefined} onClick={() => setRejectAsk(true)}><ShieldX className="size-4" />Reject</Button>;
  return sheet(
    <>
      <SheetHero name={st.name} country={st.country} lines={[place(st.city, st.country), nice(st.segment), nice(st.store_type)].filter(Boolean).join(" · ")}
        right={<Button size="sm" className="max-lg:h-10" onClick={startEdit}><Pencil className="size-4" />Edit</Button>}
        badges={<>
          <Badge tone={s.tone}>{s.label}</Badge>
          {(st.pushed_to_leads || st.do_not_contact) && <Badge>Research: {(RESEARCH_LABEL[st.research_status] ?? "").toLowerCase()}</Badge>}
          {st.legit_override && <Badge tone="maroon">{nice(st.legit_override)} by you</Badge>}
        </>}
        links={[
          { icon: <Globe className="size-4 text-muted" />, label: "Website", href: webUrl(st.website) },
          { icon: <ChannelIcon channel="instagram" />, label: "Instagram", href: igUrl(st.instagram_handle) },
          { icon: <MapPin className="size-4 text-muted" />, label: "Maps", href: webUrl(st.google_maps_url) },
        ]} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 p-4 sm:p-6 lg:grid-cols-2">
        {st.reject_reason && <Notice tone="bad" title="Why it was rejected" className="lg:col-span-2">{st.reject_reason}</Notice>}
        <Block title="Is it a real shop" right={<span className="text-[13px] text-muted"><b className="text-base font-semibold tabular-nums text-ink">{st.legit_score}</b> of 100</span>}>
          <CheckList st={st} points />
        </Block>
        <Block title="Look for yourself"><EvidenceLinks st={st} /></Block>
        <Card className="lg:col-span-2">
          <h3 className="px-4 pt-4 text-[15px] font-semibold tracking-tight sm:px-5 sm:pt-5">How to reach them</h3>
          <div className="mt-1 divide-y divide-line">
            <ContactRow icon={<ChannelIcon channel="email" />} label="Email" ready={st.ready_email} value={st.email} href={st.email ? `mailto:${st.email}` : undefined}
              facts={[st.email && (EMAIL_STATUS[st.email_status]?.label ?? nice(st.email_status))]} source={st.email_source_url} />
            <ContactRow icon={<ChannelIcon channel="whatsapp" />} label="Phone or WhatsApp" ready={st.ready_whatsapp} value={st.phone_e164} href={waUrl(st.phone_e164)}
              facts={[st.phone_e164 && st.phone_type !== "unknown" && nice(st.phone_type), st.phone_e164 && (WA_LABEL[st.whatsapp_status] ?? nice(st.whatsapp_status))]} source={st.whatsapp_source_url} />
            <ContactRow icon={<ChannelIcon channel="instagram" />} label="Instagram" ready={st.ready_dm} value={st.instagram_handle ? `@${st.instagram_handle}` : null} href={igUrl(st.instagram_handle)}
              facts={[st.instagram_handle && (IG_LABEL[st.instagram_status] ?? nice(st.instagram_status)), st.instagram_followers !== null && `${num(st.instagram_followers)} followers`, st.instagram_last_post_date && `Last post ${dateOnly(st.instagram_last_post_date)}`]} />
            {(st.contact_name || st.address) && <div className="px-4 py-3.5 text-sm sm:px-5">{st.contact_name && <div>Ask for <b className="font-semibold">{st.contact_name}</b></div>}{st.address && <div className="text-muted">{st.address}</div>}</div>}
          </div>
        </Card>
        {(st.fit_notes || st.notes) && (
          <Block title="Fit for SUTRA" className="lg:col-span-2" right={<span className="text-[13px] text-muted"><b className="text-base font-semibold tabular-nums text-ink">{st.fit_score}</b> of 100</span>}>
            <div className="space-y-3 text-sm leading-relaxed">
              {st.fit_notes && <p className="whitespace-pre-wrap">{st.fit_notes}</p>}
              {st.notes && <div><div className="text-xs text-muted">Notes</div><p className="whitespace-pre-wrap">{st.notes}</p></div>}
            </div>
          </Block>
        )}
        <div className="flex flex-wrap items-center gap-2 lg:col-span-2">
          {st.lead_id && <Button onClick={() => nav(`/leads?lead=${st.lead_id}`)}>Open lead<ChevronRight className="size-4" /></Button>}
          {!canApprove && reject}
          {st.legit_override && <Button loading={save.isPending} onClick={() => save.mutate({ legit_override: null })}><Undo2 className="size-4" />Undo my decision</Button>}
          {st.do_not_contact
            ? <Button variant="ghost" loading={save.isPending} onClick={() => save.mutate({ do_not_contact: false })}>Allow contact again</Button>
            : <Button variant="ghost" className="!text-bad" onClick={() => setDncAsk(true)}><Ban className="size-4" />Do not contact</Button>}
        </div>
        <p className="text-xs text-muted lg:col-span-2">Found by {st.gathered_by === "agent" ? "Duet" : "you"} on {dateOnly(st.gathered_at)}.{st.updated_at ? ` Last change ${dateTime(String(st.updated_at))}.` : ""}</p>
      </div>

      <Confirm open={dncAsk} onClose={() => setDncAsk(false)} danger title="Never contact this store?" confirmLabel="Do not contact" loading={save.isPending}
        onConfirm={() => save.mutate({ do_not_contact: true })} body={<><b>{st.name}</b> will not be exported, moved to outreach or messaged on any channel.</>} />
      <RejectModal open={rejectAsk} name={st.name} onClose={() => setRejectAsk(false)} reason={reason} setReason={setReason} loading={save.isPending}
        onReject={() => save.mutate({ legit_override: "rejected", ...(reason.trim() ? { reject_reason: reason.trim() } : {}) })} />
    </>,
    canApprove ? <div className="flex gap-2 sm:justify-end">{reject}<Button variant="primary" className="flex-1 sm:flex-none" loading={save.isPending} onClick={() => save.mutate({ legit_override: "approved" })}><ShieldCheck className="size-4" />Approve as real shop</Button></div> : undefined,
  );
}

function ExtLink({ href, children }: { href: string | undefined; children: ReactNode }) {
  if (!href) return null;
  return <a className="inline-flex items-center gap-1 whitespace-nowrap text-[13px] font-medium text-maroon hover:underline" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink className="size-3" /></a>;
}

function ContactRow({ icon, label, value, href, facts, source, ready }: { icon: ReactNode; label: string; value: string | null; href?: string; facts: (string | null | false | undefined)[]; source?: string | null; ready: boolean }) {
  const words = facts.filter(Boolean).join(" · ");
  return (
    <div className="flex items-start gap-3.5 px-4 py-3.5 sm:px-5">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sand">{icon}</span>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex min-h-5 items-center justify-between gap-3 text-xs text-muted">{label}{ready && <Badge tone="ok"><Check className="size-3" />Ready</Badge>}</div>
        {value ? (href ? <a className="break-words font-medium text-maroon hover:underline" href={href} target="_blank" rel="noopener noreferrer">{value}</a> : <div className="break-words">{value}</div>) : <div className="text-muted">Not found</div>}
        {(words || source) && <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">{words}{source && <ExtLink href={webUrl(source)}>Where we found it</ExtLink>}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CSV import
// ---------------------------------------------------------------------------

function ImportStores({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<null | { created: number; merged: number; unchanged: number; errors: number }>(null);
  const pick = (f: File | undefined) => {
    if (!f) return;
    Papa.parse<Record<string, string>>(f, {
      header: true, skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""),
      complete: (r) => { setRows(r.data.filter((x) => Object.values(x).some((v) => String(v ?? "").trim()))); setResult(null); },
      error: (e) => toast.bad(e.message),
    });
  };
  const run = async () => {
    setBusy(true);
    const total = { created: 0, merged: 0, unchanged: 0, errors: 0 };
    try {
      for (let i = 0; i < rows.length; i += 1000) {
        const r = await api<{ created: number; merged: number; unchanged: number; errors: unknown[] }>("import_stores", { rows: rows.slice(i, i + 1000), source: "other" });
        total.created += r.created; total.merged += r.merged; total.unchanged += r.unchanged; total.errors += r.errors.length;
      }
      setResult(total);
      for (const k of ["stores", "research-summary", "research-days", "stores-batch"]) qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      toast.bad(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const close = () => { setRows([]); setResult(null); onClose(); };
  const cols = rows.length ? Object.keys(rows[0]) : [];
  return (
    <Modal open={open} onClose={close} title="Import stores from CSV"
      footer={result ? <Button variant="primary" onClick={close}>Done</Button> : <><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!rows.length} loading={busy} onClick={run}><Upload className="size-4" />{rows.length ? `Import ${num(rows.length)} rows` : "Import"}</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-ink/80">The first row must hold the column names. Only the store name is needed. Stores we already have are merged, never doubled (same website, Instagram, email, phone, or name and city).</p>
        <details className="rounded-xl bg-sand/50 px-3.5 py-2.5"><summary className="py-1 text-[13px] font-medium">Columns we understand</summary><p className="break-words pt-1 text-[13px] leading-relaxed text-muted">name, segment, region, country, state, city, address, website, google_maps_url, instagram_handle, instagram_followers, contact_name, email, phone, whatsapp_status, sells_silver, fit_notes, notes</p></details>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" aria-label="CSV file" onChange={(e) => pick(e.target.files?.[0])} />
        <Button className="w-full" onClick={() => fileRef.current?.click()}><FileSpreadsheet className="size-4" />{rows.length ? "Choose another file" : "Choose CSV file"}</Button>
        {rows.length > 0 && !result && <div className="rounded-xl bg-sand/50 break-words p-3 text-[13px]">{num(rows.length)} rows. Columns: {cols.join(", ")}{!cols.includes("name") && !cols.includes("store_name") && <div className="mt-1 text-bad">There is no "name" column. Every row needs the store name.</div>}</div>}
        {result && <div className="rounded-xl bg-ok-soft p-3 text-ok">{result.created} new · {result.merged} merged into existing stores · {result.unchanged} unchanged{result.errors ? ` · ${result.errors} rows skipped (missing name or bad data)` : ""}</div>}
      </div>
    </Modal>
  );
}
