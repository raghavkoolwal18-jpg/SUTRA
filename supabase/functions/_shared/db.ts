import { createClient, type SupabaseClient } from "./deps.ts";
import { requireEnv, SERVICE_KEY, SUPABASE_URL } from "./env.ts";

let client: SupabaseClient | null = null;

/** Service-role client (bypasses RLS). Only ever used inside Edge Functions. */
export function db(): SupabaseClient {
  if (!client) {
    requireEnv();
    client = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}

type Result<T> = { data: T | null; error: { message: string } | null };

/** Unwrap a Supabase response, throwing on error. */
export async function must<T>(query: PromiseLike<Result<T>>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T;
}

/** Unwrap a Supabase response that may legitimately be empty. */
export async function maybe<T>(query: PromiseLike<Result<T>>): Promise<T | null> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? null;
}
