// Environment for every Edge Function. Supabase injects SUPABASE_URL and the
// service key; APP_ENCRYPTION_KEY is set once with `supabase secrets set`.
export const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");

// SB_SECRET_KEY is set by the deploy when the project has its legacy (JWT) keys turned off.
export const SERVICE_KEY = Deno.env.get("SB_SECRET_KEY") ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
  "";

// Used to encrypt stored tokens. Falls back to the service key so a fresh project
// works before the owner sets a dedicated key (the deploy script sets one).
export const ENCRYPTION_KEY = Deno.env.get("APP_ENCRYPTION_KEY") ?? SERVICE_KEY;

// Public URL the functions are reachable at (same as SUPABASE_URL on Supabase).
export const FUNCTIONS_BASE = (Deno.env.get("FUNCTIONS_BASE_URL") ?? `${SUPABASE_URL}/functions/v1`).replace(/\/$/, "");

// Local testing only: fake mail, WhatsApp and Instagram providers.
export const MOCK_PROVIDERS = Deno.env.get("SUTRA_MOCK_PROVIDERS") === "1";

export function requireEnv(): void {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  }
}
