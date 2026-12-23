import { useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, Bot, Check, Circle, Clock, Globe, KeyRound, LifeBuoy, LogOut, Mail, MessageCircle, MessageSquareText, Pause, Play, Plus, RefreshCw, Send, ShieldAlert, SlidersHorizontal, Sparkles, Trash2, Type, UserX } from "lucide-react";
import { api } from "../lib/api";
import { q, supabase } from "../lib/supabase";
import { useSaveSetting, useStatus } from "../lib/hooks";
import type { Domain, Sender } from "../lib/types";
import { dateTime, errorText, num } from "../lib/format";
import { currentSubscription, disablePush, enablePush, isIos, isStandalone, pushSupported } from "../lib/push";
import { Page, PageHeader } from "../components/Layout";
import { OperatorStatus, type OperatorInfo } from "../components/operator";
import { Badge, Button, Card, Confirm, CopyButton, Field, Input, Loading, Modal, Segmented, Select, Textarea, Toggle, cx, useToast, Instagram } from "../components/ui";

// deno-lint-ignore no-explicit-any
type Any = any;

const CHECK_ANCHOR: Record<string, string> = {
  domain: "domains", dns: "domains", mailbox: "mailboxes", cold: "mailboxes", verifier: "verifier", push: "notifications",
  cron: "scheduler", agent: "duet", backup: "backup", whatsapp: "whatsapp", instagram: "instagram", footer: "content",
};
const NOTIFY_LABEL: Record<string, string> = {
  new_reply: "Every new reply", interested: "A store sounds interested", draft_ready: "A reply draft is waiting for you",
  auto_pause: "Sending was paused (bounces, limits, Duet)", wa_quality: "WhatsApp quality or limit changed",
  suspicious_stores: "Suspicious stores to review", operator: "Duet stopped or came back (backup took over)",
  daily_summary: "Daily summary (9 pm)",
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function useSettingsActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const save = useSaveSetting();
  const put = (key: string, value: unknown, msg = "Saved") =>
    save.mutate({ key, value }, { onSuccess: () => toast.ok(msg), onError: (e) => toast.bad(errorText(e)) });
  const call = useMutation({
    mutationFn: ({ action, params }: { action: string; params?: Record<string, unknown>; ok?: string }) => api(action, params ?? {}),
    onSuccess: (_r, v) => { if (v.ok) toast.ok(v.ok); qc.invalidateQueries({ queryKey: ["status"] }); qc.invalidateQueries({ queryKey: ["senders"] }); qc.invalidateQueries({ queryKey: ["domains"] }); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return { put, call, toast, qc };
}

export default function Settings() {
  const status = useStatus();
  const loc = useLocation();
  useEffect(() => {
    if (!status.data || !loc.hash) return;
    const el = document.getElementById(loc.hash.slice(1));
    if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }, [status.data, loc.hash]);
  if (status.isLoading) return <Loading />;
  if (!status.data) return (
    <Page>
      <Card className="space-y-3 p-4 text-sm">
        <p className="text-bad">{errorText(status.error)}</p>
        <Button variant="primary" loading={status.isFetching} onClick={() => void status.refetch()}>Try again</Button>
      </Card>
    </Page>
  );
  const st = status.data as Any;
  return (
    <>
      <PageHeader title="Settings" sub="Everything is saved as you go" />
      <Page className="space-y-4">
        {st.mock_providers && <Card className="border-warn/50 bg-warn-soft p-3 text-sm">Test mode: emails, WhatsApp and Instagram are simulated. Nothing leaves this server.</Card>}
        <Checklist st={st} />
        <Sending st={st} />
        <Duet st={st} />
        <Backup st={st} />
        <QuickReplies st={st} />
        <Limits st={st} />
        <Domains />
        <Mailboxes st={st} />
        <WhatsApp st={st} />
        {(st.settings.dm_daily_cap ?? 0) > 0 && <InstagramSection st={st} />}
        <Notifications st={st} />
        <Verifier st={st} />
        <Content st={st} />
        <Dnc />
        <Scheduler st={st} />
        <Account />
      </Page>
    </>
  );
}

function Section({ id, icon, title, sub, children, right }: { id: string; icon: ReactNode; title: string; sub?: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-20 p-4">
      <div className="mb-3 flex items-start gap-3">
        <div className="mt-0.5 text-maroon">{icon}</div>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold leading-tight">{title}</h2>
          {sub && <p className="mt-0.5 text-xs leading-relaxed text-muted">{sub}</p>}
        </div>
        {right}
      </div>
      <div className="space-y-3">{children}</div>
    </Card>
  );
}

function TextSetting({ label, hint, value, onSave, type = "text", area, placeholder, rows = 4 }: {
  label: ReactNode; hint?: ReactNode; value: string | number | null | undefined; onSave: (v: string) => void; type?: string; area?: boolean; placeholder?: string; rows?: number;
}) {
  const initial = value === null || value === undefined ? "" : String(value);
  const [v, setV] = useState(initial);
  useEffect(() => setV(initial), [initial]);
  const changed = v !== initial;
  return (
    <Field label={label} hint={hint}>
      <div className={cx("flex gap-2", area && "flex-col")}>
        {area
          ? <Textarea rows={rows} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} />
          : <Input type={type} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && changed) onSave(v); }} />}
        {changed && <div className="flex gap-2"><Button variant="primary" onClick={() => onSave(v)}>Save</Button>{area && <Button variant="ghost" onClick={() => setV(initial)}>Undo</Button>}</div>}
      </div>
    </Field>
  );
}

function SecretField({ st, name, label, hint }: { st: Any; name: string; label: string; hint?: ReactNode }) {
  const { call } = useSettingsActions();
  const [v, setV] = useState("");
  const saved = st.secrets.includes(name);
  const env = st.env_secrets.includes(name);
  return (
    <Field label={<span className="flex items-center gap-1.5">{label}{saved ? <Badge tone="ok"><Check className="size-3" />saved</Badge> : env ? <Badge tone="ok">set on the server</Badge> : <Badge>not set</Badge>}</span>} hint={hint}>
      <div className="flex gap-2">
        <Input type="password" autoComplete="off" spellCheck={false} placeholder={saved ? "Saved. Paste a new one to replace it" : "Paste it here"} value={v} onChange={(e) => setV(e.target.value)} />
        <Button disabled={!v.trim()} loading={call.isPending && call.variables?.params?.name === name && !!call.variables?.params?.value}
          onClick={() => call.mutate({ action: "set_secret", params: { name, value: v.trim() }, ok: `${label} saved` }, { onSuccess: () => setV("") })}>Save</Button>
        {saved && <Button variant="ghost" onClick={() => call.mutate({ action: "set_secret", params: { name, value: "" }, ok: `${label} removed` })} aria-label={`Remove ${label}`}><Trash2 className="size-4" /></Button>}
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------------------

function Checklist({ st }: { st: Any }) {
  const items = st.checklist as { key: string; label: string; done: boolean }[];
  const left = items.filter((i) => !i.done).length;
  return (
    <Section id="setup" icon={<Sparkles className="size-5" />} title={left ? `Setup: ${left} of ${items.length} left` : "Setup complete"} sub="Tap a step to jump to it.">
      <div className="divide-y divide-line">
        {items.map((i) => (
          <a key={i.key} href={`#${CHECK_ANCHOR[i.key] ?? "setup"}`} className="flex items-center gap-3 py-2 text-sm">
            {i.done ? <Check className="size-4 shrink-0 text-ok" aria-label="Done" /> : <Circle className="size-4 shrink-0 text-muted" aria-label="To do" />}
            <span className={cx("flex-1", i.done && "text-muted")}>{i.label}</span>
          </a>
        ))}
      </div>
    </Section>
  );
}

function Sending({ st }: { st: Any }) {
  const { call } = useSettingsActions();
  const s = st.settings;
  const [killAsk, setKillAsk] = useState(false);
  const dmPaused = s.dm_paused_until && new Date(s.dm_paused_until).getTime() > Date.now();
  return (
    <Section id="sending" icon={<ShieldAlert className="size-5" />} title="Sending controls" sub="Pausing works at once. Duet can pause, but only you can resume what you or the system paused, or turn the kill switch off.">
      {s.kill_switch ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-bad-soft p-3">
          <AlertTriangle className="size-5 text-bad" />
          <div className="flex-1 text-sm"><b className="text-bad">Everything is paused</b>{s.kill_switch_by ? <span className="text-muted"> (by {s.kill_switch_by === "agent" ? "Duet" : "you"})</span> : null}. No email, WhatsApp or DM goes out.</div>
          <Button variant="primary" loading={call.isPending} onClick={() => call.mutate({ action: "resume", params: { scope: "all" }, ok: "Sending resumed" })}><Play className="size-4" />Resume everything</Button>
        </div>
      ) : (
        <Button variant="danger" className="w-full" onClick={() => setKillAsk(true)}><Pause className="size-4" />Pause everything (kill switch)</Button>
      )}
      <div className="divide-y divide-line">
        {(["email", "whatsapp", "instagram"] as const).map((ch) => (
          <Toggle key={ch} checked={!s.channel_paused?.[ch]} disabled={call.isPending}
            label={`${ch === "email" ? "Email" : ch === "whatsapp" ? "WhatsApp" : "Instagram DMs"} sending`}
            sub={s.channel_paused?.[ch] ? `Paused${s.channel_paused_by?.[ch] === "agent" ? " by Duet" : ""}` : "On"}
            onChange={(on) => call.mutate(on
              ? { action: "resume", params: { scope: "channel", channel: ch }, ok: "Resumed" }
              : { action: "pause", params: { scope: "channel", channel: ch, reason: "Paused by owner" }, ok: "Paused" })} />
        ))}
      </div>
      {dmPaused ? (
        <div className="flex items-center gap-3 rounded-xl bg-warn-soft p-3 text-sm">
          <Clock className="size-4 text-warn" />
          <span className="flex-1">DM queue paused until {dateTime(s.dm_paused_until)} (Instagram warning safety pause)</span>
          <Button size="sm" onClick={() => call.mutate({ action: "resume", params: { scope: "dm_queue" }, ok: "DM queue resumed" })}>Resume</Button>
        </div>
      ) : (
        <Button size="sm" variant="ghost" className="h-auto! whitespace-normal! py-2 text-left" onClick={() => call.mutate({ action: "pause", params: { scope: "dm_queue", hours: 48, reason: "Paused by owner" }, ok: "DM queue paused for 48 hours" })}>
          <Pause className="size-4 shrink-0" />Pause the DM queue for 48 hours (use after an Instagram warning)
        </Button>
      )}
      <Confirm open={killAsk} onClose={() => setKillAsk(false)} danger title="Pause everything?" confirmLabel="Pause everything" loading={call.isPending}
        onConfirm={() => call.mutate({ action: "pause", params: { scope: "all", reason: "Kill switch by owner" }, ok: "Everything is paused" }, { onSuccess: () => setKillAsk(false) })}
        body="No email, WhatsApp message or DM will go out until you resume. Replies still come in, and Duet can still read and draft." />
    </Section>
  );
}

function Duet({ st }: { st: Any }) {
  const { put, call } = useSettingsActions();
  const s = st.settings;
  const c = st.connector;
  const [shown, setShown] = useState<null | { key: string; header_value: string; mcp_url: string }>(null);
  const [regenAsk, setRegenAsk] = useState(false);
  const [revokeAsk, setRevokeAsk] = useState(false);
  const generate = () => call.mutate({ action: "regenerate_agent_key", ok: "New agent key created" }, { onSuccess: (r) => { setShown(r as Any); setRegenAsk(false); } });
  return (
    <Section id="duet" icon={<Bot className="size-5" />} title="Claude Duet (agent connector)"
      sub="Duet reads every conversation, sorts replies, writes drafts, researches stores and works the DM queue through this connector. The sending, the limits and the safety rules stay in this app."
      right={c.has_key ? <Badge tone="ok">key active</Badge> : <Badge tone="warn">not connected</Badge>}>
      <Field label="Connector URL (MCP)"><div className="flex gap-2"><Input readOnly value={c.mcp_url} onFocus={(e) => e.target.select()} /><CopyButton text={c.mcp_url} /></div></Field>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink/80">
        <li>Create the agent key below and copy it (it's shown once).</li>
        <li>In Claude: <b>Customize → Connectors → Add custom connector</b>. Name it <b>SUTRA Command Center</b> and paste the URL above.</li>
        <li>Choose the <b>API key</b> sign-in, header name <code className="rounded bg-sand px-1">authorization</code>, value <code className="rounded bg-sand px-1">Bearer &lt;your key&gt;</code>.</li>
        <li>In the connector's tool permissions, keep <b>send_approved_draft</b> and <b>resume_sending</b> on asking for your approval.</li>
        <li>Give Duet the SUTRA skill and the daily routine (see the Duet guide in the project files).</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" loading={call.isPending && call.variables?.action === "regenerate_agent_key"} onClick={() => (c.has_key ? setRegenAsk(true) : generate())}>
          <KeyRound className="size-4" />{c.has_key ? "Replace the key" : "Create agent key"}
        </Button>
        {c.has_key && <Button variant="ghost" className="text-bad" onClick={() => setRevokeAsk(true)}>Disconnect Duet</Button>}
      </div>
      <div className="divide-y divide-line border-t border-line pt-1">
        <div className="py-2">
          <div className="mb-1.5 text-sm">How replies get sent</div>
          <Segmented value={s.agent_send_mode} onChange={(v) => put("agent_send_mode", v)} options={[
            { value: "chat", label: "After my OK in chat" },
            { value: "app_only", label: "Only I send" },
          ]} />
          <p className="mt-1.5 text-xs text-muted">{s.agent_send_mode === "chat"
            ? "Duet may send a draft only after you approve that exact draft in your chat with it. Everything still goes through the app's limits and do-not-contact checks."
            : "Duet can read and write drafts, but every send is your tap in the Inbox."}</p>
        </div>
        <Toggle checked={!!s.agent_can_enroll_running} onChange={(v) => put("agent_can_enroll_running", v)} label="Let Duet add leads to a running campaign" sub="Off: Duet can add leads and draft campaigns, but only you put stores into a live sequence. Launching a campaign is always your tap." />
      </div>
      <Modal open={!!shown} onClose={() => setShown(null)} title="Your agent key" footer={<Button variant="primary" onClick={() => setShown(null)}>I've copied it</Button>}>
        {shown && (
          <div className="space-y-3 text-sm">
            <div className="rounded-xl bg-warn-soft p-3 text-xs">Copy it now: it won't be shown again. Anyone with this key can act as Duet, so paste it only into Claude's connector settings, never into a chat.</div>
            <Field label="Header value (paste this in the connector's API key field)"><div className="flex gap-2"><Input readOnly value={shown.header_value} onFocus={(e) => e.target.select()} /><CopyButton text={shown.header_value} /></div></Field>
            <Field label="Key only"><div className="flex gap-2"><Input readOnly value={shown.key} onFocus={(e) => e.target.select()} /><CopyButton text={shown.key} /></div></Field>
            <Field label="Connector URL"><div className="flex gap-2"><Input readOnly value={shown.mcp_url} /><CopyButton text={shown.mcp_url} /></div></Field>
          </div>
        )}
      </Modal>
      <Confirm open={regenAsk} onClose={() => setRegenAsk(false)} title="Replace the agent key?" confirmLabel="Replace key" loading={call.isPending} onConfirm={generate}
        body="The current key stops working at once. Paste the new one into Duet's connector settings." />
      <Confirm open={revokeAsk} onClose={() => setRevokeAsk(false)} danger title="Disconnect Duet?" confirmLabel="Disconnect" loading={call.isPending}
        onConfirm={() => call.mutate({ action: "revoke_agent_key", ok: "Duet disconnected" }, { onSuccess: () => setRevokeAsk(false) })}
        body="The key is deleted and Duet loses access at once. Nothing else changes." />
    </Section>
  );
}

function Limits({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const s = st.settings;
  const n = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  const bh = s.business_hours;
  const toggleDay = (key: "india_days" | "intl_days", d: number) => {
    const cur: number[] = bh[key] ?? [];
    put("business_hours", { ...bh, [key]: cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort() });
  };
  return (
    <Section id="limits" icon={<SlidersHorizontal className="size-5" />} title="Daily limits and schedule" sub="The app spreads every send across the day inside these limits, at each store's local business hours.">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextSetting label="Daily touch target (all channels)" type="number" value={s.daily_touch_target} onSave={(v) => put("daily_touch_target", n(v, 0, 5000))} />
        <TextSetting label="Most emails per day (all mailboxes)" type="number" value={s.global_email_cap} onSave={(v) => put("global_email_cap", n(v, 0, 5000))} hint="Each mailbox also has its own warm-up cap, so the real number can be lower." />
        <TextSetting label="WhatsApp messages per day" type="number" value={s.wa_daily_cap} onSave={(v) => put("wa_daily_cap", n(v, 0, 1000))} hint="Start low on a new number: 20 to 30 a day." />
        <TextSetting label="Instagram DMs per day" type="number" value={s.dm_daily_cap} onSave={(v) => put("dm_daily_cap", n(v, 0, 200))} hint="30 to 40 new DMs a day is the safe zone." />
        <TextSetting label="Stores to complete per day (research)" type="number" value={s.research_target_completed} onSave={(v) => put("research_target_completed", n(v, 0, 1000))} />
        <TextSetting label="Catch-all emails allowed (share of a day's emails)" type="number" value={Math.round(s.catch_all_share * 100)} onSave={(v) => put("catch_all_share", n(v, 0, 50) / 100)} hint="Percent. Catch-all addresses can't be fully verified." />
      </div>
      <Field label={`Region mix: India ${s.region_split.india}% · international ${s.region_split.international}%`}>
        <input type="range" min={0} max={100} step={5} defaultValue={s.region_split.india} className="w-full accent-maroon"
          onMouseUp={(e) => { const v = Number((e.target as HTMLInputElement).value); put("region_split", { india: v, international: 100 - v }); }}
          onTouchEnd={(e) => { const v = Number((e.target as HTMLInputElement).value); put("region_split", { india: v, international: 100 - v }); }}
          onKeyUp={(e) => { const v = Number((e.target as HTMLInputElement).value); put("region_split", { india: v, international: 100 - v }); }} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <TextSetting label="Business hours start (store's time)" type="time" value={bh.start} onSave={(v) => put("business_hours", { ...bh, start: v })} />
        <TextSetting label="Business hours end" type="time" value={bh.end} onSave={(v) => put("business_hours", { ...bh, end: v })} />
        <TextSetting label="WhatsApp from (store's time)" type="time" value={s.wa_hours.start} onSave={(v) => put("wa_hours", { ...s.wa_hours, start: v })} />
        <TextSetting label="WhatsApp until" type="time" value={s.wa_hours.end} onSave={(v) => put("wa_hours", { ...s.wa_hours, end: v })} />
      </div>
      {(["india_days", "intl_days"] as const).map((key) => (
        <Field key={key} group label={key === "india_days" ? "Sending days for India" : "Sending days for international stores"}>
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((d, i) => (
              <button key={d} type="button" onClick={() => toggleDay(key, i)} aria-pressed={(bh[key] ?? []).includes(i)}
                className={cx("rounded-full border px-3 py-1 text-xs", (bh[key] ?? []).includes(i) ? "border-maroon bg-maroon-soft text-maroon" : "border-line text-muted")}>{d}</button>
            ))}
          </div>
        </Field>
      ))}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextSetting label="Rest days after a store finishes a sequence" type="number" value={s.pause_days_after_sequence} onSave={(v) => put("pause_days_after_sequence", n(v, 0, 365))} />
        <TextSetting label="Instagram DMs expire after (days)" type="number" value={s.manual_queue_expiry_days} onSave={(v) => put("manual_queue_expiry_days", n(v, 1, 30))} />
      </div>
    </Section>
  );
}

function Domains() {
  const { call, toast, qc } = useSettingsActions();
  const domains = useQuery({ queryKey: ["domains"], queryFn: () => q<Domain[]>(supabase.from("domains").select("*").order("created_at")) });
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
  const mark = (v: boolean | null, label: string) => <Badge tone={v ? "ok" : v === false ? "bad" : "neutral"}>{v ? <Check className="size-3" /> : null}{label}{v === false ? " missing" : v === null ? " ?" : ""}</Badge>;
  return (
    <Section id="domains" icon={<Globe className="size-5" />} title="Sending domains"
      sub="Send cold email from a second domain (for example sutrajewels.in), never from your main website domain, so a bad day can't hurt the main one. A domain whose DNS check fails is paused automatically.">
      {(domains.data ?? []).map((d) => (
        <div key={d.id} className="rounded-xl border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{d.domain}</span>
            {d.is_primary && <Badge tone="maroon">main domain: no cold email</Badge>}
            {d.paused && <Badge tone="bad">paused</Badge>}
            <div className="ml-auto flex gap-1">
              <Button size="sm" variant="ghost" loading={call.isPending && call.variables?.params?.domain_id === d.id} onClick={() => call.mutate({ action: "dns_check", params: { domain_id: d.id }, ok: "DNS checked" })}><RefreshCw className="size-3.5" />Check DNS</Button>
              <Button size="sm" variant="ghost" onClick={() => setDel(d)} aria-label={`Remove ${d.domain}`}><Trash2 className="size-4" /></Button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">{mark(d.spf_ok, "SPF")}{mark(d.dkim_ok, "DKIM")}{mark(d.dmarc_ok, "DMARC")}{mark(d.mx_ok, "MX")}
            {d.last_dns_check_at && <span className="text-xs text-muted">checked {dateTime(d.last_dns_check_at)}</span>}</div>
          {d.paused && <div className="mt-2 flex items-center gap-2 text-xs text-bad">{d.pause_reason}<Button size="sm" className="ml-auto" onClick={() => call.mutate({ action: "resume", params: { scope: "domain", id: d.id }, ok: "Domain resumed" })}>Resume</Button></div>}
          {!d.is_primary && (
            <div className="mt-2 flex items-center gap-2 text-sm">
              <span className="text-muted">Daily cap for this domain</span>
              <Input className="h-8 w-20" type="number" defaultValue={d.daily_cap} onBlur={(e) => { const v = Math.max(0, Math.round(Number(e.target.value))); if (v !== d.daily_cap) update.mutate({ id: d.id, patch: { daily_cap: v } }); }} />
            </div>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Add a domain" className="min-w-48 flex-1"><Input placeholder="sutrajewels.in" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-maroon" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />It's my main website domain</label>
        <Button variant="primary" disabled={!name.trim()} loading={add.isPending} onClick={() => add.mutate()}><Plus className="size-4" />Add</Button>
      </div>
      <Confirm open={!!del} onClose={() => setDel(null)} danger title={`Remove ${del?.domain}?`} confirmLabel="Remove" loading={remove.isPending} onConfirm={() => del && remove.mutate(del.id)}
        body="Mailboxes on this domain stay connected but lose their domain link." />
    </Section>
  );
}

function Mailboxes({ st }: { st: Any }) {
  const { put, call, toast, qc } = useSettingsActions();
  const s = st.settings;
  const senders = useQuery({ queryKey: ["senders"], queryFn: () => q<Sender[]>(supabase.from("sender_stats").select("*").order("created_at")) });
  const domains = useQuery({ queryKey: ["domains"], queryFn: () => q<Domain[]>(supabase.from("domains").select("*").order("created_at")) });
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
  const num0 = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  return (
    <Section id="mailboxes" icon={<Mail className="size-5" />} title="Mailboxes"
      sub="Connect Google Workspace or Microsoft 365 mailboxes on your sending domain. New mailboxes warm up first: turn cold sending on after about 2 weeks, then each one ramps from 8 to 30 emails a day.">
      {(senders.data ?? []).map((m) => (
        <div key={m.id} className="space-y-2 rounded-xl border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{m.email}</span>
            <Badge>{m.provider === "microsoft365" ? "Microsoft 365" : m.provider === "gmail" ? "Google" : m.provider}</Badge>
            {m.token_status === "error" && <Badge tone="bad">needs reconnecting</Badge>}
            {m.paused && <Badge tone="bad">paused</Badge>}
            {m.domain_paused && <Badge tone="bad">domain paused</Badge>}
            <span className="ml-auto text-xs text-muted">{m.sent_today}/{m.today_cap} today · warm-up day {m.warmup_day} · bounces {m.bounces_last100}/{m.sends_last100}</span>
          </div>
          {m.token_error && <div className="text-xs text-bad">{m.token_error}</div>}
          {m.paused && <div className="flex items-center gap-2 text-xs text-bad">{m.pause_reason}<Button size="sm" className="ml-auto" onClick={() => call.mutate({ action: "resume", params: { scope: "sender", id: m.id }, ok: "Mailbox resumed" })}>Resume</Button></div>}
          <Toggle checked={m.cold_enabled} onChange={(v) => (v ? setColdAsk(m) : upd.mutate({ id: m.id, patch: { cold_enabled: false } }))}
            label="Cold sending" sub={m.cold_enabled ? `On: today's cap is ${m.today_cap}` : "Off: replies and follow-ups only"} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Field label="Warm-up">
              <Select value={m.warmup_status} onChange={(e) => upd.mutate({ id: m.id, patch: { warmup_status: e.target.value } })} options={[{ value: "warming", label: "Warming up" }, { value: "ready", label: "Ready" }, { value: "off", label: "No warm-up tool" }]} />
            </Field>
            <Field label="Domain">
              <Select value={m.domain_id ?? ""} onChange={(e) => upd.mutate({ id: m.id, patch: { domain_id: e.target.value || null } })} options={[{ value: "", label: "–" }, ...(domains.data ?? []).map((d) => ({ value: d.id, label: d.domain }))]} />
            </Field>
            <Field label="Start cap / max"><div className="flex gap-1">
              <Input type="number" className="px-2" defaultValue={m.base_cap} onBlur={(e) => num0(e.target.value) !== m.base_cap && upd.mutate({ id: m.id, patch: { base_cap: num0(e.target.value) } })} />
              <Input type="number" className="px-2" defaultValue={m.max_cap} onBlur={(e) => num0(e.target.value) !== m.max_cap && upd.mutate({ id: m.id, patch: { max_cap: Math.min(60, num0(e.target.value)) } })} />
            </div></Field>
            <Field label="Add per step / every N days"><div className="flex gap-1">
              <Input type="number" className="px-2" defaultValue={m.ramp_step} onBlur={(e) => num0(e.target.value) !== m.ramp_step && upd.mutate({ id: m.id, patch: { ramp_step: num0(e.target.value) } })} />
              <Input type="number" className="px-2" defaultValue={m.ramp_every_days} onBlur={(e) => num0(e.target.value) !== m.ramp_every_days && upd.mutate({ id: m.id, patch: { ramp_every_days: Math.max(1, num0(e.target.value)) } })} />
            </div></Field>
            <Field label="Gap between emails (min)"><div className="flex gap-1">
              <Input type="number" className="px-2" defaultValue={m.min_gap_minutes} onBlur={(e) => num0(e.target.value) !== m.min_gap_minutes && upd.mutate({ id: m.id, patch: { min_gap_minutes: Math.max(1, num0(e.target.value)) } })} />
              <Input type="number" className="px-2" defaultValue={m.max_gap_minutes} onBlur={(e) => num0(e.target.value) !== m.max_gap_minutes && upd.mutate({ id: m.id, patch: { max_gap_minutes: Math.max(1, num0(e.target.value)) } })} />
            </div></Field>
          </div>
          <TextSetting label="Sender name" value={m.display_name} onSave={(v) => upd.mutate({ id: m.id, patch: { display_name: v.trim() || null } })} />
          <TextSetting label="Signature (plain text)" area rows={3} value={m.signature} onSave={(v) => upd.mutate({ id: m.id, patch: { signature: v.trim() || null } })} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { setTestFor(m); setTestTo(""); }}><Send className="size-3.5" />Send a test</Button>
            {m.token_status === "error" && <Button size="sm" onClick={() => connect(m.provider === "microsoft365" ? "microsoft365" : "gmail")}>Reconnect</Button>}
            {!m.paused && <Button size="sm" variant="ghost" onClick={() => call.mutate({ action: "pause", params: { scope: "sender", id: m.id, reason: "Paused by owner" }, ok: "Mailbox paused" })}><Pause className="size-3.5" />Pause</Button>}
            <Button size="sm" variant="ghost" className="ml-auto text-bad" onClick={() => setDel(m)}><Trash2 className="size-3.5" />Remove</Button>
          </div>
        </div>
      ))}
      <div className="rounded-xl bg-sand/50 p-3">
        <div className="mb-2 text-sm font-medium">Connect a mailbox</div>
        <Field label="Mailbox address (optional, pre-fills the sign-in)"><Input placeholder="raghav@sutrajewels.in" value={hint} onChange={(e) => setHint(e.target.value)} /></Field>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button loading={call.isPending && call.variables?.params?.provider === "gmail"} onClick={() => connect("gmail")}>Google Workspace</Button>
          <Button loading={call.isPending && call.variables?.params?.provider === "microsoft365"} onClick={() => connect("microsoft365")}>Microsoft 365</Button>
        </div>
      </div>
      <details className="rounded-xl border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium">Sign-in setup (one time: Google and Microsoft app keys)</summary>
        <div className="mt-3 space-y-3">
          <Field label="Redirect URI (paste this into both the Google and the Microsoft app)"><div className="flex gap-2"><Input readOnly value={st.webhooks.oauth_redirect} /><CopyButton text={st.webhooks.oauth_redirect} /></div></Field>
          <TextSetting label="Google OAuth client ID" value={s.google_oauth.client_id} onSave={(v) => put("google_oauth", { ...s.google_oauth, client_id: v.trim() })} />
          <SecretField st={st} name="google_client_secret" label="Google OAuth client secret" />
          <TextSetting label="Microsoft app (client) ID" value={s.microsoft_oauth.client_id} onSave={(v) => put("microsoft_oauth", { ...s.microsoft_oauth, client_id: v.trim() })} />
          <TextSetting label="Microsoft tenant" hint="Leave as common unless your IT says otherwise." value={s.microsoft_oauth.tenant} onSave={(v) => put("microsoft_oauth", { ...s.microsoft_oauth, tenant: v.trim() || "common" })} />
          <SecretField st={st} name="microsoft_client_secret" label="Microsoft client secret" />
          <TextSetting label="Ignore warm-up emails whose subject contains (comma separated)" value={(s.warmup_filter ?? []).join(", ")}
            onSave={(v) => put("warmup_filter", v.split(",").map((x) => x.trim()).filter(Boolean))} hint="Your warm-up tool's tag, so warm-up mail never shows up in the Inbox." />
        </div>
      </details>
      <Modal open={!!testFor} onClose={() => setTestFor(null)} title={`Test ${testFor?.email ?? ""}`}
        footer={<><Button onClick={() => setTestFor(null)}>Cancel</Button><Button variant="primary" loading={call.isPending} onClick={() => testFor && call.mutate({ action: "test_mailbox", params: { sender_id: testFor.id, to: testTo.trim() || undefined }, ok: "Test email sent" }, { onSuccess: () => setTestFor(null) })}>Send test</Button></>}>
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

function WhatsApp({ st }: { st: Any }) {
  const { put, call } = useSettingsActions();
  const wa = st.settings.whatsapp;
  const templates = useQuery({ queryKey: ["wa-templates"], queryFn: () => q<Any[]>(supabase.from("wa_templates").select("name, language, status, category").order("name")) });
  const setWa = (patch: Record<string, unknown>) => put("whatsapp", { ...wa, ...patch });
  return (
    <Section id="whatsapp" icon={<MessageCircle className="size-5" />} title="WhatsApp (new SIM)"
      sub="Manual mode: the app queues each message with its text ready and you send it from the phone (or Duet prepares it). API mode: the app sends approved templates through WhatsApp Cloud API on the new number.">
      <Segmented value={wa.send_mode} onChange={(v) => setWa({ send_mode: v })} options={[{ value: "manual", label: "Manual (phone)" }, { value: "api", label: "Cloud API" }]} />
      {wa.send_mode === "api" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextSetting label="Phone number ID" value={wa.phone_number_id} onSave={(v) => setWa({ phone_number_id: v.trim() })} />
            <TextSetting label="WhatsApp Business Account ID" value={wa.waba_id} onSave={(v) => setWa({ waba_id: v.trim() })} />
            <TextSetting label="Meta app ID" value={wa.app_id} onSave={(v) => setWa({ app_id: v.trim() })} />
            <TextSetting label="Display number" value={wa.display_phone} onSave={(v) => setWa({ display_phone: v.trim() })} />
          </div>
          <SecretField st={st} name="wa_access_token" label="Access token (system user, permanent)" />
          <SecretField st={st} name="wa_app_secret" label="App secret (checks webhook signatures)" />
          <SecretField st={st} name="wa_verify_token" label="Webhook verify token (any phrase you choose)" />
          <Field label="Webhook URL (Meta app → WhatsApp → Configuration)"><div className="flex gap-2"><Input readOnly value={st.webhooks.whatsapp} /><CopyButton text={st.webhooks.whatsapp} /></div></Field>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={wa.quality_rating === "GREEN" ? "ok" : wa.quality_rating === "RED" ? "bad" : wa.quality_rating ? "warn" : "neutral"}>quality {wa.quality_rating ?? "unknown"}</Badge>
            <Badge>limit {wa.messaging_limit ?? "unknown"}</Badge>
            <Button size="sm" variant="ghost" loading={call.isPending && call.variables?.action === "wa_refresh_status"} onClick={() => call.mutate({ action: "wa_refresh_status", ok: "Status refreshed" })}><RefreshCw className="size-3.5" />Refresh</Button>
            <Button size="sm" variant="ghost" loading={call.isPending && call.variables?.action === "wa_sync_templates"} onClick={() => call.mutate({ action: "wa_sync_templates", ok: "Templates synced" }, { onSuccess: () => templates.refetch() })}><RefreshCw className="size-3.5" />Sync templates</Button>
          </div>
          {(templates.data ?? []).length > 0 && (
            <div className="divide-y divide-line rounded-xl border border-line text-sm">
              {templates.data!.map((t) => <div key={`${t.name}-${t.language}`} className="flex items-center gap-2 px-3 py-1.5"><span className="flex-1 truncate">{t.name}</span><span className="text-xs text-muted">{t.language} · {t.category}</span><Badge tone={t.status === "APPROVED" ? "ok" : "neutral"}>{t.status}</Badge></div>)}
            </div>
          )}
          <p className="text-xs text-muted">The first message to a store must be an approved template. Free text works only within 24 hours of their last message. Check Meta's current rules before moving a number that's already on the WhatsApp phone app.</p>
        </>
      )}
    </Section>
  );
}

function InstagramSection({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const ig = st.settings.instagram;
  return (
    <Section id="instagram" icon={<Instagram className="size-5" />} title="Instagram"
      sub="Replies to DMs arrive through Meta's webhook and show in the Inbox. New DMs go out by hand from the DM queue (you, or Duet in its browser after you log in yourself), inside the daily DM limit. Never give the Instagram password to anyone, Duet included.">
      <div className="grid gap-3 sm:grid-cols-2">
        <TextSetting label="Instagram account ID (professional account)" value={ig.ig_user_id} onSave={(v) => put("instagram", { ...ig, ig_user_id: v.trim() })} />
        <TextSetting label="Username" value={ig.username} onSave={(v) => put("instagram", { ...ig, username: v.trim().replace(/^@/, "") })} />
      </div>
      <SecretField st={st} name="ig_access_token" label="Access token" />
      <SecretField st={st} name="ig_app_secret" label="App secret" />
      <SecretField st={st} name="ig_verify_token" label="Webhook verify token" />
      <Field label="Webhook URL"><div className="flex gap-2"><Input readOnly value={st.webhooks.instagram} /><CopyButton text={st.webhooks.instagram} /></div></Field>
    </Section>
  );
}

function Notifications({ st }: { st: Any }) {
  const { put, call, toast } = useSettingsActions();
  const s = st.settings;
  const sub = useQuery({ queryKey: ["push-sub"], queryFn: async () => !!(await currentSubscription()) });
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    try { await enablePush(st.vapid_public_key); toast.ok("Notifications are on for this device"); sub.refetch(); } catch (e) { toast.bad(errorText(e)); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true);
    try { await disablePush(); toast.ok("Turned off for this device"); sub.refetch(); } catch (e) { toast.bad(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Section id="notifications" icon={<Bell className="size-5" />} title="Notifications" sub={`${num(st.counts.push_devices)} device(s) receive alerts.`}>
      {!pushSupported() ? (
        <div className="rounded-xl bg-warn-soft p-3 text-sm">{isIos() && !isStandalone() ? "On iPhone: tap Share → Add to Home Screen, open SUTRA from the Home Screen, then come back here." : "This browser can't receive notifications. Use Chrome on Android, or the Home Screen app on iPhone."}</div>
      ) : sub.data ? (
        <div className="flex items-center gap-3 rounded-xl bg-ok-soft p-3 text-sm"><Check className="size-4 text-ok" /><span className="flex-1">On for this device</span><Button size="sm" variant="ghost" loading={busy} onClick={turnOff}>Turn off</Button></div>
      ) : (
        <Button variant="primary" className="w-full" loading={busy} onClick={turnOn}><Bell className="size-4" />Turn on notifications on this device</Button>
      )}
      <div className="divide-y divide-line">
        {Object.keys(NOTIFY_LABEL).map((k) => <Toggle key={k} checked={s.notify?.[k] !== false} onChange={(v) => put("notify", { ...s.notify, [k]: v })} label={NOTIFY_LABEL[k]} />)}
      </div>
      <Button size="sm" onClick={() => call.mutate({ action: "test_push", ok: "Test sent" })}>Send a test notification</Button>
      <details className="rounded-xl border border-line p-3 text-sm">
        <summary className="cursor-pointer font-medium">Telegram backup (optional)</summary>
        <div className="mt-3 space-y-3">
          <SecretField st={st} name="telegram_bot_token" label="Bot token (from @BotFather)" />
          <TextSetting label="Your chat ID" value={s.telegram_chat_id} onSave={(v) => put("telegram_chat_id", v.trim())} />
          <Button size="sm" onClick={() => call.mutate({ action: "test_telegram", ok: "Telegram test sent" })}>Send a Telegram test</Button>
        </div>
      </details>
    </Section>
  );
}

function Verifier({ st }: { st: Any }) {
  const { call } = useSettingsActions();
  return (
    <Section id="verifier" icon={<Check className="size-5" />} title="Email checking" sub="Every address is checked before its first email. Invalid ones are never sent; catch-all ones are limited. The free built-in check (address shape, throwaway domains, and a DNS lookup of the domain's mail servers) runs when no key is saved. A MillionVerifier key is optional and also spots dead mailboxes on a live domain.">
      <SecretField st={st} name="millionverifier_api_key" label="MillionVerifier API key" />
      <Button size="sm" loading={call.isPending && call.variables?.action === "verify_now"} onClick={() => call.mutate({ action: "verify_now", ok: "Checked the waiting addresses" })}>Check waiting addresses now</Button>
    </Section>
  );
}

const MODE_HINT: Record<string, string> = {
  auto: "Duet handles replies. If it goes quiet while replies wait, the free backup AI takes over; when Duet uses the connector again, it takes back over. You get a notification each time.",
  duet: "Only Duet. If Duet stops, replies wait until it's back or you answer them.",
  backup: "Only the free backup AI sorts and drafts replies, even while Duet runs. Duet can still research stores and work the DM queue.",
  manual: "No AI sorts or drafts replies. Clear replies are sorted by keywords, and quick replies help you answer fast.",
};

function Backup({ st }: { st: Any }) {
  const { put, call } = useSettingsActions();
  const cfg = st.settings.operator;
  const ai = st.settings.ai;
  const op = st.operator as OperatorInfo;
  const n = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));
  return (
    <Section id="backup" icon={<LifeBuoy className="size-5" />} title="Backup when Duet stops"
      sub="Duet uses your Claude plan. When the plan's usage limit is reached, the Claude app is closed or Duet is disconnected, the app's own free backup AI drafts replies instead. Nothing is ever sent without your tap.">
      <OperatorStatus op={op} />
      <Field label="Who handles replies" group>
        <Segmented value={cfg.mode} onChange={(v) => put("operator", { ...cfg, mode: v })} options={[
          { value: "auto", label: "Auto" },
          { value: "duet", label: "Duet only" },
          { value: "backup", label: "Backup AI" },
          { value: "manual", label: "Only me" },
        ]} />
      </Field>
      <p className="-mt-1 text-xs leading-relaxed text-muted">{MODE_HINT[cfg.mode] ?? ""}</p>
      {cfg.mode === "auto" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <TextSetting type="number" label="Duet counts as stopped after (minutes quiet)" value={cfg.offline_after_minutes}
            hint="Duet's routine calls the app many times a day; a long silence means it stopped."
            onSave={(v) => put("operator", { ...cfg, offline_after_minutes: n(v, 30, 1440) })} />
          <TextSetting type="number" label="…and a reply has waited (minutes)" value={cfg.reply_wait_minutes}
            hint="The backup only steps in when a store is actually waiting."
            onSave={(v) => put("operator", { ...cfg, reply_wait_minutes: n(v, 10, 1440) })} />
        </div>
      )}
      <div className="space-y-3 rounded-xl border border-line p-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium">Free backup AI <Badge tone="ok">free</Badge></div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Costs nothing: it runs on free AI keys. Get a Google Gemini key in a minute: open{" "}
            <a className="font-medium text-maroon underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>,
            sign in with Google, tap <b>Create API key</b>, copy it and paste it below. No card needed.
            If a key reaches its free daily limit, the backup rests until the limit resets and replies wait for you, with quick replies ready.
          </p>
        </div>
        <div className="divide-y divide-line rounded-xl bg-sand/40 text-sm">
          {(op.backup_providers ?? []).map((p) => (
            <div key={p.id} className="flex items-center gap-2 px-3 py-2">
              <span className="flex-1">{p.label}{p.model ? <span className="text-xs text-muted"> · {p.model}</span> : null}</span>
              {!p.saved ? <Badge tone="neutral">no key</Badge>
                : p.resting_until ? <Badge tone="warn">resting until {dateTime(p.resting_until)}</Badge>
                : <Badge tone="ok">ready</Badge>}
            </div>
          ))}
        </div>
        <SecretField st={st} name="gemini_api_key" label="Google Gemini API key (free)" />
        <SecretField st={st} name="groq_api_key" label="Groq API key (free, optional second key)" />
        <p className="-mt-1 text-xs leading-relaxed text-muted">
          Optional: a free Groq key from{" "}
          <a className="font-medium text-maroon underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a>{" "}
          takes over when the Gemini key is resting. On Google's free tier, Google may use what is sent to improve its products.
        </p>
        <div className="divide-y divide-line">
          <Toggle checked={ai.auto_classify} onChange={(v) => put("ai", { ...ai, auto_classify: v })} label="Sort replies" sub="Interested, question, not now, unsubscribe…" />
          <Toggle checked={ai.auto_draft} onChange={(v) => put("ai", { ...ai, auto_draft: v })} label="Draft an answer for each reply" sub="Drafts wait for your OK in the Inbox." />
        </div>
        <details className="rounded-xl border border-line p-3 text-sm">
          <summary className="cursor-pointer font-medium">More settings</summary>
          <div className="mt-3 space-y-3">
            <TextSetting label="Gemini model" value={ai.gemini_model ?? ""} placeholder="automatic" onSave={(v) => put("ai", { ...ai, gemini_model: v.trim() })} hint="Leave empty: the app picks a free model by itself." />
            <TextSetting label="Groq model" value={ai.groq_model ?? ""} placeholder="automatic" onSave={(v) => put("ai", { ...ai, groq_model: v.trim() })} hint="Leave empty: the app picks a free model by itself." />
            <TextSetting label="Brand brief (what the backup knows about SUTRA)" area rows={6} value={ai.brand_brief} onSave={(v) => put("ai", { ...ai, brand_brief: v })} />
          </div>
        </details>
      </div>
      <Button size="sm" loading={call.isPending && call.variables?.action === "operator_check"} onClick={() => call.mutate({ action: "operator_check", ok: "Checked" })}>
        <RefreshCw className="size-4" />Check now
      </Button>
    </Section>
  );
}

type Template = { id: string; label: string; body: string };

function QuickReplies({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const list = (st.settings.reply_templates ?? []) as Template[];
  const save = (next: Template[], msg = "Saved") => put("reply_templates", next, msg);
  return (
    <Section id="quick-replies" icon={<MessageSquareText className="size-5" />} title="Quick replies"
      sub={<>One tap fills the reply box in the Inbox, for when Duet and the backup are both off. <code className="rounded bg-sand px-1">{"{first_name}"}</code>, <code className="rounded bg-sand px-1">{"{store}"}</code>, <code className="rounded bg-sand px-1">{"{city}"}</code> and <code className="rounded bg-sand px-1">{"{wholesale_link}"}</code> are filled in for you.</>}>
      {list.length === 0 && <p className="text-sm text-muted">No quick replies yet.</p>}
      {list.map((t, i) => (
        <TemplateRow key={t.id} t={t}
          onSave={(nt) => save(list.map((x, j) => (j === i ? nt : x)))}
          onDelete={() => save(list.filter((_, j) => j !== i), "Removed")} />
      ))}
      <Button size="sm" onClick={() => save([...list, { id: crypto.randomUUID().slice(0, 8), label: "New reply", body: "Hi {first_name}, " }], "Added")}>
        <Plus className="size-4" />Add a quick reply
      </Button>
    </Section>
  );
}

function TemplateRow({ t, onSave, onDelete }: { t: Template; onSave: (t: Template) => void; onDelete: () => void }) {
  const [label, setLabel] = useState(t.label);
  const [body, setBody] = useState(t.body);
  useEffect(() => { setLabel(t.label); setBody(t.body); }, [t.label, t.body]);
  const changed = label !== t.label || body !== t.body;
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex gap-2">
        <Input value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Quick reply name" />
        <Button variant="ghost" onClick={onDelete} aria-label={`Remove ${t.label}`}><Trash2 className="size-4" /></Button>
      </div>
      <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} aria-label={`${t.label} text`} />
      {changed && (
        <div className="flex gap-2">
          <Button size="sm" variant="primary" disabled={!label.trim() || !body.trim()} onClick={() => onSave({ ...t, label: label.trim(), body: body.trim() })}>Save</Button>
          <Button size="sm" variant="ghost" onClick={() => { setLabel(t.label); setBody(t.body); }}>Undo</Button>
        </div>
      )}
    </div>
  );
}

function Content({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const s = st.settings;
  return (
    <Section id="content" icon={<Type className="size-5" />} title="Email details" sub="Added to every cold email. A real address and an easy opt-out keep you legal and out of spam.">
      <TextSetting label="Footer" area rows={4} value={s.footer_text} onSave={(v) => put("footer_text", v)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextSetting label="Your name (signs the emails)" value={s.owner_name} onSave={(v) => put("owner_name", v.trim())} />
        <TextSetting label="Wholesale page link ({wholesale_link})" value={s.wholesale_link} onSave={(v) => put("wholesale_link", v.trim())} placeholder="https://…" />
      </div>
      <TextSetting label="One-click unsubscribe address" value={s.unsubscribe_mailto} onSave={(v) => put("unsubscribe_mailto", v.trim())} placeholder="mailto:optout@sutrajewels.in?subject=unsubscribe" hint="Sent as the List-Unsubscribe header. Must start with mailto:" />
      <Toggle checked={!!s.email_capture_unknown} onChange={(v) => put("email_capture_unknown", v)} label="Save emails from unknown senders as new leads" sub="Off: mail from addresses that aren't leads is ignored." />
    </Section>
  );
}

function Dnc() {
  const { toast, qc } = useSettingsActions();
  const list = useQuery({ queryKey: ["dnc"], queryFn: () => q<{ id: string; kind: string; value: string; reason: string | null; created_at: string }[]>(supabase.from("dnc_list").select("*").order("created_at", { ascending: false }).limit(300)) });
  const [kind, setKind] = useState("email");
  const [value, setValue] = useState("");
  const add = useMutation({
    mutationFn: () => q(supabase.from("dnc_list").insert({ kind, value: value.trim(), reason: "Added by owner" })),
    onSuccess: () => { setValue(""); qc.invalidateQueries({ queryKey: ["dnc"] }); toast.ok("Added: they won't be contacted"); },
    onError: (e) => toast.bad(errorText(e).includes("duplicate") ? "Already on the list" : errorText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => q(supabase.from("dnc_list").delete().eq("id", id)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["dnc"] }); toast.ok("Removed from the list"); },
    onError: (e) => toast.bad(errorText(e)),
  });
  return (
    <Section id="dnc" icon={<UserX className="size-5" />} title="Do-not-contact list" sub="Anyone who says no, unsubscribes or bounces lands here automatically. Matching leads and stores are never contacted on any channel.">
      <div className="flex flex-wrap gap-2">
        <Select className="w-32" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: "email", label: "Email" }, { value: "domain", label: "Domain" }, { value: "phone", label: "Phone" }, { value: "instagram", label: "Instagram" }]} />
        <Input className="min-w-40 flex-1" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "domain" ? "example.com" : kind === "phone" ? "+91…" : kind === "instagram" ? "handle" : "name@store.com"} />
        <Button disabled={!value.trim()} loading={add.isPending} onClick={() => add.mutate()}><Plus className="size-4" />Add</Button>
      </div>
      <div className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line text-sm scroll-thin">
        {(list.data ?? []).length === 0 && <div className="p-3 text-muted">Nobody yet.</div>}
        {(list.data ?? []).map((d) => (
          <div key={d.id} className="flex items-center gap-2 px-3 py-1.5">
            <Badge>{d.kind}</Badge><span className="min-w-0 flex-1 truncate">{d.value}</span><span className="hidden text-xs text-muted sm:inline">{d.reason}</span>
            <button className="rounded-lg p-1 text-muted hover:bg-sand hover:text-bad" onClick={() => remove.mutate(d.id)} aria-label={`Remove ${d.value}`}><Trash2 className="size-3.5" /></button>
          </div>
        ))}
      </div>
    </Section>
  );
}

function Scheduler({ st }: { st: Any }) {
  const { call } = useSettingsActions();
  const jobs = st.cron as { name: string; schedule: string; active: boolean }[];
  const [job, setJob] = useState("tick");
  const [out, setOut] = useState<string | null>(null);
  const running = jobs.length >= 7 && jobs.every((j) => j.active !== false);
  return (
    <Section id="scheduler" icon={<Clock className="size-5" />} title="Scheduler" sub="Runs the sending, inbox checks, email checks and the daily summary in the background, every minute."
      right={running ? <Badge tone="ok">running</Badge> : <Badge tone="warn">not started</Badge>}>
      {jobs.length > 0 && (
        <div className="divide-y divide-line rounded-xl border border-line text-sm">
          {jobs.map((j) => <div key={j.name} className="flex items-center gap-2 px-3 py-1.5"><span className="flex-1">{j.name.replace(/^sutra-/, "")}</span><code className="text-xs text-muted">{j.schedule}</code>{j.active === false ? <Badge tone="bad">off</Badge> : <Badge tone="ok">on</Badge>}</div>)}
        </div>
      )}
      <Button variant={running ? "secondary" : "primary"} loading={call.isPending && call.variables?.action === "setup_cron"} onClick={() => call.mutate({ action: "setup_cron", ok: "Scheduler started" })}>
        <Play className="size-4" />{running ? "Restart the scheduler" : "Start the scheduler"}
      </Button>
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-44" value={job} onChange={(e) => setJob(e.target.value)} options={["tick", "poll-inbox", "schedule", "verify-emails", "maintenance", "dns-check", "daily-summary"].map((j) => ({ value: j, label: j }))} />
        <Button size="sm" loading={call.isPending && call.variables?.action === "run_job"} onClick={() => call.mutate({ action: "run_job", params: { job } }, { onSuccess: (r) => setOut(JSON.stringify(r, null, 2).slice(0, 2000)) })}>Run now</Button>
      </div>
      {out && <pre className="max-h-48 overflow-auto rounded-xl bg-sand/60 p-2 text-[11px] scroll-thin">{out}</pre>}
    </Section>
  );
}

function Account() {
  const [email, setEmail] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")); }, []);
  return (
    <Card className="flex items-center gap-3 p-4">
      <div className="min-w-0 flex-1 text-sm"><div className="text-muted">Signed in as</div><div className="truncate font-medium">{email}</div></div>
      <Button variant="ghost" onClick={() => supabase.auth.signOut()}><LogOut className="size-4" />Sign out</Button>
    </Card>
  );
}
