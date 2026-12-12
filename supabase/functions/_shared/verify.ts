// Email verification through MillionVerifier. The only way an email becomes 'ok'.
import { db, must } from "./db.ts";
import { MOCK_PROVIDERS } from "./env.ts";
import { logEvent } from "./events.ts";
import { getSecret } from "./secrets.ts";

export type Verdict = "ok" | "catch_all" | "invalid" | "unknown";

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
export async function verifyPending(limit = 30): Promise<{ checked: number; ok: number; invalid: number; errors: number; reason?: string }> {
  const key = MOCK_PROVIDERS ? "mock" : await getSecret("millionverifier_api_key");
  const out = { checked: 0, ok: 0, invalid: 0, errors: 0 };
  if (!key) return { ...out, reason: "no MillionVerifier key" };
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
      const verdict = await verifyEmail(job.email, key);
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
  if (out.checked) await logEvent("emails_verified", "system", out);
  return out;
}
