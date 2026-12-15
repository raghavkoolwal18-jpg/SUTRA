// Imports for leads (duplicates skipped) and stores (duplicates merged).
import { db, must } from "./db.ts";
import { guessTimezone, phoneType, regionFor, toE164 } from "./geo.ts";
import type { Actor } from "./events.ts";
import { logEvent } from "./events.ts";

type Row = Record<string, unknown>;

function s(v: unknown, max = 2000): string | null {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t ? t.slice(0, max) : null;
}
function n(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(String(v).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(x) ? x : null;
}
function b(v: unknown): boolean | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v;
  const t = String(v).trim().toLowerCase();
  if (["true", "yes", "y", "1"].includes(t)) return true;
  if (["false", "no", "n", "0"].includes(t)) return false;
  return null;
}
function isoDate(v: unknown): string | null {
  const t = s(v);
  if (!t) return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
function arr(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  const t = s(v);
  return t ? t.split(/[,;|\n]/).map((x) => x.trim()).filter(Boolean) : [];
}
function emailOf(v: unknown): string | null {
  const t = s(v, 320)?.toLowerCase().replace(/^mailto:/, "") ?? null;
  return t && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null;
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[]): T | null {
  const t = s(v)?.toLowerCase().replace(/[\s-]+/g, "_");
  return t && (allowed as readonly string[]).includes(t) ? t as T : null;
}
function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export interface ImportResult {
  batch_id: string | null;
  created: number;
  merged: number;
  skipped: { index: number; reason: string; existing_id?: string }[];
  errors: { index: number; error: string }[];
  ids: string[];
}

const STAGES = ["new", "contacted", "replied", "interested", "line_sheet_sent", "trial_order", "ordered", "reordered", "not_interested", "paused"] as const;

export function normalizeLead(r: Row): Row | string {
  const store = s(r.store_name ?? r.store ?? r.name ?? r.business_name ?? r.title, 300);
  if (!store) return "store_name is required";
  const country = s(r.country, 80);
  const city = s(r.city, 120);
  // Region, time zone and phone type are only worked out from values this row actually has,
  // so merging a partial row never resets them on an existing store.
  const region = oneOf(r.region, ["india", "international"] as const) ?? (country ? regionFor(country) : null);
  const phone = toE164(s(r.phone_e164 ?? r.phone ?? r.whatsapp ?? r.mobile), country ?? (region !== "international" ? "India" : null));
  const fit = n(r.fit_score);
  return {
    store_name: store,
    contact_name: s(r.contact_name ?? r.contact ?? r.owner_name, 200),
    segment: s(r.segment, 80),
    region,
    country,
    city,
    timezone: s(r.timezone, 64) ?? guessTimezone(country, city),
    email: emailOf(r.email),
    phone_e164: phone,
    whatsapp_ok: b(r.whatsapp_ok) ?? true,
    published_whatsapp: b(r.published_whatsapp) ?? false,
    instagram_handle: s(r.instagram_handle ?? r.instagram, 200),
    website: s(r.website ?? r.site ?? r.url, 500),
    google_maps_url: s(r.google_maps_url ?? r.maps_url, 1000),
    rating: n(r.rating),
    reviews_count: n(r.reviews_count ?? r.reviews) === null ? null : Math.round(n(r.reviews_count ?? r.reviews)!),
    source: s(r.source, 80),
    fit_score: fit === null ? null : Math.max(0, Math.min(5, Math.round(fit))),
    fit_reason: s(r.fit_reason, 1000),
    custom_line: s(r.custom_line, 500),
    stage: oneOf(r.stage, STAGES) ?? "new",
    notes: s(r.notes, 4000),
    tags: arr(r.tags),
  };
}

export async function importLeads(rows: Row[], actor: Actor, source: string | null = null): Promise<ImportResult> {
  const result: ImportResult = { batch_id: null, created: 0, merged: 0, skipped: [], errors: [], ids: [] };
  const clean: { index: number; row: Row }[] = [];
  rows.forEach((r, index) => {
    const out = normalizeLead(r);
    if (typeof out === "string") result.errors.push({ index, error: out });
    else clean.push({ index, row: { ...out, source: out.source ?? source } });
  });

  // Duplicates inside the batch: keep the first.
  const keys = await must<{ idx: number; dom: string | null; handle: string | null }[]>(
    db().rpc("normalize_keys", { p: clean.map((c) => c.row) }),
  );
  const seen = new Map<string, number>();
  const unique: { index: number; row: Row }[] = [];
  clean.forEach((c, i) => {
    const k = keys[i];
    const ks = [
      c.row.email ? `e:${c.row.email}` : null,
      c.row.phone_e164 ? `p:${c.row.phone_e164}` : null,
      k?.handle ? `h:${k.handle}` : null,
      k?.dom ? `d:${k.dom}` : null,
    ].filter(Boolean) as string[];
    const dup = ks.find((x) => seen.has(x));
    if (dup) {
      result.skipped.push({ index: c.index, reason: `duplicate of row ${seen.get(dup)} in this import` });
      return;
    }
    ks.forEach((x) => seen.set(x, c.index));
    unique.push(c);
  });

  // Duplicates already in the database: skip.
  const fresh: { index: number; row: Row }[] = [];
  for (const part of chunks(unique, 200)) {
    const matches = await must<{ idx: number; lead_id: string; matched_on: string }[]>(
      db().rpc("find_lead_matches", { p: part.map((c) => c.row) }),
    );
    const byIdx = new Map<number, { lead_id: string; matched_on: string }>();
    for (const m of matches) if (!byIdx.has(m.idx)) byIdx.set(m.idx, m);
    part.forEach((c, i) => {
      const m = byIdx.get(i);
      if (m) result.skipped.push({ index: c.index, reason: `already a lead (same ${m.matched_on})`, existing_id: m.lead_id });
      else fresh.push(c);
    });
  }

  for (const part of chunks(fresh, 100)) {
    const { data, error } = await db().from("leads").insert(part.map((c) => c.row), { defaultToNull: false }).select("id");
    if (!error && data) {
      result.created += data.length;
      result.ids.push(...data.map((d: { id: string }) => d.id));
      continue;
    }
    // A chunk failed (e.g. a race with another import): retry one by one to isolate it.
    for (const c of part) {
      const one = await db().from("leads").insert(c.row, { defaultToNull: false }).select("id").single();
      if (one.error) {
        if (one.error.code === "23505") result.skipped.push({ index: c.index, reason: "duplicate (created meanwhile)" });
        else result.errors.push({ index: c.index, error: one.error.message });
      } else {
        result.created += 1;
        result.ids.push(one.data.id);
      }
    }
  }

  const batch = await db().from("import_batches").insert({
    kind: "leads",
    source,
    actor,
    created_count: result.created,
    skipped_count: result.skipped.length,
    error_count: result.errors.length,
    details: { skipped: result.skipped.slice(0, 200), errors: result.errors.slice(0, 200) },
  }).select("id").single();
  result.batch_id = batch.data?.id ?? null;
  await logEvent("leads_imported", actor, {
    batch_id: result.batch_id, source, created: result.created, skipped: result.skipped.length, errors: result.errors.length,
  });
  return result;
}

// ---------------------------------------------------------------------------
// Stores (research list)
// ---------------------------------------------------------------------------

const STORE_TYPES = ["jewellery_store", "silver_jewellery_store", "indian_ethnic_jeweller", "fine_demi_fine", "online_jeweller"] as const;
const SOURCES = ["google_maps", "instagram", "website", "directory", "stockist_page", "marketplace", "other"] as const;
const WA = ["not_found", "likely", "listed", "confirmed", "not_on_whatsapp"] as const;
const IG = ["not_found", "found", "verified_active", "inactive", "dms_closed"] as const;
const SILVER = ["yes", "likely", "unknown", "no"] as const;
const CHECK_KEYS = ["website_store", "listing_address", "instagram_active", "jewellery_retailer", "contact_official", "not_manufacturer"] as const;

/** Fields the agent or a CSV may set. Scores, statuses, ready flags and overrides are computed or owner-only. */
export function normalizeStore(r: Row, gatheredBy: "agent" | "owner"): Row | string {
  const name = s(r.name ?? r.store_name ?? r.business_name, 300);
  if (!name) return "name is required";
  const country = s(r.country, 80);
  const city = s(r.city, 120);
  // Region, time zone and phone type are only worked out from values this row actually has,
  // so merging a partial row never resets them on an existing store.
  const region = oneOf(r.region, ["india", "international"] as const) ?? (country ? regionFor(country) : null);
  const phone = toE164(s(r.phone_e164 ?? r.phone ?? r.whatsapp ?? r.mobile), country ?? (region !== "international" ? "India" : null));
  const out: Row = {
    name,
    segment: s(r.segment, 80),
    region,
    country,
    state: s(r.state, 120),
    city,
    address: s(r.address, 1000),
    timezone: s(r.timezone, 64) ?? (country ? guessTimezone(country, city) : null),
    website: s(r.website, 500),
    google_maps_url: s(r.google_maps_url ?? r.maps_url, 1000),
    instagram_handle: s(r.instagram_handle ?? r.instagram, 200),
    instagram_followers: n(r.instagram_followers) === null ? null : Math.round(n(r.instagram_followers)!),
    instagram_last_post_date: isoDate(r.instagram_last_post_date),
    contact_name: s(r.contact_name, 200),
    email: emailOf(r.email),
    email_source_url: s(r.email_source_url, 1000),
    phone_e164: phone,
    phone_type: phone ? (oneOf(r.phone_type, ["mobile", "landline", "unknown"] as const) ?? phoneType(phone)) : null,
    whatsapp_status: oneOf(r.whatsapp_status, WA),
    whatsapp_source_url: s(r.whatsapp_source_url, 1000),
    instagram_status: oneOf(r.instagram_status, IG),
    store_type: oneOf(r.store_type, STORE_TYPES),
    sells_silver: oneOf(r.sells_silver, SILVER),
    silver_evidence_url: s(r.silver_evidence_url, 1000),
    fit_notes: s(r.fit_notes, 2000),
    fit_score: n(r.fit_score) === null ? null : Math.max(0, Math.min(100, Math.round(n(r.fit_score)!))),
    reject_reason: s(r.reject_reason, 500),
    source: oneOf(r.source, SOURCES),
    evidence_urls: arr(r.evidence_urls).slice(0, 20),
    notes: s(r.notes, 4000),
    gathered_by: gatheredBy,
  };
  // The six legit checks: an object (connector), or one column each in a CSV (website_store, … or check_website_store, …).
  const given = r.legit_checks && typeof r.legit_checks === "object" ? r.legit_checks as Row : null;
  const checks: Record<string, boolean> = {};
  for (const k of CHECK_KEYS) {
    const v = b(given ? given[k] : r[k] ?? r[`check_${k}`]);
    if (v !== null) checks[k] = v;
  }
  // Instagram is no longer part of outreach, and a store with no Instagram must still be able to finish.
  // With no handle and no verdict given, the Instagram check is simply false rather than unanswered,
  // which lets the store complete on its website, listing, trade and contact evidence alone.
  const handle = out.instagram_handle ?? r.instagram_handle ?? r.instagram;
  if (checks.instagram_active === undefined && !handle && !r.instagram_last_post_date) checks.instagram_active = false;
  if (given || Object.keys(checks).length) out.legit_checks = checks;
  if (r.batch_date) out.batch_date = isoDate(r.batch_date);
  // Drop empty values so a merge never blanks an existing field.
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) delete out[k];
  }
  return out;
}

const WA_RANK: Record<string, number> = { not_found: 0, likely: 1, listed: 2, confirmed: 3, not_on_whatsapp: 3 };

/** Merge an incoming research row into an existing store (incoming wins, statuses never go backwards). */
export function mergeStore(existing: Row, incoming: Row): Row {
  const patch: Row = {};
  for (const [k, v] of Object.entries(incoming)) {
    if (k === "gathered_by" || k === "batch_date") continue;
    if (k === "evidence_urls") {
      const set = new Set([...(existing.evidence_urls as string[] ?? []), ...(v as string[])]);
      if (set.size !== (existing.evidence_urls as string[] ?? []).length) patch.evidence_urls = [...set].slice(0, 40);
      continue;
    }
    if (k === "legit_checks") {
      const merged = { ...(existing.legit_checks as Row ?? {}), ...(v as Row) };
      if (JSON.stringify(merged) !== JSON.stringify(existing.legit_checks ?? {})) patch.legit_checks = merged;
      continue;
    }
    if (k === "whatsapp_status") {
      const phoneChanged = incoming.phone_e164 && incoming.phone_e164 !== existing.phone_e164;
      if (!phoneChanged && (WA_RANK[String(v)] ?? 0) < (WA_RANK[String(existing.whatsapp_status)] ?? 0)) continue;
    }
    if (k === "notes" && existing.notes && String(existing.notes).includes(String(v))) continue;
    if (k === "notes" && existing.notes) {
      patch.notes = `${existing.notes}\n${v}`.slice(0, 8000);
      continue;
    }
    if (JSON.stringify(existing[k] ?? null) !== JSON.stringify(v)) patch[k] = v;
  }
  return patch;
}

export interface StoreImportResult {
  batch_id: string | null;
  created: number;
  merged: number;
  unchanged: number;
  errors: { index: number; error: string }[];
  stores: { index: number; id: string; action: "created" | "merged" | "unchanged"; matched_on?: string }[];
}

export async function importStores(rows: Row[], actor: Actor, gatheredBy: "agent" | "owner", source: string | null = null): Promise<StoreImportResult> {
  const result: StoreImportResult = { batch_id: null, created: 0, merged: 0, unchanged: 0, errors: [], stores: [] };
  const clean: { index: number; row: Row }[] = [];
  rows.forEach((r, index) => {
    const out = normalizeStore(r, gatheredBy);
    if (typeof out === "string") result.errors.push({ index, error: out });
    else clean.push({ index, row: out });
  });

  // Merge duplicates inside the batch first (same website, phone, handle or name+city).
  const keys = clean.length
    ? await must<{ idx: number; dom: string | null; handle: string | null }[]>(db().rpc("normalize_keys", { p: clean.map((c) => c.row) }))
    : [];
  const groups: { index: number; row: Row; also: number[] }[] = [];
  const keyToGroup = new Map<string, number>();
  clean.forEach((c, i) => {
    const k = keys[i];
    const ks = [
      k?.dom ? `d:${k.dom}` : null,
      c.row.phone_e164 ? `p:${c.row.phone_e164}` : null,
      k?.handle ? `h:${k.handle}` : null,
      `n:${String(c.row.name).toLowerCase()}|${String(c.row.city ?? "").toLowerCase()}`,
    ].filter(Boolean) as string[];
    const g = ks.map((x) => keyToGroup.get(x)).find((x) => x !== undefined);
    if (g !== undefined) {
      const target = groups[g];
      target.row = { ...target.row, ...mergeStore(target.row, c.row) };
      target.also.push(c.index);
      ks.forEach((x) => keyToGroup.set(x, g));
    } else {
      groups.push({ index: c.index, row: c.row, also: [] });
      ks.forEach((x) => keyToGroup.set(x, groups.length - 1));
    }
  });

  for (const part of chunks(groups, 200)) {
    const matches = await must<{ idx: number; store_id: string; matched_on: string }[]>(
      db().rpc("find_store_matches", { p: part.map((g) => g.row) }),
    );
    const byIdx = new Map<number, { ids: Set<string>; on: string }>();
    for (const m of matches) {
      const cur = byIdx.get(m.idx) ?? { ids: new Set<string>(), on: m.matched_on };
      cur.ids.add(m.store_id);
      byIdx.set(m.idx, cur);
    }
    const existingIds = [...new Set(matches.map((m) => m.store_id))];
    const existing = new Map<string, Row>();
    for (const ids of chunks(existingIds, 100)) {
      const found = await must<Row[]>(db().from("stores").select("*").in("id", ids));
      for (const row of found) existing.set(String(row.id), row);
    }

    const inserts: { g: typeof groups[number]; row: Row }[] = [];
    for (let i = 0; i < part.length; i++) {
      const g = part[i];
      const m = byIdx.get(i);
      if (!m) {
        // New store: fill what a partial row may have left out.
        const row = { ...g.row };
        row.region ??= "india";
        row.timezone ??= guessTimezone(row.country as string | null ?? null, row.city as string | null ?? null);
        inserts.push({ g, row });
        continue;
      }
      if (m.ids.size > 1) {
        result.errors.push({ index: g.index, error: `matches ${m.ids.size} different stores (${[...m.ids].join(", ")}); fix them by hand` });
        continue;
      }
      const id = [...m.ids][0];
      const patch = mergeStore(existing.get(id) ?? {}, g.row);
      if (Object.keys(patch).length === 0) {
        result.unchanged += 1;
        result.stores.push({ index: g.index, id, action: "unchanged", matched_on: m.on });
        continue;
      }
      const { error } = await db().from("stores").update(patch).eq("id", id);
      if (error) result.errors.push({ index: g.index, error: error.message });
      else {
        result.merged += 1;
        result.stores.push({ index: g.index, id, action: "merged", matched_on: m.on });
      }
    }

    for (const ins of chunks(inserts, 100)) {
      const { data, error } = await db().from("stores").insert(ins.map((x) => x.row), { defaultToNull: false }).select("id");
      if (!error && data) {
        data.forEach((d: { id: string }, i: number) => result.stores.push({ index: ins[i].g.index, id: d.id, action: "created" }));
        result.created += data.length;
        continue;
      }
      for (const x of ins) {
        const one = await db().from("stores").insert(x.row, { defaultToNull: false }).select("id").single();
        if (one.error) result.errors.push({ index: x.g.index, error: one.error.message });
        else {
          result.created += 1;
          result.stores.push({ index: x.g.index, id: one.data.id, action: "created" });
        }
      }
    }
  }

  const batch = await db().from("import_batches").insert({
    kind: "stores",
    source,
    actor,
    created_count: result.created,
    merged_count: result.merged,
    skipped_count: result.unchanged,
    error_count: result.errors.length,
    details: { errors: result.errors.slice(0, 200) },
  }).select("id").single();
  result.batch_id = batch.data?.id ?? null;
  await logEvent("stores_imported", actor, {
    batch_id: result.batch_id, created: result.created, merged: result.merged, unchanged: result.unchanged, errors: result.errors.length,
  });
  return result;
}
