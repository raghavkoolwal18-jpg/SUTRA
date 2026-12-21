// The moment a store replies (email picked up from the mailbox, or a WhatsApp reply Duet logs), the
// standard answer is drafted with the line sheet going along, and the owner is told on his phone. Duet or
// the backup AI may rewrite the draft; nothing is sent until the owner says send.
import { db, maybe, must } from "./db.ts";
import { logEvent } from "./events.ts";
import { HAS_LINE_SHEET, lineSheetMessage } from "./linesheet.ts";
import { notify } from "./notify.ts";
import { getSettings } from "./settings.ts";

type Channel = "email" | "whatsapp" | "instagram";
const NO_ANSWER = ["unsubscribe", "auto_reply"];

/** Whether a draft to this store should carry the line sheet: yes, unless it already has it. */
export function shouldAttach(stage: string | null | undefined, channel: Channel, link: string): boolean {
  return channel !== "instagram" && !!link && !HAS_LINE_SHEET.includes(String(stage ?? ""));
}

/**
 * Draft the standard answer for a reply that just came in. Keeps a newer draft Duet or the AI already
 * wrote for this conversation (and marks it to carry the line sheet). Returns the draft, or null when the
 * reply needs no answer.
 */
export async function draftAnswer(p: { leadId: string; channel: Channel; threadId: string | null; classification: string | null; receivedAt: string }): Promise<{ id: string; attach: boolean } | null> {
  if (NO_ANSWER.includes(String(p.classification ?? ""))) return null;
  const settings = await getSettings();
  const lead = await maybe<{ id: string; contact_name: string | null; stage: string; do_not_contact: boolean; email: string | null; phone_e164: string | null }>(
    db().from("leads").select("id, contact_name, stage, do_not_contact, email, phone_e164").eq("id", p.leadId).maybeSingle(),
  );
  if (!lead || lead.do_not_contact) return null;
  if (p.channel === "email" && !lead.email) return null;
  if (p.channel === "whatsapp" && !lead.phone_e164) return null;
  const attach = shouldAttach(lead.stage, p.channel, settings.wholesale_link);

  if (p.threadId) {
    const newer = await maybe<{ id: string; created_by: string; created_at: string }>(
      db().from("drafts").select("id, created_by, created_at").eq("thread_id", p.threadId).in("status", ["waiting", "approved"])
        .neq("created_by", "auto").gte("created_at", p.receivedAt).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    );
    if (newer) {
      if (attach) await db().from("drafts").update({ attach_line_sheet: true }).eq("id", newer.id);
      return { id: newer.id, attach };
    }
    await db().from("drafts").update({ status: "skipped", updated_at: new Date().toISOString() }).eq("thread_id", p.threadId).eq("status", "waiting");
  }
  const thread = p.threadId
    ? await maybe<{ subject: string | null }>(db().from("threads").select("subject").eq("id", p.threadId).maybeSingle())
    : null;
  const subject = p.channel === "email" ? `Re: ${(thread?.subject ?? "SUTRA wholesale").replace(/^re:\s*/i, "")}` : null;
  const body = lineSheetMessage({ channel: p.channel, contact_name: lead.contact_name, attach, link: settings.wholesale_link });
  const row = await must<{ id: string }>(db().from("drafts").insert({
    thread_id: p.threadId, lead_id: lead.id, channel: p.channel, subject, body, created_by: "auto", attach_line_sheet: attach,
  }).select("id").single());
  await logEvent("draft_created", "system", { draft_id: row.id, channel: p.channel, auto: true, line_sheet: attach }, lead.id);
  return { id: row.id, attach };
}

/** The phone alert for a reply: who, where, what they wrote, and that the answer is ready to send. */
export async function tellOwnerAboutReply(p: { storeName: string; country?: string | null; channel: Channel; body: string; classification: string | null; threadId: string | null; drafted: { attach: boolean } | null }) {
  const where = p.channel === "email" ? "Email" : p.channel === "whatsapp" ? "WhatsApp" : "Instagram";
  const hot = p.classification === "interested";
  const ready = p.drafted
    ? ` · Reply drafted${p.drafted.attach ? " with the line sheet" : ""}. Tap to check and send.`
    : "";
  await notify({
    type: hot ? "interested" : "new_reply",
    title: `${hot ? "🔥 " : "💬 "}Reply from ${p.storeName}${p.country ? ` · ${p.country}` : ""}`,
    body: `${where}: "${p.body.replace(/\s+/g, " ").slice(0, 110)}"${ready}`,
    url: "/replies",
    tag: `thread-${p.threadId ?? p.storeName}`,
  });
}

/**
 * Every few minutes: answers drafted 20+ minutes ago and still waiting for the owner's yes get one reminder
 * on his phone (all of them in one message), so no store waits long for a reply.
 */
export async function remindWaitingReplies(): Promise<{ reminded: number }> {
  const before = new Date(Date.now() - 20 * 60_000).toISOString();
  const rows = await must<{ id: string; channel: string; leads: unknown }[]>(
    db().from("drafts").select("id, channel, leads(store_name)").eq("status", "waiting").eq("kind", "reply")
      .is("reminded_at", null).lt("created_at", before).order("created_at").limit(20),
  );
  if (!rows.length) return { reminded: 0 };
  const names = rows.map((r) => {
    const l = r.leads as { store_name?: string } | { store_name?: string }[] | null;
    return (Array.isArray(l) ? l[0]?.store_name : l?.store_name) ?? "a store";
  });
  await notify({
    type: "draft_ready",
    title: `${rows.length === 1 ? "A reply is" : `${rows.length} replies are`} waiting for your yes`,
    body: `${names.slice(0, 4).join(", ")}${names.length > 4 ? "…" : ""}: the answer${rows.length === 1 ? " is" : "s are"} ready. Tap to send.`,
    url: "/replies",
  });
  await db().from("drafts").update({ reminded_at: new Date().toISOString() }).in("id", rows.map((r) => r.id));
  return { reminded: rows.length };
}
