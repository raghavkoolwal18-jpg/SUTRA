// Automatic safety pauses for mailboxes, domains and the whole email channel.
import { db, maybe, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { notify } from "./notify.ts";
import { getSettings, setSetting } from "./settings.ts";

function istDayStartIso(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600 * 1000).toISOString();
}

export async function pauseSender(senderId: string, reason: string): Promise<boolean> {
  const { data } = await db().from("senders").update({ paused: true, pause_reason: reason })
    .eq("id", senderId).eq("paused", false).select("email, domain_id").maybeSingle();
  if (!data) return false;
  await logEvent("auto_pause", "system", { scope: "sender", sender: data.email, reason });
  await notify({ type: "auto_pause", title: `Mailbox paused: ${data.email}`, body: reason, url: "/settings#senders" });
  if (data.domain_id) await checkDomain(data.domain_id);
  return true;
}

export async function pauseDomain(domainId: string, reason: string): Promise<boolean> {
  const { data } = await db().from("domains").update({ paused: true, pause_reason: reason })
    .eq("id", domainId).eq("paused", false).select("domain").maybeSingle();
  if (!data) return false;
  await logEvent("auto_pause", "system", { scope: "domain", domain: data.domain, reason });
  await notify({ type: "auto_pause", title: `Domain paused: ${data.domain}`, body: reason, url: "/settings#domains" });
  await checkAllEmail();
  return true;
}

/** 2 mailboxes of one domain paused today → pause the domain. */
async function checkDomain(domainId: string) {
  const since = istDayStartIso();
  const paused = await must<{ id: string }[]>(
    db().from("senders").select("id").eq("domain_id", domainId).eq("paused", true).gte("paused_at", since),
  );
  if (paused.length >= 2) await pauseDomain(domainId, `${paused.length} of its mailboxes were paused today`);
}

/** 3 domains paused today → pause all email. */
async function checkAllEmail() {
  const since = istDayStartIso();
  const domains = await must<{ id: string }[]>(db().from("domains").select("id").eq("paused", true).gte("paused_at", since));
  if (domains.length >= 3) {
    const s = await getSettings();
    if (!s.channel_paused.email) {
      await setSetting("channel_paused", { ...s.channel_paused, email: true });
      await logEvent("auto_pause", "system", { scope: "email", reason: `${domains.length} domains paused today` });
      await notify({ type: "auto_pause", title: "ALL email paused", body: `${domains.length} sending domains were paused today. Check Settings before resuming.`, url: "/settings" });
    }
  }
}

/** Bounce rule: 3 or more bounces in a mailbox's last 100 sends. */
export async function checkSenderBounces(senderId: string): Promise<void> {
  const st = await maybe<{ bounces_last100: number; sends_last100: number; paused: boolean }>(
    db().from("sender_stats").select("bounces_last100, sends_last100, paused").eq("id", senderId).maybeSingle(),
  );
  if (st && !st.paused && st.bounces_last100 >= 3) {
    await pauseSender(senderId, `${st.bounces_last100} bounces in its last ${st.sends_last100} emails`);
  }
}
