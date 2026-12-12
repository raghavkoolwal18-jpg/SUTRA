// Hourly housekeeping: expire old manual queue items, unstick follow-ups, refresh WhatsApp status.
import { db, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { getSettings } from "./settings.ts";
import { suspiciousStoresAlert } from "./summary.ts";
import { refreshPhoneStatus } from "./whatsapp.ts";
import { MOCK_PROVIDERS } from "./env.ts";

export async function maintenance(): Promise<Record<string, unknown>> {
  const settings = await getSettings();
  const out: Record<string, unknown> = {};

  // Manual DM / WhatsApp items not sent within N days are skipped (the sequence moves on).
  const expiry = new Date(Date.now() - settings.manual_queue_expiry_days * 86400_000).toISOString();
  const expired = await must<{ id: string }[]>(
    db().from("messages").update({ status: "cancelled", error: "Not sent in time (manual queue expired)" })
      .eq("status", "queued").eq("is_manual", true).lt("scheduled_for", expiry).select("id"),
  );
  out.manual_expired = expired.length;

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
  out.suspicious_alert = await suspiciousStoresAlert();
  await logEvent("maintenance", "system", out);
  return out;
}
