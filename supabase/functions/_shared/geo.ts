// Country data for region tagging, time zones and phone numbers in E.164 form.

interface CountryInfo {
  code: string; // ISO 3166-1 alpha-2
  dial: string; // calling code without "+"
  tz: string; // default IANA time zone
  names: string[]; // lower-case names and aliases
}

const COUNTRIES: CountryInfo[] = [
  { code: "IN", dial: "91", tz: "Asia/Kolkata", names: ["india", "in", "bharat", "ind"] },
  { code: "AE", dial: "971", tz: "Asia/Dubai", names: ["united arab emirates", "uae", "ae", "dubai", "abu dhabi", "sharjah"] },
  { code: "US", dial: "1", tz: "America/New_York", names: ["united states", "usa", "us", "united states of america", "america"] },
  { code: "CA", dial: "1", tz: "America/Toronto", names: ["canada", "ca"] },
  { code: "GB", dial: "44", tz: "Europe/London", names: ["united kingdom", "uk", "gb", "england", "scotland", "wales", "great britain", "britain"] },
  { code: "AU", dial: "61", tz: "Australia/Sydney", names: ["australia", "au"] },
  { code: "NZ", dial: "64", tz: "Pacific/Auckland", names: ["new zealand", "nz"] },
  { code: "SG", dial: "65", tz: "Asia/Singapore", names: ["singapore", "sg"] },
  { code: "MY", dial: "60", tz: "Asia/Kuala_Lumpur", names: ["malaysia", "my"] },
  { code: "HK", dial: "852", tz: "Asia/Hong_Kong", names: ["hong kong", "hk"] },
  { code: "JP", dial: "81", tz: "Asia/Tokyo", names: ["japan", "jp"] },
  { code: "TH", dial: "66", tz: "Asia/Bangkok", names: ["thailand", "th"] },
  { code: "ID", dial: "62", tz: "Asia/Jakarta", names: ["indonesia", "id"] },
  { code: "LK", dial: "94", tz: "Asia/Colombo", names: ["sri lanka", "lk"] },
  { code: "NP", dial: "977", tz: "Asia/Kathmandu", names: ["nepal", "np"] },
  { code: "BD", dial: "880", tz: "Asia/Dhaka", names: ["bangladesh", "bd"] },
  { code: "MV", dial: "960", tz: "Indian/Maldives", names: ["maldives", "mv"] },
  { code: "SA", dial: "966", tz: "Asia/Riyadh", names: ["saudi arabia", "ksa", "sa"] },
  { code: "QA", dial: "974", tz: "Asia/Qatar", names: ["qatar", "qa", "doha"] },
  { code: "KW", dial: "965", tz: "Asia/Kuwait", names: ["kuwait", "kw"] },
  { code: "OM", dial: "968", tz: "Asia/Muscat", names: ["oman", "om", "muscat"] },
  { code: "BH", dial: "973", tz: "Asia/Bahrain", names: ["bahrain", "bh"] },
  { code: "DE", dial: "49", tz: "Europe/Berlin", names: ["germany", "de", "deutschland"] },
  { code: "FR", dial: "33", tz: "Europe/Paris", names: ["france", "fr"] },
  { code: "IT", dial: "39", tz: "Europe/Rome", names: ["italy", "it", "italia"] },
  { code: "ES", dial: "34", tz: "Europe/Madrid", names: ["spain", "es", "españa", "espana"] },
  { code: "PT", dial: "351", tz: "Europe/Lisbon", names: ["portugal", "pt"] },
  { code: "NL", dial: "31", tz: "Europe/Amsterdam", names: ["netherlands", "nl", "holland", "the netherlands"] },
  { code: "BE", dial: "32", tz: "Europe/Brussels", names: ["belgium", "be"] },
  { code: "CH", dial: "41", tz: "Europe/Zurich", names: ["switzerland", "ch"] },
  { code: "AT", dial: "43", tz: "Europe/Vienna", names: ["austria", "at"] },
  { code: "IE", dial: "353", tz: "Europe/Dublin", names: ["ireland", "ie"] },
  { code: "SE", dial: "46", tz: "Europe/Stockholm", names: ["sweden", "se"] },
  { code: "NO", dial: "47", tz: "Europe/Oslo", names: ["norway", "no"] },
  { code: "DK", dial: "45", tz: "Europe/Copenhagen", names: ["denmark", "dk"] },
  { code: "FI", dial: "358", tz: "Europe/Helsinki", names: ["finland", "fi"] },
  { code: "PL", dial: "48", tz: "Europe/Warsaw", names: ["poland", "pl"] },
  { code: "GR", dial: "30", tz: "Europe/Athens", names: ["greece", "gr"] },
  { code: "ZA", dial: "27", tz: "Africa/Johannesburg", names: ["south africa", "za"] },
  { code: "KE", dial: "254", tz: "Africa/Nairobi", names: ["kenya", "ke"] },
  { code: "MU", dial: "230", tz: "Indian/Mauritius", names: ["mauritius", "mu"] },
  { code: "NG", dial: "234", tz: "Africa/Lagos", names: ["nigeria", "ng"] },
  { code: "BR", dial: "55", tz: "America/Sao_Paulo", names: ["brazil", "br", "brasil"] },
  { code: "MX", dial: "52", tz: "America/Mexico_City", names: ["mexico", "mx"] },
  { code: "TR", dial: "90", tz: "Europe/Istanbul", names: ["turkey", "türkiye", "turkiye", "tr"] },
  { code: "IL", dial: "972", tz: "Asia/Jerusalem", names: ["israel", "il"] },
];

// Common cities whose time zone differs from the country default.
const CITY_TZ: Record<string, string> = {
  "los angeles": "America/Los_Angeles", "san francisco": "America/Los_Angeles", "seattle": "America/Los_Angeles",
  "san diego": "America/Los_Angeles", "san jose": "America/Los_Angeles", "las vegas": "America/Los_Angeles",
  "portland": "America/Los_Angeles", "phoenix": "America/Phoenix", "denver": "America/Denver",
  "chicago": "America/Chicago", "houston": "America/Chicago", "dallas": "America/Chicago", "austin": "America/Chicago",
  "atlanta": "America/New_York", "miami": "America/New_York", "boston": "America/New_York", "new york": "America/New_York",
  "new jersey": "America/New_York", "edison": "America/New_York", "washington": "America/New_York",
  "vancouver": "America/Vancouver", "calgary": "America/Edmonton", "edmonton": "America/Edmonton",
  "toronto": "America/Toronto", "brampton": "America/Toronto", "mississauga": "America/Toronto", "montreal": "America/Toronto",
  "perth": "Australia/Perth", "melbourne": "Australia/Melbourne", "brisbane": "Australia/Brisbane",
  "adelaide": "Australia/Adelaide", "sydney": "Australia/Sydney",
};

function find(country: string | null | undefined): CountryInfo | null {
  if (!country) return null;
  const c = country.trim().toLowerCase();
  return COUNTRIES.find((x) => x.names.includes(c) || x.code.toLowerCase() === c) ?? null;
}

export function countryCode(country: string | null | undefined): string | null {
  return find(country)?.code ?? null;
}

export function regionFor(country: string | null | undefined): "india" | "international" {
  if (!country || !country.trim()) return "india";
  return find(country)?.code === "IN" ? "india" : "international";
}

export function guessTimezone(country: string | null | undefined, city?: string | null): string {
  const cityKey = (city ?? "").trim().toLowerCase();
  if (cityKey && CITY_TZ[cityKey]) return CITY_TZ[cityKey];
  return find(country)?.tz ?? (regionFor(country) === "india" ? "Asia/Kolkata" : "UTC");
}

/**
 * Normalise a phone number to E.164 using the lead's country.
 * Returns null when it cannot be a valid number.
 */
export function toE164(raw: string | null | undefined, country?: string | null): string | null {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;
  s = s.replace(/(ext|x|extn)\.?\s*\d+$/i, "");
  const hasPlus = s.startsWith("+");
  let digits = s.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) return validLength(digits.slice(2));
  if (hasPlus) return validLength(digits);

  const info = find(country) ?? find("india")!;
  if (info.code === "IN") {
    digits = digits.replace(/^0+/, "");
    if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
    if (digits.length === 10) return `+91${digits}`;
    return null;
  }
  if (digits.startsWith(info.dial) && digits.length > info.dial.length + 6) return validLength(digits);
  digits = digits.replace(/^0+/, "");
  return validLength(info.dial + digits);
}

function validLength(digits: string): string | null {
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

/** Best guess of mobile vs landline (reliable for India; unknown elsewhere). */
export function phoneType(e164: string | null): "mobile" | "landline" | "unknown" {
  if (!e164) return "unknown";
  if (e164.startsWith("+91")) {
    const n = e164.slice(3);
    return /^[6-9]\d{9}$/.test(n) ? "mobile" : "landline";
  }
  if (e164.startsWith("+971")) return /^5\d{8}$/.test(e164.slice(4)) ? "mobile" : "landline";
  if (e164.startsWith("+44")) return /^7\d{9}$/.test(e164.slice(3)) ? "mobile" : "landline";
  return "unknown";
}

export function flag(country: string | null | undefined): string {
  const code = countryCode(country);
  if (!code) return "";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
