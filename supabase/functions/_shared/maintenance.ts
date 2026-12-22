// Hourly housekeeping: expire old Instagram DMs, unstick interrupted sends, refresh WhatsApp status.
import { db, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { notify } from "./notify.ts";
import { getSettings, setSetting, type Settings } from "./settings.ts";
import { suspiciousStoresAlert } from "./summary.ts";
import { refreshPhoneStatus } from "./whatsapp.ts";
import { MOCK_PROVIDERS } from "./env.ts";
import { createNudges } from "./followups.ts";

/** Today's date and weekday in India, which is where the sending day is measured. */
function istDay(now = new Date()): { date: string; weekday: string } {
  const f = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", ...opts }).format(now);
  return { date: f({ year: "numeric", month: "2-digit", day: "2-digit" }), weekday: f({ weekday: "short" }) };
}

/**
 * Every Monday, raise the WhatsApp and Instagram daily caps by one step, up to their ceiling, so the
 * new number and the new Instagram account warm up by themselves. Owner edits in Settings are kept:
 * the next Monday carries on from whatever the cap says then. Email ramps per mailbox instead.
 */
async function rampCaps(settings: Settings): Promise<Record<string, unknown>> {
  const cfg = settings.cap_ramp;
  const { date, weekday } = istDay();
  if (!cfg?.enabled || weekday !== "Mon" || cfg.last_run === date) return { ran: false };
  const wa = Math.min(cfg.max_whatsapp, settings.wa_daily_cap + cfg.step);
  const dm = Math.min(cfg.max_instagram, settings.dm_daily_cap + cfg.step);
  await setSetting("cap_ramp", { ...cfg, last_run: date });
  if (wa === settings.wa_daily_cap && dm === settings.dm_daily_cap) return { ran: true, at_ceiling: true };
  if (wa !== settings.wa_daily_cap) await setSetting("wa_daily_cap", wa);
  if (dm !== settings.dm_daily_cap) await setSetting("dm_daily_cap", dm);
  await notify({
    type: "auto_pause",
    title: "Weekly limits raised",
    body: `WhatsApp is now ${wa} a day and Instagram ${dm} a day. If either account shows a warning, lower them in Settings.`,
    url: "/settings#limits",
  });
  return { ran: true, whatsapp: wa, instagram: dm };
}

/**
 * A mailbox's send gap is widened for the whole warm-up, as Raghav asked. Once its cap reaches max_cap the
 * warm-up is over: put the gap back to what it was before and stop tracking it. Nothing else changes.
 */
async function restoreWarmupGaps(settings: Settings): Promise<Record<string, unknown>> {
  const tracked = settings.warmup_gap_senders;
  if (!tracked.length) return { tracked: 0 };
  const ids = tracked.map((t) => t.sender_id);
  const rows = await must<{ id: string; max_cap: number; today_cap: number }[]>(
    db().from("sender_stats").select("id, max_cap, today_cap").in("id", ids),
  );
  const restored: string[] = [];
  const remaining: typeof tracked = [];
  for (const t of tracked) {
    const row = rows.find((r) => r.id === t.sender_id);
    if (!row || row.today_cap >= row.max_cap) {
      if (row) {
        await db().from("senders").update({ min_gap_minutes: t.restore_min, max_gap_minutes: t.restore_max }).eq("id", t.sender_id);
        restored.push(row.id);
      }
    } else remaining.push(t);
  }
  if (restored.length) await setSetting("warmup_gap_senders", remaining);
  return { tracked: tracked.length, restored: restored.length };
}

/** On its day, the warming mailboxes move to the shorter gap the owner chose. Never makes a gap wider. */
async function applyNextGap(settings: Settings): Promise<Record<string, unknown>> {
  const next = settings.warmup_gap_next;
  if (!next.from || istDay().date < next.from) return { waiting_for: next.from };
  const ids = settings.warmup_gap_senders.map((t) => t.sender_id);
  const changed = ids.length
    ? await must<{ id: string }[]>(
      db().from("senders").update({ min_gap_minutes: next.min, max_gap_minutes: next.max }).in("id", ids).gt("min_gap_minutes", next.min).select("id"),
    )
    : [];
  await setSetting("warmup_gap_next", { from: null, min: 0, max: 0 });
  await logEvent("warmup_gap_shortened", "system", { senders: changed.length, min: next.min, max: next.max });
  return { shortened: changed.length };
}

export async function maintenance(): Promise<Record<string, unknown>> {
  const settings = await getSettings();
  const out: Record<string, unknown> = {};

  // Nothing waiting is thrown away because of a busy week. WhatsApp messages wait their turn in the queue
  // (best-fit stores first, within the daily limits), and email follow-ups wait for a paused mailbox to be
  // resumed: dropping them meant a store never heard from us, or heard a follow-up to a message it never
  // got. The watchdog (plan.ts) tells the owner when either has stopped. Only Instagram DMs still expire.
  if (!settings.kill_switch && !settings.channel_paused.instagram) {
    const expiry = new Date(Date.now() - settings.manual_queue_expiry_days * 86400_000).toISOString();
    const expired = await must<{ id: string }[]>(
      db().from("messages").update({ status: "cancelled", error: "Not sent in time (manual queue expired)" })
        .eq("status", "queued").eq("is_manual", true).eq("channel", "instagram").lt("scheduled_for", expiry).select("id"),
    );
    out.manual_expired = expired.length;
  }

  // Messages stuck in "sending" (a crashed run) are marked failed rather than risk a double send.
  const lockedBefore = new Date(Date.now() - 15 * 60_000).toISOString();
  const unstuck = await must<{ id: string }[]>(
    db().from("messages").update({ status: "failed", error: "Interrupted while sending; check the mailbox's Sent folder" })
      .eq("status", "sending").lt("locked_at", lockedBefore).select("id"),
  );
  out.unstuck = unstuck.length;

  if (settings.whatsapp.send_mode === "api" && settings.whatsapp.phone_number_id && !MOCK_PROVIDERS) {
    try {
      out.whatsapp = await refreshPhoneStatus();
    } catch (e) {
      out.whatsapp_error = e instanceof Error ? e.message : String(e);
    }
  }
  out.cap_ramp = await rampCaps(settings);
  out.warmup_gap_next = await applyNextGap(settings);
  out.warmup_gap_restore = await restoreWarmupGaps(settings);
  out.suspicious_alert = await suspiciousStoresAlert();
  // Stores that replied, got our answer and went quiet: a nudge is drafted for the owner's OK.
  try {
    out.nudges = await createNudges();
  } catch (e) {
    out.nudges_error = e instanceof Error ? e.message : String(e);
  }
  await logEvent("maintenance", "system", out);
  return out;
}
