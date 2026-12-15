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

  // Follow-ups: each store keeps its own schedule, counted from its own first message, so say what
  // went out today as a follow-up and what is due over the next days.
  const istStart = (daysAhead: number) => {
    const d = new Date(Date.now() + 5.5 * 3600_000);
    d.setUTCHours(0, 0, 0, 0);
    return new Date(d.getTime() + daysAhead * 86400_000 - 5.5 * 3600_000).toISOString();
  };
  const sentToday = await must<{ step_no: number | null }[]>(
    db().from("messages").select("step_no").eq("direction", "out").in("status", ["sent", "delivered", "read"]).gte("sent_at", istStart(0)),
  );
  const firsts = sentToday.filter((m) => (m.step_no ?? 1) === 1).length;
  const follows = sentToday.length - firsts;
  const dueRange = async (from: number, to: number) => {
    const rows = await must<{ id: string }[]>(
      db().from("enrollments").select("id").eq("status", "active").gt("next_step_no", 1)
        .gte("next_due_at", istStart(from)).lt("next_due_at", istStart(to)),
    );
    return rows.length;
  };
  const [tomorrow, week] = await Promise.all([dueRange(1, 2), dueRange(1, 8)]);
  const waiting = await must<{ channel: string }[]>(
    db().from("messages").select("channel").eq("status", "queued").eq("is_manual", true),
  );
  lines.push(
    `Sent today: ${firsts} first messages, ${follows} follow-ups`,
    `Follow-ups due tomorrow: ${tomorrow} (next 7 days: ${week})`,
  );
  if (waiting.length) {
    const wa = waiting.filter((m) => m.channel === "whatsapp").length;
    lines.push(`Still waiting to send: ${wa} WhatsApp, ${waiting.length - wa} Instagram`);
  }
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
