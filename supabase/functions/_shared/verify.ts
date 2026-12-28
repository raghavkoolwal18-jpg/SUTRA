// Email checking: the only way an email becomes 'ok'. With a MillionVerifier key it asks that service
// (which also tells a dead mailbox from a live one). Without a key it uses the free built-in check:
// address shape, a throwaway-domain list, and a DNS lookup of the domain's mail servers. The free check
// proves the domain accepts mail, not that the exact mailbox exists, so a few sends can still bounce;
// bounces pause a mailbox by themselves (see health.ts).
import { db, must } from "./db.ts";
import { MOCK_PROVIDERS } from "./env.ts";
import { logEvent } from "./events.ts";
import { getSecret } from "./secrets.ts";

export type Verdict = "ok" | "catch_all" | "invalid" | "unknown";

const ADDRESS_RE = /^[^\s@",;:<>()\[\]\\]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
// Throwaway inbox providers: never a real store.
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
  "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "fakeinbox.com",
  "throwawaymail.com", "mailnesia.com", "mytemp.email", "emailondeck.com", "spam4.me", "tempr.email",
]);
const mxCache = new Map<string, boolean>();

/**
 * Does this domain have mail servers? (DNS over HTTPS.) By the book, a domain without an MX record may still
 * take mail at its web address, but for shops that address is a web host that never answers: those bounced
 * every time, and bounces are what sends the rest of our email to spam. So no MX means no email.
 */
async function domainTakesMail(domain: string): Promise<boolean> {
  const hit = mxCache.get(domain);
  if (hit !== undefined) return hit;
  const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=MX`, {
    headers: { Accept: "application/dns-json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
  const body = await res.json();
  // 0 = answered, 3 = no such domain. Anything else is a DNS fault, not an answer about the store.
  if (body.Status !== 0 && body.Status !== 3) throw new Error(`DNS lookup failed (status ${body.Status})`);
  // "0 ." is how a domain says it takes no mail at all.
  const hosts = (body.Answer ?? []).filter((a: { type: number }) => a.type === 15)
    .map((a: { data?: string }) => (a.data ?? "").trim().split(/\s+/)[1]?.replace(/\.$/, "") ?? "").filter(Boolean);
  const ok = (await Promise.all(hosts.slice(0, 5).map(hasAddress))).some(Boolean);
  mxCache.set(domain, ok);
  return ok;
}

/** An old shop may still name a mail server that no longer exists: every email to it bounces after a day. */
async function hasAddress(host: string): Promise<boolean> {
  for (const type of ["A", "AAAA"]) {
    const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=${type}`, {
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return true; // no answer about the server: don't hold it against the store
    const body = await res.json();
    if (body.Status !== 0 && body.Status !== 3) return true;
    if ((body.Answer ?? []).some((a: { type: number }) => a.type === 1 || a.type === 28)) return true;
  }
  return false;
}

/** Last look before an email goes out: true only when the domain surely has no mail server. */
export async function cannotTakeMail(email: string): Promise<boolean> {
  const domain = email.trim().split("@")[1]?.toLowerCase();
  if (!domain) return true;
  if (MOCK_PROVIDERS) return domain.startsWith("nomx.");
  try {
    return !(await domainTakesMail(domain));
  } catch {
    return false; // DNS is unreachable: that says nothing about the store
  }
}

/** The free check, used when no MillionVerifier key is saved. Throws only if DNS itself is unreachable. */
export async function freeVerifyEmail(email: string): Promise<Verdict> {
  const address = email.trim();
  if (!ADDRESS_RE.test(address) || address.length > 254) return "invalid";
  const domain = address.split("@")[1].toLowerCase();
  if (DISPOSABLE.has(domain)) return "invalid";
  if (MOCK_PROVIDERS) return /invalid|bounce/.test(address) ? "invalid" : "ok";
  return (await domainTakesMail(domain)) ? "ok" : "invalid";
}

export async function verifyEmail(email: string, key: string): Promise<Verdict> {
  if (MOCK_PROVIDERS) {
    if (/invalid|bounce/.test(email)) return "invalid";
    if (/catch/.test(email)) return "catch_all";
    if (/unknown/.test(email)) return "unknown";
    return "ok";
  }
  const url = `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(key)}&email=${encodeURIComponent(email)}&timeout=20`;
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(body.error ?? `MillionVerifier error ${res.status}`);
  switch (String(body.result ?? "").toLowerCase()) {
    case "ok": return "ok";
    case "catch_all": return "catch_all";
    case "invalid":
    case "disposable": return "invalid";
    default: return "unknown";
  }
}

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift()!);
  }));
}

/** Verify waiting lead and store emails (cron every 10 minutes). */
export async function verifyPending(limit = 30): Promise<{ checked: number; ok: number; invalid: number; errors: number; how?: string }> {
  const key = MOCK_PROVIDERS ? "mock" : await getSecret("millionverifier_api_key");
  const out = { checked: 0, ok: 0, invalid: 0, errors: 0 };
  const retryBefore = new Date(Date.now() - 3 * 86400_000).toISOString();

  const leads = await must<{ id: string; email: string }[]>(
    db().from("leads").select("id, email").not("email", "is", null).eq("do_not_contact", false)
      .or(`email_status.eq.unverified,and(email_status.eq.unknown,email_checked_at.lt.${retryBefore})`)
      .order("created_at").limit(limit),
  );
  const stores = await must<{ id: string; email: string }[]>(
    db().from("stores").select("id, email").not("email", "is", null).eq("email_status", "unverified")
      .or(`email_checked_at.is.null,email_checked_at.lt.${retryBefore}`)
      .order("gathered_at").limit(limit),
  );
  const jobs = [
    ...leads.map((l) => ({ kind: "lead" as const, ...l })),
    ...stores.map((s) => ({ kind: "store" as const, ...s })),
  ];
  await pool(jobs, 5, async (job) => {
    try {
      const verdict = key ? await verifyEmail(job.email, key) : await freeVerifyEmail(job.email);
      const status = job.kind === "store" && verdict === "unknown" ? "unverified" : verdict;
      await must(db().rpc("set_email_status", { p_kind: job.kind, p_id: job.id, p_status: status }));
      out.checked++;
      if (verdict === "ok") out.ok++;
      if (verdict === "invalid") out.invalid++;
    } catch (e) {
      out.errors++;
      console.error("verify failed", job.email, e);
    }
  });
  if (out.checked) await logEvent("emails_verified", "system", { ...out, how: key ? "millionverifier" : "free" });
  return { ...out, how: key ? "millionverifier" : "free" };
}
