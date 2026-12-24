// Helpers: Claude Duet and the free backup AI.
import { useState } from "react";
import { KeyRound, RefreshCw } from "lucide-react";
import { dateTime } from "../../lib/format";
import { OperatorStatus, type OperatorInfo } from "../../components/operator";
import { Badge, Button, Confirm, Disclosure, Field, Modal, Notice, Segmented, Toggle } from "../../components/ui";
import { CopyField, Group, RowSetting, SecretField, Section, TextSetting, type Any, useSettingsActions, whole } from "./shared";

const Code = ({ children }: { children: string }) => <code className="rounded bg-sand px-1 text-[13px]">{children}</code>;

export function Duet({ st }: { st: Any }) {
  const { put, call } = useSettingsActions();
  const s = st.settings;
  const c = st.connector;
  const [shown, setShown] = useState<null | { key: string; header_value: string; mcp_url: string }>(null);
  const [regenAsk, setRegenAsk] = useState(false);
  const [revokeAsk, setRevokeAsk] = useState(false);
  const generate = () => call.mutate({ action: "regenerate_agent_key", ok: "New agent key created" }, { onSuccess: (r) => { setShown(r as Any); setRegenAsk(false); } });
  const steps = (
    <div className="space-y-4">
      <CopyField label="Connector URL" text={c.mcp_url} />
      <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink/80 marker:font-semibold marker:text-maroon">
        <li>Create the agent key below and copy it (it's shown once).</li>
        <li>In Claude: <b>Customize → Connectors → Add custom connector</b>. Name it <b>SUTRA Command Center</b> and paste the URL above.</li>
        <li>Choose the <b>API key</b> sign-in, header name <Code>authorization</Code>, value <Code>{"Bearer <your key>"}</Code>.</li>
        <li>In the connector's tool permissions, keep <b>send_approved_draft</b> and <b>resume_sending</b> on asking for your approval.</li>
        <li>Give Duet the SUTRA skill and the daily routine (see the Duet guide in the project files).</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant={c.has_key ? "secondary" : "primary"} loading={call.isPending && call.variables?.action === "regenerate_agent_key"} onClick={() => (c.has_key ? setRegenAsk(true) : generate())}>
          <KeyRound className="size-4" />{c.has_key ? "Replace the key" : "Create agent key"}
        </Button>
        {c.has_key && <Button variant="ghost" className="text-bad!" onClick={() => setRevokeAsk(true)}>Disconnect Duet</Button>}
      </div>
    </div>
  );
  return (
    <Section title="Claude Duet" sub="Duet reads replies, writes drafts, researches stores and works the DM queue." right={c.has_key ? <Badge tone="ok">Connected</Badge> : <Badge tone="warn">Not connected</Badge>}
      more="Duet works through a connector: it sorts replies and reads every conversation there. The sending, the limits and the safety rules stay in this app.">
      <Group title="What Duet may do" className="divide-y divide-line">
        <div className="py-4">
          <Field label="How replies get sent" group>
            <Segmented value={s.agent_send_mode} onChange={(v) => put("agent_send_mode", v)} options={[
              { value: "chat", label: "After my OK in chat" },
              { value: "app_only", label: "Only I send" },
            ]} />
          </Field>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{s.agent_send_mode === "chat"
            ? "Duet may send a draft only after you approve that exact draft in your chat with it. Everything still goes through the app's limits and do-not-contact checks."
            : "Duet can read and write drafts, but every send is your tap in the Inbox."}</p>
        </div>
        <div className="py-1"><Toggle checked={!!s.agent_can_enroll_running} onChange={(v) => put("agent_can_enroll_running", v)} label="Let Duet add leads to a running campaign" sub="When off, Duet can add leads and draft campaigns, but only you put stores into a live sequence. Launching a campaign is always your tap." /></div>
      </Group>
      {c.has_key
        ? <Disclosure title="Connection and key" sub="Set up again, replace the key or disconnect">{steps}</Disclosure>
        : <Group title="Connect Duet" className="py-4">{steps}</Group>}

      <Modal open={!!shown} onClose={() => setShown(null)} title="Your agent key" footer={<Button variant="primary" onClick={() => setShown(null)}>I've copied it</Button>}>
        {shown && (
          <div className="space-y-4">
            <Notice tone="warn" title="Copy it now: it won't be shown again">Anyone with this key can act as Duet, so paste it only into Claude's connector settings, never into a chat.</Notice>
            <CopyField label="Header value (paste this in the connector's API key field)" text={shown.header_value} />
            <CopyField label="Key only" text={shown.key} />
            <CopyField label="Connector URL" text={shown.mcp_url} />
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

const MODE_HINT: Record<string, string> = {
  auto: "Duet handles replies. If it goes quiet while replies wait, the free backup AI takes over; when Duet uses the connector again, it takes back over. You get a notification each time.",
  duet: "Only Duet. If Duet stops, replies wait until it's back or you answer them.",
  backup: "Only the free backup AI sorts and drafts replies, even while Duet runs. Duet can still research stores and work the DM queue.",
  manual: "No AI sorts or drafts replies. Clear replies are sorted by keywords, and quick replies help you answer fast.",
};

const link = "font-medium text-maroon underline";

export function Backup({ st }: { st: Any }) {
  const { put, call } = useSettingsActions();
  const cfg = st.settings.operator;
  const ai = st.settings.ai;
  const op = st.operator as OperatorInfo;
  return (
    <Section title="Backup when Duet stops" sub="A free AI drafts replies when Duet can't. Nothing is ever sent without your tap."
      more="Duet uses your Claude plan. When the plan's usage limit is reached, the Claude app is closed or Duet is disconnected, the app's own free backup AI drafts replies instead.">
      <div className="space-y-2">
        <OperatorStatus op={op} />
        <Button size="sm" variant="ghost" loading={call.isPending && call.variables?.action === "operator_check"} onClick={() => call.mutate({ action: "operator_check", ok: "Checked" })}><RefreshCw className="size-4" />Check now</Button>
      </div>
      <Group title="Who handles replies" className="divide-y divide-line">
        <div className="py-4">
          <Segmented value={cfg.mode} onChange={(v) => put("operator", { ...cfg, mode: v })} options={[
            { value: "auto", label: "Auto" },
            { value: "duet", label: "Duet only" },
            { value: "backup", label: "Backup AI" },
            { value: "manual", label: "Only me" },
          ]} />
          <p className="mt-3 text-[13px] leading-relaxed text-muted">{MODE_HINT[cfg.mode] ?? ""}</p>
        </div>
        {cfg.mode === "auto" && <>
          <RowSetting label="Duet counts as stopped after" unit="min" hint="Duet calls the app many times a day. A long silence means it stopped." value={cfg.offline_after_minutes} onSave={(v) => put("operator", { ...cfg, offline_after_minutes: whole(v, 30, 1440) })} />
          <RowSetting label="And a reply has waited" unit="min" hint="The backup only steps in when a store is actually waiting." value={cfg.reply_wait_minutes} onSave={(v) => put("operator", { ...cfg, reply_wait_minutes: whole(v, 10, 1440) })} />
        </>}
      </Group>
      <Group title="What the backup does" className="divide-y divide-line py-1">
        <Toggle checked={ai.auto_classify} onChange={(v) => put("ai", { ...ai, auto_classify: v })} label="Sort replies" sub="Interested, question, not now, unsubscribe…" />
        <Toggle checked={ai.auto_draft} onChange={(v) => put("ai", { ...ai, auto_draft: v })} label="Draft an answer for each reply" sub="Drafts wait for your OK in the Inbox." />
      </Group>
      <Group title="Free AI keys" sub="Costs nothing. No card needed." className="divide-y divide-line">
        {(op.backup_providers ?? []).map((p) => (
          <div key={p.id} className="flex min-h-12 items-center gap-3 py-2 text-sm">
            <span className="min-w-0 flex-1">{p.label}{p.model ? <span className="block break-words text-xs text-muted">{p.model}</span> : null}</span>
            {!p.saved ? <Badge>No key</Badge> : p.resting_until ? <Badge tone="warn">Resting until {dateTime(p.resting_until)}</Badge> : <Badge tone="ok">Ready</Badge>}
          </div>
        ))}
        <div className="space-y-4 py-4">
          <SecretField st={st} name="gemini_api_key" label="Google Gemini API key" hint={<>Open <a className={link} href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey</a>, sign in with Google, tap <b>Create API key</b>, copy it and paste it here.</>} />
          <SecretField st={st} name="groq_api_key" label="Groq API key (optional)" hint={<>A free key from <a className={link} href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com/keys</a> takes over when the Gemini key is resting.</>} />
          <p className="text-xs leading-relaxed text-muted">If a key reaches its free daily limit, the backup rests until the limit resets and replies wait for you, with quick replies ready. On Google's free tier, Google may use what is sent to improve its products.</p>
        </div>
      </Group>
      <Disclosure title="What the backup knows about SUTRA" sub="The brand brief and the AI models">
        <div className="space-y-4">
          <TextSetting label="Brand brief" area rows={8} value={ai.brand_brief} onSave={(v) => put("ai", { ...ai, brand_brief: v })} />
          <TextSetting label="Gemini model" value={ai.gemini_model ?? ""} placeholder="automatic" onSave={(v) => put("ai", { ...ai, gemini_model: v.trim() })} hint="Leave empty: the app picks a free model by itself." />
          <TextSetting label="Groq model" value={ai.groq_model ?? ""} placeholder="automatic" onSave={(v) => put("ai", { ...ai, groq_model: v.trim() })} hint="Leave empty: the app picks a free model by itself." />
        </div>
      </Disclosure>
    </Section>
  );
}
