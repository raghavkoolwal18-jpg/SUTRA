// OAuth callback for connecting a mailbox (Google Workspace / Microsoft 365).
import { db, maybe, must } from "../_shared/db.ts";
import { b64urlDecode, b64urlEncode, fromUtf8, hmacSha256, randomToken, timingSafeEqual, utf8 } from "../_shared/crypto.ts";
import { logEvent } from "../_shared/events.ts";
import { HttpError } from "../_shared/http.ts";
import { exchangeCode, saveTokens } from "../_shared/mail/oauth.ts";
import { getSecret, setSecret } from "../_shared/secrets.ts";
import { getSettings } from "../_shared/settings.ts";

async function stateKey(): Promise<string> {
  let key = await getSecret("oauth_state_key");
  if (!key) {
    key = randomToken(32);
    await setSecret("oauth_state_key", key);
  }
  return key;
}

export async function makeState(provider: "gmail" | "microsoft365", loginHint: string | null): Promise<string> {
  const payload = b64urlEncode(utf8(JSON.stringify({ p: provider, h: loginHint, t: Date.now(), n: randomToken(8) })));
  const sig = b64urlEncode(await hmacSha256(await stateKey(), payload));
  return `${payload}.${sig}`;
}

async function readState(state: string): Promise<{ p: "gmail" | "microsoft365"; h: string | null; t: number }> {
  const [payload, sig] = state.split(".");
  if (!payload || !sig) throw new HttpError(400, "Bad state");
  const want = b64urlEncode(await hmacSha256(await stateKey(), payload));
  if (!timingSafeEqual(want, sig)) throw new HttpError(400, "Bad state signature");
  const data = JSON.parse(fromUtf8(b64urlDecode(payload)));
  if (Date.now() - data.t > 15 * 60_000) throw new HttpError(400, "This sign-in link expired. Start again from Settings.");
  return data;
}

function page(title: string, text: string, redirect?: string): Response {
  const safe = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]!));
  const meta = redirect ? `<meta http-equiv="refresh" content="1;url=${safe(redirect)}">` : "";
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${meta}<title>${safe(title)}</title></head>` +
      `<body style="font-family:Inter,system-ui,sans-serif;background:#FAF7F2;color:#2A1A1F;padding:40px;text-align:center">` +
      `<h2 style="color:#6B1E2E">${safe(title)}</h2><p>${safe(text)}</p></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}

export async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const settings = await getSettings();
  const back = settings.app_url ? `${settings.app_url.replace(/\/$/, "")}/settings#mailboxes` : undefined;
  try {
    const err = url.searchParams.get("error");
    if (err) throw new HttpError(400, url.searchParams.get("error_description") ?? err);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    if (!code || !state) throw new HttpError(400, "Missing code or state");
    const st = await readState(state);
    const { email, name, tokens } = await exchangeCode(st.p, code);
    if (!tokens.refresh_token) {
      const existing = await maybe<{ refresh_token_enc: string | null }>(
        db().from("sender_credentials").select("refresh_token_enc, senders!inner(email)").eq("senders.email", email).maybeSingle(),
      );
      if (!existing?.refresh_token_enc) throw new HttpError(400, "No refresh token returned. Remove the app's access in your account settings and connect again.");
    }
    let sender = await maybe<{ id: string }>(db().from("senders").select("id").eq("email", email).maybeSingle());
    if (sender) {
      await must(db().from("senders").update({ provider: st.p, token_status: "ok", token_error: null }).eq("id", sender.id));
    } else {
      sender = await must<{ id: string }>(db().from("senders").insert({
        email, provider: st.p, display_name: name ?? settings.owner_name, cold_enabled: false,
      }).select("id").single());
    }
    await saveTokens(sender.id, tokens);
    await logEvent("mailbox_connected", "owner", { email, provider: st.p });
    return page("Mailbox connected", `${email} is connected. Cold sending stays off until you switch it on after warm-up.`, back);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await logEvent("mailbox_connect_failed", "owner", { error: msg.slice(0, 300) });
    return page("Could not connect the mailbox", msg, undefined);
  }
}
