// Instagram (Instagram Login API) webhook: inbound DMs, and echoes of DMs sent from the account.
import { db, maybe, must } from "../_shared/db.ts";
import { logEvent } from "../_shared/events.ts";
import { json } from "../_shared/http.ts";
import { recordInbound } from "../_shared/inbound.ts";
import { lookupUser } from "../_shared/instagram.ts";
import { getSecret } from "../_shared/secrets.ts";
import { verifyMetaSignature } from "../_shared/whatsapp.ts";
import { timingSafeEqual } from "../_shared/crypto.ts";

interface IgEvent {
  sender: { id: string };
  recipient: { id: string };
  timestamp: number;
  message?: { mid: string; text?: string; is_echo?: boolean; is_deleted?: boolean; attachments?: { type: string }[] };
}

/** Lead for an Instagram-scoped id: by stored id, then by username, else a new inbound lead. */
async function leadForIgsid(igsid: string, create: boolean): Promise<string | null> {
  const byId = await maybe<{ id: string }>(db().from("leads").select("id").eq("instagram_igsid", igsid).maybeSingle());
  if (byId) return byId.id;
  const user = await lookupUser(igsid);
  if (user.username) {
    const byHandle = await maybe<{ id: string }>(db().from("leads").select("id").eq("instagram_handle", user.username.toLowerCase()).maybeSingle());
    if (byHandle) {
      await db().from("leads").update({ instagram_igsid: igsid }).eq("id", byHandle.id);
      return byHandle.id;
    }
  }
  if (!create) return null;
  const created = await must<{ id: string }>(db().from("leads").insert({
    store_name: user.name || user.username || "Instagram user", instagram_handle: user.username, instagram_igsid: igsid,
    source: "inbound_instagram", tags: ["inbound"],
  }).select("id").single());
  return created.id;
}

async function handleEcho(ev: IgEvent) {
  const leadId = await leadForIgsid(ev.recipient.id, false);
  if (!leadId || !ev.message) return;
  const sentAt = new Date(ev.timestamp).toISOString();
  // Already logged (agent log_touch, or a reply sent from the app)? Attach the id instead of a second row.
  const recent = await maybe<{ id: string }>(
    db().from("messages").select("id").eq("lead_id", leadId).eq("channel", "instagram").eq("direction", "out")
      .in("status", ["sent", "delivered", "read"]).is("external_id", null)
      .gte("sent_at", new Date(ev.timestamp - 30 * 60_000).toISOString()).order("sent_at", { ascending: false }).limit(1).maybeSingle(),
  );
  if (recent) {
    await db().from("messages").update({ external_id: ev.message.mid }).eq("id", recent.id);
    return;
  }
  const dup = await maybe<{ id: string }>(db().from("messages").select("id").eq("channel", "instagram").eq("external_id", ev.message.mid).maybeSingle());
  if (dup) return;
  // A DM-queue item for this lead becomes sent (the sequence moves on).
  const queued = await maybe<{ id: string }>(
    db().from("messages").select("id").eq("lead_id", leadId).eq("channel", "instagram").eq("direction", "out").eq("status", "queued")
      .order("scheduled_for").limit(1).maybeSingle(),
  );
  if (queued) {
    await db().from("messages").update({ status: "sent", sent_at: sentAt, external_id: ev.message.mid, body: ev.message.text ?? undefined, actor: "owner" }).eq("id", queued.id);
  } else {
    await db().from("messages").insert({
      lead_id: leadId, channel: "instagram", direction: "out", status: "sent", sent_at: sentAt,
      body: ev.message.text ?? "[attachment]", external_id: ev.message.mid, actor: "owner", is_manual: true,
    });
  }
}

export async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const token = await getSecret("ig_verify_token");
    const ok = url.searchParams.get("hub.mode") === "subscribe" && !!token &&
      timingSafeEqual(url.searchParams.get("hub.verify_token") ?? "", token);
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const raw = await req.text();
  if (!(await verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), "ig_app_secret"))) {
    return new Response("Bad signature", { status: 401 });
  }
  const body = JSON.parse(raw);
  for (const entry of body.entry ?? []) {
    const events: IgEvent[] = [
      ...(entry.messaging ?? []),
      ...((entry.changes ?? []).filter((c: { field: string }) => c.field === "messages").map((c: { value: IgEvent }) => c.value)),
    ];
    for (const ev of events) {
      try {
        if (!ev.message || ev.message.is_deleted) continue;
        if (ev.message.is_echo) {
          await handleEcho(ev);
          continue;
        }
        if (ev.sender.id === String(entry.id)) continue;
        const leadId = await leadForIgsid(ev.sender.id, true);
        if (!leadId) continue;
        const text = ev.message.text ?? (ev.message.attachments?.length ? `[${ev.message.attachments.map((a) => a.type).join(", ")}]` : "");
        await recordInbound({
          leadId, channel: "instagram", body: text, externalId: ev.message.mid,
          receivedAt: new Date(ev.timestamp).toISOString(),
        });
      } catch (e) {
        console.error("instagram webhook item failed", e);
        await logEvent("webhook_error", "system", { source: "instagram", error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return json({ ok: true });
}
