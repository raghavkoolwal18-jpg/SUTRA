// WhatsApp Cloud API webhook: verification, inbound messages, delivery statuses, quality updates.
import { db, maybe, must } from "../_shared/db.ts";
import { logEvent } from "../_shared/events.ts";
import { guessTimezone } from "../_shared/geo.ts";
import { json } from "../_shared/http.ts";
import { recordInbound } from "../_shared/inbound.ts";
import { notify } from "../_shared/notify.ts";
import { getSecret } from "../_shared/secrets.ts";
import { getSettings, patchSetting, setSetting } from "../_shared/settings.ts";
import { verifyMetaSignature } from "../_shared/whatsapp.ts";
import { timingSafeEqual } from "../_shared/crypto.ts";

const STATUS_RANK: Record<string, number> = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4, failed: 5 };

interface WaMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
  image?: { caption?: string };
  document?: { caption?: string; filename?: string };
}

function messageText(m: WaMessage): string {
  return m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ??
    m.image?.caption ?? m.document?.caption ?? `[${m.type}]`;
}

async function leadForPhone(e164: string, name: string | null): Promise<string> {
  const found = await maybe<{ id: string }>(db().from("leads").select("id").eq("phone_e164", e164).maybeSingle());
  if (found) return found.id;
  const india = e164.startsWith("+91");
  const created = await must<{ id: string }>(db().from("leads").insert({
    store_name: name || e164, phone_e164: e164, whatsapp_ok: true, source: "inbound_whatsapp", tags: ["inbound"],
    region: india ? "india" : "international", country: india ? "India" : null, timezone: india ? "Asia/Kolkata" : guessTimezone(null),
  }).select("id").single());
  return created.id;
}

async function handleStatus(st: { id: string; status: string; errors?: { code: number; title?: string; message?: string }[] }) {
  const msg = await maybe<{ id: string; status: string; lead_id: string }>(
    db().from("messages").select("id, status, lead_id").eq("channel", "whatsapp").eq("external_id", st.id).maybeSingle(),
  );
  if (!msg) return;
  if ((STATUS_RANK[st.status] ?? 0) <= (STATUS_RANK[msg.status] ?? 0) && st.status !== "failed") return;
  const patch: Record<string, unknown> = { status: st.status };
  if (st.status === "failed") {
    const e = st.errors?.[0];
    const notOnWa = e && [131026, 131030].includes(e.code);
    patch.error = notOnWa ? `Recipient is not on WhatsApp (${e!.code})` : `${e?.title ?? e?.message ?? "failed"}${e ? ` (${e.code})` : ""}`;
    if (notOnWa) await db().from("leads").update({ whatsapp_ok: false }).eq("id", msg.lead_id);
  }
  await db().from("messages").update(patch).eq("id", msg.id);
}

export async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const token = await getSecret("wa_verify_token");
    const ok = url.searchParams.get("hub.mode") === "subscribe" && !!token &&
      timingSafeEqual(url.searchParams.get("hub.verify_token") ?? "", token);
    return ok ? new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 }) : new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const raw = await req.text();
  if (!(await verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), "wa_app_secret"))) {
    return new Response("Bad signature", { status: 401 });
  }
  const body = JSON.parse(raw);
  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      try {
        if (change.field === "messages") {
          const names = new Map<string, string>();
          for (const c of v.contacts ?? []) names.set(c.wa_id, c.profile?.name ?? "");
          for (const m of (v.messages ?? []) as WaMessage[]) {
            const e164 = `+${m.from.replace(/\D/g, "")}`;
            const leadId = await leadForPhone(e164, names.get(m.from) ?? null);
            const text = messageText(m);
            const optOut = /not interested|stop|unsubscribe/i.test(m.button?.payload ?? m.button?.text ?? m.interactive?.button_reply?.title ?? "") ||
              /^\s*(stop|unsubscribe)\s*$/i.test(m.text?.body ?? "");
            await recordInbound({
              leadId, channel: "whatsapp", body: text, externalId: m.id, fromAddress: e164,
              receivedAt: new Date(Number(m.timestamp) * 1000).toISOString(),
              classification: optOut ? "unsubscribe" : null,
            });
          }
          for (const st of v.statuses ?? []) await handleStatus(st);
        } else if (change.field === "phone_number_quality_update") {
          await patchSetting("whatsapp", { messaging_limit: v.current_limit ?? null, quality_event: v.event ?? null });
          if (["FLAGGED", "DOWNGRADE"].includes(String(v.event).toUpperCase())) {
            const s = await getSettings();
            await setSetting("channel_paused", { ...s.channel_paused, whatsapp: true });
            await patchSetting("whatsapp", { quality_rating: String(v.event).toUpperCase() === "FLAGGED" ? "YELLOW" : s.whatsapp.quality_rating });
            await notify({ type: "wa_quality", title: "WhatsApp paused: quality dropped", body: `Meta reported ${v.event} (limit ${v.current_limit ?? "?"}). Sending is paused until you resume it.`, url: "/settings#whatsapp" });
          }
          await logEvent("wa_quality_update", "system", v);
        } else if (change.field === "message_template_status_update") {
          if (v.message_template_name && v.message_template_language) {
            await db().from("wa_templates").update({ status: v.event }).eq("name", v.message_template_name).eq("language", v.message_template_language);
          }
        }
      } catch (e) {
        console.error("whatsapp webhook item failed", e);
        await logEvent("webhook_error", "system", { source: "whatsapp", error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return json({ ok: true });
}
