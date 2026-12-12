import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Bot, Eye, Megaphone, Pause, Play, Plus, Rocket, RotateCcw, Save, Square, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import type { Campaign, SegmentFilter, Sender, Step } from "../lib/types";
import { CHANNEL_LABEL, dateOnly, errorText, num, pct, STAGE_LABEL } from "../lib/format";
import { Page, PageHeader } from "../components/Layout";
import { Badge, Button, Card, CardHeader, ChannelIcon, Confirm, Empty, Field, Input, Loading, Modal, Select, Textarea, Toggle, cx, useToast } from "../components/ui";

const statusTone = (s: string) => (s === "running" ? "ok" : s === "paused" ? "warn" : s === "done" ? "neutral" : "gold");
const MERGE = ["{first_name}", "{store}", "{city}", "{country}", "{custom_line}", "{segment}", "{sender_name}", "{sender_first_name}", "{wholesale_link}"];

export default function Campaigns() {
  const nav = useNavigate();
  const toast = useToast();
  const list = useQuery({ queryKey: ["campaigns"], queryFn: () => q<Campaign[]>(supabase.from("campaign_overview").select("*").order("created_at", { ascending: false })) });
  const create = useMutation({
    mutationFn: () => api<{ campaign: Campaign }>("create_campaign", { name: `Campaign ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`, segment_filter: { regions: ["india"], require_email: true } }),
    onSuccess: (r) => nav(`/campaigns/${r.campaign.id}`),
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <>
      <PageHeader title="Campaigns" sub="Sequences across email, WhatsApp and Instagram" right={<Button size="sm" variant="primary" loading={create.isPending} onClick={() => create.mutate()}><Plus className="size-4" />New</Button>} />
      <Page className="space-y-3">
        {list.isLoading ? <Loading /> : (list.data ?? []).length === 0 ? (
          <Empty icon={<Megaphone className="size-8" />} title="No campaigns yet" sub="A campaign sends the SUTRA 6-step sequence to a segment of leads, spread out within your daily caps. Nothing starts until you press Launch." action={<Button variant="primary" onClick={() => create.mutate()}>Create the first one</Button>} />
        ) : list.data!.map((c) => (
          <Card key={c.id} className="cursor-pointer p-4 hover:border-maroon/40" onClick={() => nav(`/campaigns/${c.id}`)}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-medium">{c.name}</div>
                <div className="mt-0.5 text-xs text-muted">{c.step_count} steps · created {dateOnly(c.created_at)}{c.launched_at ? ` · launched ${dateOnly(c.launched_at)}` : ""}</div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={statusTone(c.status)}>{c.status}</Badge>
                {c.created_by === "agent" && <Badge tone="maroon"><Bot className="size-3" />Drafted by Duet</Badge>}
              </div>
            </div>
            {c.status !== "draft" && (
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                <div><div className="text-base font-semibold">{num(c.enrolled)}</div><div className="text-muted">enrolled</div></div>
                <div><div className="text-base font-semibold">{num(c.sent)}</div><div className="text-muted">sent</div></div>
                <div><div className="text-base font-semibold">{num(c.replied)}</div><div className="text-muted">replied {pct(c.replied ?? 0, c.enrolled ?? 0)}</div></div>
                <div><div className="text-base font-semibold">{num(c.queued)}</div><div className="text-muted">queued</div></div>
              </div>
            )}
          </Card>
        ))}
      </Page>
    </>
  );
}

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
  const matching = useQuery({ queryKey: ["matching", filterKey], queryFn: () => q<number>(supabase.rpc("count_matching_leads", { p: filter })) });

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

  if (campaign.isLoading || stepsQ.isLoading) return <Loading />;
  if (!campaign.data) return <Empty title="Campaign not found" />;
  const c = campaign.data;
  const statsBy = new Map((stats.data ?? []).map((s) => [s.step_no, s]));

  return (
    <>
      <PageHeader title={<span className="flex items-center gap-2"><button onClick={() => nav("/campaigns")} className="rounded-lg p-1 hover:bg-sand"><ArrowLeft className="size-5" /></button>{c.name}</span>}
        sub={<span className="flex items-center gap-2"><Badge tone={statusTone(c.status)}>{c.status}</Badge>{c.created_by === "agent" && <Badge tone="maroon"><Bot className="size-3" />Drafted by Duet</Badge>}</span>}
        right={editable && <Button size="sm" onClick={() => saveThen()} loading={save.isPending} disabled={!dirty}><Save className="size-4" />Save</Button>} />
      <Page className="space-y-4">
        <Card className="p-4 space-y-3">
          <Field label="Name"><Input value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
          <Field label="Notes (optional)"><Textarea rows={2} className="min-h-0" value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} /></Field>
        </Card>

        <Card>
          <CardHeader title="Who gets it" sub={matching.data !== undefined ? `${num(matching.data)} leads match right now (do-not-contact and already-contacted leads are left out)` : "Counting…"} />
          <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2">
            <div className="flex gap-4 sm:col-span-2">
              {(["india", "international"] as const).map((r) => (
                <label key={r} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-maroon" disabled={!editable} checked={(filter.regions ?? []).includes(r)}
                    onChange={(e) => setF({ regions: e.target.checked ? [...(filter.regions ?? []), r] : (filter.regions ?? []).filter((x) => x !== r) })} />
                  {r === "india" ? "India" : "International"}
                </label>
              ))}
            </div>
            <Field label="Segments (comma separated, empty = all)" hint={segOptions.data?.length ? `Known: ${segOptions.data.slice(0, 8).join(", ")}` : undefined}>
              <Input disabled={!editable} value={(filter.segments ?? []).join(", ")} onChange={(e) => setF({ segments: list(e.target.value) })} />
            </Field>
            <Field label="Countries (empty = all)"><Input disabled={!editable} value={(filter.countries ?? []).join(", ")} onChange={(e) => setF({ countries: list(e.target.value) })} /></Field>
            <Field label="Cities (empty = all)"><Input disabled={!editable} value={(filter.cities ?? []).join(", ")} onChange={(e) => setF({ cities: list(e.target.value) })} /></Field>
            <Field label="Minimum fit score">
              <Select disabled={!editable} value={String(filter.min_fit ?? "")} onChange={(e) => setF({ min_fit: e.target.value === "" ? undefined : Number(e.target.value) })}
                options={[{ value: "", label: "Any" }, ...[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n}+` }))]} />
            </Field>
            <Field label="Stages (empty = any)" className="sm:col-span-2" group>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(STAGE_LABEL).map(([v, l]) => {
                  const on = (filter.stages ?? []).includes(v);
                  return <button key={v} type="button" disabled={!editable} aria-pressed={on} onClick={() => setF({ stages: on ? (filter.stages ?? []).filter((x) => x !== v) : [...(filter.stages ?? []), v] })}
                    className={cx("rounded-full border px-2.5 py-1 text-xs", on ? "border-maroon bg-maroon-soft text-maroon" : "border-line")}>{l}</button>;
                })}
              </div>
            </Field>
            <div className="sm:col-span-2 grid gap-x-6 sm:grid-cols-2">
              <Toggle disabled={!editable} checked={!!filter.require_email} onChange={(v) => setF({ require_email: v })} label="Only leads with a verified email" />
              <Toggle disabled={!editable} checked={!!filter.require_instagram} onChange={(v) => setF({ require_instagram: v })} label="Only leads with Instagram" />
              <Toggle disabled={!editable} checked={!!filter.require_whatsapp} onChange={(v) => setF({ require_whatsapp: v })} label="Only leads with WhatsApp" />
              <Toggle disabled={!editable} checked={!!filter.include_contacted} onChange={(v) => setF({ include_contacted: v })} label="Include leads contacted before" sub="Off = only fresh leads" />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Mailboxes" sub="None ticked = every mailbox with cold sending on" />
          <div className="px-4 pb-4 space-y-1">
            {(senders.data ?? []).length === 0 && <div className="text-sm text-muted">No mailbox connected yet (Settings → Mailboxes).</div>}
            {(senders.data ?? []).map((s) => (
              <label key={s.id} className="flex items-center gap-2 py-1 text-sm">
                <input type="checkbox" className="size-4 accent-maroon" checked={senderIds.includes(s.id)} onChange={(e) => { setSenderIds(e.target.checked ? [...senderIds, s.id] : senderIds.filter((x) => x !== s.id)); setDirty(true); }} />
                <span className="flex-1 truncate">{s.email}</span>
                {!s.cold_enabled && <Badge>cold sending off</Badge>}
                <span className="text-xs text-muted">{s.today_cap}/day now</span>
              </label>
            ))}
          </div>
        </Card>

        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Sequence</h2>
          {editable && <Button size="sm" variant="ghost" onClick={resetDefaults}><RotateCcw className="size-4" />SUTRA default</Button>}
        </div>
        <div className="rounded-xl bg-gold-soft/60 p-3 text-xs leading-relaxed text-ink/80">
          Merge fields: {MERGE.join(" ")} · Spintax: {"{Hi|Hello|Namaste}"} picks one at random. First emails stay plain: no links, under ~120 words. A reply on any channel stops the sequence for that store.
        </div>
        {steps.map((s, i) => (
          <Card key={i} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-maroon px-2 py-0.5 text-xs font-semibold text-white">Step {i + 1}</span>
              <Select className="h-9 w-auto py-0" disabled={!editable} value={s.channel} onChange={(e) => upd(i, { channel: e.target.value as Step["channel"] })}
                options={[{ value: "email", label: "Email" }, { value: "social", label: "WhatsApp or Instagram" }, { value: "whatsapp", label: "WhatsApp" }, { value: "instagram", label: "Instagram DM" }]} />
              <span className="text-sm text-muted">day</span>
              <Input className="h-9 w-16" type="number" min={0} disabled={!editable} value={s.day_offset} onChange={(e) => upd(i, { day_offset: Math.max(0, Number(e.target.value)) })} />
              {statsBy.get(i + 1) && c.status !== "draft" && (
                <span className="text-xs text-muted">{statsBy.get(i + 1)!.sent} sent · {statsBy.get(i + 1)!.replied} replies · {statsBy.get(i + 1)!.queued} queued</span>
              )}
              {editable && <button className="ml-auto rounded-lg p-2 text-muted hover:bg-sand hover:text-bad" onClick={() => { setSteps(steps.filter((_x, j) => j !== i)); setDirty(true); }} aria-label="Remove step"><Trash2 className="size-4" /></button>}
            </div>
            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted"><ChannelIcon channel={s.channel} className="size-3.5" />{s.channel === "social" ? "WhatsApp if the store publishes a WhatsApp number, otherwise an Instagram DM (manual queue)" : s.channel === "instagram" ? "Goes to the DM queue: you or Duet send it by hand" : s.channel === "whatsapp" ? "Cloud API with an approved template, otherwise the manual WhatsApp queue" : CHANNEL_LABEL.email}</div>
            {s.channel === "email" && i > 0 && <Toggle disabled={!editable} checked={s.is_followup_in_thread} onChange={(v) => upd(i, { is_followup_in_thread: v })} label="Reply in the same email thread" sub="Keeps the first subject (Re: …)" />}
            {s.channel === "email" && !(i > 0 && s.is_followup_in_thread) && (
              <Field label="Subject" className="mt-2"><Input disabled={!editable} value={s.subject_template ?? ""} onChange={(e) => upd(i, { subject_template: e.target.value })} /></Field>
            )}
            <Field label="Message" className="mt-2"><Textarea disabled={!editable} rows={7} value={s.body_template ?? ""} onChange={(e) => upd(i, { body_template: e.target.value })} /></Field>
            {s.channel === "whatsapp" && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Field label="Template name (API mode)"><Input disabled={!editable} value={s.wa_template_name ?? ""} onChange={(e) => upd(i, { wa_template_name: e.target.value || null })} /></Field>
                <Field label="Language"><Input disabled={!editable} value={s.wa_template_lang ?? "en"} onChange={(e) => upd(i, { wa_template_lang: e.target.value })} /></Field>
                <Field label="Template values, in order (comma separated)" className="col-span-2"><Input disabled={!editable} value={(s.wa_template_params ?? []).join(", ")} onChange={(e) => upd(i, { wa_template_params: list(e.target.value) })} /></Field>
              </div>
            )}
            {(lint[i + 1] ?? []).map((m) => (
              <div key={m} className={cx("mt-2 flex items-start gap-1.5 text-xs", m.includes("keep the first email under") ? "text-warn" : "text-bad")}><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{m.replace(/^Step \d+: /, "")}</div>
            ))}
          </Card>
        ))}
        {editable && <Button className="w-full" onClick={() => {
          const last = steps[steps.length - 1];
          setSteps([...steps, { step_no: steps.length + 1, channel: "email", day_offset: (last?.day_offset ?? 0) + 3, subject_template: null, body_template: "", wa_template_name: null, wa_template_lang: "en", wa_template_params: [], is_followup_in_thread: steps.length > 0 }]);
          setDirty(true);
        }}><Plus className="size-4" />Add step</Button>}

        <Card className="sticky bottom-20 z-10 flex flex-wrap items-center gap-2 p-3 shadow-lg lg:bottom-4">
          <Button onClick={() => saveThen(async () => setPreview(await api("preview_campaign", { campaign_id: id })))} loading={save.isPending}><Eye className="size-4" />Preview</Button>
          {editable && c.status !== "paused" && (
            <Button variant="primary" className="ml-auto" disabled={steps.length === 0} onClick={() => saveThen(async () => {
              const r = await runLint(steps.map((s, i) => ({ ...s, step_no: i + 1 })));
              if (r.some((x) => x.issues.some((m) => !m.includes("keep the first email under")))) { toast.bad("Fix the problems marked in red first"); return; }
              setLaunchAsk(true);
            })}><Rocket className="size-4" />Approve & launch</Button>
          )}
          {c.status === "running" && <Button className="ml-auto" onClick={() => setStatus.mutate("pause_campaign")}><Pause className="size-4" />Pause</Button>}
          {c.status === "paused" && <Button variant="primary" className="ml-auto" onClick={() => saveThen(async () => { await setStatus.mutateAsync("resume_campaign"); })}><Play className="size-4" />Resume</Button>}
          {(c.status === "running" || c.status === "paused") && <Button variant="ghost" className="text-bad" onClick={() => setEndAsk(true)}><Square className="size-4" />End</Button>}
          {blocking.length > 0 && <div className="w-full text-xs text-bad">{blocking.length} problem(s) to fix before launch</div>}
        </Card>
      </Page>

      <Modal open={!!preview} onClose={() => setPreview(null)} title={`Preview · ${num(preview?.matching ?? 0)} leads match`}>
        {preview && preview.previews.length === 0 && <div className="text-sm text-muted">No leads match this audience yet.</div>}
        <div className="space-y-5">
          {preview?.previews.map((p, i) => (
            <div key={i}>
              <div className="mb-2 text-sm font-semibold">{p.lead.store_name} <span className="font-normal text-muted">{p.lead.city} · from {p.sender ?? "(mailbox chosen at send time)"}</span></div>
              <div className="space-y-2">
                {p.steps.map((s) => (
                  <div key={s.step_no} className="rounded-xl border border-line p-3 text-sm">
                    <div className="mb-1 flex items-center gap-1.5 text-xs text-muted"><ChannelIcon channel={s.channel} className="size-3.5" />Step {s.step_no} · day {s.day_offset} · {CHANNEL_LABEL[s.channel]}</div>
                    {s.subject && <div className="font-medium">{s.subject}</div>}
                    <div className="whitespace-pre-wrap text-ink/80">{s.body}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Modal>
      <Confirm open={launchAsk} onClose={() => setLaunchAsk(false)} title="Launch this campaign?" confirmLabel="Launch" loading={launch.isPending} onConfirm={() => launch.mutate()}
        body={<><b>{num(matching.data ?? 0)} stores</b> enter the sequence now. Emails go out one at a time from your warmed-up mailboxes, inside business hours and within today's caps (so a big list takes several days). WhatsApp and DMs follow the same daily limits. You can pause any time.</>} />
      <Confirm open={endAsk} onClose={() => setEndAsk(false)} danger title="End this campaign?" confirmLabel="End campaign" loading={setStatus.isPending} onConfirm={() => setStatus.mutate("end_campaign")}
        body="Every store still in the sequence stops, and queued messages are cancelled. Replies keep coming to the Inbox." />
    </>
  );
}
