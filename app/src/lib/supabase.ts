import { createClient } from "@supabase/supabase-js";

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? "";
export const CONFIGURED = !!SUPABASE_URL && !!SUPABASE_ANON_KEY;
export const REALTIME_ON = import.meta.env.VITE_DISABLE_REALTIME !== "1";

export const supabase = createClient(SUPABASE_URL || "http://localhost", SUPABASE_ANON_KEY || "missing", {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

/** Unwrap a Supabase query result or throw a readable error. */
export async function q<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T;
}
