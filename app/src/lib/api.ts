import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from "./supabase";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// Looking something up is safe to ask again; anything that sends or changes is not (it may have arrived).
const LOOKUPS = new Set(["status", "plan_overview", "replies_overview", "followups_overview", "queue", "capacity", "stats"]);

/** Call an owner action on the app-api Edge Function. */
// deno-lint-ignore no-explicit-any
export async function api<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError("Sign in again", 401);
  let res: Response | null = null;
  for (let attempt = 0; !res; attempt++) try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/app-api`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({ action, ...params }),
    });
  } catch {
    if (LOOKUPS.has(action) && attempt < 3 && navigator.onLine !== false) {
      await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
      continue;
    }
    throw new ApiError(navigator.onLine === false
      ? "You're offline. This page comes back by itself when your internet does."
      : LOOKUPS.has(action)
      ? "Can't reach the SUTRA server just now. Emails keep going out by themselves. If this stays, open the app at its usual address and switch off any VPN or ad blocker."
      : "The connection dropped. Check whether it went through before trying again.", 0);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status);
  return body as T;
}
