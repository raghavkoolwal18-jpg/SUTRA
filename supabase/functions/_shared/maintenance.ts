// Hourly housekeeping: expire old manual queue items, unstick follow-ups, refresh WhatsApp status.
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

export async function maintenance(): Promise<Record<string, unknown>> {
  const settings = await getSettings();
  const out: Record<string, unknown> = {};

  // Manual DM / WhatsApp items not sent within N days are skipped (the sequence moves on). A channel the
  // owner paused is left alone: its messages wait for it to come back, because expiring them would
  // advance those stores to a follow-up for a first message they never received.
  const live = (["email", "whatsapp", "instagram"] as const).filter((c) => !settings.kill_switch && !settings.channel_paused[c]);
  const expiry = new Date(Date.now() - settings.manual_queue_expiry_days * 86400_000).toISOString();
  const expired = live.length
    ? await must<{ id: string }[]>(
      db().from("messages").update({ status: "cancelled", error: "Not sent in time (manual queue expired)" })
        .eq("status", "queued").eq("is_manual", true).in("channel", live).lt("scheduled_for", expiry).select("id"),
    )
    : [];
  out.manual_expired = expired.length;

  // A WhatsApp message or DM only goes out when a person or Duet sends it. If nobody works the queue the
  // message is dropped above and the store never hears the follow-up, so warn while there is still time.
  // One warning a day, and one more if any were actually lost.
  const warnAt = new Date(Date.now() - Math.max(1, settings.manual_queue_expiry_days - 1) * 86400_000).toISOString();
  const aging = live.length
    ? await must<{ id: string; channel: string }[]>(
      db().from("messages").select("id, channel").eq("status", "queued").eq("is_manual", true).in("channel", live).lt("scheduled_for", warnAt),
    )
    : [];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  if ((aging.length || expired.length) && settings.last_queue_warning !== today) {
    await setSetting("last_queue_warning", today);
    const lost = expired.length ? ` ${expired.length} ${expired.length === 1 ? "was" : "were"} dropped today because nobody sent ${expired.length === 1 ? "it" : "them"}.` : "";
    await notify({
      type: "auto_pause",
      title: aging.length ? `${aging.length} message${aging.length === 1 ? "" : "s"} waiting to be sent` : "Queued messages were dropped",
      body: `${aging.length ? `${aging.length} WhatsApp/Instagram message${aging.length === 1 ? "" : "s"} will be dropped within a day unless sent. Open Queues, or ask Duet to work the queue.` : ""}${lost}`.trim(),
      url: "/queues",
    });
    out.queue_warning = { aging: aging.length, expired: expired.length };
  }

  // Follow-ups whose mailbox has been paused or disconnected for 5+ days are skipped.
  const stuckBefore = new Date(Date.now() - 5 * 86400_000).toISOString();
  const deadSenders = await must<{ id: string }[]>(
    db().from("senders").select("id").or(`and(paused.eq.true,paused_at.lt.${stuckBefore}),token_status.eq.error`),
  );
  if (deadSenders.length) {
    const stuck = await must<{ id: string }[]>(
      db().from("messages").update({ status: "cancelled", error: "Mailbox unavailable for 5+ days" })
        .eq("status", "queued").eq("channel", "email").in("sender_id", deadSenders.map((s) => s.id))
        .lt("scheduled_for", stuckBefore).select("id"),
    );
    out.followups_cancelled = stuck.length;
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
