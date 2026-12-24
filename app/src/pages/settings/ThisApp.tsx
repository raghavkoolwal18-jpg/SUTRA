// This app: setup checklist, notifications, appearance, scheduler, account.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell, Check, CheckCircle2, Circle, LogOut, Play, Smartphone } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { errorText, num } from "../../lib/format";
import { currentSubscription, disablePush, enablePush, isIos, isStandalone, pushSupported } from "../../lib/push";
import { ThemePicker } from "../../components/Layout";
import { Badge, Button, Card, Disclosure, Field, Notice, Progress, RowChevron, Select, Toggle } from "../../components/ui";
import { Group, SecretField, Section, TextSetting, type Any, useSettingsActions } from "./shared";

const CHECK_ANCHOR: Record<string, string> = {
  domain: "domains", dns: "domains", mailbox: "mailboxes", cold: "mailboxes", verifier: "verifier", push: "notifications",
  cron: "scheduler", agent: "duet", backup: "backup", whatsapp: "whatsapp", instagram: "instagram", footer: "content",
};

export function Checklist({ st }: { st: Any }) {
  const items = st.checklist as { key: string; label: string; done: boolean }[];
  const todo = items.filter((i) => !i.done);
  const done = items.filter((i) => i.done);
  if (!todo.length) return (
    <Section title="Setup">
      <Notice tone="ok" title="Setup is complete">All {num(items.length)} steps are done. Nothing to do here.</Notice>
    </Section>
  );
  return (
    <Section title="Finish the setup" sub="Tap a step to open it.">
      <div className="px-1">
        <div className="mb-2 text-sm"><b className="font-semibold tabular-nums">{done.length}</b> of {items.length} steps done</div>
        <Progress value={done.length} max={items.length} label="Setup steps done" />
      </div>
      <Card className="divide-y divide-line">
        {todo.map((i) => (
          <Link key={i.key} to={`#${CHECK_ANCHOR[i.key] ?? "setup"}`} state={{ from: "setup" }} className="flex min-h-14 items-center gap-3 px-4 py-3 text-[15px] transition first:rounded-t-2xl last:rounded-b-2xl hover:bg-sand/40 sm:px-5">
            <Circle className="size-5 shrink-0 text-muted" aria-label="To do" /><span className="flex-1">{i.label}</span><RowChevron />
          </Link>
        ))}
      </Card>
      {done.length > 0 && (
        <Disclosure title={`Done (${num(done.length)})`}>
          <ul className="space-y-2.5 text-sm text-muted">
            {done.map((i) => <li key={i.key}><Link to={`#${CHECK_ANCHOR[i.key] ?? "setup"}`} state={{ from: "setup" }} className="flex items-center gap-2.5 py-1 hover:text-ink"><Check className="size-4 shrink-0 text-ok" aria-label="Done" />{i.label}</Link></li>)}
          </ul>
        </Disclosure>
      )}
    </Section>
  );
}

const NOTIFY: { title: string; keys: [string, string][] }[] = [
  { title: "Replies", keys: [["new_reply", "Every new reply"], ["interested", "A store sounds interested"], ["draft_ready", "A reply draft is waiting for you"]] },
  { title: "Problems", keys: [["auto_pause", "Sending was paused (bounces, limits, Duet)"], ["wa_quality", "WhatsApp quality or limit changed"], ["operator", "Duet stopped or came back (backup took over)"]] },
  { title: "Good to know", keys: [["suspicious_stores", "Suspicious stores to review"], ["daily_summary", "Daily summary (9 pm)"]] },
];

export const usePushOn = () => useQuery({ queryKey: ["push-sub"], queryFn: async () => !!(await currentSubscription()) });

export function Notifications({ st }: { st: Any }) {
  const { put, call, toast } = useSettingsActions();
  const s = st.settings;
  const sub = usePushOn();
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    try { await enablePush(st.vapid_public_key); toast.ok("Notifications are on for this device"); sub.refetch(); } catch (e) { toast.bad(errorText(e)); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true);
    try { await disablePush(); toast.ok("Turned off for this device"); sub.refetch(); } catch (e) { toast.bad(errorText(e)); } finally { setBusy(false); }
  };
  const devices = Number(st.counts.push_devices ?? 0);
  return (
    <Section title="Notifications" sub={`${num(devices)} ${devices === 1 ? "device gets" : "devices get"} alerts.`}>
      {!pushSupported() ? (
        <Notice tone="warn" title="Not possible in this browser">{isIos() && !isStandalone() ? "On iPhone: tap Share → Add to Home Screen, open SUTRA from the Home Screen, then come back here." : "Use Chrome on Android, or the Home Screen app on iPhone."}</Notice>
      ) : (
        <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-3.5">
            <span className={sub.data ? "flex size-11 shrink-0 items-center justify-center rounded-full bg-ok-soft text-ok" : "flex size-11 shrink-0 items-center justify-center rounded-full bg-sand text-muted"}><Smartphone className="size-5" /></span>
            <div><div className="font-semibold">{sub.data ? "On for this device" : "Off on this device"}</div><p className="text-[13px] text-muted">{sub.data ? "Alerts show up even when the app is closed." : "Turn it on to hear about replies at once."}</p></div>
          </div>
          {sub.data
            ? <Button size="sm" loading={busy} onClick={turnOff}>Turn off</Button>
            : <Button variant="primary" loading={busy} onClick={turnOn}><Bell className="size-4" />Turn on here</Button>}
        </Card>
      )}
      {NOTIFY.map((g) => (
        <Group key={g.title} title={g.title} className="divide-y divide-line py-1">
          {g.keys.map(([k, l]) => <Toggle key={k} checked={s.notify?.[k] !== false} onChange={(v) => put("notify", { ...s.notify, [k]: v })} label={l} />)}
        </Group>
      ))}
      <Button className="w-full sm:w-auto" loading={call.isPending && call.variables?.action === "test_push"} onClick={() => call.mutate({ action: "test_push", ok: "Test sent" })}>Send a test notification</Button>
      <Disclosure title="Telegram" sub="Optional: a second place for alerts">
        <div className="space-y-4">
          <SecretField st={st} name="telegram_bot_token" label="Bot token (from @BotFather)" />
          <TextSetting label="Your chat ID" value={s.telegram_chat_id} onSave={(v) => put("telegram_chat_id", v.trim())} />
          <Button size="sm" loading={call.isPending && call.variables?.action === "test_telegram"} onClick={() => call.mutate({ action: "test_telegram", ok: "Telegram test sent" })}>Send a Telegram test</Button>
        </div>
      </Disclosure>
    </Section>
  );
}

export function Appearance() {
  return (
    <Section title="Appearance" sub="Light or dark colours on this device.">
      <Group className="py-4"><div className="max-w-md"><ThemePicker /></div><p className="mt-3 text-[13px] text-muted">"Same as phone" follows the light or dark setting of this phone or computer.</p></Group>
    </Section>
  );
}

const JOB: Record<string, string> = {
  tick: "Send due messages", "poll-inbox": "Look for new replies", schedule: "Plan the day", "verify-emails": "Check email addresses",
  maintenance: "Clean up", "dns-check": "Check domains", "daily-summary": "Daily summary",
};
const jobName = (n: string) => JOB[n.replace(/^sutra-/, "")] ?? n.replace(/^sutra-/, "");
export const schedulerRunning = (jobs: { active: boolean }[]) => jobs.length >= 7 && jobs.every((j) => j.active !== false);

export function Scheduler({ st }: { st: Any }) {
  const { call } = useSettingsActions();
  const jobs = st.cron as { name: string; schedule: string; active: boolean }[];
  const [job, setJob] = useState("tick");
  const [out, setOut] = useState<string | null>(null);
  const running = schedulerRunning(jobs);
  return (
    <Section title="Scheduler" sub="The clock behind the app. It sends, checks the inbox and makes the daily summary in the background, every minute.">
      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <div className="flex flex-1 items-center gap-3.5">
          <span className={running ? "flex size-11 shrink-0 items-center justify-center rounded-full bg-ok-soft text-ok" : "flex size-11 shrink-0 items-center justify-center rounded-full bg-warn-soft text-warn"}>{running ? <CheckCircle2 className="size-5" /> : <Play className="size-5" />}</span>
          <div><div className="font-semibold">{running ? "Running" : "Not started"}</div><p className="text-[13px] text-muted">{running ? `All ${num(jobs.length)} jobs are on.` : "Nothing goes out by itself until it runs."}</p></div>
        </div>
        <Button variant={running ? "secondary" : "primary"} loading={call.isPending && call.variables?.action === "setup_cron"} onClick={() => call.mutate({ action: "setup_cron", ok: "Scheduler started" })}>{running ? "Restart" : "Start the scheduler"}</Button>
      </Card>
      <Disclosure title="Jobs" sub="See each job, or run one now">
        <div className="space-y-4">
          {jobs.length > 0 && (
            <div className="divide-y divide-line text-sm">
              {jobs.map((j) => <div key={j.name} className="flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1">{jobName(j.name)}<code className="block text-xs text-muted">{j.name.replace(/^sutra-/, "")}, {j.schedule}</code></span>{j.active === false ? <Badge tone="bad">Off</Badge> : <Badge tone="ok">On</Badge>}</div>)}
            </div>
          )}
          <div className="flex items-end gap-2">
            <Field label="Run a job now" className="min-w-0 flex-1"><Select value={job} onChange={(e) => setJob(e.target.value)} options={["tick", "poll-inbox", "schedule", "verify-emails", "maintenance", "dns-check", "daily-summary"].map((j) => ({ value: j, label: JOB[j] }))} /></Field>
            <Button loading={call.isPending && call.variables?.action === "run_job"} onClick={() => call.mutate({ action: "run_job", params: { job } }, { onSuccess: (r) => setOut(JSON.stringify(r, null, 2).slice(0, 2000)) })}>Run now</Button>
          </div>
          {out && <pre className="max-h-48 overflow-auto rounded-xl bg-sand/60 p-3 text-[11px] scroll-thin">{out}</pre>}
        </div>
      </Disclosure>
    </Section>
  );
}

export const useOwnerEmail = () => {
  const [email, setEmail] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")); }, []);
  return email;
};

export function Account({ email }: { email: string }) {
  return (
    <Section title="Account">
      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1"><div className="text-[13px] text-muted">Signed in as</div><div className="mt-0.5 break-words font-medium">{email}</div></div>
        <Button onClick={() => supabase.auth.signOut()}><LogOut className="size-4" />Sign out</Button>
      </Card>
    </Section>
  );
}
