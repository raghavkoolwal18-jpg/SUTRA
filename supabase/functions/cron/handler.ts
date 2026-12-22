// Called by pg_cron (pg_net) with the shared x-cron-secret header.
import { requireCron } from "../_shared/auth.ts";
import { operatorWatch } from "../_shared/backup.ts";
import { watchdog } from "../_shared/plan.ts";
import { remindWaitingReplies } from "../_shared/replydraft.ts";
import { dispatchEmail, dispatchWhatsApp } from "../_shared/dispatch.ts";
import { runDnsChecks } from "../_shared/dns.ts";
import { HttpError, json } from "../_shared/http.ts";
import { pollInboxes } from "../_shared/inbound.ts";
import { maintenance } from "../_shared/maintenance.ts";
import { scheduleDueSteps } from "../_shared/sequence.ts";
import { wrap } from "../_shared/serve.ts";
import { dailySummary } from "../_shared/summary.ts";
import { verifyPending } from "../_shared/verify.ts";

export const JOBS = ["tick", "poll-inbox", "schedule", "verify-emails", "maintenance", "dns-check", "daily-summary"] as const;

export async function runJob(job: string): Promise<unknown> {
  switch (job) {
    case "tick": {
      const email = await dispatchEmail();
      const whatsapp = await dispatchWhatsApp();
      return { email, whatsapp };
    }
    case "poll-inbox": return await pollInboxes();
    case "schedule": {
      const steps = await scheduleDueSteps();
      // Who handles replies (Duet, backup AI or the owner), and the backup's catch-up work.
      let operator: unknown;
      try {
        operator = await operatorWatch();
      } catch (e) {
        operator = { error: e instanceof Error ? e.message : String(e) };
      }
      // A drafted answer that has waited 20 minutes gets one phone reminder.
      let reminders: unknown;
      try {
        reminders = await remindWaitingReplies();
      } catch (e) {
        reminders = { error: e instanceof Error ? e.message : String(e) };
      }
      // Anything that has stopped (a paused mailbox, an unworked WhatsApp queue) reaches the owner's phone.
      let watch: unknown;
      try {
        watch = await watchdog();
      } catch (e) {
        watch = { error: e instanceof Error ? e.message : String(e) };
      }
      return { ...steps, operator, reminders, watch };
    }
    case "verify-emails": return await verifyPending();
    case "maintenance": return await maintenance();
    case "dns-check": return await runDnsChecks();
    case "daily-summary": return { text: await dailySummary() };
    default: throw new HttpError(400, `Unknown job. Use one of: ${JOBS.join(", ")}`);
  }
}

export const handler = wrap(async (req) => {
  await requireCron(req);
  const job = new URL(req.url).searchParams.get("job") ?? "";
  const started = Date.now();
  const result = await runJob(job);
  return json({ job, ms: Date.now() - started, result });
});
