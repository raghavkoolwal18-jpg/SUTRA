import { type ReactNode, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Papa from "papaparse";
import { Ban, ChevronLeft, ChevronRight, Globe, Megaphone, MessagesSquare, Plus, Search, SearchX, SlidersHorizontal, Upload, Users, X } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Lead, Message } from "../lib/types";
import { addDays, ago, CHANNEL_LABEL, dateOnly, dateTime, errorText, flag, igUrl, istToday, num, place, STAGE_LABEL, waUrl, webUrl } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, ChannelIcon, Chips, Confirm, Empty, Field, IconButton, Input, Modal, Notice, RowChevron, Select, Sheet, Skeleton, SkeletonList, StoreAvatar, Textarea, cx, useToast } from "../components/ui";

const PAGE = 50;

// ---------------------------------------------------------------------------
// Small parts shared by Leads and Stores
// ---------------------------------------------------------------------------

/** "silver_boutique" reads as "Silver boutique". */
export function nice(v: string | null | undefined): string {
  const t = (v ?? "").replace(/_/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

type Tone = "neutral" | "ok" | "warn" | "bad";
export const EMAIL_STATUS: Record<string, { label: string; tone: Tone }> = {
  ok: { label: "Verified", tone: "ok" },
  unverified: { label: "Not checked yet", tone: "neutral" },
  catch_all: { label: "Catch-all: may not arrive", tone: "warn" },
  invalid: { label: "Address does not work", tone: "bad" },
  unsubscribed: { label: "Unsubscribed", tone: "bad" },
  unknown: { label: "Could not be checked", tone: "warn" },
};

const SOURCE_LABEL: Record<string, string> = {
  csv: "CSV import", inbound_whatsapp: "They wrote on WhatsApp", inbound_instagram: "They wrote on Instagram", inbound_email: "They wrote by email",
};

export interface Filter { key: string; label: string; value: string; set: (v: string) => void; options: { value: string; label: string }[] }

/** Search and filters: selects in one line on a computer, a Filters dialog on a phone. The first option of a filter means "all". */
export function FilterBar({ term, onTerm, placeholder, filters, count, chips }: {
  term: string; onTerm: (v: string) => void; placeholder: string; filters: Filter[]; count: number | undefined; chips?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const on = filters.filter((f) => f.value);
  const clear = () => filters.forEach((f) => f.set(""));
  return (
    <div className="space-y-3">
      <div className="flex gap-2 lg:flex-wrap">
        <div className={cx("relative min-w-0 flex-1", filters.length > 2 ? "lg:basis-full" : "lg:min-w-72")}>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input type="text" enterKeyHint="search" aria-label={placeholder} className="pl-10 pr-10" placeholder={placeholder} value={term} onChange={(e) => onTerm(e.target.value)} />
          {term && <IconButton label="Clear the search" className="absolute right-0.5 top-1/2 -translate-y-1/2 lg:size-9" onClick={() => onTerm("")}><X className="size-4" /></IconButton>}
        </div>
        <Button className="px-3.5 lg:hidden" aria-label={on.length ? `Filters, ${on.length} on` : "Filters"} aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <SlidersHorizontal className="size-[18px]" />{on.length > 0 && <span className="flex size-5 items-center justify-center rounded-full bg-maroon text-[11px] text-white">{on.length}</span>}
        </Button>
        {filters.map((f) => (
          <div key={f.key} className="hidden lg:block">
            <Select aria-label={f.label} value={f.value} onChange={(e) => f.set(e.target.value)} options={f.options} className={cx("w-auto", f.value && "border-maroon/50 bg-maroon-soft font-medium text-maroon")} />
          </div>
        ))}
        {on.length > 0 && <Button variant="ghost" className="max-lg:hidden" onClick={clear}><X className="size-4" />Clear filters</Button>}
      </div>
      {chips}
      {on.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 lg:hidden">
          {on.map((f) => {
            const label = f.options.find((o) => o.value === f.value)?.label;
            return (
              <button key={f.key} type="button" onClick={() => f.set("")} aria-label={`Remove the filter ${label}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-maroon-soft pl-3.5 pr-2.5 text-[13px] font-medium text-maroon">{label}<X className="size-4" /></button>
            );
          })}
          {on.length > 1 && <Button variant="ghost" size="sm" className="h-10" onClick={clear}>Clear all</Button>}
        </div>
      )}
      <><Modal open={open} onClose={() => setOpen(false)} title="Filters"
        footer={<><Button disabled={!on.length} onClick={clear}>Clear all</Button><Button variant="primary" className="flex-1" onClick={() => setOpen(false)}>{count === undefined ? "Show stores" : count === 0 ? "No stores match" : `Show ${num(count)} ${count === 1 ? "store" : "stores"}`}</Button></>}>
        <div className="space-y-5 pt-1">
          {filters.map((f) => (
            <Field key={f.key} label={f.label} group>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {f.options.map((o) => (
                  <button key={o.value} type="button" aria-pressed={f.value === o.value} onClick={() => f.set(o.value)}
                    className={cx("h-10 rounded-full border px-4 text-sm font-medium transition", f.value === o.value ? "border-transparent bg-ink text-ivory" : "border-line bg-paper text-ink/80")}>{o.label}</button>
                ))}
              </div>
            </Field>
          ))}
        </div>
      </Modal></>
    </div>
  );
}

export function Pager({ page, count, size, onPage }: { page: number; count: number; size: number; onPage: (p: number) => void }) {
  if (count <= size) return null;
  const go = (p: number) => { onPage(p); window.scrollTo(0, 0); };
  return (
    <nav aria-label="Pages of the list" className="flex items-center justify-between gap-3 text-sm">
      <Button disabled={page === 0} onClick={() => go(page - 1)}><ChevronLeft className="size-4" />Previous</Button>
      <span className="text-center tabular-nums text-muted">{num(page * size + 1)} to {num(Math.min((page + 1) * size, count))} of {num(count)}</span>
      <Button disabled={(page + 1) * size >= count} onClick={() => go(page + 1)}>Next<ChevronRight className="size-4" /></Button>
    </nav>
  );
}

export function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Notice tone="bad" title="This did not load" action={<Button size="sm" onClick={retry}>Try again</Button>}>{errorText(error)}</Notice>;
}

/** The top of a detail sheet: who this is, and one-tap links to reach them. */
export function SheetHero({ name, country, lines, badges, links, right }: {
  name: string; country: string | null; lines: string; badges: ReactNode; right?: ReactNode;
  links: { icon: ReactNode; label: string; href: string | undefined }[];
}) {
  const shown = links.filter((l) => l.href);
  return (
    <div className="border-b border-line bg-paper px-4 pb-4 pt-5 sm:px-6">
      <div className="flex items-start gap-4">
        <StoreAvatar name={name} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-xl font-semibold leading-tight tracking-tight">{name} <span className="whitespace-nowrap text-base">{flag(country)}</span></h2>
          {lines && <div className="mt-1 text-sm text-muted">{lines}</div>}
          <div className="mt-2.5 flex flex-wrap gap-1.5">{badges}</div>
        </div>
        {right}
      </div>
      {shown.length > 0 && (
        <div className="mt-4 grid auto-cols-fr grid-flow-col gap-2 sm:flex">
          {shown.map((l) => (
            <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer"
              className={cx("flex items-center justify-center rounded-xl border border-line font-medium transition hover:border-muted/50 hover:bg-sand/50 sm:h-10 sm:flex-row sm:gap-2 sm:px-4 sm:text-[13px]", shown.length > 2 ? "h-16 flex-col gap-1.5 text-xs" : "h-11 gap-2 text-sm")}>{l.icon}{l.label}</a>
          ))}
        </div>
      )}
    </div>
  );
}

/** One quiet heading and its content inside a sheet card. */
export function Block({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cx("p-4 sm:p-5", className)}>
      <div className="mb-3 flex min-h-6 items-center justify-between gap-3"><h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>{right}</div>
      {children}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

function StageBadge({ stage }: { stage: string }) {
  const tone = stage === "interested" || stage.includes("order") ? "ok" : stage === "not_interested" ? "bad" : stage === "replied" || stage === "line_sheet_sent" ? "maroon" : "neutral";
  return <Badge tone={tone}>{STAGE_LABEL[stage] ?? nice(stage)}</Badge>;
}

function Reach({ l }: { l: Lead }) {
  const bad = l.email_status === "invalid" || l.email_status === "unsubscribed";
  const words = [l.email && `Email (${(EMAIL_STATUS[l.email_status]?.label ?? l.email_status).toLowerCase()})`, l.phone_e164 && "WhatsApp or phone", l.instagram_handle && "Instagram"].filter(Boolean).join(", ");
  if (!words) return <span className="text-xs text-muted">No contact yet</span>;
  return (
    <span className="inline-flex items-center gap-1.5" title={words}>
      <span className="sr-only">{words}</span>
      {l.email && <span aria-hidden="true" className="relative inline-flex"><ChannelIcon channel="email" className={l.email_status === "ok" ? "" : "opacity-50"} />{bad && <X className="absolute -bottom-1 -right-1 size-2.5 rounded-full bg-paper text-bad" strokeWidth={4} />}</span>}
      {l.phone_e164 && <ChannelIcon channel="whatsapp" />}
      {l.instagram_handle && <ChannelIcon channel="instagram" />}
    </span>
  );
}

const agoText = (iso: string) => { if (new Date(iso).getTime() > Date.now()) return "just now"; const t = ago(iso); return t === "now" ? "just now" : /^\d+[mhd]$/.test(t) ? `${t} ago` : t; };
const touchText = (l: Lead) => (l.last_reply_at && (!l.last_touch_at || l.last_reply_at > l.last_touch_at) ? `They replied ${agoText(l.last_reply_at)}` : l.last_touch_at ? `We wrote ${agoText(l.last_touch_at)}` : "Not contacted yet");

export default function Leads() {
  const nav = useNavigate();
  const [term, setTerm] = useState("");
  const [stage, setStage] = useState("");
  const [region, setRegion] = useState("");
  const [emailStatus, setEmailStatus] = useState("");
  const [page, setPage] = useState(0);
  const [params, setParams] = useSearchParams();
  const openId = params.get("lead");
  const setOpenId = (v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set("lead", v);
    else next.delete("lead");
    setParams(next, { replace: !v });
  };
  const [importing, setImporting] = useState(false);

  const leads = useQuery({
    queryKey: ["leads", term, stage, region, emailStatus, page],
    queryFn: async () => {
      let qy = supabase.from("leads").select("*", { count: "exact" }).order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
      if (term) {
        const t = term.replace(/[%,()]/g, " ").trim();
        qy = qy.or(`store_name.ilike.%${t}%,email.ilike.%${t}%,city.ilike.%${t}%,instagram_handle.ilike.%${t}%,contact_name.ilike.%${t}%`);
      }
      if (stage) qy = qy.eq("stage", stage);
      if (region) qy = qy.eq("region", region);
      if (emailStatus) qy = qy.eq("email_status", emailStatus);
      const { data, error, count } = await qy;
      if (error) throw new Error(error.message);
      return { rows: data as Lead[], count: count ?? 0 };
    },
    placeholderData: (prev) => prev,
  });

  const filtered = !!(term || stage || region || emailStatus);
  const first = (set: (v: string) => void) => (v: string) => { set(v); setPage(0); };
  const clearAll = () => { setTerm(""); setStage(""); setRegion(""); setEmailStatus(""); setPage(0); };
  const rows = leads.data?.rows ?? [];

  return (
    <>
      <PageHeader title="Leads" sub={leads.data ? `${num(leads.data.count)} ${leads.data.count === 1 ? "store" : "stores"}${filtered ? (leads.data.count === 1 ? " matches" : " match") : ""}` : "Every store we contact"}
        right={<>
          <Button size="sm" variant="ghost" onClick={() => nav("/campaigns")} className="lg:hidden"><Megaphone className="size-4" />Campaigns</Button>
          <Button size="sm" onClick={() => setImporting(true)}><Upload className="size-4" />Import<span className="hidden lg:inline">CSV</span></Button>
        </>} />
      <Page className="space-y-4">
        <FilterBar term={term} onTerm={first(setTerm)} placeholder="Search store, email, city, Instagram" count={leads.data?.count}
          chips={<Chips value={stage} onChange={first(setStage)} className="max-lg:[&>button]:h-10" options={[{ value: "", label: "All stages" }, ...Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))]} />}
          filters={[
            { key: "region", label: "Region", value: region, set: first(setRegion), options: [{ value: "", label: "All regions" }, { value: "india", label: "India" }, { value: "international", label: "International" }] },
            { key: "email", label: "Email address", value: emailStatus, set: first(setEmailStatus), options: [{ value: "", label: "Any email" }, { value: "ok", label: "Verified" }, { value: "unverified", label: "Not checked yet" }, { value: "catch_all", label: "Catch-all" }, { value: "invalid", label: "Invalid" }, { value: "unsubscribed", label: "Unsubscribed" }] },
          ]} />
        {leads.error ? <LoadError error={leads.error} retry={() => leads.refetch()} /> : leads.isLoading ? <Card><SkeletonList rows={8} /></Card> : rows.length === 0 ? (
          <Card>{filtered
            ? <Empty icon={<SearchX className="size-6" />} title="No store matches" sub="Try another word, or remove the filters." action={<Button onClick={clearAll}>Clear search and filters</Button>} />
            : <Empty icon={<Users className="size-6" />} title="No leads yet" sub="Import a CSV, add researched stores from Stores, or let Duet add them." action={<Button variant="primary" onClick={() => setImporting(true)}><Upload className="size-4" />Import CSV</Button>} />}
          </Card>
        ) : (
          <Card className={cx("transition-opacity", leads.isPlaceholderData && "opacity-60")}>
            <div className="divide-y divide-line lg:hidden">
              {rows.map((l) => (
                <button key={l.id} type="button" onClick={() => setOpenId(l.id)} className="flex w-full items-start gap-3 px-4 py-3.5 text-left transition first:rounded-t-2xl last:rounded-b-2xl active:bg-sand/60">
                  <StoreAvatar name={l.store_name} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium leading-snug">{l.store_name}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">{flag(l.country)} {[place(l.city, l.country), l.contact_name].filter(Boolean).join(" · ") || "No place yet"}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">{touchText(l)}</span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-2">
                    {l.do_not_contact ? <Badge tone="bad"><Ban className="size-3" />Do not contact</Badge> : <StageBadge stage={l.stage} />}
                    <Reach l={l} />
                  </span>
                </button>
              ))}
            </div>
            <table className="hidden w-full table-fixed text-sm lg:table">
              <thead>
                <tr className="text-left text-[13px] text-muted">
                  {[["Store", "w-[34%] pl-5 rounded-tl-2xl"], ["Contact", "w-[16%]"], ["Last touch", "w-[17%]"], ["Stage", "w-[16%]"], ["Reach by", "w-[13%]"], ["", "w-[4%] rounded-tr-2xl"]].map(([t, c]) => (
                    <th key={t} scope="col" className={cx("sticky top-0 z-10 border-b border-line bg-paper px-3 py-3 font-medium", c)}>{t || <span className="sr-only">Open</span>}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((l) => (
                  <tr key={l.id} onClick={() => setOpenId(l.id)} className="cursor-pointer transition-colors hover:bg-sand/40">
                    <td className="py-2.5 pl-5 pr-3">
                      <div className="flex items-center gap-3">
                        <StoreAvatar name={l.store_name} />
                        <div className="min-w-0">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(l.id); }} className="block max-w-full truncate rounded text-left font-medium" title={l.store_name}>{l.store_name}</button>
                          <div className="truncate text-[13px] text-muted">{flag(l.country)} {place(l.city, l.country) || "No place yet"}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3"><div className="truncate" title={l.contact_name ?? undefined}>{l.contact_name || <span className="text-muted">No name</span>}</div></td>
                    <td className={cx("px-3", !l.last_touch_at && !l.last_reply_at && "text-muted")}>{touchText(l)}</td>
                    <td className="px-3">{l.do_not_contact ? <Badge tone="bad"><Ban className="size-3" />Do not contact</Badge> : <StageBadge stage={l.stage} />}</td>
                    <td className="px-3"><Reach l={l} /></td>
                    <td className="pr-4"><RowChevron /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        {leads.data && <Pager page={page} count={leads.data.count} size={PAGE} onPage={setPage} />}
      </Page>
      <>
      <Sheet open={!!openId} onClose={() => setOpenId(null)} title="Lead" wide>{openId && <LeadDetail key={openId} id={openId} />}</Sheet>
      <ImportLeads open={importing} onClose={() => setImporting(false)} />
      </>
    </>
  );
}

// ---------------------------------------------------------------------------
// One lead
// ---------------------------------------------------------------------------

const DEAL_LABEL: Record<string, string> = { quote: "Quote", trial_order: "Trial order", ordered: "Order", reordered: "Repeat order", lost: "Lost" };

function LeadDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const lead = useQuery({ queryKey: ["lead", id], queryFn: () => q<Lead>(supabase.from("leads").select("*").eq("id", id).single()) });
  const timeline = useQuery({ queryKey: ["timeline", id], queryFn: () => q<Message[]>(supabase.from("messages").select("*").eq("lead_id", id).order("created_at", { ascending: false }).limit(100)) });
  const deals = useQuery({ queryKey: ["deals", id], queryFn: () => q<{ id: string; stage: string; pieces: number | null; value: number | null; currency: string; notes: string | null; created_at: string }[]>(supabase.from("deals").select("*").eq("lead_id", id).order("created_at", { ascending: false })) });
  const threads = useQuery({ queryKey: ["lead-threads", id], queryFn: () => q<{ id: string; channel: string }[]>(supabase.from("threads").select("id, channel").eq("lead_id", id)) });
  const [notes, setNotes] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [dncAsk, setDncAsk] = useState(false);
  const [undncAsk, setUndncAsk] = useState(false);
  const [deal, setDeal] = useState({ stage: "trial_order", pieces: "", value: "", currency: "INR" });
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api("update_lead", { lead_id: id, patch }),
    onSuccess: () => { toast.ok("Saved"); qc.invalidateQueries({ queryKey: ["lead", id] }); qc.invalidateQueries({ queryKey: ["leads"] }); setDncAsk(false); setUndncAsk(false); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const addDeal = useMutation({
    mutationFn: async () => {
      await q(supabase.from("deals").insert({ lead_id: id, stage: deal.stage, pieces: deal.pieces ? Number(deal.pieces) : null, value: deal.value ? Number(deal.value) : null, currency: deal.currency }));
      const stage = deal.stage === "quote" ? null : deal.stage === "lost" ? "not_interested" : deal.stage;
      if (stage) await api("update_lead", { lead_id: id, patch: { stage } });
    },
    onSuccess: () => { toast.ok("Deal added"); qc.invalidateQueries({ queryKey: ["deals", id] }); qc.invalidateQueries({ queryKey: ["lead", id] }); setDeal({ ...deal, pieces: "", value: "" }); setAdding(false); },
    onError: (e) => toast.bad(errorText(e)),
  });
  if (lead.error) return <div className="p-4"><LoadError error={lead.error} retry={() => lead.refetch()} /></div>;
  if (lead.isLoading || !lead.data) return <DetailSkeleton />;
  const l = lead.data;
  const theyWroteLast = !!l.last_reply_at && (!l.last_touch_at || l.last_reply_at > l.last_touch_at);
  const setFollowUp = (day: string) => save.mutate({ next_action_at: day ? new Date(day).toISOString() : null });
  const followDay = l.next_action_at ? l.next_action_at.slice(0, 10) : "";
  const today = istToday();
  return (
    <div>
      <SheetHero name={l.store_name} country={l.country} lines={[l.contact_name, place(l.city, l.country), nice(l.segment)].filter(Boolean).join(" · ")}
        badges={<>
          <StageBadge stage={l.stage} />
          <Badge>{l.region === "india" ? "India" : "International"}</Badge>
          {l.fit_score !== null && <Badge>Fit {l.fit_score} of 5</Badge>}
        </>}
        links={[
          ...(l.do_not_contact ? [] : [
            { icon: <ChannelIcon channel="whatsapp" />, label: "WhatsApp", href: waUrl(l.phone_e164) },
            { icon: <ChannelIcon channel="email" />, label: "Email", href: l.email ? `mailto:${l.email}` : undefined },
            { icon: <ChannelIcon channel="instagram" />, label: "Instagram", href: igUrl(l.instagram_handle) },
          ]),
          { icon: <Globe className="size-4 text-muted" />, label: "Website", href: webUrl(l.website) },
        ]} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 space-y-4">
          {l.do_not_contact && (
            <Notice tone="bad" title="Do not contact" action={<Button size="sm" onClick={() => setUndncAsk(true)}>Allow again</Button>}>Nothing is sent to this store on any channel.</Notice>
          )}
          <Block title="Next step">
            <p className="text-sm">
              {theyWroteLast ? <><b className="font-semibold">They wrote last</b>, {agoText(l.last_reply_at!)}.</> : l.last_touch_at ? <><b className="font-semibold">We wrote last</b>, {agoText(l.last_touch_at)}. {l.last_reply_at ? `Their last reply was ${agoText(l.last_reply_at)}.` : "No reply so far."}</> : "Not contacted yet."}
            </p>
            {(threads.data?.length ?? 0) > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {threads.data!.map((t, i) => <Button key={t.id} variant={i === 0 && theyWroteLast ? "primary" : "secondary"} className="max-sm:flex-1" onClick={() => nav(`/inbox?thread=${t.id}`)}><MessagesSquare className="size-4" />Open {t.channel === "email" ? "email" : CHANNEL_LABEL[t.channel]} chat</Button>)}
              </div>
            )}
            <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <Field label="Stage">
                <Select value={l.stage} disabled={save.isPending} onChange={(e) => save.mutate({ stage: e.target.value })} options={Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))} />
              </Field>
              <Field label="Follow up on" hint="Leaves them out of new campaigns until then." group>
                <Input type="date" aria-label="Follow up on" value={followDay} onChange={(e) => setFollowUp(e.target.value)} />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[["3 days", 3], ["1 week", 7], ["1 month", 30]].map(([t, n]) => (
                    <button key={t} type="button" aria-label={`Follow up in ${t}`} disabled={save.isPending} onClick={() => setFollowUp(addDays(today, n as number))} className="h-10 rounded-full border border-line px-3 text-xs font-medium text-ink/80 transition hover:border-muted/60 disabled:opacity-50 lg:h-7 lg:px-2.5">{t}</button>
                  ))}
                  {followDay && <button type="button" disabled={save.isPending} onClick={() => setFollowUp("")} className="h-10 rounded-full px-3 text-xs font-medium text-maroon lg:h-7">Remove date</button>}
                </div>
              </Field>
            </div>
          </Block>
          <Block title="Messages" right={timeline.data && timeline.data.length > 0 ? <span className="text-[13px] tabular-nums text-muted">{timeline.data.length === 100 ? "Last 100" : timeline.data.length}</span> : undefined}>
            {timeline.error ? <LoadError error={timeline.error} retry={() => timeline.refetch()} />
              : timeline.isLoading ? <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
              : !timeline.data?.length ? <p className="text-sm text-muted">No messages yet. Everything sent and received will show here.</p>
              : <ol>{[...timeline.data].sort((a, b) => shownAt(b).localeCompare(shownAt(a))).map((m, i) => <TimelineItem key={m.id} m={m} last={i === timeline.data!.length - 1} />)}</ol>}
          </Block>
        </div>
        <div className="min-w-0 space-y-4">
          <Block title="Notes">
            <Textarea aria-label="Notes" placeholder="What should we remember about this store?" value={notes ?? l.notes ?? ""} onChange={(e) => setNotes(e.target.value)} rows={4}
              onKeyDown={(e) => { if (e.key === "Escape") e.currentTarget.blur(); }}
              onBlur={() => notes !== null && notes !== (l.notes ?? "") && save.mutate({ notes })} />
            <p className="mt-1.5 text-xs text-muted">{save.isPending ? "Saving" : notes !== null && notes !== (l.notes ?? "") ? "Not saved yet. Saves when you leave this box." : "Saves when you leave this box."}</p>
          </Block>
          <Block title="Details">
            <dl className="space-y-3.5 text-sm">
              <Info label="Email" value={l.email} href={l.email ? `mailto:${l.email}` : undefined} note={l.email && <Badge tone={EMAIL_STATUS[l.email_status]?.tone}>{EMAIL_STATUS[l.email_status]?.label ?? nice(l.email_status)}</Badge>} />
              <Info label="Phone or WhatsApp" value={l.phone_e164} href={waUrl(l.phone_e164)} />
              <Info label="Instagram" value={l.instagram_handle ? `@${l.instagram_handle}` : null} href={igUrl(l.instagram_handle)} />
              <Info label="Website" value={l.website?.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")} href={webUrl(l.website)} />
              <Info label="Last message from us" value={l.last_touch_at ? dateTime(l.last_touch_at) : "Not contacted yet"} />
              <Info label="Last reply" value={l.last_reply_at ? dateTime(l.last_reply_at) : "No reply yet"} />
              {l.custom_line && <Info label="Personal opening line" value={l.custom_line} />}
              {l.fit_reason && <Info label="Why they fit" value={l.fit_reason} />}
              {l.source && <Info label="Where we found them" value={SOURCE_LABEL[l.source] ?? nice(l.source)} />}
              <Info label="Added" value={dateOnly(l.created_at)} />
            </dl>
          </Block>
          <Block title="Orders" right={!adding && <Button size="sm" onClick={() => setAdding(true)}><Plus className="size-4" />Add</Button>}>
            {(deals.data ?? []).length > 0 && (
              <div className="-my-1 divide-y divide-line">
                {deals.data!.map((d) => (
                  <div key={d.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                    <span>{DEAL_LABEL[d.stage] ?? nice(d.stage)}{d.pieces ? <span className="text-muted">, {num(d.pieces)} pieces</span> : ""}<span className="block text-xs text-muted">{dateOnly(d.created_at)}</span></span>
                    {d.value ? <span className="whitespace-nowrap font-medium tabular-nums">{d.currency} {num(d.value)}</span> : null}
                  </div>
                ))}
              </div>
            )}
            {deals.data?.length === 0 && !adding && <p className="text-sm text-muted">No orders or quotes yet.</p>}
            {adding && (
              <div className={cx("space-y-3", (deals.data ?? []).length > 0 && "mt-3 border-t border-line pt-3")}>
                <Field label="What is it" hint={deal.stage === "quote" ? undefined : `Also moves this lead to "${deal.stage === "lost" ? STAGE_LABEL.not_interested : STAGE_LABEL[deal.stage]}".`}>
                  <Select value={deal.stage} onChange={(e) => setDeal({ ...deal, stage: e.target.value })} options={Object.entries(DEAL_LABEL).map(([value, label]) => ({ value, label }))} />
                </Field>
                <Field label="Pieces"><Input inputMode="numeric" value={deal.pieces} onChange={(e) => setDeal({ ...deal, pieces: e.target.value })} /></Field>
                <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
                  <Field label="Value"><Input inputMode="decimal" value={deal.value} onChange={(e) => setDeal({ ...deal, value: e.target.value })} /></Field>
                  <Field label="Currency"><Select value={deal.currency} onChange={(e) => setDeal({ ...deal, currency: e.target.value })} options={["INR", "USD", "AED", "GBP", "EUR", "AUD", "SGD", "CAD"].map((c) => ({ value: c, label: c }))} /></Field>
                </div>
                <div className="flex gap-2"><Button onClick={() => setAdding(false)}>Cancel</Button><Button variant="primary" className="flex-1" onClick={() => addDeal.mutate()} loading={addDeal.isPending}>Save</Button></div>
              </div>
            )}
          </Block>
          {!l.do_not_contact && <Button variant="ghost" className="w-full !text-bad" onClick={() => setDncAsk(true)}><Ban className="size-4" />Do not contact</Button>}
        </div>
      </div>
      <Confirm open={dncAsk} onClose={() => setDncAsk(false)} danger title="Stop all contact?" confirmLabel="Do not contact" loading={save.isPending}
        onConfirm={() => save.mutate({ do_not_contact: true })} body={<>Nothing will be sent to <b>{l.store_name}</b> on any channel, and their sequences stop.</>} />
      <Confirm open={undncAsk} onClose={() => setUndncAsk(false)} title="Allow contact again?" confirmLabel="Allow contact" loading={save.isPending}
        onConfirm={() => save.mutate({ do_not_contact: false })} body={<>Only do this if <b>{l.store_name}</b> was marked by mistake or asked to hear from you again. If they unsubscribed, their email, phone or handle also stays on the do-not-contact list (Settings) until you remove it there.</>} />
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div role="status" aria-label="Loading">
      <div className="flex items-center gap-4 border-b border-line bg-paper p-5"><Skeleton className="size-14 rounded-full" /><div className="flex-1 space-y-2.5"><Skeleton className="h-5 w-1/2" /><Skeleton className="h-3.5 w-2/3" /></div></div>
      <div className="space-y-4 p-4 sm:p-6"><Skeleton className="h-40 rounded-2xl" /><Skeleton className="h-56 rounded-2xl" /></div>
    </div>
  );
}

const STATUS: Record<string, { label: string; tone?: "ok" | "warn" | "bad" }> = {
  queued: { label: "Scheduled" }, sending: { label: "Sending now" }, sent: { label: "Sent" }, delivered: { label: "Delivered" }, read: { label: "Read", tone: "ok" },
  failed: { label: "Did not send", tone: "bad" }, bounced: { label: "Bounced", tone: "bad" }, cancelled: { label: "Cancelled, not sent" },
};

const shownAt = (m: Message) => m.received_at ?? m.sent_at ?? m.scheduled_for;

function TimelineItem({ m, last }: { m: Message; last: boolean }) {
  const [open, setOpen] = useState(false);
  const theirs = m.direction === "in";
  const st = theirs ? undefined : STATUS[m.status] ?? { label: nice(m.status) };
  const waiting = m.status === "queued";
  const text = (m.body ?? "").trim();
  const long = text.length > 220 || text.split("\n").length > 4;
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-4 top-9 w-px bg-line" />}
      <span className={cx("flex size-8 shrink-0 items-center justify-center rounded-full", theirs ? "bg-maroon-soft" : "bg-sand")}><ChannelIcon channel={m.channel} /></span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="font-semibold">{theirs ? "They wrote" : waiting ? "SUTRA will send" : "SUTRA"}<span className="font-normal text-muted"> {theirs ? "on" : "·"} {theirs && m.channel === "email" ? "email" : CHANNEL_LABEL[m.channel]}</span></span>
          <time className="text-xs tabular-nums text-muted">{dateTime(shownAt(m))}</time>
        </div>
        {st && <div className="mt-0.5 text-xs text-muted"><span className={cx(st.tone === "bad" ? "font-medium text-bad" : st.tone === "ok" ? "text-ok" : st.tone === "warn" && "text-warn")}>{st.label}</span>{m.step_no ? ` · Message ${m.step_no} of the campaign` : ""}</div>}
        {st?.tone === "bad" && m.error && <div className="mt-1 break-words text-xs text-bad">{m.error}</div>}
        <div className={cx("mt-2 rounded-xl px-3.5 py-2.5 text-sm leading-relaxed", theirs ? "bg-maroon-soft/70" : "bg-sand/50")}>
          {m.subject && <div className="mb-1 break-words font-medium">{m.subject}</div>}
          <div className={cx("whitespace-pre-wrap break-words text-ink/85", !open && long && "line-clamp-4")}>{text || <span className="text-muted">No text</span>}</div>
          {long && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-mb-1.5 mt-0.5 h-9 text-[13px] font-medium text-maroon">{open ? "Show less" : "Show all"}</button>}
        </div>
      </div>
    </li>
  );
}

function Info({ label, value, href, note }: { label: string; value: string | null | undefined; href?: string; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{value ? (href ? <a className="font-medium text-maroon hover:underline" href={href} target="_blank" rel="noopener noreferrer">{value}</a> : value) : <span className="text-muted">Not known</span>}
        {note && <div className="mt-1">{note}</div>}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CSV import
// ---------------------------------------------------------------------------

const FIELDS: { key: string; label: string; guess: RegExp; required?: boolean }[] = [
  { key: "store_name", label: "Store name", guess: /^(store|shop|business|company|name|store.?name|business.?name)$/i, required: true },
  { key: "contact_name", label: "Contact person", guess: /contact|owner|person|full.?name/i },
  { key: "email", label: "Email", guess: /e-?mail/i },
  { key: "phone", label: "Phone / WhatsApp", guess: /phone|mobile|whats|contact.?no|number/i },
  { key: "instagram_handle", label: "Instagram", guess: /insta|ig|handle/i },
  { key: "website", label: "Website", guess: /web|site|url|domain/i },
  { key: "city", label: "City", guess: /city|town/i },
  { key: "country", label: "Country", guess: /country/i },
  { key: "segment", label: "Segment", guess: /segment|category|type/i },
  { key: "fit_score", label: "Fit score (0–5)", guess: /fit|score|rating/i },
  { key: "custom_line", label: "Personal first line", guess: /custom|personal|opener|line|hook/i },
  { key: "published_whatsapp", label: "WhatsApp published (yes/no)", guess: /published|wa.?ok|whatsapp.?listed/i },
  { key: "notes", label: "Notes", guess: /note|comment/i },
  { key: "tags", label: "Tags (comma separated)", guess: /tag/i },
];

function ImportLeads({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [map, setMap] = useState<Record<string, string>>({});
  const [source, setSource] = useState("csv");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [result, setResult] = useState<{ created: number; skipped: number; errors: number } | null>(null);
  const reset = () => { setRows([]); setHeaders([]); setMap({}); setResult(null); setProgress(""); };
  const mapped = useMemo(() => rows.map((r) => {
    const out: Record<string, unknown> = {};
    for (const f of FIELDS) {
      const col = map[f.key];
      if (!col) continue;
      const v = (r[col] ?? "").trim();
      if (!v) continue;
      out[f.key] = f.key === "tags" ? v.split(/[,;]/).map((x) => x.trim()).filter(Boolean)
        : f.key === "published_whatsapp" ? /^(y|yes|true|1)$/i.test(v)
        : f.key === "fit_score" ? Number(v) : v;
    }
    return out;
  }), [rows, map]);

  const run = async () => {
    setBusy(true);
    let created = 0, skipped = 0, errors = 0;
    try {
      for (let i = 0; i < mapped.length; i += 1000) {
        setProgress(`Importing ${i + 1}–${Math.min(i + 1000, mapped.length)} of ${mapped.length}`);
        const r = await api<{ created: number; skipped: unknown[]; errors: unknown[] }>("import_leads", { rows: mapped.slice(i, i + 1000), source });
        created += r.created; skipped += r.skipped.length; errors += r.errors.length;
      }
      setResult({ created, skipped, errors });
      qc.invalidateQueries({ queryKey: ["leads"] });
      toast.ok(`${created} leads added`);
    } catch (e) {
      toast.bad(errorText(e));
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <Modal open={open} onClose={() => { reset(); onClose(); }} title="Import leads from CSV"
      footer={rows.length > 0 && !result ? <><Button onClick={reset}>Back</Button><Button variant="primary" loading={busy} disabled={!map.store_name} onClick={run}>Import {num(rows.length)} rows</Button></> : undefined}>
      {result ? (
        <div className="space-y-2 text-sm">
          <div><b>{result.created}</b> new leads added.</div>
          <div><b>{result.skipped}</b> skipped as duplicates (same email, phone, Instagram or website) or already on the do-not-contact list.</div>
          {result.errors > 0 && <div className="text-bad"><b>{result.errors}</b> rows had problems (missing store name or bad data).</div>}
          <p className="text-muted">New emails are checked by MillionVerifier automatically before any email is sent.</p>
          <Button className="mt-2" onClick={reset}>Import another file</Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="space-y-3 text-sm">
          <p className="text-muted">Any CSV works: you match the columns next. Duplicates are skipped automatically.</p>
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line p-8 text-center transition focus-within:border-maroon hover:border-maroon/40">
            <Upload className="size-6 text-maroon" /><span className="font-medium">Choose a CSV file</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              Papa.parse<Record<string, string>>(file, {
                header: true, skipEmptyLines: true,
                complete: (res) => {
                  const hs = res.meta.fields ?? [];
                  setHeaders(hs);
                  setRows(res.data.slice(0, 20000));
                  const guess: Record<string, string> = {};
                  for (const f of FIELDS) {
                    const h = hs.find((x) => f.guess.test(x.trim()) && !Object.values(guess).includes(x));
                    if (h) guess[f.key] = h;
                  }
                  setMap(guess);
                },
              });
            }} />
          </label>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <div className="text-muted">{num(rows.length)} rows found. Match each field to a column:</div>
          <div className="grid gap-2">
            {FIELDS.map((f) => (
              <div key={f.key} className="grid grid-cols-2 items-center gap-2">
                <span id={`map-${f.key}`}>{f.label}{f.required && <span className="text-muted"> (needed)</span>}</span>
                <Select aria-labelledby={`map-${f.key}`} value={map[f.key] ?? ""} onChange={(e) => setMap({ ...map, [f.key]: e.target.value })} options={[{ value: "", label: "Not in the file" }, ...headers.map((h) => ({ value: h, label: h }))]} />
              </div>
            ))}
          </div>
          <Field label="Source label" hint="Shown on each lead, e.g. 'justdial-jaipur' or 'expo-2026'"><Input value={source} onChange={(e) => setSource(e.target.value)} /></Field>
          {!map.store_name && <Notice tone="warn">Choose the column that holds the store name.</Notice>}
          <div className="rounded-xl bg-sand/50 p-3 text-[13px]">
            <div className="mb-1 font-medium">Preview</div>
            {mapped.slice(0, 3).map((r, i) => <div key={i} className="truncate text-muted">{String(r.store_name ?? "(no name)")} · {String(r.email ?? "")} · {String(r.city ?? "")}</div>)}
          </div>
          {progress && <div className="text-maroon">{progress}</div>}
        </div>
      )}
    </Modal>
  );
}
