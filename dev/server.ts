// Local test only: a stand-in for the Supabase gateway so the real Edge Functions
// and the app can run against a local Postgres + PostgREST.
//   /rest/v1/*      → PostgREST
//   /auth/v1/*      → a tiny mock of Supabase Auth (one owner account)
//   /functions/v1/* → the real function handlers, in this process
// Providers (Gmail, Graph, Meta, MillionVerifier, push services) are mocked: SUTRA_MOCK_PROVIDERS=1.
// Run: deno run -A dev/server.ts   (needs Postgres on /tmp:54329 and PostgREST on :54330)

const PORT = Number(Deno.env.get("DEV_PORT") ?? 54321);
const PGRST = Deno.env.get("DEV_PGRST") ?? "http://127.0.0.1:54330";
const SECRET = Deno.env.get("DEV_JWT_SECRET") ?? "sutra-local-dev-jwt-secret-0123456789abcdef";
const OWNER = {
  id: Deno.env.get("DEV_OWNER_ID") ?? "00000000-0000-4000-8000-000000000001",
  email: Deno.env.get("DEV_OWNER_EMAIL") ?? "owner@sutra.test",
  password: Deno.env.get("DEV_OWNER_PASSWORD") ?? "local-dev-password",
};

const enc = new TextEncoder();
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export async function signJwt(claims: Record<string, unknown>): Promise<string> {
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}
async function verifyJwt(token: string): Promise<Record<string, unknown> | null> {
  const [h, b, s] = token.split(".");
  if (!h || !b || !s) return null;
  const ok = await crypto.subtle.verify("HMAC", key, fromB64url(s), enc.encode(`${h}.${b}`));
  if (!ok) return null;
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(b)));
  if (claims.exp && claims.exp < Date.now() / 1000) return null;
  return claims;
}

const far = Math.floor(Date.now() / 1000) + 10 * 365 * 86400;
const serviceKey = await signJwt({ role: "service_role", iss: "supabase-local", iat: Math.floor(Date.now() / 1000), exp: far });
const anonKey = await signJwt({ role: "anon", iss: "supabase-local", iat: Math.floor(Date.now() / 1000), exp: far });

Deno.env.set("SUPABASE_URL", `http://127.0.0.1:${PORT}`);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", serviceKey);
Deno.env.set("SUTRA_MOCK_PROVIDERS", "1");
Deno.env.set("APP_ENCRYPTION_KEY", "local-dev-encryption-key");
await Deno.writeTextFile(new URL("./.local-keys.json", import.meta.url), JSON.stringify({ url: `http://127.0.0.1:${PORT}`, anonKey, serviceKey, secret: SECRET, owner: OWNER }, null, 2));

const NAMES = ["app-api", "agent", "mcp", "cron", "oauth", "whatsapp-webhook", "instagram-webhook"];
const handlers: Record<string, (req: Request) => Promise<Response>> = {};
for (const n of NAMES) handlers[n] = (await import(`../supabase/functions/${n}/handler.ts`)).handler;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, prefer, accept-profile, content-profile, range, range-unit, x-client-info, x-supabase-api-version, x-api-key",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "content-range, content-location, x-total-count",
};
const withCors = (res: Response) => {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
};

async function session() {
  const now = Math.floor(Date.now() / 1000);
  const user = { id: OWNER.id, aud: "authenticated", role: "authenticated", email: OWNER.email, app_metadata: { provider: "email" }, user_metadata: {}, created_at: new Date().toISOString() };
  const access_token = await signJwt({ sub: OWNER.id, email: OWNER.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600 });
  return { access_token, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: `refresh-${crypto.randomUUID()}`, user };
}

async function auth(req: Request, path: string): Promise<Response> {
  if (path.startsWith("/token")) {
    const grant = new URL(req.url).searchParams.get("grant_type");
    const body = await req.json().catch(() => ({}));
    if (grant === "password" && (body.email !== OWNER.email || body.password !== OWNER.password)) {
      return Response.json({ error: "invalid_grant", error_description: "Invalid login credentials", code: "invalid_credentials", msg: "Invalid login credentials" }, { status: 400 });
    }
    return Response.json(await session());
  }
  if (path.startsWith("/user")) {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const claims = await verifyJwt(token);
    if (!claims?.sub) return Response.json({ msg: "invalid JWT", code: 401 }, { status: 401 });
    return Response.json({ id: claims.sub, aud: "authenticated", role: claims.role, email: claims.email ?? null, app_metadata: {}, user_metadata: {} });
  }
  if (path.startsWith("/logout")) return new Response(null, { status: 204 });
  if (path.startsWith("/settings")) return Response.json({ external: { email: true }, disable_signup: true });
  return Response.json({ msg: "not supported locally" }, { status: 404 });
}

Deno.serve({ port: PORT, hostname: "127.0.0.1" }, async (req) => {
  const url = new URL(req.url);
  const p = url.pathname;
  if (req.method === "OPTIONS" && !p.startsWith("/functions/v1/")) return new Response(null, { status: 204, headers: CORS });
  try {
    if (p.startsWith("/rest/v1")) {
      const headers = new Headers(req.headers);
      headers.delete("host");
      const res = await fetch(`${PGRST}${p.slice("/rest/v1".length) || "/"}${url.search}`, {
        method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer(),
      });
      return withCors(res);
    }
    if (p.startsWith("/auth/v1")) return withCors(await auth(req, p.slice("/auth/v1".length)));
    const m = p.match(/^\/functions\/v1\/([^/]+)/);
    if (m && handlers[m[1]]) return await handlers[m[1]](req);
    return withCors(new Response("not found", { status: 404 }));
  } catch (e) {
    console.error(e);
    return withCors(Response.json({ error: String(e) }, { status: 500 }));
  }
});
console.log(`local gateway on http://127.0.0.1:${PORT}`);
