// Instagram API with Instagram Login: inbound DMs by webhook, replies inside 24 hours.
import { MOCK_PROVIDERS } from "./env.ts";
import { getSecret } from "./secrets.ts";
import { getSettings } from "./settings.ts";

export class InstagramError extends Error {}

async function igCall(path: string, init: RequestInit = {}) {
  const s = await getSettings();
  const token = await getSecret("ig_access_token");
  if (!token) throw new InstagramError("Instagram access token is missing (Settings → Instagram)");
  const res = await fetch(`https://graph.instagram.com/${s.instagram.graph_version || "v21.0"}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new InstagramError(body.error?.message ?? `Instagram error ${res.status}`);
  return body;
}

export async function sendDm(igsid: string, text: string): Promise<string> {
  if (MOCK_PROVIDERS) return `ig.mock.${crypto.randomUUID()}`;
  const s = await getSettings();
  const body = await igCall(`${s.instagram.ig_user_id || "me"}/messages`, {
    method: "POST",
    body: JSON.stringify({ recipient: { id: igsid }, message: { text } }),
  });
  return body.message_id;
}

/** Username of an Instagram-scoped user id (to match the DM to a lead's handle). */
export async function lookupUser(igsid: string): Promise<{ username: string | null; name: string | null }> {
  if (MOCK_PROVIDERS) return { username: null, name: null };
  try {
    const body = await igCall(`${igsid}?fields=username,name`);
    return { username: body.username ?? null, name: body.name ?? null };
  } catch {
    return { username: null, name: null };
  }
}
