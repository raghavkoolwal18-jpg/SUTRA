// Web Push without a library: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291).
import { b64urlDecode, b64urlEncode, type Bytes, concat, hmacSha256, utf8 } from "./crypto.ts";

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidKeys {
  publicKey: string; // base64url, uncompressed P-256 point (65 bytes)
  privateJwk: JsonWebKey;
}

export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey: b64urlEncode(raw), privateJwk };
}

async function vapidJwt(audience: string, subject: string, privateJwk: JsonWebKey): Promise<string> {
  const header = b64urlEncode(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(utf8(JSON.stringify({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: subject,
  })));
  const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(`${header}.${claims}`)));
  return `${header}.${claims}.${b64urlEncode(sig)}`;
}

async function hkdfExpand(prk: Bytes, info: Bytes, length: number): Promise<Bytes> {
  // One HMAC block is enough for the lengths used here (<= 32 bytes).
  const out = await hmacSha256(prk, concat(info, new Uint8Array([1])));
  return out.slice(0, length);
}

/** Encrypt a payload for one subscription (single aes128gcm record). */
export async function encryptPayload(target: PushTarget, payload: Bytes, salt?: Bytes, asKeys?: CryptoKeyPair): Promise<Bytes> {
  const uaPublic = b64urlDecode(target.p256dh);
  const authSecret = b64urlDecode(target.auth);
  const saltBytes: Bytes = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const pair = asKeys ?? await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, pair.privateKey, 256));

  // RFC 8291 section 3.4
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concat(utf8("WebPush: info"), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);
  const prk = await hmacSha256(saltBytes, ikm);
  const cek = await hkdfExpand(prk, concat(utf8("Content-Encoding: aes128gcm"), new Uint8Array([0])), 16);
  const nonce = await hkdfExpand(prk, concat(utf8("Content-Encoding: nonce"), new Uint8Array([0])), 12);

  const padded = concat(payload, new Uint8Array([2])); // last-record delimiter, no padding
  const aes = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, padded));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(saltBytes, rs, new Uint8Array([asPublic.length]), asPublic, ciphertext);
}

export interface PushResult {
  ok: boolean;
  status: number;
  gone: boolean;
  error?: string;
}

export async function sendWebPush(
  target: PushTarget,
  data: Record<string, unknown>,
  vapid: { publicKey: string; privateJwk: JsonWebKey; subject: string },
  ttlSeconds = 86400,
): Promise<PushResult> {
  const body = await encryptPayload(target, utf8(JSON.stringify(data)));
  if (body.length > 4096) return { ok: false, status: 0, gone: false, error: "payload too large" };
  const audience = new URL(target.endpoint).origin;
  const jwt = await vapidJwt(audience, vapid.subject, vapid.privateJwk);
  const res = await fetch(target.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttlSeconds),
      Urgency: "high",
    },
    body,
  });
  const text = res.ok ? "" : await res.text().catch(() => "");
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410, error: text.slice(0, 300) || undefined };
}
