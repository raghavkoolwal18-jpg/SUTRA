// Owner notifications: Web Push to the installed app, Telegram as a backup.
import { db, must } from "./db.ts";
import { MOCK_PROVIDERS } from "./env.ts";
import { logEvent } from "./events.ts";
import { getSecret, setSecret } from "./secrets.ts";
import { getSettings, setSetting } from "./settings.ts";
import { generateVapidKeys, sendWebPush } from "./webpush.ts";

export type NotifyType =
  | "new_reply"
  | "interested"
  | "auto_pause"
  | "wa_quality"
  | "daily_summary"
  | "draft_ready"
  | "suspicious_stores"
  | "operator"
  | "test";

export interface Notice {
  type: NotifyType;
  title: string;
  body: string;
  url?: string; // path inside the app, e.g. /inbox?thread=...
  tag?: string;
}

/** Make sure VAPID keys exist (generated once, private key encrypted in app_secrets). */
export async function ensureVapid(): Promise<{ publicKey: string; privateJwk: JsonWebKey }> {
  const settings = await getSettings();
  const priv = await getSecret("vapid_private_key");
  if (settings.vapid_public_key && priv) {
    return { publicKey: settings.vapid_public_key, privateJwk: JSON.parse(priv) };
  }
  const keys = await generateVapidKeys();
  await setSecret("vapid_private_key", JSON.stringify(keys.privateJwk));
  await setSetting("vapid_public_key", keys.publicKey);
  await logEvent("vapid_keys_generated", "system", {});
  return keys;
}

async function telegram(text: string, chatId: string): Promise<{ ok: boolean; error?: string }> {
  const token = await getSecret("telegram_bot_token");
  if (!token || !chatId) return { ok: false, error: "Telegram is not configured" };
  if (MOCK_PROVIDERS) return { ok: true };
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
  });
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => ({}));
  return { ok: false, error: body.description ?? `Telegram error ${res.status}` };
}

export interface NotifyResult {
  push_sent: number;
  push_failed: number;
  telegram: boolean;
  skipped?: string;
}

export async function notify(n: Notice, opts: { force?: boolean } = {}): Promise<NotifyResult> {
  const settings = await getSettings();
  const result: NotifyResult = { push_sent: 0, push_failed: 0, telegram: false };
  if (!opts.force && n.type !== "test" && settings.notify[n.type] === false) {
    result.skipped = "turned off in settings";
    return result;
  }
  const appUrl = settings.app_url?.replace(/\/$/, "") ?? "";
  const link = n.url ? `${appUrl}${n.url}` : appUrl;

  const subs = await must<{ id: string; endpoint: string; p256dh: string; auth: string; failed_count: number }[]>(
    db().from("push_subscriptions").select("id, endpoint, p256dh, auth, failed_count"),
  );
  if (subs.length) {
    const vapid = await ensureVapid();
    const subject = settings.unsubscribe_mailto?.startsWith("mailto:") ? settings.unsubscribe_mailto : "mailto:owner@sutra.local";
    for (const sub of subs) {
      try {
        const r = MOCK_PROVIDERS
          ? { ok: true, status: 201, gone: false }
          : await sendWebPush(sub, { title: n.title, body: n.body.slice(0, 300), url: n.url ?? "/", tag: n.tag ?? n.type }, { ...vapid, subject });
        if (r.ok) {
          result.push_sent += 1;
          await db().from("push_subscriptions").update({ last_ok_at: new Date().toISOString(), failed_count: 0 }).eq("id", sub.id);
        } else if (r.gone || sub.failed_count >= 9) {
          result.push_failed += 1;
          await db().from("push_subscriptions").delete().eq("id", sub.id);
        } else {
          result.push_failed += 1;
          await db().from("push_subscriptions").update({ failed_count: sub.failed_count + 1 }).eq("id", sub.id);
        }
      } catch (e) {
        result.push_failed += 1;
        console.error("push failed", e);
      }
    }
  }

  const tg = await telegram(`${n.title}\n${n.body}${link ? `\n${link}` : ""}`, settings.telegram_chat_id);
  result.telegram = tg.ok;
  await logEvent("notification", "system", { type: n.type, title: n.title, push_sent: result.push_sent, push_failed: result.push_failed, telegram: tg.ok });
  return result;
}

export async function testTelegram(): Promise<{ ok: boolean; error?: string }> {
  const settings = await getSettings();
  return await telegram("SUTRA Command Center: Telegram notifications work ✅", settings.telegram_chat_id);
}
