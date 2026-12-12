// Daily DNS health check of sending domains (SPF, DKIM, DMARC, MX) over DNS-over-HTTPS.
import { db, must } from "./db.ts";
import { MOCK_PROVIDERS } from "./env.ts";
import { pauseDomain } from "./health.ts";

interface Answer {
  type: number;
  data: string;
}

async function resolve(name: string, type: "TXT" | "MX" | "CNAME"): Promise<Answer[]> {
  const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { Accept: "application/dns-json" },
  });
  if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
  const body = await res.json();
  return (body.Answer ?? []) as Answer[];
}

function txt(a: Answer): string {
  return a.data.replace(/^"|"$/g, "").replace(/"\s+"/g, "");
}

const DKIM_SELECTORS = ["google", "selector1", "selector2", "default", "k1", "s1", "s2", "dkim", "mail", "smtp", "zoho", "zmail"];

export interface DnsResult {
  spf_ok: boolean;
  dkim_ok: boolean;
  dmarc_ok: boolean;
  mx_ok: boolean;
  dns_details: Record<string, unknown>;
}

export async function checkDomainDns(domain: string): Promise<DnsResult> {
  if (MOCK_PROVIDERS) {
    const bad = domain.includes("bad");
    return { spf_ok: !bad, dkim_ok: !bad, dmarc_ok: !bad, mx_ok: true, dns_details: { mock: true } };
  }
  const [root, dmarc, mx] = await Promise.all([resolve(domain, "TXT"), resolve(`_dmarc.${domain}`, "TXT"), resolve(domain, "MX")]);
  const spf = root.map(txt).find((t) => t.toLowerCase().startsWith("v=spf1")) ?? null;
  const dmarcRec = dmarc.map(txt).find((t) => t.toLowerCase().startsWith("v=dmarc1")) ?? null;
  let dkimSelector: string | null = null;
  for (const sel of DKIM_SELECTORS) {
    const ans = await resolve(`${sel}._domainkey.${domain}`, "TXT");
    if (ans.some((a) => a.type === 5 || /v=dkim1|p=/i.test(txt(a)))) {
      dkimSelector = sel;
      break;
    }
  }
  return {
    spf_ok: !!spf,
    dkim_ok: !!dkimSelector,
    dmarc_ok: !!dmarcRec,
    mx_ok: mx.length > 0,
    dns_details: { spf, dmarc: dmarcRec, dkim_selector: dkimSelector, mx: mx.map((m) => m.data) },
  };
}

/** Check one or all domains; a failing non-primary domain is paused. */
export async function runDnsChecks(domainId?: string): Promise<{ domain: string; ok: boolean; result?: DnsResult; error?: string }[]> {
  let q = db().from("domains").select("id, domain, is_primary, paused");
  if (domainId) q = q.eq("id", domainId);
  const domains = await must<{ id: string; domain: string; is_primary: boolean; paused: boolean }[]>(q);
  const out = [];
  for (const d of domains) {
    try {
      const r = await checkDomainDns(d.domain);
      await db().from("domains").update({ ...r, last_dns_check_at: new Date().toISOString() }).eq("id", d.id);
      const ok = r.spf_ok && r.dkim_ok && r.dmarc_ok && r.mx_ok;
      if (!ok && !d.is_primary) {
        const missing = [!r.spf_ok && "SPF", !r.dkim_ok && "DKIM", !r.dmarc_ok && "DMARC", !r.mx_ok && "MX"].filter(Boolean).join(", ");
        await pauseDomain(d.id, `DNS check failed: missing ${missing}`);
      }
      out.push({ domain: d.domain, ok, result: r });
    } catch (e) {
      out.push({ domain: d.domain, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
