// OAuth for mailboxes (Google Workspace / Gmail and Microsoft 365) and token refresh.
import { db, maybe, must } from "../db.ts";
import { decryptText, encryptText } from "../crypto.ts";
import { FUNCTIONS_BASE } from "../env.ts";
import { getSecret } from "../secrets.ts";
import { getSettings } from "../settings.ts";
import { logEvent } from "../events.ts";
import { MailAuthError } from "./types.ts";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",
];
export const MICROSOFT_SCOPES = ["offline_access", "User.Read", "Mail.Send", "Mail.ReadWrite"];

export function oauthRedirectUri(): string {
  return `${FUNCTIONS_BASE}/oauth/callback`;
}

export async function oauthStartUrl(provider: "gmail" | "microsoft365", state: string, loginHint?: string | null): Promise<string> {
  const s = await getSettings();
  if (provider === "gmail") {
    if (!s.google_oauth.client_id) throw new Error("Add the Google OAuth client ID in Settings first");
    const p = new URLSearchParams({
      client_id: s.google_oauth.client_id,
      redirect_uri: oauthRedirectUri(),
      response_type: "code",
      scope: GOOGLE_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    });
    if (loginHint) p.set("login_hint", loginHint);
    return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  }
  if (!s.microsoft_oauth.client_id) throw new Error("Add the Microsoft app (client) ID in Settings first");
  const p = new URLSearchParams({
    client_id: s.microsoft_oauth.client_id,
    redirect_uri: oauthRedirectUri(),
    response_type: "code",
    response_mode: "query",
    scope: MICROSOFT_SCOPES.join(" "),
    prompt: "select_account",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://login.microsoftonline.com/${encodeURIComponent(s.microsoft_oauth.tenant || "common")}/oauth2/v2.0/authorize?${p}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function tokenRequest(url: string, form: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const body = await res.json().catch(() => ({})) as TokenResponse;
  if (!res.ok || body.error) {
    const msg = `${body.error ?? res.status}: ${body.error_description ?? "token request failed"}`;
    if (body.error === "invalid_grant" || body.error === "invalid_client" || res.status === 400 || res.status === 401) {
      throw new MailAuthError(msg);
    }
    throw new Error(msg);
  }
  return body;
}

async function providerTokenEndpoint(provider: "gmail" | "microsoft365"): Promise<{ url: string; clientId: string; clientSecret: string }> {
  const s = await getSettings();
  if (provider === "gmail") {
    const secret = await getSecret("google_client_secret");
    if (!s.google_oauth.client_id || !secret) throw new MailAuthError("Google OAuth client is not configured");
    return { url: "https://oauth2.googleapis.com/token", clientId: s.google_oauth.client_id, clientSecret: secret };
  }
  const secret = await getSecret("microsoft_client_secret");
  if (!s.microsoft_oauth.client_id || !secret) throw new MailAuthError("Microsoft app is not configured");
  return {
    url: `https://login.microsoftonline.com/${encodeURIComponent(s.microsoft_oauth.tenant || "common")}/oauth2/v2.0/token`,
    clientId: s.microsoft_oauth.client_id,
    clientSecret: secret,
  };
}

/** Exchange an authorization code and return tokens plus the mailbox address. */
export async function exchangeCode(provider: "gmail" | "microsoft365", code: string): Promise<{ email: string; name: string | null; tokens: TokenResponse }> {
  const ep = await providerTokenEndpoint(provider);
  const form: Record<string, string> = {
    client_id: ep.clientId,
    client_secret: ep.clientSecret,
    code,
    redirect_uri: oauthRedirectUri(),
    grant_type: "authorization_code",
  };
  if (provider === "microsoft365") form.scope = MICROSOFT_SCOPES.join(" ");
  const tokens = await tokenRequest(ep.url, form);
  if (provider === "gmail") {
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    const profile = await res.json();
    if (!res.ok) throw new Error(`Gmail profile: ${profile.error?.message ?? res.status}`);
    return { email: String(profile.emailAddress).toLowerCase(), name: null, tokens };
  }
  const res = await fetch("https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName,displayName", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const me = await res.json();
  if (!res.ok) throw new Error(`Microsoft profile: ${me.error?.message ?? res.status}`);
  return { email: String(me.mail || me.userPrincipalName).toLowerCase(), name: me.displayName ?? null, tokens };
}

export async function saveTokens(senderId: string, tokens: TokenResponse): Promise<void> {
  const row: Record<string, unknown> = {
    sender_id: senderId,
    access_token_enc: await encryptText(tokens.access_token),
    expires_at: new Date(Date.now() + (tokens.expires_in - 60) * 1000).toISOString(),
    scope: tokens.scope ?? null,
    updated_at: new Date().toISOString(),
  };
  if (tokens.refresh_token) row.refresh_token_enc = await encryptText(tokens.refresh_token);
  await must(db().from("sender_credentials").upsert(row));
}

/** A valid access token for a mailbox, refreshed when needed. */
export async function getAccessToken(sender: { id: string; provider: string; email: string }): Promise<string> {
  const cred = await maybe<{ refresh_token_enc: string | null; access_token_enc: string | null; expires_at: string | null }>(
    db().from("sender_credentials").select("refresh_token_enc, access_token_enc, expires_at").eq("sender_id", sender.id).maybeSingle(),
  );
  if (!cred?.refresh_token_enc) throw new MailAuthError("Mailbox is not connected (no refresh token)");
  if (cred.access_token_enc && cred.expires_at && new Date(cred.expires_at).getTime() > Date.now() + 60_000) {
    return await decryptText(cred.access_token_enc);
  }
  const provider = sender.provider === "gmail" ? "gmail" : "microsoft365";
  const ep = await providerTokenEndpoint(provider);
  const form: Record<string, string> = {
    client_id: ep.clientId,
    client_secret: ep.clientSecret,
    refresh_token: await decryptText(cred.refresh_token_enc),
    grant_type: "refresh_token",
  };
  if (provider === "microsoft365") form.scope = MICROSOFT_SCOPES.join(" ");
  try {
    const tokens = await tokenRequest(ep.url, form);
    await saveTokens(sender.id, tokens);
    return tokens.access_token;
  } catch (e) {
    if (e instanceof MailAuthError) {
      await db().from("senders").update({ token_status: "error", token_error: e.message }).eq("id", sender.id);
      await logEvent("mailbox_token_error", "system", { sender: sender.email, error: e.message });
    }
    throw e;
  }
}
