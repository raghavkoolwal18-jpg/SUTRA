import { db, maybe, must } from "./db.ts";
import { decryptText, encryptText } from "./crypto.ts";

// Every secret the app knows about. Values are AES-GCM encrypted in app_secrets
// (service-role only). An Edge Function environment variable with the upper-case
// name, if set, is used when no value is stored (e.g. GEMINI_API_KEY).
export const SECRET_NAMES = [
  "google_client_secret",
  "microsoft_client_secret",
  "wa_access_token",
  "wa_app_secret",
  "wa_verify_token",
  "ig_access_token",
  "ig_app_secret",
  "ig_verify_token",
  "telegram_bot_token",
  "millionverifier_api_key",
  "gemini_api_key",
  "groq_api_key",
  "google_service_account_json",
  "vapid_private_key",
  "cron_secret",
  "agent_api_key_hash",
  "oauth_state_key",
] as const;

export type SecretName = typeof SECRET_NAMES[number];

// Secrets the owner may set or clear from the Settings page.
export const OWNER_EDITABLE: SecretName[] = [
  "google_client_secret",
  "microsoft_client_secret",
  "wa_access_token",
  "wa_app_secret",
  "wa_verify_token",
  "ig_access_token",
  "ig_app_secret",
  "ig_verify_token",
  "telegram_bot_token",
  "millionverifier_api_key",
  "gemini_api_key",
  "groq_api_key",
  "google_service_account_json",
];

const cache = new Map<string, string | null>();

export async function getSecret(name: SecretName): Promise<string | null> {
  if (cache.has(name)) return cache.get(name)!;
  const row = await maybe<{ value_enc: string }>(
    db().from("app_secrets").select("value_enc").eq("name", name).maybeSingle(),
  );
  let value: string | null = null;
  if (row?.value_enc) {
    try {
      value = await decryptText(row.value_enc);
    } catch (e) {
      console.error(`Could not decrypt secret ${name}`, e);
    }
  }
  if (!value) value = Deno.env.get(name.toUpperCase()) ?? null;
  cache.set(name, value);
  return value;
}

export async function setSecret(name: SecretName, value: string | null): Promise<void> {
  cache.delete(name);
  if (value === null || value === "") {
    await must(db().from("app_secrets").delete().eq("name", name));
    return;
  }
  await must(db().from("app_secrets").upsert({
    name,
    value_enc: await encryptText(value),
    updated_at: new Date().toISOString(),
  }));
}

export function clearSecretCache(): void {
  cache.clear();
}
