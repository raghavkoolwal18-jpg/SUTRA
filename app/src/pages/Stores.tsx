import { useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Papa from "papaparse";
import { AlertTriangle, Check, ChevronRight, Download, ExternalLink, FileSpreadsheet, Minus, Pencil, Search, Send, ShieldCheck, ShieldX, Store as StoreIcon, Upload, X } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Campaign, Store } from "../lib/types";
import { addDays, dateOnly, dateTime, errorText, flag, igUrl, istToday, num, place, waUrl, webUrl } from "../lib/format";
import { download, toCsv, toXlsx } from "../lib/exportFiles";
import { Page, PageHeader } from "../components/Layout";
import { DailyBars, type DayBar } from "../components/charts";
import { Badge, Button, Card, CardHeader, ChannelIcon, Confirm, Empty, Field, Input, Loading, Modal, Progress, Segmented, Select, Sheet, Textarea, Toggle, cx, useToast } from "../components/ui";

// deno-lint-ignore no-explicit-any
type Any = any;
type Tab = "today" | "list" | "suspicious" | "export" | "push";

const CHECKS: { key: string; label: string; points: string }[] = [
  { key: "website_store", label: "Website loads and is clearly a store", points: "20" },
  { key: "listing_address", label: "Google Maps or another listing with an address", points: "20" },
  { key: "instagram_active", label: "Instagram posted in the last 90 days", points: "20" },
  { key: "jewellery_retailer", label: "Sells jewellery to shoppers (with silver shown: 20)", points: "20*" },
  { key: "contact_official", label: "Contacts are on its own website or profile", points: "10" },
  { key: "not_manufacturer", label: "Not a manufacturer, wholesaler or marketplace", points: "10" },
];
const researchTone = (s: string) => (s === "completed" ? "ok" : s === "rejected" ? "bad" : s === "in_progress" ? "gold" : "neutral");
const legitTone = (s: string) => (s === "legit" ? "ok" : s === "suspicious" ? "warn" : s === "rejected" ? "bad" : "neutral");
const RESEARCH_LABEL: Record<string, string> = { gathered: "Gathered", in_progress: "In progress", completed: "Completed", rejected: "Rejected" };
const LIST_COLS = "id, name, segment, region, country, city, legit_score, legit_status, legit_override, research_status, ready_email, ready_whatsapp, ready_dm, pushed_to_leads, do_not_contact, batch_date, gathered_by, gathered_at, fit_score, reject_reason";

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

  return (
    <>
      <PageHeader title="Stores" sub="Research list: jewellery retailers only. Internal, never shown publicly."
        right={<Button size="sm" onClick={() => setImporting(true)}><Upload className="size-4" />Import CSV</Button>} />
      <Page className="space-y-4">
        <Segmented<Tab> value={tab} onChange={(v) => set("tab", v)} options={[
          { value: "today", label: "Today" },
          { value: "list", label: "List" },
          { value: "suspicious", label: "Suspicious", count: summary.data?.suspicious_waiting },
          { value: "export", label: "Export" },
          { value: "push", label: "Push" },
        ]} />
        {tab === "today" && <Today summary={summary.data} onOpen={(id) => set("store", id)} onTab={(t) => set("tab", t)} />}
        {tab === "list" && <List onOpen={(id) => set("store", id)} />}
        {tab === "suspicious" && <Suspicious onOpen={(id) => set("store", id)} />}
        {tab === "export" && <ExportTab />}
        {tab === "push" && <PushTab onOpen={(id) => set("store", id)} />}
      </Page>
      <Sheet open={!!openId} onClose={() => set("store", null)} title="Store" wide>{openId && <StoreDetail id={openId} />}</Sheet>
      <ImportStores open={importing} onClose={() => setImporting(false)} />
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

  if (!summary) return <Loading />;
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

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-xs text-muted">Completed today</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-5xl font-semibold leading-none tracking-tight">{s.completed_today}</span>
              <span className="text-sm text-muted">of {s.target_completed}</span>
            </div>
          </div>
          {editTarget ? (
            <div className="flex items-center gap-1.5">
              <Input className="h-8 w-20" type="number" min={0} value={targetVal} onChange={(e) => setTargetVal(e.target.value)} autoFocus />
              <Button size="sm" variant="primary" loading={saveTarget.isPending} onClick={() => saveTarget.mutate()}>Save</Button>
              <button className="rounded-lg p-1.5 hover:bg-sand" onClick={() => setEditTarget(false)} aria-label="Cancel"><X className="size-4" /></button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => { setTargetVal(String(s.target_completed)); setEditTarget(true); }}><Pencil className="size-3.5" />Target</Button>
          )}
        </div>
        <div className="mt-3"><Progress value={s.completed_today} max={s.target_completed} label="Completed today" /></div>
        <div className="mt-1.5 text-xs text-muted">
          {s.gap_to_target > 0 ? `${s.gap_to_target} more to reach today's target` : "Today's target is reached"} · a store is Completed when it's legit and ready on at least one channel
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3">
          <div>
            <div className="mb-1 flex items-baseline justify-between text-sm"><span>India</span><span className="tabular-nums"><b>{s.completed_today_india}</b> <span className="text-muted">/ {indiaTarget}</span></span></div>
            <Progress value={s.completed_today_india} max={indiaTarget} label="India completed today" />
          </div>
          <div>
            <div className="mb-1 flex items-baseline justify-between text-sm"><span>International</span><span className="tabular-nums"><b>{s.completed_today_international}</b> <span className="text-muted">/ {intlTarget}</span></span></div>
            <Progress value={s.completed_today_international} max={intlTarget} label="International completed today" />
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="Gathered today" value={s.gathered_today} />
        <MiniStat label="Rejected today" value={s.rejected_today} />
        <MiniStat label="Waiting to be contacted" value={s.waiting_to_contact} onClick={() => onTab("push")} />
        <MiniStat label="Suspicious to review" value={s.suspicious_waiting} onClick={() => onTab("suspicious")} tone={s.suspicious_waiting > 0 ? "warn" : undefined} />
      </div>

      <Card>
        <CardHeader title="Completed per day" sub="Last 14 days (India time). Tap a bar for the details." />
        <div className="px-4 pb-4">{days.isLoading ? <Loading /> : <DailyBars data={bars} valueLabel="Completed" />}</div>
      </Card>

      <Card>
        <CardHeader title="Today's batch" sub={`${num(batch.data?.length ?? 0)} stores gathered today · ${num(s.todo)} still being researched in total`} />
        {batch.isLoading ? <Loading /> : (batch.data ?? []).length === 0 ? (
          <Empty icon={<StoreIcon className="size-8" />} title="Nothing gathered yet today" sub="Duet adds stores through the connector (save_stores). You can also import a CSV." />
        ) : <StoreRows rows={batch.data!} onOpen={onOpen} />}
      </Card>

      <Card className="p-4 text-sm">
        <div className="font-medium">Totals</div>
        <div className="mt-2 grid grid-cols-2 gap-y-1 text-ink/80 sm:grid-cols-3">
          <span>Gathered: <b>{num(s.gathered_total)}</b></span>
          <span>Completed: <b>{num(s.completed_total)}</b></span>
          <span>India / Intl: <b>{num(s.completed_india)}</b> / <b>{num(s.completed_international)}</b></span>
          <span>Email ready: <b>{num(s.ready_email)}</b></span>
          <span>WhatsApp ready: <b>{num(s.ready_whatsapp)}</b></span>
          <span>DM ready: <b>{num(s.ready_dm)}</b></span>
        </div>
      </Card>
    </div>
  );
}

function MiniStat({ label, value, onClick, tone }: { label: string; value: number; onClick?: () => void; tone?: "warn" }) {
  return (
    <Card className={cx("p-3", onClick && "cursor-pointer hover:border-maroon/40")} onClick={onClick}>
      <div className="flex items-center justify-between text-xs text-muted">{label}{onClick && <ChevronRight className="size-3.5" />}</div>
      <div className="mt-1 flex items-center gap-1.5 text-2xl font-semibold leading-none">
        {tone === "warn" && <AlertTriangle className="size-4 text-warn" aria-label="Needs review" />}{num(value)}
      </div>
    </Card>
  );
}

function StoreRows({ rows, onOpen, selectable, selected, onToggle }: {
  rows: Store[]; onOpen: (id: string) => void; selectable?: boolean; selected?: Set<string>; onToggle?: (id: string) => void;
}) {
  return (
    <div className="divide-y divide-line">
      {rows.map((st) => (
        <div key={st.id} className="flex items-center gap-3 px-4 py-2.5">
          {selectable && <input type="checkbox" className="size-4 shrink-0 accent-maroon" checked={selected?.has(st.id)} onChange={() => onToggle?.(st.id)} aria-label={`Select ${st.name}`} />}
          <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => onOpen(st.id)}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 truncate font-medium">{flag(st.country)} {st.name}{st.do_not_contact && <Badge tone="bad">do not contact</Badge>}</div>
              <div className="truncate text-xs text-muted">{[place(st.city, st.country), st.segment].filter(Boolean).join(" · ") || "No location yet"}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {st.ready_email && <ChannelIcon channel="email" className="size-3.5" />}
              {st.ready_whatsapp && <ChannelIcon channel="whatsapp" className="size-3.5" />}
              {st.ready_dm && <ChannelIcon channel="instagram" className="size-3.5" />}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-0.5">
              <Badge tone={legitTone(st.legit_status)}>{st.legit_status === "pending" ? "checking" : st.legit_status} · {st.legit_score}</Badge>
              <span className="text-[11px] text-muted">{st.pushed_to_leads ? "in outreach" : RESEARCH_LABEL[st.research_status]}</span>
            </div>
          </button>
        </div>
      ))}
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
  const reset = (fn: () => void) => { fn(); setPage(0); };
  const pages = Math.max(1, Math.ceil((list.data?.count ?? 0) / PAGE));
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input className="pl-9" placeholder="Search name, city, email, Instagram, website" value={term} onChange={(e) => reset(() => setTerm(e.target.value))} />
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Select value={region} onChange={(e) => reset(() => setRegion(e.target.value))} options={[{ value: "", label: "All regions" }, { value: "india", label: "India" }, { value: "international", label: "International" }]} />
        <Select value={status} onChange={(e) => reset(() => setStatus(e.target.value))} options={[{ value: "", label: "Any research status" }, ...Object.entries(RESEARCH_LABEL).map(([value, label]) => ({ value, label }))]} />
        <Select value={legit} onChange={(e) => reset(() => setLegit(e.target.value))} options={[{ value: "", label: "Any legit status" }, { value: "pending", label: "Still checking" }, { value: "legit", label: "Legit" }, { value: "suspicious", label: "Suspicious" }, { value: "rejected", label: "Rejected" }]} />
        <Select value={ready} onChange={(e) => reset(() => setReady(e.target.value))} options={[{ value: "", label: "Any channel" }, { value: "ready_email", label: "Email ready" }, { value: "ready_whatsapp", label: "WhatsApp ready" }, { value: "ready_dm", label: "DM ready" }]} />
        <Select value={pushed} onChange={(e) => reset(() => setPushed(e.target.value))} options={[{ value: "", label: "In outreach or not" }, { value: "no", label: "Not in outreach yet" }, { value: "yes", label: "Already in outreach" }]} />
      </div>
      <Card className={cx("overflow-hidden transition-opacity", list.isFetching && list.data && "opacity-70")}>
        {list.isLoading ? <Loading /> : (list.data?.rows ?? []).length === 0 ? <Empty icon={<StoreIcon className="size-8" />} title="No stores match" /> : <StoreRows rows={list.data!.rows} onOpen={onOpen} />}
      </Card>
      <div className="flex items-center justify-between text-sm text-muted">
        <span>{num(list.data?.count ?? 0)} stores</span>
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>{page + 1} / {pages}</span>
          <Button size="sm" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Suspicious
// ---------------------------------------------------------------------------

function Suspicious({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({
    queryKey: ["stores-suspicious"],
    queryFn: () => q<Store[]>(supabase.from("stores").select("*").eq("legit_status", "suspicious").is("legit_override", null).order("legit_score", { ascending: false }).limit(100)),
  });
  const [rejecting, setRejecting] = useState<Store | null>(null);
  const [reason, setReason] = useState("");
  const decide = useMutation({
    mutationFn: ({ id, override, reject_reason }: { id: string; override: "approved" | "rejected"; reject_reason?: string }) =>
      api("update_store", { store_id: id, patch: { legit_override: override, ...(reject_reason ? { reject_reason } : {}) } }),
    onSuccess: (_r, v) => {
      toast.ok(v.override === "approved" ? "Approved: it now counts as legit" : "Rejected");
      setRejecting(null);
      setReason("");
      qc.invalidateQueries({ queryKey: ["stores-suspicious"] });
      qc.invalidateQueries({ queryKey: ["research-summary"] });
      qc.invalidateQueries({ queryKey: ["stores"] });
    },
    onError: (e) => toast.bad(errorText(e)),
  });
  if (list.isLoading) return <Loading />;
  if (!(list.data ?? []).length) return <Empty icon={<ShieldCheck className="size-8" />} title="Nothing to review" sub="Stores scoring 40 to 69, or retailers with no sign of silver, wait here for your decision. They can't be pushed to outreach until you approve them." />;
  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-warn-soft/70 p-3 text-xs leading-relaxed text-ink/80">
        These scored between 40 and 69 (or show no sign of a silver range). Duet can't approve them and they can't be contacted until you decide.
      </div>
      {list.data!.map((st) => {
        const failed = CHECKS.filter((c) => st.legit_checks?.[c.key] === false);
        return (
          <Card key={st.id} className="p-4">
            <button className="w-full text-left" onClick={() => onOpen(st.id)}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate font-medium">{flag(st.country)} {st.name}</div>
                  <div className="truncate text-xs text-muted">{[place(st.city, st.country), st.segment].filter(Boolean).join(" · ")}</div>
                </div>
                <Badge tone="warn">score {st.legit_score}</Badge>
              </div>
              <div className="mt-2 space-y-0.5 text-xs">
                {failed.map((c) => <div key={c.key} className="flex items-center gap-1.5 text-bad"><X className="size-3.5" aria-label="Failed" />{c.label}</div>)}
                {st.sells_silver === "unknown" && <div className="flex items-center gap-1.5 text-warn"><AlertTriangle className="size-3.5" aria-label="Unknown" />No sign of silver jewellery found yet</div>}
                {st.fit_notes && <div className="pt-1 text-ink/70">{st.fit_notes}</div>}
              </div>
            </button>
            <div className="mt-3 flex gap-2">
              <Button size="sm" variant="primary" loading={decide.isPending && decide.variables?.id === st.id && decide.variables.override === "approved"} onClick={() => decide.mutate({ id: st.id, override: "approved" })}><ShieldCheck className="size-4" />Approve</Button>
              <Button size="sm" onClick={() => setRejecting(st)}><ShieldX className="size-4" />Reject</Button>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onOpen(st.id)}>Details</Button>
            </div>
          </Card>
        );
      })}
      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title={`Reject ${rejecting?.name ?? ""}?`}
        footer={<><Button onClick={() => setRejecting(null)}>Cancel</Button><Button variant="danger" loading={decide.isPending} onClick={() => rejecting && decide.mutate({ id: rejecting.id, override: "rejected", reject_reason: reason.trim() || undefined })}>Reject</Button></>}>
        <Field label="Reason (optional)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Sells only gold, or a wholesaler" /></Field>
      </Modal>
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
  return (
    <div className="space-y-4">
      <Card className="grid gap-3 p-4 sm:grid-cols-2">
        <Field label="Region"><Select value={region} onChange={(e) => setRegion(e.target.value)} options={[{ value: "", label: "India and international" }, { value: "india", label: "India" }, { value: "international", label: "International" }]} /></Field>
        <Field label="Segment"><Select value={segment} onChange={(e) => setSegment(e.target.value)} options={[{ value: "", label: "All segments" }, ...(segments.data ?? []).map((s) => ({ value: s, label: s }))]} /></Field>
        <Field label="Gathered from"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Gathered to"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <div className="sm:col-span-2"><Toggle checked={onlyNew} onChange={setOnlyNew} label="Only stores not contacted yet" sub="Leaves out stores you've already written to" /></div>
      </Card>
      <Card className={cx("p-4 transition-opacity", data.isFetching && data.data && "opacity-70")}>
        {data.isLoading ? <Loading /> : data.error ? <div className="text-sm text-bad">{errorText(data.error)}</div> : (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              {SHEETS.map((s) => (
                <div key={s.key} className="rounded-xl bg-sand/50 p-3">
                  <div className="flex items-center justify-center gap-1 text-xs text-muted"><ChannelIcon channel={s.key === "dm" ? "instagram" : s.key} className="size-3.5" />{s.name}</div>
                  <div className="mt-1 text-2xl font-semibold">{num(data.data?.[s.key]?.length ?? 0)}</div>
                  <button className="mt-1 text-xs text-maroon underline-offset-2 hover:underline disabled:opacity-40" disabled={!data.data?.[s.key]?.length} onClick={() => csv(s.key)}>CSV</button>
                </div>
              ))}
            </div>
            <Button variant="primary" className="mt-4 w-full" onClick={xlsx} disabled={!data.data}><FileSpreadsheet className="size-4" />Download Excel (3 sheets)</Button>
            <p className="mt-2 text-xs leading-relaxed text-muted">Only Completed (legit) stores are exported, each on the sheets for the channels it's ready on. Google Sheets opens the Excel file too (File → Import). Live Google Sheet sync isn't built yet.</p>
          </>
        )}
      </Card>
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
  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Region"><Select value={region} onChange={(e) => { setRegion(e.target.value); setSelected(new Set()); }} options={[{ value: "", label: "India and international" }, { value: "india", label: "India" }, { value: "international", label: "International" }]} /></Field>
          <Field label="Add to campaign (optional)" hint={chosen?.status === "running" ? "Running campaign: they start the sequence within minutes, inside your daily caps." : "Leave empty to only add them as leads."}>
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} options={[{ value: "", label: "No campaign: just add as leads" }, ...(campaigns.data ?? []).map((c) => ({ value: c.id, label: `${c.name} (${c.status})` }))]} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setSelected(new Set(rows.map((r) => r.id)))} disabled={!rows.length}>Select all {rows.length}</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</Button>
          <span className="text-xs text-muted">{selected.size} selected{selected.size ? ` · ${split.india} India / ${split.intl} international` : ""}</span>
          <Button size="sm" variant="primary" className="ml-auto" disabled={!selected.size} loading={push.isPending} onClick={() => push.mutate()}><Send className="size-4" />Push {selected.size || ""}</Button>
        </div>
      </Card>
      {result && (
        <Card className="p-4 text-sm">
          <div className="font-medium">Pushed: {result.created} new leads, {result.linked} matched to existing leads{result.enrolled ? `, ${result.enrolled} enrolled` : ""}</div>
          {result.skipped.length > 0 && <div className="mt-2 space-y-0.5 text-xs text-muted">{result.skipped.slice(0, 20).map((s, i) => <div key={i}>Skipped {s.name}: {s.reason}</div>)}</div>}
          <Button size="sm" className="mt-3" onClick={() => nav(campaignId ? `/campaigns/${campaignId}` : "/leads")}>{campaignId ? "Open campaign" : "Open leads"}</Button>
        </Card>
      )}
      <Card className="overflow-hidden">
        {list.isLoading ? <Loading /> : rows.length === 0 ? (
          <Empty icon={<Check className="size-8" />} title="Nothing waiting" sub="Completed, legit stores that aren't in outreach yet show up here. Suspicious stores need your approval first." />
        ) : <StoreRows rows={rows} onOpen={onOpen} selectable selected={selected} onToggle={toggle} />}
      </Card>
    </div>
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

function StoreDetail({ id }: { id: string }) {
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
  if (store.isLoading) return <Loading />;
  if (!store.data) return <Empty title="Store not found" />;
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
    return (
      <div className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {EDIT_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} className={f.wide ? "sm:col-span-2" : undefined}>
              {f.options ? (
                <Select value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} options={f.options.map((o) => ({ value: o, label: o ? o.replace(/_/g, " ") : "–" }))} />
              ) : f.type === "area" ? (
                <Textarea rows={3} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              ) : (
                <Input type={f.type ?? "text"} value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
              )}
            </Field>
          ))}
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Legit checks</div>
          <div className="space-y-1.5">
            {CHECKS.map((c) => (
              <div key={c.key} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0">{c.label} <span className="text-xs text-muted">({c.points})</span></span>
                <Select className="h-8 w-28 py-0" value={checks[c.key] ?? ""} onChange={(e) => setChecks({ ...checks, [c.key]: e.target.value as "" | "true" | "false" })}
                  options={[{ value: "", label: "Not checked" }, { value: "true", label: "Yes" }, { value: "false", label: "No" }]} />
              </div>
            ))}
          </div>
        </div>
        <p className="text-xs text-muted">An emptied field keeps its old value. Score, status and the ready flags are worked out from these answers.</p>
        <div className="flex gap-2">
          <Button onClick={() => setEditing(false)}>Cancel</Button>
          <Button variant="primary" className="flex-1" loading={save.isPending} onClick={submit}>Save changes</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-tight">{flag(st.country)} {st.name}</h2>
            <div className="text-sm text-muted">{[place(st.city, st.country), st.segment, st.store_type?.replace(/_/g, " ")].filter(Boolean).join(" · ")}</div>
          </div>
          <Button size="sm" onClick={startEdit}><Pencil className="size-4" />Edit</Button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Badge tone={researchTone(st.research_status)}>{RESEARCH_LABEL[st.research_status]}</Badge>
          <Badge tone={legitTone(st.legit_status)}>{st.legit_status === "pending" ? "still checking" : st.legit_status} · score {st.legit_score}</Badge>
          {st.legit_override && <Badge tone="maroon">{st.legit_override} by you</Badge>}
          {st.pushed_to_leads && <Badge tone="ok">in outreach</Badge>}
          {st.do_not_contact && <Badge tone="bad">do not contact</Badge>}
          <Badge>gathered by {st.gathered_by === "agent" ? "Duet" : "you"} · {dateOnly(st.gathered_at)}</Badge>
        </div>
        {st.reject_reason && <div className="mt-2 rounded-xl bg-bad-soft p-2.5 text-sm text-bad">{st.reject_reason}</div>}
      </div>

      <Card className="p-4">
        <div className="mb-2 text-sm font-medium">Legit checks</div>
        <div className="space-y-1.5 text-sm">
          {CHECKS.map((c) => {
            const v = st.legit_checks?.[c.key];
            return (
              <div key={c.key} className="flex items-start gap-2">
                {v === true ? <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-label="Yes" /> : v === false ? <X className="mt-0.5 size-4 shrink-0 text-bad" aria-label="No" /> : <Minus className="mt-0.5 size-4 shrink-0 text-muted" aria-label="Not checked" />}
                <span className="flex-1">{c.label}</span>
                <span className="text-xs text-muted">{c.points}</span>
              </div>
            );
          })}
          <div className="flex items-start gap-2">
            {st.sells_silver === "yes" || st.sells_silver === "likely" ? <Check className="mt-0.5 size-4 shrink-0 text-ok" /> : st.sells_silver === "no" ? <X className="mt-0.5 size-4 shrink-0 text-bad" /> : <Minus className="mt-0.5 size-4 shrink-0 text-muted" />}
            <span className="flex-1">Silver jewellery shown: {st.sells_silver}{st.silver_evidence_url && <> · <ExtLink href={webUrl(st.silver_evidence_url)}>evidence</ExtLink></>}</span>
          </div>
        </div>
      </Card>

      <Card className="divide-y divide-line">
        <ContactRow icon={<ChannelIcon channel="email" />} label="Email" value={st.email} href={st.email ? `mailto:${st.email}` : undefined}
          extra={<>{st.email && <Badge tone={st.email_status === "ok" ? "ok" : st.email_status === "invalid" ? "bad" : st.email_status === "catch_all" ? "warn" : "neutral"}>{st.email_status}</Badge>}{st.email_source_url && <ExtLink href={webUrl(st.email_source_url)}>source</ExtLink>}{st.ready_email && <Badge tone="ok">ready</Badge>}</>} />
        <ContactRow icon={<ChannelIcon channel="whatsapp" />} label="Phone / WhatsApp" value={st.phone_e164} href={waUrl(st.phone_e164)}
          extra={<>{st.phone_e164 && <Badge>{st.phone_type}</Badge>}<Badge>{st.whatsapp_status.replace(/_/g, " ")}</Badge>{st.whatsapp_source_url && <ExtLink href={webUrl(st.whatsapp_source_url)}>source</ExtLink>}{st.ready_whatsapp && <Badge tone="ok">ready</Badge>}</>} />
        <ContactRow icon={<ChannelIcon channel="instagram" />} label="Instagram" value={st.instagram_handle ? `@${st.instagram_handle}` : null} href={igUrl(st.instagram_handle)}
          extra={<>{st.instagram_handle && <Badge>{st.instagram_status.replace(/_/g, " ")}</Badge>}{st.instagram_followers !== null && <span className="text-xs text-muted">{num(st.instagram_followers)} followers</span>}{st.instagram_last_post_date && <span className="text-xs text-muted">last post {dateOnly(st.instagram_last_post_date)}</span>}{st.ready_dm && <Badge tone="ok">ready</Badge>}</>} />
        <ContactRow icon={<ExternalLink className="size-4 text-muted" />} label="Website" value={st.website} href={webUrl(st.website)} extra={st.google_maps_url ? <ExtLink href={webUrl(st.google_maps_url)}>Google Maps</ExtLink> : null} />
        {(st.contact_name || st.address) && <div className="px-4 py-2.5 text-sm">{st.contact_name && <div>Contact: <b>{st.contact_name}</b></div>}{st.address && <div className="text-muted">{st.address}</div>}</div>}
      </Card>

      {(st.fit_notes || st.notes || st.evidence_urls?.length > 0) && (
        <Card className="space-y-2 p-4 text-sm">
          <div className="flex items-center justify-between"><span className="font-medium">Fit</span><span className="text-xs text-muted">fit score {st.fit_score}</span></div>
          {st.fit_notes && <p className="whitespace-pre-wrap text-ink/80">{st.fit_notes}</p>}
          {st.notes && <p className="whitespace-pre-wrap text-ink/70">{st.notes}</p>}
          {st.evidence_urls?.length > 0 && <div className="flex flex-wrap gap-x-3 gap-y-1">{st.evidence_urls.map((u, i) => <ExtLink key={i} href={webUrl(u)}>{(() => { try { return new URL(webUrl(u)!).hostname; } catch { return "link"; } })()}</ExtLink>)}</div>}
        </Card>
      )}

      <div className="flex flex-wrap gap-2">
        {(st.legit_status === "suspicious" || st.legit_status === "pending") && !st.legit_override && (
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate({ legit_override: "approved" })}><ShieldCheck className="size-4" />Approve as legit</Button>
        )}
        {st.legit_status !== "rejected" && !st.pushed_to_leads && <Button onClick={() => setRejectAsk(true)}><ShieldX className="size-4" />Reject</Button>}
        {st.legit_override && <Button variant="ghost" loading={save.isPending} onClick={() => save.mutate({ legit_override: null })}>Undo my decision</Button>}
        {st.lead_id && <Button onClick={() => nav(`/leads?lead=${st.lead_id}`)}>Open lead</Button>}
        {st.do_not_contact
          ? <Button variant="ghost" onClick={() => save.mutate({ do_not_contact: false })}>Allow contact again</Button>
          : <Button variant="ghost" className="text-bad" onClick={() => setDncAsk(true)}>Do not contact</Button>}
      </div>
      {st.updated_at ? <div className="text-xs text-muted">Last change: {dateTime(String(st.updated_at))}</div> : null}

      <Confirm open={dncAsk} onClose={() => setDncAsk(false)} danger title="Never contact this store?" confirmLabel="Do not contact" loading={save.isPending}
        onConfirm={() => save.mutate({ do_not_contact: true })} body={<><b>{st.name}</b> won't be exported, pushed or messaged on any channel.</>} />
      <Modal open={rejectAsk} onClose={() => setRejectAsk(false)} title={`Reject ${st.name}?`}
        footer={<><Button onClick={() => setRejectAsk(false)}>Cancel</Button><Button variant="danger" loading={save.isPending} onClick={() => save.mutate({ legit_override: "rejected", ...(reason.trim() ? { reject_reason: reason.trim() } : {}) })}>Reject</Button></>}>
        <Field label="Reason (optional)"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Only sells gold" /></Field>
      </Modal>
    </div>
  );
}

function ExtLink({ href, children }: { href: string | undefined; children: React.ReactNode }) {
  if (!href) return null;
  return <a className="inline-flex items-center gap-0.5 text-xs text-maroon hover:underline" href={href} target="_blank" rel="noopener noreferrer">{children}<ExternalLink className="size-3" /></a>;
}

function ContactRow({ icon, label, value, href, extra }: { icon: React.ReactNode; label: string; value: string | null; href?: string; extra?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-4 py-2.5">
      <div className="mt-0.5">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted">{label}</div>
        {value ? (href ? <a className="block truncate text-sm text-maroon" href={href} target="_blank" rel="noopener noreferrer">{value}</a> : <div className="truncate text-sm">{value}</div>) : <div className="text-sm text-muted">Not found</div>}
        {extra && <div className="mt-1 flex flex-wrap items-center gap-1.5">{extra}</div>}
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
      footer={result ? <Button variant="primary" onClick={close}>Done</Button> : <><Button onClick={close}>Cancel</Button><Button variant="primary" disabled={!rows.length} loading={busy} onClick={run}><Download className="size-4 rotate-180" />Import {rows.length || ""}</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-ink/80">Use a header row. Recognised columns: <span className="text-muted">name, segment, region, country, state, city, address, website, google_maps_url, instagram_handle, instagram_followers, contact_name, email, phone, whatsapp_status, sells_silver, fit_notes, notes</span>. Duplicates (same website, Instagram, email, phone or name + city) are merged, never doubled.</p>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        <Button onClick={() => fileRef.current?.click()}><Upload className="size-4" />Choose CSV file</Button>
        {rows.length > 0 && !result && <div className="rounded-xl bg-sand/50 p-3 text-xs">{num(rows.length)} rows · columns: {cols.join(", ")}{!cols.includes("name") && !cols.includes("store_name") && <div className="mt-1 text-bad">No "name" column found: every row needs the store name.</div>}</div>}
        {result && <div className="rounded-xl bg-ok-soft p-3 text-ok">{result.created} new · {result.merged} merged into existing stores · {result.unchanged} unchanged{result.errors ? ` · ${result.errors} rows skipped (missing name or bad data)` : ""}</div>}
      </div>
    </Modal>
  );
}
