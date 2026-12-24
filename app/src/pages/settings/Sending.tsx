// Sending: pause and resume, daily limits and hours.
import { useEffect, useState } from "react";
import { Clock, OctagonAlert, Pause, Play } from "lucide-react";
import { dateTime } from "../../lib/format";
import { Button, Card, Confirm, Field, Notice, Toggle, cx } from "../../components/ui";
import { Group, RowSetting, Section, type Any, useSettingsActions, whole } from "./shared";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CHANNELS = [["email", "Email"], ["whatsapp", "WhatsApp"], ["instagram", "Instagram DMs"]] as const;

/** One quiet button that stops all sending, after a clear question. When paused, it resumes. */
export function PauseAll({ st, className, size, short }: { st: Any; className?: string; size?: "sm" | "md"; short?: boolean }) {
  const { call } = useSettingsActions();
  const [ask, setAsk] = useState(false);
  return (
    <>
      {st.settings.kill_switch
        ? <Button size={size} variant="primary" className={className} loading={call.isPending} onClick={() => call.mutate({ action: "resume", params: { scope: "all" }, ok: "Sending resumed" })}><Play className="size-4" />{short ? "Resume" : "Resume everything"}</Button>
        : <Button size={size} className={className} onClick={() => setAsk(true)}><Pause className="size-4 text-bad" />{short ? "Pause" : "Pause everything"}</Button>}
      <Confirm open={ask} onClose={() => setAsk(false)} danger title="Pause everything?" confirmLabel="Pause everything" loading={call.isPending}
        onConfirm={() => call.mutate({ action: "pause", params: { scope: "all", reason: "Kill switch by owner" }, ok: "Everything is paused" }, { onSuccess: () => setAsk(false) })}
        body="No email, WhatsApp message or DM will go out until you resume. Replies still come in, and Duet can still read and draft." />
    </>
  );
}

export function Sending({ st }: { st: Any }) {
  const { call } = useSettingsActions();
  const s = st.settings;
  const dmPaused = s.dm_paused_until && new Date(s.dm_paused_until).getTime() > Date.now();
  const off = CHANNELS.filter(([ch]) => s.channel_paused?.[ch]);
  return (
    <Section title="Pause and resume" sub="Pausing works at once."
      more="Duet can pause sending too. But only you can resume what you or the system paused, and only you can turn sending back on after everything was paused.">
      <Card className={cx("flex flex-col gap-4 p-5 sm:flex-row sm:items-center", s.kill_switch && "border-bad/30! bg-bad-soft!")}>
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          <span className={cx("flex size-11 shrink-0 items-center justify-center rounded-full", s.kill_switch ? "bg-bad text-white" : "bg-ok-soft text-ok")}>{s.kill_switch ? <OctagonAlert className="size-5" /> : <Play className="size-5" />}</span>
          <div className="min-w-0">
            <div className={cx("text-lg font-semibold leading-tight tracking-tight", s.kill_switch && "text-bad")}>{s.kill_switch ? "Everything is paused" : off.length ? "Sending is partly on" : "Sending is on"}</div>
            <p className="mt-1 text-sm leading-snug text-muted">{s.kill_switch
              ? <>{s.kill_switch_by ? `Paused by ${s.kill_switch_by === "agent" ? "Duet" : "you"}. ` : ""}No email, WhatsApp or DM goes out.</>
              : off.length ? `${off.map(([, l]) => l).join(" and ")} paused.` : "Messages go out inside your daily limits and hours."}</p>
          </div>
        </div>
        <PauseAll st={st} className="w-full sm:w-auto" />
      </Card>

      <Group title="By channel" className="divide-y divide-line py-1">
        {CHANNELS.map(([ch, l]) => (
          <Toggle key={ch} checked={!s.channel_paused?.[ch]} disabled={call.isPending} label={l}
            sub={s.channel_paused?.[ch] ? `Paused${s.channel_paused_by?.[ch] === "agent" ? " by Duet" : ""}` : s.kill_switch ? "On, but everything is paused" : "On"}
            onChange={(on) => call.mutate(on
              ? { action: "resume", params: { scope: "channel", channel: ch }, ok: "Resumed" }
              : { action: "pause", params: { scope: "channel", channel: ch, reason: "Paused by owner" }, ok: "Paused" })} />
        ))}
      </Group>

      {dmPaused ? (
        <Notice tone="warn" title={`Instagram DM queue paused until ${dateTime(s.dm_paused_until)}`}
          action={<Button size="sm" loading={call.isPending} onClick={() => call.mutate({ action: "resume", params: { scope: "dm_queue" }, ok: "DM queue resumed" })}>Resume</Button>}>Safety pause after an Instagram warning.</Notice>
      ) : (
        <Group title="After an Instagram warning" className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center">
          <p className="flex-1 text-sm leading-snug text-muted">If Instagram shows any warning or limit, rest the DM queue for two days.</p>
          <Button size="sm" loading={call.isPending} onClick={() => call.mutate({ action: "pause", params: { scope: "dm_queue", hours: 48, reason: "Paused by owner" }, ok: "DM queue paused for 48 hours" })}><Clock className="size-4" />Pause DMs for 48 hours</Button>
        </Group>
      )}
    </Section>
  );
}

function RegionMix({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const saved = st.settings.region_split.india as number;
  const [v, setV] = useState(saved);
  useEffect(() => setV(saved), [saved]);
  const commit = () => { if (v !== saved) put("region_split", { india: v, international: 100 - v }); };
  return (
    <div className="py-4">
      <div className="flex items-baseline justify-between text-sm"><span>India <b className="font-semibold tabular-nums">{v}%</b></span><span>International <b className="font-semibold tabular-nums">{100 - v}%</b></span></div>
      <input type="range" min={0} max={100} step={5} value={v} aria-label="Share of new messages for India" aria-valuetext={`India ${v}%, international ${100 - v}%`} className="mt-2 h-10 w-full accent-maroon"
        onChange={(e) => setV(Number(e.target.value))} onMouseUp={commit} onTouchEnd={commit} onKeyUp={commit} />
      <p className="text-xs text-muted">How the day's new messages are shared between the two.</p>
    </div>
  );
}

export function Limits({ st }: { st: Any }) {
  const { put } = useSettingsActions();
  const s = st.settings;
  const bh = s.business_hours;
  const toggleDay = (key: "india_days" | "intl_days", d: number) => {
    const cur: number[] = bh[key] ?? [];
    put("business_hours", { ...bh, [key]: cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort() });
  };
  return (
    <Section title="Limits and hours" sub="The app spreads every send across the day, inside these limits and each store's local business hours.">
      <Group title="Most per day" className="divide-y divide-line py-1">
        <RowSetting label="Emails" hint="All mailboxes together. Each mailbox also has its own warm-up limit, so the real number can be lower." value={s.global_email_cap} onSave={(v) => put("global_email_cap", whole(v, 0, 5000))} />
        <RowSetting label="WhatsApp messages" hint="Start low on a new number: 20 to 30 a day." value={s.wa_daily_cap} onSave={(v) => put("wa_daily_cap", whole(v, 0, 1000))} />
        <RowSetting label="Instagram DMs" hint="30 to 40 new DMs a day is the safe zone. 0 turns DMs off." value={s.dm_daily_cap} onSave={(v) => put("dm_daily_cap", whole(v, 0, 200))} />
        <RowSetting label="Catch-all emails" unit="%" hint="Share of the day's emails. A catch-all address can't be fully checked." value={Math.round(s.catch_all_share * 100)} onSave={(v) => put("catch_all_share", whole(v, 0, 50) / 100)} />
      </Group>
      <Group title="Daily targets" className="divide-y divide-line py-1">
        <RowSetting label="Messages to stores" hint="All channels together." value={s.daily_touch_target} onSave={(v) => put("daily_touch_target", whole(v, 0, 5000))} />
        <RowSetting label="Stores to research" value={s.research_target_completed} onSave={(v) => put("research_target_completed", whole(v, 0, 1000))} />
      </Group>
      <Group title="India and international"><RegionMix st={st} /></Group>
      <Group title="Sending hours" sub="In the store's own local time." className="divide-y divide-line py-1">
        <RowSetting type="time" label="Business hours from" value={bh.start} onSave={(v) => put("business_hours", { ...bh, start: v })} />
        <RowSetting type="time" label="Business hours until" value={bh.end} onSave={(v) => put("business_hours", { ...bh, end: v })} />
        <RowSetting type="time" label="WhatsApp from" value={s.wa_hours.start} onSave={(v) => put("wa_hours", { ...s.wa_hours, start: v })} />
        <RowSetting type="time" label="WhatsApp until" value={s.wa_hours.end} onSave={(v) => put("wa_hours", { ...s.wa_hours, end: v })} />
      </Group>
      <Group title="Sending days" className="space-y-4 py-4">
        {(["india_days", "intl_days"] as const).map((key) => (
          <Field key={key} group label={key === "india_days" ? "India" : "International"}>
            <div className="grid max-w-md grid-cols-7 gap-1.5">
              {DAYS.map((d, i) => {
                const on = (bh[key] ?? []).includes(i);
                return <button key={d} type="button" onClick={() => toggleDay(key, i)} aria-pressed={on}
                  className={cx("h-10 rounded-xl text-[13px] font-medium transition", on ? "bg-maroon-soft text-maroon" : "bg-sand/60 text-muted line-through decoration-muted/50 hover:bg-sand")}>{d}</button>;
              })}
            </div>
          </Field>
        ))}
      </Group>
      <Group title="Rest and expiry" className="divide-y divide-line py-1">
        <RowSetting label="Rest after a store finishes a sequence" unit="days" value={s.pause_days_after_sequence} onSave={(v) => put("pause_days_after_sequence", whole(v, 0, 365))} />
        <RowSetting label="Instagram DMs expire after" unit="days" value={s.manual_queue_expiry_days} onSave={(v) => put("manual_queue_expiry_days", whole(v, 1, 30))} />
      </Group>
    </Section>
  );
}
