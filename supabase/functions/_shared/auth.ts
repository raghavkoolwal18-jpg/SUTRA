// Who is calling: the owner (Supabase session), the agent (Bearer key), or pg_cron (shared secret).
import { db, must } from "./db.ts";
import { bearer, HttpError } from "./http.ts";
import { getSecret } from "./secrets.ts";
import { sha256Hex, timingSafeEqual } from "./crypto.ts";

export async function requireOwner(req: Request): Promise<{ userId: string; email: string | null }> {
  const jwt = bearer(req);
  if (!jwt) throw new HttpError(401, "Sign in first");
  const { data, error } = await db().auth.getUser(jwt);
  if (error || !data?.user) throw new HttpError(401, "Your session expired. Sign in again.");
  const ownerId = await must<string | null>(db().rpc("owner_user_id"));
  if (!ownerId || data.user.id !== ownerId) throw new HttpError(403, "Only the owner can use this app");
  return { userId: data.user.id, email: data.user.email ?? null };
}

export const AGENT_RATE_PER_MINUTE = 60;

/** Checks the agent key (stored as a SHA-256 hash) and the 60 calls/minute limit. */
export async function requireAgent(req: Request): Promise<void> {
  const key = bearer(req) ?? req.headers.get("x-api-key");
  if (!key) throw new HttpError(401, "Missing key: send Authorization: Bearer <agent key>");
  const hash = await getSecret("agent_api_key_hash");
  if (!hash) throw new HttpError(401, "No agent key yet: create one in Settings → Agent & Duet");
  if (!timingSafeEqual(await sha256Hex(key), hash)) throw new HttpError(401, "Invalid agent key");
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await db().from("events").select("id", { count: "exact", head: true })
    .eq("actor", "agent").eq("type", "agent_call").gte("created_at", since);
  if ((count ?? 0) >= AGENT_RATE_PER_MINUTE) throw new HttpError(429, "Rate limit: 60 requests per minute");
}

export async function requireCron(req: Request): Promise<void> {
  const got = req.headers.get("x-cron-secret") ?? "";
  const want = await getSecret("cron_secret");
  if (!want || !got || !timingSafeEqual(got, want)) throw new HttpError(401, "Not allowed");
}
