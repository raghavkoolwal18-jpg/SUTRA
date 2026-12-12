import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Papa from "papaparse";
import { Ban, Megaphone, Plus, Search, Upload, Users } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Lead, Message } from "../lib/types";
import { ago, CHANNEL_LABEL, dateTime, errorText, flag, num, place, STAGE_LABEL } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, ChannelIcon, Confirm, Empty, Field, Input, Loading, Modal, Select, Sheet, Textarea, useToast } from "../components/ui";

const PAGE = 50;
const emailTone = (s: string) => (s === "ok" ? "ok" : s === "invalid" || s === "unsubscribed" ? "bad" : s === "catch_all" ? "warn" : "neutral");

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
  });

  return (
    <>
      <PageHeader title="Leads" sub={leads.data ? `${num(leads.data.count)} stores` : undefined}
        right={<>
          <Button size="sm" onClick={() => nav("/campaigns")} className="lg:hidden"><Megaphone className="size-4" />Campaigns</Button>
          <Button size="sm" variant="primary" onClick={() => setImporting(true)}><Upload className="size-4" />Import</Button>
        </>} />
      <Page className="space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="pl-9" placeholder="Search store, email, city, Instagram" value={term} onChange={(e) => { setTerm(e.target.value); setPage(0); }} />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Select value={stage} onChange={(e) => { setStage(e.target.value); setPage(0); }} options={[{ value: "", label: "All stages" }, ...Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))]} />
          <Select value={region} onChange={(e) => { setRegion(e.target.value); setPage(0); }} options={[{ value: "", label: "All regions" }, { value: "india", label: "India" }, { value: "international", label: "International" }]} />
          <Select value={emailStatus} onChange={(e) => { setEmailStatus(e.target.value); setPage(0); }} options={[{ value: "", label: "Any email" }, { value: "ok", label: "Verified" }, { value: "unverified", label: "Not checked yet" }, { value: "catch_all", label: "Catch-all" }, { value: "invalid", label: "Invalid" }, { value: "unsubscribed", label: "Unsubscribed" }]} />
        </div>
        {leads.isLoading ? <Loading /> : (leads.data?.rows ?? []).length === 0 ? (
          <Empty icon={<Users className="size-8" />} title="No leads here" sub="Import a CSV, push researched stores from Stores, or let Duet add them." action={<Button variant="primary" onClick={() => setImporting(true)}><Upload className="size-4" />Import CSV</Button>} />
        ) : (
          <Card className="divide-y divide-line overflow-hidden">
            {leads.data!.rows.map((l) => (
              <button key={l.id} onClick={() => setOpenId(l.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-sand/40">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{l.store_name}</span><span className="text-xs">{flag(l.country)}</span>
                    {l.do_not_contact && <Ban className="size-3.5 text-bad" />}
                  </div>
                  <div className="truncate text-xs text-muted">{[place(l.city, l.country), l.segment, l.contact_name].filter(Boolean).join(" · ")}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Badge tone={l.stage === "interested" || l.stage.includes("order") ? "ok" : l.stage === "not_interested" ? "bad" : "neutral"}>{STAGE_LABEL[l.stage]}</Badge>
                  <div className="flex items-center gap-1">
                    {l.email && <ChannelIcon channel="email" className={l.email_status === "ok" ? "" : "opacity-30"} />}
                    {l.phone_e164 && <ChannelIcon channel="whatsapp" />}
                    {l.instagram_handle && <ChannelIcon channel="instagram" />}
                  </div>
                </div>
              </button>
            ))}
          </Card>
        )}
        {leads.data && leads.data.count > PAGE && (
          <div className="flex items-center justify-between text-sm">
            <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="text-muted">{page * PAGE + 1}–{Math.min((page + 1) * PAGE, leads.data.count)} of {num(leads.data.count)}</span>
            <Button size="sm" disabled={(page + 1) * PAGE >= leads.data.count} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </Page>
      <Sheet open={!!openId} onClose={() => setOpenId(null)} title="Lead" wide>{openId && <LeadDetail id={openId} />}</Sheet>
      <ImportLeads open={importing} onClose={() => setImporting(false)} />
    </>
  );
}

function LeadDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const lead = useQuery({ queryKey: ["lead", id], queryFn: () => q<Lead>(supabase.from("leads").select("*").eq("id", id).single()) });
  const timeline = useQuery({ queryKey: ["timeline", id], queryFn: () => q<Message[]>(supabase.from("messages").select("*").eq("lead_id", id).order("created_at", { ascending: false }).limit(100)) });
  const deals = useQuery({ queryKey: ["deals", id], queryFn: () => q<{ id: string; stage: string; pieces: number | null; value: number | null; currency: string; notes: string | null; created_at: string }[]>(supabase.from("deals").select("*").eq("lead_id", id).order("created_at", { ascending: false })) });
  const threads = useQuery({ queryKey: ["lead-threads", id], queryFn: () => q<{ id: string; channel: string }[]>(supabase.from("threads").select("id, channel").eq("lead_id", id)) });
  const [notes, setNotes] = useState<string | null>(null);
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
    onSuccess: () => { toast.ok("Deal added"); qc.invalidateQueries({ queryKey: ["deals", id] }); qc.invalidateQueries({ queryKey: ["lead", id] }); setDeal({ ...deal, pieces: "", value: "" }); },
    onError: (e) => toast.bad(errorText(e)),
  });
  if (lead.isLoading || !lead.data) return <Loading />;
  const l = lead.data;
  return (
    <div className="space-y-4 p-4">
      <div>
        <div className="flex items-center gap-2"><h2 className="text-lg font-semibold">{l.store_name}</h2><span>{flag(l.country)}</span></div>
        <div className="text-sm text-muted">{[l.contact_name, place(l.city, l.country), l.segment].filter(Boolean).join(" · ")}</div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Badge>{l.region === "india" ? "India" : "International"}</Badge>
          {l.email && <Badge tone={emailTone(l.email_status)}>email {l.email_status.replace("_", "-")}</Badge>}
          {l.fit_score !== null && <Badge tone="gold">fit {l.fit_score}/5</Badge>}
          {l.source && <Badge>{l.source}</Badge>}
          {l.do_not_contact && <Badge tone="bad">Do not contact</Badge>}
        </div>
      </div>
      <Card className="grid grid-cols-1 gap-3 p-4 text-sm sm:grid-cols-2">
        <Info label="Email" value={l.email} href={l.email ? `mailto:${l.email}` : undefined} />
        <Info label="Phone / WhatsApp" value={l.phone_e164} href={l.phone_e164 ? `https://wa.me/${l.phone_e164.replace(/\D/g, "")}` : undefined} />
        <Info label="Instagram" value={l.instagram_handle ? `@${l.instagram_handle}` : null} href={l.instagram_handle ? `https://www.instagram.com/${l.instagram_handle}/` : undefined} />
        <Info label="Website" value={l.website} href={l.website ? (l.website.startsWith("http") ? l.website : `https://${l.website}`) : undefined} />
        <Info label="Last touch" value={l.last_touch_at ? dateTime(l.last_touch_at) : "Not contacted yet"} />
        <Info label="Last reply" value={l.last_reply_at ? dateTime(l.last_reply_at) : "–"} />
        {l.custom_line && <div className="sm:col-span-2"><div className="text-xs text-muted">Personal opening line</div><div>{l.custom_line}</div></div>}
        {l.fit_reason && <div className="sm:col-span-2"><div className="text-xs text-muted">Why they fit</div><div>{l.fit_reason}</div></div>}
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Stage">
          <Select value={l.stage} onChange={(e) => save.mutate({ stage: e.target.value })} options={Object.entries(STAGE_LABEL).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Follow up on" hint="Leaves them out of new campaigns until then">
          <Input type="date" value={l.next_action_at ? l.next_action_at.slice(0, 10) : ""} onChange={(e) => save.mutate({ next_action_at: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </Field>
      </div>
      <Field label="Notes">
        <Textarea value={notes ?? l.notes ?? ""} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== null && notes !== (l.notes ?? "") && save.mutate({ notes })} rows={3} />
      </Field>
      <div className="flex flex-wrap gap-2">
        {threads.data?.map((t) => <Button key={t.id} size="sm" onClick={() => nav(`/inbox?thread=${t.id}`)}><ChannelIcon channel={t.channel} />Open {CHANNEL_LABEL[t.channel]} chat</Button>)}
        {l.do_not_contact
          ? <Button size="sm" onClick={() => setUndncAsk(true)}>Allow contact again</Button>
          : <Button size="sm" variant="ghost" className="text-bad" onClick={() => setDncAsk(true)}><Ban className="size-4" />Do not contact</Button>}
      </div>

      <Card className="p-4">
        <div className="mb-2 text-sm font-semibold">Orders</div>
        {(deals.data ?? []).map((d) => (
          <div key={d.id} className="flex items-center justify-between border-b border-line py-2 text-sm last:border-0">
            <span>{d.stage.replace("_", " ")}{d.pieces ? ` · ${d.pieces} pcs` : ""}</span>
            <span className="text-muted">{d.value ? `${d.currency} ${num(d.value)}` : ""} · {ago(d.created_at)}</span>
          </div>
        ))}
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Select className="col-span-2 sm:col-span-1" value={deal.stage} onChange={(e) => setDeal({ ...deal, stage: e.target.value })} options={[{ value: "quote", label: "Quote" }, { value: "trial_order", label: "Trial order" }, { value: "ordered", label: "Order" }, { value: "reordered", label: "Repeat order" }, { value: "lost", label: "Lost" }]} />
          <Input placeholder="Pieces" inputMode="numeric" value={deal.pieces} onChange={(e) => setDeal({ ...deal, pieces: e.target.value })} />
          <Input placeholder="Value" inputMode="decimal" value={deal.value} onChange={(e) => setDeal({ ...deal, value: e.target.value })} />
          <Select value={deal.currency} onChange={(e) => setDeal({ ...deal, currency: e.target.value })} options={["INR", "USD", "AED", "GBP", "EUR", "AUD", "SGD", "CAD"].map((c) => ({ value: c, label: c }))} />
          <Button onClick={() => addDeal.mutate()} loading={addDeal.isPending}><Plus className="size-4" />Add</Button>
        </div>
      </Card>

      <div>
        <div className="mb-2 text-sm font-semibold">Timeline</div>
        <div className="space-y-2">
          {(timeline.data ?? []).map((m) => (
            <div key={m.id} className="rounded-xl border border-line bg-paper p-3 text-sm">
              <div className="mb-1 flex items-center gap-1.5 text-xs text-muted">
                <ChannelIcon channel={m.channel} className="size-3.5" />{m.direction === "in" ? "From them" : "From SUTRA"}{m.step_no ? ` · step ${m.step_no}` : ""} · {m.status} · {dateTime(m.received_at ?? m.sent_at ?? m.scheduled_for)}
              </div>
              {m.subject && <div className="font-medium">{m.subject}</div>}
              <div className="line-clamp-4 whitespace-pre-wrap text-ink/80">{m.body}</div>
            </div>
          ))}
          {timeline.data?.length === 0 && <div className="text-sm text-muted">Nothing yet.</div>}
        </div>
      </div>
      <Confirm open={dncAsk} onClose={() => setDncAsk(false)} danger title="Stop all contact?" confirmLabel="Do not contact" loading={save.isPending}
        onConfirm={() => save.mutate({ do_not_contact: true })} body={<>Nothing will be sent to <b>{l.store_name}</b> on any channel, and their sequences stop.</>} />
      <Confirm open={undncAsk} onClose={() => setUndncAsk(false)} title="Allow contact again?" confirmLabel="Allow contact" loading={save.isPending}
        onConfirm={() => save.mutate({ do_not_contact: false })} body={<>Only do this if <b>{l.store_name}</b> was marked by mistake or asked to hear from you again. If they unsubscribed, their email, phone or handle also stays on the do-not-contact list (Settings) until you remove it there.</>} />
    </div>
  );
}

function Info({ label, value, href }: { label: string; value: string | null | undefined; href?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted">{label}</div>
      {value ? (href ? <a className="block truncate text-maroon" href={href} target="_blank" rel="noreferrer">{value}</a> : <div className="truncate">{value}</div>) : <div className="text-muted">–</div>}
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
        setProgress(`Importing ${i + 1}–${Math.min(i + 1000, mapped.length)} of ${mapped.length}…`);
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
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line p-8 text-center hover:border-maroon/40">
            <Upload className="size-6 text-gold" /><span className="font-medium">Choose a CSV file</span>
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => {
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
                <span>{f.label}{f.required && <span className="text-bad"> *</span>}</span>
                <Select value={map[f.key] ?? ""} onChange={(e) => setMap({ ...map, [f.key]: e.target.value })} options={[{ value: "", label: "—" }, ...headers.map((h) => ({ value: h, label: h }))]} />
              </div>
            ))}
          </div>
          <Field label="Source label" hint="Shown on each lead, e.g. 'justdial-jaipur' or 'expo-2026'"><Input value={source} onChange={(e) => setSource(e.target.value)} /></Field>
          <div className="rounded-xl bg-sand/50 p-3 text-xs">
            <div className="mb-1 font-medium">Preview</div>
            {mapped.slice(0, 3).map((r, i) => <div key={i} className="truncate text-muted">{String(r.store_name ?? "(no name)")} · {String(r.email ?? "")} · {String(r.city ?? "")}</div>)}
          </div>
          {progress && <div className="text-maroon">{progress}</div>}
        </div>
      )}
    </Modal>
  );
}
