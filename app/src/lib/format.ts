const COUNTRY_FLAGS: Record<string, string> = {
  india: "IN", in: "IN", "united states": "US", usa: "US", us: "US", "united kingdom": "GB", uk: "GB", gb: "GB",
  "united arab emirates": "AE", uae: "AE", canada: "CA", australia: "AU", singapore: "SG", germany: "DE", france: "FR",
  italy: "IT", spain: "ES", netherlands: "NL", "new zealand": "NZ", "saudi arabia": "SA", qatar: "QA", kuwait: "KW",
  oman: "OM", bahrain: "BH", malaysia: "MY", "south africa": "ZA", mauritius: "MU", nepal: "NP", "sri lanka": "LK",
  japan: "JP", switzerland: "CH", ireland: "IE", belgium: "BE", sweden: "SE", norway: "NO", denmark: "DK", "hong kong": "HK",
};

export function flag(country: string | null | undefined): string {
  if (!country) return "";
  const code = COUNTRY_FLAGS[country.trim().toLowerCase()] ?? (country.trim().length === 2 ? country.trim().toUpperCase() : "");
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export function place(city: string | null | undefined, country: string | null | undefined): string {
  return [city, country].filter(Boolean).join(", ");
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 0) return inFuture(-s);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function inFuture(s: number): string {
  if (s < 3600) return `in ${Math.ceil(s / 60)}m`;
  if (s < 86400) return `in ${Math.round(s / 3600)}h`;
  return `in ${Math.round(s / 86400)}d`;
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function dateOnly(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function pct(n: number, d: number): string {
  if (!d) return "–";
  const v = (100 * n) / d;
  if (v === 0) return "0%";
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)}%`;
}

export function num(n: number | null | undefined): string {
  return (n ?? 0).toLocaleString("en-IN");
}

/** Time left in the 24-hour WhatsApp/Instagram reply window. */
export function windowLeft(lastInbound: string | null | undefined): { open: boolean; label: string } {
  if (!lastInbound) return { open: false, label: "No message from them yet" };
  const ms = new Date(lastInbound).getTime() + 24 * 3600_000 - Date.now();
  if (ms <= 0) return { open: false, label: "24-hour window closed" };
  const h = Math.floor(ms / 3600_000);
  const m = Math.floor((ms % 3600_000) / 60_000);
  return { open: true, label: `${h}h ${m}m left to reply` };
}

export const STAGE_LABEL: Record<string, string> = {
  new: "New", contacted: "Contacted", replied: "Replied", interested: "Interested", line_sheet_sent: "Line sheet sent",
  trial_order: "Trial order", ordered: "Ordered", reordered: "Reordered", not_interested: "Not interested", paused: "Paused",
};

export const CLASS_LABEL: Record<string, string> = {
  new: "New", interested: "Interested", question: "Question", not_now: "Not now", wrong_person: "Wrong person",
  unsubscribe: "Unsubscribe", auto_reply: "Auto-reply", other: "Other",
};

export const CHANNEL_LABEL: Record<string, string> = { email: "Email", whatsapp: "WhatsApp", instagram: "Instagram", social: "WhatsApp or Instagram" };

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A link for a value someone typed or scraped: always http(s), never javascript: or data:. */
export function webUrl(v: string | null | undefined): string | undefined {
  if (!v) return undefined;
  const t = v.trim();
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t.replace(/^[a-z][a-z0-9+.-]*:\/*/i, "")}`;
}

export function igUrl(handle: string | null | undefined): string | undefined {
  if (!handle) return undefined;
  return `https://www.instagram.com/${encodeURIComponent(handle.replace(/^@/, "").trim())}/`;
}

export function waUrl(phone: string | null | undefined): string | undefined {
  const d = (phone ?? "").replace(/\D/g, "");
  return d ? `https://wa.me/${d}` : undefined;
}

/** Today's date in India (the app's working day), as YYYY-MM-DD. */
export function istToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** First name for a greeting, as the campaign merge does it; null when unknown. */
export function firstNameOf(contact: string | null | undefined): string | null {
  if (!contact) return null;
  const first = contact.replace(/^(mr|mrs|ms|miss|dr|shri|smt)\.?\s+/i, "").trim().split(/[\s,]+/)[0] ?? "";
  if (!first || first.includes("@") || first.length < 2 || /\d/.test(first)) return null;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** Fills a quick reply's merge fields. Without a known first name, "Thank you, {first_name}!" becomes "Thank you!". */
export function fillTemplate(
  body: string,
  lead: { contact_name?: string | null; store_name?: string | null; city?: string | null; country?: string | null },
  s: { wholesale_link?: string | null },
): string {
  const first = firstNameOf(lead.contact_name);
  const out = first ? body.replace(/\{first_name\}/gi, first) : body.replace(/,?[ \t]*\{first_name\}/gi, "");
  return out
    .replace(/\{store\}/gi, lead.store_name || "your store")
    .replace(/\{city\}/gi, lead.city || "")
    .replace(/\{country\}/gi, lead.country || "")
    .replace(/\{wholesale_link\}/gi, s.wholesale_link || "");
}
