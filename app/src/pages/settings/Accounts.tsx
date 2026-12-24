// Accounts: mailboxes, sending domains, WhatsApp, Instagram.
import { type ReactNode, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, CircleHelp, Globe, Mail, Pause, Plus, RefreshCw, Send, Trash2, X } from "lucide-react";
import { api } from "../../lib/api";
import { q, supabase } from "../../lib/supabase";
import type { Domain, Sender } from "../../lib/types";
import { dateTime, errorText, num } from "../../lib/format";
import { Badge, Button, Card, Confirm, Disclosure, Field, IconButton, Input, Modal, Notice, Progress, Segmented, Select, SkeletonList, Toggle, cx } from "../../components/ui";
import { CopyField, Group, LoadError, SecretField, Section, TextSetting, type Any, useSettingsActions } from "./shared";

export const useDomains = () => useQuery({ queryKey: ["domains"], queryFn: () => q<Domain[]>(supabase.from("domains").select("*").order("created_at")) });
export const useSenders = () => useQuery({ queryKey: ["senders"], queryFn: () => q<Sender[]>(supabase.from("sender_stats").select("*").order("created_at")) });

const providerName = (p: string) => (p === "microsoft365" ? "Microsoft 365" : p === "gmail" ? "Google" : p);

export function Mailboxes({ st }: { st: Any }) {
  const { put, call, toast, qc } = useSettingsActions();
  const s = st.settings;
  const senders = useSenders();
  const domains = useDomains();
  const [hint, setHint] = useState("");
  const [testFor, setTestFor] = useState<Sender | null>(null);
  const [testTo, setTestTo] = useState("");
  const [del, setDel] = useState<Sender | null>(null);
  const [coldAsk, setColdAsk] = useState<Sender | null>(null);
  const upd = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => q(supabase.from("senders").update(patch).eq("id", id)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["senders"] }); qc.invalidateQueries({ queryKey: ["status"] }); toast.ok("Saved"); setColdAsk(null); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => q(supabase.from("senders").delete().eq("id", id)),
    onSuccess: () => { setDel(null); qc.invalidateQueries({ queryKey: ["senders"] }); qc.invalidateQueries({ queryKey: ["status"] }); toast.ok("Mailbox removed"); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const connect = (provider: "gmail" | "microsoft365") =>
    call.mutate({ action: "oauth_start", params: { provider, login_hint: hint.trim() || undefined } }, { onSuccess: (r) => { window.location.href = (r as { url: string }).url; } });
  const list = senders.data ?? [];
  return (
    <Section title="Mailboxes" sub="The email accounts your messages go out from."
      more="Connect Google Workspace or Microsoft 365 mailboxes on your sending domain. New mailboxes warm up first: turn cold sending on after about 2 weeks. Then each one grows from 8 to 30 emails a day.">
      <LoadError query={senders} />
      {senders.isLoading && <Card><SkeletonList rows={2} /></Card>}
      {senders.data && list.length === 0 && <Notice>No mailbox yet. Connect the first one below.</Notice>}
      {list.map((m) => (
        <MailboxCard key={m.id} m={m} domains={domains.data ?? []} busy={call.isPending}
          onPatch={(patch) => upd.mutate({ id: m.id, patch })} onCold={() => setColdAsk(m)} onTest={() => { setTestFor(m); setTestTo(""); }} onRemove={() => setDel(m)}
          onPause={() => call.mutate({ action: "pause", params: { scope: "sender", id: m.id, reason: "Paused by owner" }, ok: "Mailbox paused" })}
          onResume={() => call.mutate({ action: "resume", params: { scope: "sender", id: m.id }, ok: "Mailbox resumed" })}
          onReconnect={() => connect(m.provider === "microsoft365" ? "microsoft365" : "gmail")} />
      ))}

      <Group title={list.length ? "Connect another mailbox" : "Connect a mailbox"} className="space-y-3 py-4">
        <Field label="Mailbox address (optional, fills in the sign-in for you)"><Input type="email" placeholder="raghav@sutrajewels.in" value={hint} onChange={(e) => setHint(e.target.value)} /></Field>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button loading={call.isPending && call.variables?.params?.provider === "gmail"} onClick={() => connect("gmail")}>Google Workspace</Button>
          <Button loading={call.isPending && call.variables?.params?.provider === "microsoft365"} onClick={() => connect("microsoft365")}>Microsoft 365</Button>
        </div>
      </Group>

      <Disclosure title="Sign-in setup" sub="One time only: the Google and Microsoft app keys">
        <div className="space-y-4">
          <CopyField label="Redirect address (paste it into both the Google and the Microsoft app)" text={st.webhooks.oauth_redirect} />
          <TextSetting label="Google OAuth client ID" value={s.google_oauth.client_id} onSave={(v) => put("google_oauth", { ...s.google_oauth, client_id: v.trim() })} />
          <SecretField st={st} name="google_client_secret" label="Google OAuth client secret" />
          <TextSetting label="Microsoft app (client) ID" value={s.microsoft_oauth.client_id} onSave={(v) => put("microsoft_oauth", { ...s.microsoft_oauth, client_id: v.trim() })} />
          <TextSetting label="Microsoft tenant" hint="Leave as common unless your IT says otherwise." value={s.microsoft_oauth.tenant} onSave={(v) => put("microsoft_oauth", { ...s.microsoft_oauth, tenant: v.trim() || "common" })} />
          <SecretField st={st} name="microsoft_client_secret" label="Microsoft client secret" />
          <TextSetting label="Ignore warm-up emails whose subject contains (comma separated)" value={(s.warmup_filter ?? []).join(", ")}
            onSave={(v) => put("warmup_filter", v.split(",").map((x) => x.trim()).filter(Boolean))} hint="Your warm-up tool's tag, so warm-up mail never shows up in the Inbox." />
        </div>
      </Disclosure>

      <Modal open={!!testFor} onClose={() => setTestFor(null)} title="Send a test email"
        footer={<><Button onClick={() => setTestFor(null)}>Cancel</Button><Button variant="primary" loading={call.isPending} onClick={() => testFor && call.mutate({ action: "test_mailbox", params: { sender_id: testFor.id, to: testTo.trim() || undefined }, ok: "Test email sent" }, { onSuccess: () => setTestFor(null) })}>Send test</Button></>}>
        <p className="mb-3 break-words text-sm text-muted">From {testFor?.email}</p>
        <Field label="Send to" hint="Leave empty to send it to your own login address."><Input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@gmail.com" /></Field>
      </Modal>
      <Confirm open={!!coldAsk} onClose={() => setColdAsk(null)} title="Turn on cold sending?" confirmLabel="Turn on" loading={upd.isPending}
        onConfirm={() => coldAsk && upd.mutate({ id: coldAsk.id, patch: { cold_enabled: true } })}
        body={<>From today <b>{coldAsk?.email}</b> starts at {coldAsk?.base_cap} cold emails a day and adds {coldAsk?.ramp_step} every {coldAsk?.ramp_every_days} days up to {coldAsk?.max_cap}. Do this only after about two weeks of warm-up, with SPF, DKIM and DMARC passing.</>} />
      <Confirm open={!!del} onClose={() => setDel(null)} danger title={`Remove ${del?.email}?`} confirmLabel="Remove" loading={remove.isPending} onConfirm={() => del && remove.mutate(del.id)}
        body="The app forgets this mailbox and its sign-in. Past messages stay in the Inbox." />
    </Section>
  );
}

export function mailboxState(m: Sender): { label: string; tone: "ok" | "bad" | "neutral" } {
  if (m.token_status === "error") return { label: "Needs reconnecting", tone: "bad" };
  if (m.paused) return { label: "Paused", tone: "bad" };
  if (m.domain_paused) return { label: "Domain paused", tone: "bad" };
  return m.cold_enabled ? { label: "Sending", tone: "ok" } : { label: "Replies only", tone: "neutral" };
}

function MailboxCard({ m, domains, busy, onPatch, onCold, onTest, onRemove, onPause, onResume, onReconnect }: {
  m: Sender; domains: Domain[]; busy: boolean; onPatch: (p: Record<string, unknown>) => void; onCold: () => void; onTest: () => void; onRemove: () => void; onPause: () => void; onResume: () => void; onReconnect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const state = mailboxState(m);
  return (
    <Card>
      <div className="flex items-start gap-3 px-4 pt-4 sm:px-5 sm:pt-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-maroon-soft text-maroon"><Mail className="size-[18px]" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[15px] font-semibold leading-tight">{m.email}</h3>
          <p className="mt-1 text-[13px] text-muted">{providerName(m.provider)}{m.domain ? "" : ", no domain chosen"}</p>
        </div>
        <Badge tone={state.tone}>{state.label}</Badge>
      </div>
      <div className="space-y-3 px-4 pt-4 sm:px-5">
        {m.token_status === "error" && <Notice tone="bad" title="This mailbox needs a new sign-in" action={<Button size="sm" loading={busy} onClick={onReconnect}>Reconnect</Button>}>{m.token_error}</Notice>}
        {m.token_status !== "error" && m.token_error && <p className="text-[13px] text-bad">{m.token_error}</p>}
        {m.paused && <Notice tone="warn" title="Paused" action={<Button size="sm" loading={busy} onClick={onResume}>Resume</Button>}>{m.pause_reason}</Notice>}
        <div>
          <div className="mb-1.5 flex items-baseline justify-between text-sm"><span><b className="font-semibold tabular-nums">{num(m.sent_today)}</b> {m.sent_today === 1 ? "email" : "emails"} sent today</span><span className="text-[13px] text-muted">limit {num(m.today_cap)}</span></div>
          <Progress value={m.sent_today} max={m.today_cap} label="Emails sent today" />
          <p className="mt-2 text-[13px] text-muted">Warm-up day {num(m.warmup_day)}. {m.sends_last100 ? `${num(m.bounces_last100)} of the last ${num(m.sends_last100)} bounced.` : "Nothing sent yet."}</p>
        </div>
      </div>
      <div className="mt-3 divide-y divide-line border-t border-line">
        <div className="px-4 py-1 sm:px-5">
          <Toggle checked={m.cold_enabled} onChange={(v) => (v ? onCold() : onPatch({ cold_enabled: false }))}
            label="Cold sending" sub={m.cold_enabled ? `On: today's limit is ${m.today_cap}` : "Off: replies and follow-ups only"} />
        </div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm sm:px-5">
          <span className="flex-1">Name, signature and warm-up speed</span><ChevronDown className={cx("size-4 text-muted transition-transform", open && "rotate-180")} />
        </button>
        {open && (
          <div className="space-y-4 px-4 py-4 animate-fade sm:px-5">
            <TextSetting label="Sender name" value={m.display_name} onSave={(v) => onPatch({ display_name: v.trim() || null })} />
            <TextSetting label="Signature (plain text)" area rows={3} value={m.signature} onSave={(v) => onPatch({ signature: v.trim() || null })} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Warm-up"><Select value={m.warmup_status} onChange={(e) => onPatch({ warmup_status: e.target.value })} options={[{ value: "warming", label: "Warming up" }, { value: "ready", label: "Ready" }, { value: "off", label: "No warm-up tool" }]} /></Field>
              <Field label="Domain"><Select value={m.domain_id ?? ""} onChange={(e) => onPatch({ domain_id: e.target.value || null })} options={[{ value: "", label: "None" }, ...domains.map((d) => ({ value: d.id, label: d.domain }))]} /></Field>
            </div>
            <div className="divide-y divide-line border-t border-line">
              <Pair label="Emails a day" a="Start with" b="grow to" av={m.base_cap} bv={m.max_cap} onA={(v) => onPatch({ base_cap: v })} onB={(v) => onPatch({ max_cap: Math.min(60, v) })} />
              <Pair label="Growth" a="Add" b="every (days)" av={m.ramp_step} bv={m.ramp_every_days} onA={(v) => onPatch({ ramp_step: v })} onB={(v) => onPatch({ ramp_every_days: Math.max(1, v) })} />
              <Pair label="Minutes between two emails" a="From" b="to" av={m.min_gap_minutes} bv={m.max_gap_minutes} onA={(v) => onPatch({ min_gap_minutes: Math.max(1, v) })} onB={(v) => onPatch({ max_gap_minutes: Math.max(1, v) })} />
            </div>
            <p className="text-xs text-muted">These numbers save when you leave the box.</p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1 px-2 py-2 sm:px-3">
          <Button size="sm" variant="ghost" onClick={onTest}><Send className="size-3.5" />Send a test</Button>
          {!m.paused && <Button size="sm" variant="ghost" disabled={busy} onClick={onPause}><Pause className="size-3.5" />Pause</Button>}
          <Button size="sm" variant="ghost" className="ml-auto text-bad!" onClick={onRemove}><Trash2 className="size-3.5" />Remove</Button>
        </div>
      </div>
    </Card>
  );
}

function Pair({ label, a, b, av, bv, onA, onB }: { label: string; a: string; b: string; av: number; bv: number; onA: (v: number) => void; onB: (v: number) => void }) {
  const box = (name: string, v: number, on: (v: number) => void) => (
    <label className="flex items-center gap-2 text-[13px] text-muted">{name}
      <span className="w-16 text-ink"><Input key={v} type="number" min={0} className="text-center tabular-nums" defaultValue={v} onBlur={(e) => { const n = Math.max(0, Math.round(Number(e.target.value) || 0)); if (n !== v) on(n); }} /></span>
    </label>
  );
  return <div role="group" aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3"><span className="w-full text-sm sm:w-auto sm:flex-1">{label}</span>{box(a, av, onA)}{box(b, bv, onB)}</div>;
}

const CHECKS: [keyof Domain, string][] = [["spf_ok", "SPF"], ["dkim_ok", "DKIM"], ["dmarc_ok", "DMARC"], ["mx_ok", "MX"]];

export function Domains() {
  const { call, toast, qc } = useSettingsActions();
  const domains = useDomains();
  const [name, setName] = useState("");
  const [primary, setPrimary] = useState(false);
  const [del, setDel] = useState<Domain | null>(null);
  const add = useMutation({
    mutationFn: async () => {
      const row = await q<Domain>(supabase.from("domains").insert({ domain: name.trim(), is_primary: primary }).select("*").single());
      await api("dns_check", { domain_id: row.id }).catch(() => null);
    },
    onSuccess: () => { setName(""); setPrimary(false); qc.invalidateQueries({ queryKey: ["domains"] }); qc.invalidateQueries({ queryKey: ["status"] }); toast.ok("Domain added and checked"); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Domain> }) => q(supabase.from("domains").update(patch).eq("id", id)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["domains"] }); toast.ok("Saved"); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => q(supabase.from("domains").delete().eq("id", id)),
    onSuccess: () => { setDel(null); qc.invalidateQueries({ queryKey: ["domains"] }); qc.invalidateQueries({ queryKey: ["status"] }); toast.ok("Domain removed"); },
    onError: (e) => toast.bad(errorText(e)),
  });
  const list = domains.data ?? [];
  return (
    <Section title="Sending domains" sub="The web addresses your cold email comes from."
      more="Send cold email from a second domain (for example sutrajewels.in), never from your main website domain, so a bad day can't hurt the main one. A domain whose DNS check fails is paused automatically.">
      <LoadError query={domains} />
      {domains.isLoading && <Card><SkeletonList rows={2} /></Card>}
      {domains.data && list.length === 0 && <Notice>No domain yet. Add the first one below.</Notice>}
      {list.length > 0 && (
        <Card className="divide-y divide-line">
          {list.map((d) => (
            <div key={d.id} className="space-y-3 px-4 py-4 sm:px-5">
              <div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-maroon-soft text-maroon"><Globe className="size-[18px]" /></span>
                <div className="min-w-0 flex-1"><h3 className="break-words text-[15px] font-semibold leading-tight">{d.domain}</h3>
                  <p className="mt-0.5 text-[13px] text-muted">{d.is_primary ? "Main website: no cold email" : d.last_dns_check_at ? `Checked ${dateTime(d.last_dns_check_at)}` : "Not checked yet"}</p></div>
                {d.paused && <Badge tone="bad">Paused</Badge>}
                <IconButton label={`Remove ${d.domain}`} className="-mr-2 hover:text-bad" onClick={() => setDel(d)}><Trash2 className="size-4" /></IconButton>
              </div>
              {d.paused && <Notice tone="bad" title="Paused" action={<Button size="sm" onClick={() => call.mutate({ action: "resume", params: { scope: "domain", id: d.id }, ok: "Domain resumed" })}>Resume</Button>}>{d.pause_reason}</Notice>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {CHECKS.every(([k]) => d[k] === null) ? <span className="text-[13px] text-muted">SPF, DKIM, DMARC and MX not checked yet</span> : CHECKS.map(([k, l]) => {
                  const v = d[k] as boolean | null;
                  return <span key={k} className={cx("inline-flex items-center gap-1 text-[13px] font-medium", v ? "text-ok" : v === false ? "text-bad" : "text-muted")}>{v ? <Check className="size-4" /> : v === false ? <X className="size-4" /> : <CircleHelp className="size-4" />}{l}{v ? <span className="sr-only"> passes</span> : v === false ? " missing" : " not checked"}</span>;
                })}
                <Button size="sm" variant="ghost" className="ml-auto" loading={call.isPending && call.variables?.params?.domain_id === d.id} onClick={() => call.mutate({ action: "dns_check", params: { domain_id: d.id }, ok: "DNS checked" })}><RefreshCw className="size-3.5" />Check again</Button>
              </div>
              {!d.is_primary && (
                <label className="flex items-center justify-between gap-4 text-sm">Most emails a day from this domain
                  <span className="w-20 shrink-0"><Input key={d.daily_cap} className="text-right tabular-nums" type="number" min={0} defaultValue={d.daily_cap} onBlur={(e) => { const v = Math.max(0, Math.round(Number(e.target.value))); if (v !== d.daily_cap) update.mutate({ id: d.id, patch: { daily_cap: v } }); }} /></span>
                </label>
              )}
            </div>
          ))}
        </Card>
      )}
      <Group title="Add a domain" className="space-y-1 py-4">
        <div className="flex items-end gap-2">
          <Field label="Domain name" className="min-w-0 flex-1"><Input placeholder="sutrajewels.in" autoCapitalize="none" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button disabled={!name.trim()} loading={add.isPending} onClick={() => add.mutate()}><Plus className="size-4" />Add</Button>
        </div>
        <label className="flex min-h-10 items-center gap-2.5 text-sm"><input type="checkbox" className="size-5 accent-maroon" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />It's my main website domain</label>
      </Group>
      <Confirm open={!!del} onClose={() => setDel(null)} danger title={`Remove ${del?.domain}?`} confirmLabel="Remove" loading={remove.isPending} onConfirm={() => del && remove.mutate(del.id)}
        body="Mailboxes on this domain stay connected but lose their domain link." />
    </Section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm"><span>{label}</span><span className="text-right">{children}</span></div>;
}

export function WhatsApp({ st }: { st: Any }) {
  const { put, call } = useSettingsActions();
  const wa = st.settings.whatsapp;
  const templates = useQuery({ queryKey: ["wa-templates"], queryFn: () => q<Any[]>(supabase.from("wa_templates").select("name, language, status, category").order("name")) });
  const setWa = (patch: Record<string, unknown>) => put("whatsapp", { ...wa, ...patch });
  const running = (a: string) => call.isPending && call.variables?.action === a;
  return (
    <Section title="WhatsApp" sub="How messages leave your new WhatsApp number."
      more="By hand: the app queues each message with its text ready and you send it from the phone (or Duet prepares it). Cloud API: the app sends approved templates by itself through Meta's WhatsApp Cloud API on the new number.">
      <Group className="py-4">
        <Segmented value={wa.send_mode} onChange={(v) => setWa({ send_mode: v })} options={[{ value: "manual", label: "By hand (phone)" }, { value: "api", label: "Cloud API" }]} />
        <p className="mt-3 text-[13px] leading-relaxed text-muted">{wa.send_mode === "api" ? "The app sends approved templates for you, inside your daily limit." : "Messages wait in Queues with the text ready. You send each one from the phone."}</p>
      </Group>
      {wa.send_mode === "api" && (
        <>
          <Group title="Health" className="divide-y divide-line py-1">
            <Fact label="Quality"><Badge tone={wa.quality_rating === "GREEN" ? "ok" : wa.quality_rating === "RED" ? "bad" : wa.quality_rating ? "warn" : "neutral"}>{wa.quality_rating ? String(wa.quality_rating).toLowerCase() : "unknown"}</Badge></Fact>
            <Fact label="Meta's message limit">{wa.messaging_limit ?? "unknown"}</Fact>
            <div className="flex flex-wrap gap-2 py-3">
              <Button size="sm" loading={running("wa_refresh_status")} onClick={() => call.mutate({ action: "wa_refresh_status", ok: "Status refreshed" })}><RefreshCw className="size-3.5" />Refresh status</Button>
              <Button size="sm" loading={running("wa_sync_templates")} onClick={() => call.mutate({ action: "wa_sync_templates", ok: "Templates synced" }, { onSuccess: () => templates.refetch() })}><RefreshCw className="size-3.5" />Get templates</Button>
            </div>
          </Group>
          <LoadError query={templates} />
          {(templates.data ?? []).length > 0 && (
            <Group title="Templates" className="divide-y divide-line py-1">
              {templates.data!.map((t) => <div key={`${t.name}-${t.language}`} className="flex items-center gap-3 py-3 text-sm"><span className="min-w-0 flex-1"><span className="block break-words">{t.name}</span><span className="block text-xs text-muted">{t.language}, {String(t.category ?? "").toLowerCase()}</span></span><Badge tone={t.status === "APPROVED" ? "ok" : "neutral"}>{String(t.status).toLowerCase()}</Badge></div>)}
            </Group>
          )}
          <Group title="Connection" className="space-y-4 py-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextSetting label="Phone number ID" value={wa.phone_number_id} onSave={(v) => setWa({ phone_number_id: v.trim() })} />
              <TextSetting label="WhatsApp Business Account ID" value={wa.waba_id} onSave={(v) => setWa({ waba_id: v.trim() })} />
              <TextSetting label="Meta app ID" value={wa.app_id} onSave={(v) => setWa({ app_id: v.trim() })} />
              <TextSetting label="Display number" value={wa.display_phone} onSave={(v) => setWa({ display_phone: v.trim() })} />
            </div>
            <SecretField st={st} name="wa_access_token" label="Access token (system user, permanent)" />
            <SecretField st={st} name="wa_app_secret" label="App secret (checks webhook signatures)" />
            <SecretField st={st} name="wa_verify_token" label="Webhook verify token (any phrase you choose)" />
            <CopyField label="Webhook URL (Meta app → WhatsApp → Configuration)" text={st.webhooks.whatsapp} />
          </Group>
          <Notice>The first message to a store must be an approved template. Free text works only within 24 hours of their last message. Check Meta's current rules before moving a number that's already on the WhatsApp phone app.</Notice>
        </>
      )}
    </Section>
  );
}

export function InstagramSection({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const ig = st.settings.instagram;
  return (
    <Section title="Instagram" sub="Replies to your DMs show in the Inbox. New DMs go out by hand."
      more="Replies arrive through Meta's webhook. New DMs go out from the DM queue (you, or Duet in its browser after you log in yourself), inside the daily DM limit.">
      <Notice tone="warn" title="Keep your password to yourself">Never give the Instagram password to anyone, Duet included.</Notice>
      <Group title="Account" className="grid gap-4 py-4 sm:grid-cols-2">
        <TextSetting label="Username" value={ig.username} onSave={(v) => put("instagram", { ...ig, username: v.trim().replace(/^@/, "") })} />
        <TextSetting label="Instagram account ID (professional account)" value={ig.ig_user_id} onSave={(v) => put("instagram", { ...ig, ig_user_id: v.trim() })} />
      </Group>
      <Group title="Connection to Meta" className="space-y-4 py-4">
        <SecretField st={st} name="ig_access_token" label="Access token" />
        <SecretField st={st} name="ig_app_secret" label="App secret" />
        <SecretField st={st} name="ig_verify_token" label="Webhook verify token" />
        <CopyField label="Webhook URL" text={st.webhooks.instagram} />
      </Group>
    </Section>
  );
}
