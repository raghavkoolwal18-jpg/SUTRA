// The 21:00 IST daily summary and the "too many suspicious stores" alert.
import { db, must } from "./db.ts";
import { notify } from "./notify.ts";
import { getSettings, setSetting } from "./settings.ts";

interface Stats {
  cards: { drafts_waiting: number; waiting_action: number; replies_today: number; sent_today: number; daily_touch_target: number };
  today: { email: number; whatsapp: number; instagram: number };
  channels: { channel: string; replies: number }[];
  research: { completed_today: number; target_completed: number; suspicious_waiting: number; waiting_to_contact: number };
}

export async function dailySummary(): Promise<string> {
  const stats = await must<Stats>(db().rpc("dashboard_stats", { p_range: "today" }));
  const rep = (ch: string) => stats.channels?.find((c) => c.channel === ch)?.replies ?? 0;
  const touches = stats.today.email + stats.today.whatsapp + stats.today.instagram;
  const lines = [
    `Touches: ${touches} / ${stats.cards.daily_touch_target}`,
    `Email ${stats.today.email} sent · ${rep("email")} replies`,
    `WhatsApp ${stats.today.whatsapp} · ${rep("whatsapp")} replies`,
    `Instagram ${stats.today.instagram} · ${rep("instagram")} replies`,
    `Waiting for you: ${stats.cards.drafts_waiting} drafts, ${stats.cards.waiting_action} threads`,
    `Research: ${stats.research.completed_today}/${stats.research.target_completed} stores completed, ${stats.research.waiting_to_contact} ready to contact`,
  ];
  const body = lines.join("\n");
  await notify({ type: "daily_summary", title: "SUTRA · today", body, url: "/" });
  return body;
}

export async function suspiciousStoresAlert(): Promise<boolean> {
  const settings = await getSettings();
  const { count } = await db().from("stores").select("id", { count: "exact", head: true })
    .eq("legit_status", "suspicious").is("legit_override", null);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  if ((count ?? 0) > 20 && settings.last_suspicious_alert !== today) {
    await notify({
      type: "suspicious_stores",
      title: `${count} suspicious stores waiting`,
      body: "They are never contacted until you approve or reject them. Review them in Stores → Suspicious.",
      url: "/stores?tab=suspicious",
    });
    await setSetting("last_suspicious_alert", today);
    return true;
  }
  return false;
}
