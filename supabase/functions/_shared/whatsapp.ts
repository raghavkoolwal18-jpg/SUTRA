// WhatsApp Cloud API (official, the new SIM number). Template-only first contact.
import { db, maybe, must } from "./db.ts";
import { MOCK_PROVIDERS } from "./env.ts";
import { hmacSha256, toHex, timingSafeEqual } from "./crypto.ts";
import { getSecret } from "./secrets.ts";
import { getSettings, patchSetting } from "./settings.ts";

export class WhatsAppError extends Error {
  constructor(message: string, public code: number | null = null, public permanent = false) {
    super(message);
  }
}

const NOT_ON_WHATSAPP = new Set([131026, 131030]);

async function waCall(path: string, init: RequestInit = {}) {
  const s = await getSettings();
  const token = await getSecret("wa_access_token");
  if (!token) throw new WhatsAppError("WhatsApp access token is missing (Settings → WhatsApp)");
  const res = await fetch(`https://graph.facebook.com/${s.whatsapp.graph_version || "v21.0"}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = body.error ?? {};
    const code = typeof err.code === "number" ? err.code : null;
    const notOnWa = code !== null && NOT_ON_WHATSAPP.has(code);
    throw new WhatsAppError(
      notOnWa ? `Recipient is not on WhatsApp (${code})` : `${err.message ?? `WhatsApp error ${res.status}`}${code ? ` (${code})` : ""}`,
      code,
      notOnWa || res.status === 400,
    );
  }
  return body;
}

function digits(e164: string): string {
  return e164.replace(/\D/g, "");
}

export async function sendTemplate(toE164: string, name: string, lang: string, params: string[]): Promise<string> {
  if (MOCK_PROVIDERS) return `wamid.mock.${crypto.randomUUID()}`;
  const s = await getSettings();
  if (!s.whatsapp.phone_number_id) throw new WhatsAppError("WhatsApp phone number id is missing");
  const components = params.length
    ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text: text || "-" })) }]
    : [];
  const body = await waCall(`${s.whatsapp.phone_number_id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: digits(toE164),
      type: "template",
      template: { name, language: { code: lang || "en" }, components },
    }),
  });
  return body.messages?.[0]?.id;
}

export async function sendText(toE164: string, text: string): Promise<string> {
  if (MOCK_PROVIDERS) return `wamid.mock.${crypto.randomUUID()}`;
  const s = await getSettings();
  if (!s.whatsapp.phone_number_id) throw new WhatsAppError("WhatsApp phone number id is missing");
  const body = await waCall(`${s.whatsapp.phone_number_id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: digits(toE164),
      type: "text",
      text: { body: text, preview_url: false },
    }),
  });
  return body.messages?.[0]?.id;
}

/** A document (the line-sheet PDF, by its download link) with the message as its caption. */
export async function sendDocument(toE164: string, link: string, filename: string, caption: string): Promise<string> {
  if (MOCK_PROVIDERS) return `wamid.mock.${crypto.randomUUID()}`;
  const s = await getSettings();
  if (!s.whatsapp.phone_number_id) throw new WhatsAppError("WhatsApp phone number id is missing");
  const body = await waCall(`${s.whatsapp.phone_number_id}/messages`, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: digits(toE164),
      type: "document",
      document: { link, filename, caption: caption.slice(0, 1024) },
    }),
  });
  return body.messages?.[0]?.id;
}

/** Fill {{1}}, {{2}} … in a template body for display and for the wa.me fallback. */
export function fillTemplate(bodyText: string, params: string[]): string {
  return bodyText.replace(/\{\{(\d+)\}\}/g, (_m, i) => params[Number(i) - 1] ?? "");
}

export async function syncTemplates(): Promise<number> {
  const s = await getSettings();
  if (!s.whatsapp.waba_id) throw new WhatsAppError("WhatsApp Business account id is missing");
  const body = await waCall(`${s.whatsapp.waba_id}/message_templates?fields=name,language,status,category,components&limit=200`);
  const rows = (body.data ?? []).map((t: { name: string; language: string; status: string; category: string; components: { type: string; text?: string }[] }) => {
    const bodyText = t.components?.find((c) => c.type === "BODY")?.text ?? "";
    const count = new Set([...bodyText.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size;
    return {
      name: t.name, language: t.language, status: t.status, category: t.category,
      body_text: bodyText, param_count: count, components: t.components, synced_at: new Date().toISOString(),
    };
  });
  if (rows.length) await must(db().from("wa_templates").upsert(rows));
  return rows.length;
}

/** Quality rating and messaging tier of the number. */
export async function refreshPhoneStatus(): Promise<{ quality_rating: string | null; messaging_limit: string | null }> {
  const s = await getSettings();
  if (!s.whatsapp.phone_number_id) throw new WhatsAppError("WhatsApp phone number id is missing");
  const body = await waCall(`${s.whatsapp.phone_number_id}?fields=quality_rating,messaging_limit_tier,display_phone_number,verified_name`);
  const out = {
    quality_rating: body.quality_rating ?? null,
    messaging_limit: body.messaging_limit_tier ?? null,
  };
  await patchSetting("whatsapp", { ...out, display_phone: body.display_phone_number ?? s.whatsapp.display_phone });
  return out;
}

/** Unique business-initiated conversations allowed per 24 h for a tier. */
export function tierLimit(tier: string | null | undefined): number {
  switch ((tier ?? "").toUpperCase()) {
    case "TIER_50": return 50;
    case "TIER_250": return 250;
    case "TIER_1K": return 1000;
    case "TIER_10K": return 10000;
    case "TIER_100K": return 100000;
    case "TIER_UNLIMITED": return 1_000_000;
    default: return 250; // new numbers start at 250
  }
}

export function qualityIsLow(rating: string | null | undefined): boolean {
  return ["YELLOW", "RED", "MEDIUM", "LOW", "FLAGGED"].includes((rating ?? "").toUpperCase());
}

/** The 24-hour customer-service window: open if the lead wrote to us in the last 24 hours. */
export async function windowOpenUntil(leadId: string, channel: "whatsapp" | "instagram"): Promise<Date | null> {
  const last = await maybe<{ received_at: string }>(
    db().from("messages").select("received_at").eq("lead_id", leadId).eq("channel", channel).eq("direction", "in")
      .order("received_at", { ascending: false }).limit(1).maybeSingle(),
  );
  if (!last?.received_at) return null;
  const until = new Date(new Date(last.received_at).getTime() + 24 * 3600 * 1000);
  return until.getTime() > Date.now() ? until : null;
}

export async function verifyMetaSignature(rawBody: string, header: string | null, secretName: "wa_app_secret" | "ig_app_secret"): Promise<boolean> {
  const secret = await getSecret(secretName);
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = "sha256=" + toHex(await hmacSha256(secret, rawBody));
  return timingSafeEqual(expected, header);
}
