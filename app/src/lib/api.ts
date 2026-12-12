import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from "./supabase";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Call an owner action on the app-api Edge Function. */
// deno-lint-ignore no-explicit-any
export async function api<T = any>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiError("Sign in again", 401);
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/app-api`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY },
      body: JSON.stringify({ action, ...params }),
    });
  } catch {
    throw new ApiError("No connection. Check your internet and try again.", 0);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status);
  return body as T;
}
