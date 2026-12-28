// Local test only: drives the whole system through its real HTTP surfaces
// (owner app API, Claude/Duet MCP connector, agent REST API, webhooks, cron jobs).
// Needs dev/start-local.sh running. Run: deno run -A dev/e2e.ts
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const keys = JSON.parse(await Deno.readTextFile(new URL("./.local-keys.json", import.meta.url)));
const BASE = keys.url as string;
const FN = `${BASE}/functions/v1`;
let failures = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : "");
  }
}
function section(t: string) {
  console.log(`\n== ${t}`);
}

const sb = createClient(BASE, keys.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: login, error: loginErr } = await sb.auth.signInWithPassword({ email: keys.owner.email, password: keys.owner.password });
if (loginErr || !login.session) throw new Error(`login failed: ${loginErr?.message}`);
const ownerToken = login.session.access_token;

async function app(action: string, params: Record<string, unknown> = {}, token = ownerToken) {
  const res = await fetch(`${FN}/app-api`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Origin: "http://localhost:5173" },
    body: JSON.stringify({ action, ...params }),
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}
let agentKey = "";
let rpcId = 0;
async function mcp(method: string, params: Record<string, unknown> = {}, key = agentKey) {
  const res = await fetch(`${FN}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const body = res.status === 202 ? null : await res.json().catch(() => null);
  return { status: res.status, body };
}
async function tool(name: string, args: Record<string, unknown> = {}) {
  const r = await mcp("tools/call", { name, arguments: args });
  const result = r.body?.result;
  const text = result?.content?.[0]?.text ?? "";
  let data: unknown = text;
  try { data = JSON.parse(text); } catch { /* error text */ }
  return { isError: !!result?.isError, data: data as any, text };
}

// ---------------------------------------------------------------------------
section("Owner setup");
const st = await app("status");
check("status works for the owner", st.status === 200 && Array.isArray(st.body?.checklist), st);
check("VAPID key generated", typeof st.body?.vapid_public_key === "string" && st.body.vapid_public_key.length > 80);
check("connector URL is the mcp function", String(st.body?.connector?.mcp_url).endsWith("/functions/v1/mcp"), st.body?.connector);
const keyRes = await app("regenerate_agent_key");
agentKey = keyRes.body?.key ?? "";
check("agent key created (shown once)", agentKey.startsWith("sutra_") && keyRes.body?.header_value === `Bearer ${agentKey}`, keyRes);
const st2 = await app("status");
check("status now shows the agent key exists (value never returned)", st2.body?.connector?.has_key === true && !JSON.stringify(st2.body).includes(agentKey));

// business hours wide open so the test does not depend on the clock
await sb.from("settings").upsert({ key: "business_hours", value: { start: "00:00", end: "23:59", india_days: [0, 1, 2, 3, 4, 5, 6], intl_days: [0, 1, 2, 3, 4, 5, 6] } });
await sb.from("settings").upsert({ key: "wa_hours", value: { start: "00:00", end: "23:59" } });

// ---------------------------------------------------------------------------
section("Security");
const noKey = await mcp("tools/list", {}, "");
check("MCP without a key → 401", noKey.status === 401, noKey);
const badKey = await mcp("tools/list", {}, "sutra_wrong");
check("MCP with a wrong key → 401", badKey.status === 401, badKey);
const agentOnApp = await app("status", {}, agentKey);
check("agent key cannot use the owner API", agentOnApp.status === 401 || agentOnApp.status === 403, agentOnApp);
const now = Math.floor(Date.now() / 1000);
const enc = new TextEncoder();
const hkey = await crypto.subtle.importKey("raw", enc.encode(keys.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const h = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
const pl = b64u(enc.encode(JSON.stringify({ sub: crypto.randomUUID(), role: "authenticated", aud: "authenticated", email: "intruder@x.test", iat: now, exp: now + 600 })));
const intruder = `${h}.${pl}.${b64u(new Uint8Array(await crypto.subtle.sign("HMAC", hkey, enc.encode(`${h}.${pl}`))))}`;
const intr = await app("status", {}, intruder);
check("another signed-in user is refused (403)", intr.status === 403, intr);
const anon = createClient(BASE, keys.anonKey, { auth: { persistSession: false } });
const anonRead = await anon.from("leads").select("id").limit(1);
check("anonymous visitors read nothing", (anonRead.data ?? []).length === 0);
const anonSecrets = await anon.from("app_secrets").select("*");
check("secrets table is not readable without the service role", !!anonSecrets.error || (anonSecrets.data ?? []).length === 0);
const ownerSecrets = await sb.from("app_secrets").select("*");
check("secrets table is not readable even by the owner's session", !!ownerSecrets.error || (ownerSecrets.data ?? []).length === 0, ownerSecrets.data);

// ---------------------------------------------------------------------------
section("Claude Duet connector (MCP)");
const init = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
check("initialize negotiates the protocol", init.body?.result?.protocolVersion === "2025-06-18" && !!init.body?.result?.instructions, init.body);
const notif = await mcp("notifications/initialized");
check("notifications get 202", notif.status === 202, notif);
const list = await mcp("tools/list");
const tools = (list.body?.result?.tools ?? []) as { name: string; annotations?: Record<string, unknown> }[];
check(`tools/list returns the tools (${tools.length})`, tools.length >= 25, list.body);
check("send tool is marked destructive", tools.find((t) => t.name === "send_approved_draft")?.annotations?.destructiveHint === true);
const sum = await tool("get_summary");
check("get_summary works", !sum.isError && "kill_switch" in sum.data, sum.text);

// Stores: research → dedupe → save → push
const stores = [
  { name: "Silver Lining Jewels", city: "Mumbai", country: "India", website: "https://silverlining.example.in", instagram_handle: "@silverlining.jewels",
    email: "hello@silverlining.example.in", email_source_url: "https://silverlining.example.in/contact", phone_e164: "+919812345601", whatsapp_status: "listed",
    instagram_status: "verified_active", store_type: "silver_jewellery_store", sells_silver: "yes", fit_score: 85, source: "website",
    evidence_urls: ["https://silverlining.example.in"], legit_checks: { website_store: true, listing_address: true, instagram_active: true, jewellery_retailer: true, contact_official: true, not_manufacturer: true } },
  { name: "Kundan Kraft Boutique", city: "Pune", country: "India", website: "https://kundankraft.example.in", instagram_handle: "kundankraft",
    email: "orders@kundankraft.example.in", email_source_url: "https://kundankraft.example.in", phone_e164: "+919812345602", whatsapp_status: "likely",
    instagram_status: "found", store_type: "indian_ethnic_jeweller", sells_silver: "likely", fit_score: 70, source: "google_maps",
    legit_checks: { website_store: true, listing_address: false, instagram_active: false, jewellery_retailer: true, contact_official: false, not_manufacturer: true } },
  { name: "Maybe Store", city: "Delhi", country: "India", instagram_handle: "maybe.store", instagram_status: "found", sells_silver: "unknown", fit_score: 40,
    legit_checks: { website_store: false, listing_address: false, instagram_active: true, jewellery_retailer: true } },
];
const dup1 = await tool("check_store_duplicates", { stores });
check("duplicate check before saving: none", !dup1.isError && dup1.data.every((d: any) => !d.duplicate), dup1.text);
const saved = await tool("save_stores", { stores });
check("save_stores created 3", !saved.isError && saved.data.created === 3, saved.text);
const dup2 = await tool("check_store_duplicates", { stores: [{ name: "Silver Lining (Mumbai branch)", website: "http://www.silverlining.example.in/about" }] });
check("same website is recognised as a duplicate", !dup2.isError && dup2.data[0].duplicate === true, dup2.text);
const merged = await tool("save_stores", { stores: [{ name: "Silver Lining Jewels", city: "Mumbai", notes: "Owner: Priya", contact_name: "Priya Shah" }] });
check("saving it again merges instead of duplicating", !merged.isError && merged.data.merged === 1 && merged.data.created === 0, merged.text);
const intl = await tool("save_stores", { stores: [{ name: "Desert Rose Jewels", city: "Dubai", country: "UAE", phone_e164: "+971501234567" }] });
const intlMerge = await tool("save_stores", { stores: [{ name: "Desert Rose Jewels", city: "Dubai", notes: "met at fair" }] });
const intlRow = await tool("list_stores", { q: "Desert Rose" });
check("merging a partial row keeps region, time zone and phone type", !intl.isError && !intlMerge.isError && intlRow.data[0]?.region === "international" && intlRow.data[0]?.timezone === "Asia/Dubai" && intlRow.data[0]?.phone_type === "mobile", intlRow.data[0]);
const silverRow = (await tool("list_stores", { q: "Silver Lining" })).data[0];
check("merge kept the Indian mobile number as mobile", silverRow?.phone_type === "mobile", silverRow);
const verify = await app("run_job", { job: "verify-emails" });
check("email verification job runs (mock MillionVerifier)", verify.status === 200 && verify.body.checked >= 2, verify.body);
const legitList = await tool("list_stores", { legit: "legit" });
const suspicious = await tool("list_stores", { legit: "suspicious" });
check("legit store scored legit", !legitList.isError && legitList.data.some((s: any) => s.name === "Silver Lining Jewels"), legitList.text);
const silver = legitList.data.find((s: any) => s.name === "Silver Lining Jewels");
check("verified email makes it email-ready and completed", silver?.ready_email === true && silver?.research_status === "completed", silver);
const susp = suspicious.data?.find?.((s: any) => s.name === "Kundan Kraft Boutique") ?? null;
check("partly verified store is suspicious", !!susp || suspicious.data?.length >= 1, suspicious.text);
// A store with no Instagram must still be able to finish, now that Instagram is out of the plan.
const noIg = await tool("save_stores", { stores: [{
  name: "Heritage Silver Emporium", city: "Lucknow", country: "India", website: "https://heritagesilver.example.in",
  email: "contact@heritagesilver.example.in", email_source_url: "https://heritagesilver.example.in/contact",
  phone_e164: "+919820011224", phone_type: "mobile", whatsapp_status: "listed", sells_silver: "yes",
  store_type: "silver_jewellery_store", evidence_urls: ["https://heritagesilver.example.in"],
  legit_checks: { website_store: true, listing_address: true, jewellery_retailer: true, contact_official: true, not_manufacturer: true },
}] });
const noIgStore = await sb.from("stores").select("legit_status, legit_score, research_status").eq("name", "Heritage Silver Emporium").single();
check("a store with no Instagram still completes", !noIg.isError && noIgStore.data?.legit_status === "legit" && noIgStore.data?.legit_score === 80, { save: noIg.text, store: noIgStore.data });

const rs = await tool("research_summary");
check("research_summary works", !rs.isError && typeof rs.data === "object", rs.text);
// The owner's CSV import: the six checks as plain yes/no columns, WhatsApp listed on a mobile number.
const csvImport = await app("import_stores", { source: "other", rows: [{
  name: "Rangoli Silver House", city: "Pune", country: "India", website: "https://rangoli.example.in", phone: "98220 11223",
  whatsapp_status: "listed", whatsapp_source_url: "https://rangoli.example.in/contact", sells_silver: "yes", store_type: "silver_jewellery_store",
  website_store: "yes", listing_address: "yes", instagram_active: "no", jewellery_retailer: "yes", contact_official: "yes", not_manufacturer: "yes",
}] });
const csvStore = await sb.from("stores").select("legit_status, legit_score, research_status, ready_whatsapp").eq("name", "Rangoli Silver House").single();
check("CSV checks as columns: verified store is legit and WhatsApp-ready", csvImport.status === 200 && csvStore.data?.legit_status === "legit" && csvStore.data?.legit_score === 80 && csvStore.data?.ready_whatsapp === true && csvStore.data?.research_status === "completed", { imp: csvImport.body, store: csvStore.data });
if (susp) {
  const pushSusp = await tool("push_stores_to_outreach", { store_ids: [susp.id] });
  check("suspicious store is NOT pushed by the agent", pushSusp.isError || (pushSusp.data?.pushed ?? 0) === 0, pushSusp.text);
  const approve = await tool("update_store", { store_id: susp.id, fields: { legit_override: "approved" } as never });
  check("agent cannot approve a suspicious store", approve.isError, approve.text);
}
const push = await tool("push_stores_to_outreach", { store_ids: [silver.id] });
check("legit completed store pushed to leads", !push.isError && (push.data?.pushed ?? push.data?.created ?? 0) >= 1, push.text);

// Leads straight from Duet
const imp = await tool("import_leads", {
  leads: [
    { store_name: "Rupa Silver House", contact_name: "Rupa Mehta", city: "Ahmedabad", country: "India", email: "rupa@rupasilver.example.in", instagram_handle: "rupasilverhouse", segment: "silver_boutique", fit_score: 4 },
    { store_name: "Bounce Test Store", city: "Jaipur", country: "India", email: "bounce@bad.example.in", segment: "silver_boutique" },
    { store_name: "Rupa Silver House duplicate", email: "RUPA@rupasilver.example.in" },
  ],
});
check("import_leads: 2 new, duplicate skipped", !imp.isError && imp.data.created === 2 && imp.data.skipped.length >= 1, imp.text);
await app("verify_now");
const leadsAfter = await tool("search_leads", { q: "Rupa" });
check("search_leads finds the lead and email verified", !leadsAfter.isError && leadsAfter.data[0]?.email_status === "ok", leadsAfter.text);

// Campaign drafted by Duet, launched by the owner only
const camp = await tool("create_campaign_draft", { name: "Test: India silver boutiques", segment_filter: { regions: ["india"], require_email: true } });
check("campaign created as draft by the agent", !camp.isError && camp.data.campaign?.status === "draft", camp.text);
const seeded = await sb.from("campaigns").select("id, status").eq("name", "SUTRA - Email + WhatsApp").single();
const seededPrev = await app("preview_campaign", { campaign_id: seeded.data?.id });
const seededSteps = await sb.from("sequence_steps").select("step_no, channel").eq("campaign_id", seeded.data!.id).order("step_no");
check("the ready Email + WhatsApp campaign is a draft with clean steps", seeded.data?.status === "draft" && seededPrev.status === 200 && (seededPrev.body?.lint ?? []).length === 6 && (seededPrev.body?.lint ?? []).every((l: any) => !l.issues.length), seededPrev.body?.lint ?? seededPrev);
check("the sequence opens on WhatsApp and email together, and has no Instagram", (seededSteps.data ?? []).map((x: any) => x.channel).join(",") === "whatsapp,email,email,whatsapp,email,email", seededSteps.data);
const campaignId = camp.data.campaign?.id;

// ---------------------------------------------------------------------------
section("Owner: mailbox, preview, launch");
const dom = await sb.from("domains").insert({ domain: "https://www.trysutra.example/" }).select().single();
check("secondary domain added and normalised", dom.data?.domain === "trysutra.example", dom.error ?? dom.data);
await sb.from("domains").update({ spf_ok: true, dkim_ok: true, dmarc_ok: true }).eq("id", dom.data!.id);
const primary = await sb.from("domains").insert({ domain: "sutra.example", is_primary: true }).select().single();
const badSender = await sb.from("senders").insert({ email: "raghav@sutra.example", provider: "mock", cold_enabled: true }).select().single();
check("cold sending from the primary domain is blocked", !!badSender.error && /primary/i.test(badSender.error.message), badSender);
const sender = await sb.from("senders").insert({ email: "raghav@trysutra.example", provider: "mock", display_name: "Raghav Koolwal", signature: "Raghav\nSUTRA, Jaipur", cold_enabled: true, warmup_status: "ready" }).select().single();
check("mailbox on the secondary domain added, linked to its domain", sender.data?.domain_id === dom.data!.id, sender.error ?? sender.data);
// Enrol a lead in the seeded WhatsApp/Instagram campaign so the re-queue migration path is exercised.
const seededId = (await sb.from("campaigns").select("id").eq("name", "SUTRA - Email + WhatsApp").single()).data?.id;
check("the seeded campaign exists for the re-queue path", !!seededId, seededId);
const camps = await tool("list_campaigns");
check("list_campaigns gives Duet the ids it needs to enrol stores", !camps.isError && camps.data.some((c: any) => c.name === "SUTRA - Email + WhatsApp" && c.id), camps.text);
const prev = await app("preview_campaign", { campaign_id: campaignId });
check("preview renders merged emails with footer", prev.status === 200 && prev.body.previews.length >= 1 && /Johari Bazar/.test(prev.body.previews[0].steps[0].body), prev.body);
check("preview has no unknown merge fields left", !JSON.stringify(prev.body.previews).match(/\{(first_name|store|city)\}/));
const agentLaunch = await fetch(`${FN}/agent/campaigns/${campaignId}/launch`, { method: "POST", headers: { Authorization: `Bearer ${agentKey}` } });
check("the agent has no launch route", agentLaunch.status === 404 || agentLaunch.status === 400 || agentLaunch.status === 405, agentLaunch.status);
await agentLaunch.body?.cancel();
const launch = await app("launch_campaign", { campaign_id: campaignId });
check("owner launches the campaign", launch.status === 200 && launch.body.enrolled_now >= 2, launch.body);

// ---------------------------------------------------------------------------
section("Sending (scheduler → dispatcher, mocked mailbox)");
const sched = await app("run_job", { job: "schedule" });
check("scheduler queued step 1", sched.status === 200 && sched.body.queued >= 2, sched.body);
const tick1 = await app("run_job", { job: "tick" });
check("dispatcher sent one email (gap between sends)", tick1.status === 200 && tick1.body.email.sent === 1, tick1.body);
const tick2 = await app("run_job", { job: "tick" });
check("second tick waits for the mailbox's 7–16 minute gap", tick2.body.email.sent === 0, tick2.body);
const sent = await sb.from("messages").select("*").eq("direction", "out").eq("status", "sent");
check("sent email has footer + signature, plain text", /Johari Bazar/.test(sent.data?.[0]?.body ?? "") && /Raghav/.test(sent.data?.[0]?.body ?? ""), sent.data?.[0]);
const bounced = await sb.from("messages").select("id").eq("to_address", "bounce@bad.example.in").eq("status", "sent");
check("invalid email was never sent", (bounced.data ?? []).length === 0);

// ---------------------------------------------------------------------------
section("Reply comes in → Duet drafts → owner approves → Duet sends");
// The line sheet lives in Google Drive; its link is a setting (a test one here, never fetched in test mode).
const badLink = await tool("set_line_sheet_link", { link: "https://example.com/sheet.pdf" });
const goodLink = await tool("set_line_sheet_link", { link: "https://drive.google.com/file/d/TESTFILEid1234567890/view?usp=drivesdk" });
const savedLink = await sb.from("settings").select("value").eq("key", "wholesale_link").single();
check("Duet can save the line-sheet link (Drive file links only)", badLink.isError && !goodLink.isError && String(savedLink.data?.value).includes("TESTFILEid1234567890"), { bad: badLink.text, good: goodLink.text });
const first = sent.data![0];
const { data: settingsRow } = await sb.from("settings").select("value").eq("key", "mock_inbox").maybeSingle();
await sb.from("settings").upsert({ key: "mock_inbox", value: [...((settingsRow?.value as unknown[]) ?? []), {
  externalId: "in-1", threadKey: first.thread_key, rfcMessageId: "<reply-1@mail.test>", inReplyTo: first.rfc_message_id,
  fromEmail: first.to_address, fromName: "Shop owner", subject: `Re: ${first.subject}`,
  text: "Hi, this looks lovely. Can you send your wholesale price list and MOQ?", receivedAt: new Date().toISOString(), to: "raghav@trysutra.example",
}] });
const poll = await app("run_job", { job: "poll-inbox" });
check("inbox poll picked up the reply", poll.status === 200 && poll.body.received === 1, poll.body);
const autoDraft = await sb.from("drafts").select("id, created_by, attach_line_sheet, body, status").eq("lead_id", first.lead_id).eq("status", "waiting").maybeSingle();
check("a reply gets the standard answer drafted at once, with the line sheet going along",
  autoDraft.data?.created_by === "auto" && autoDraft.data?.attach_line_sheet === true && /line sheet/i.test(autoDraft.data?.body ?? ""), autoDraft.data);
check("the email answer carries no link: the PDF is attached", !/https?:|www\.|drive\.google/i.test(autoDraft.data?.body ?? "") && /attached/.test(autoDraft.data?.body ?? ""), autoDraft.data);
const linkDraft = await tool("create_reply_draft", { lead_id: first.lead_id, channel: "email", body: "Here it is: https://drive.google.com/file/d/abc/view" });
const keptDraft = await sb.from("drafts").select("status").eq("id", autoDraft.data!.id).single();
check("a draft with a link is refused, and the waiting one stays", linkDraft.isError && /never sent to stores/.test(linkDraft.text) && keptDraft.data?.status === "waiting", { linkDraft: linkDraft.text, kept: keptDraft.data });
const alert = await sb.from("events").select("payload").eq("type", "notification").order("created_at", { ascending: false }).limit(5);
check("the owner gets a phone alert: 'Reply from <store>'", (alert.data ?? []).some((e: any) => /Reply from/.test(e.payload?.title ?? "")), alert.data);
const convs = await tool("list_conversations", { needs_action: true });
check("Duet sees the reply as needing action", !convs.isError && convs.data.length >= 1, convs.text);
const thread = convs.data[0];
const threadId = thread.thread_id ?? thread.id;
const msgId = (thread.messages ?? []).find((m: any) => m.direction === "in")?.id;
const cls = await tool("classify_reply", { message_id: msgId, classification: "question" });
check("Duet classifies the reply", !cls.isError, cls.text);
const full = await tool("get_conversation", { thread_id: threadId });
check("get_conversation returns history and lead", !full.isError && !!full.data.lead && (full.data.timeline ?? []).length >= 2, full.text);
const draft = await tool("create_reply_draft", { thread_id: threadId, body: "Thank you! I'll send the line sheet with prices and MOQ today. Is WhatsApp fine for the catalogue?" });
check("Duet saves a draft for approval", !draft.isError && draft.data.status === "waiting", draft.text);
const noOk = await tool("send_approved_draft", { draft_id: draft.data.id, owner_approved: false });
check("send without owner approval is refused", noOk.isError, noOk.text);
await sb.from("settings").upsert({ key: "agent_send_mode", value: "app_only" });
const blocked = await tool("send_approved_draft", { draft_id: draft.data.id, owner_approved: true });
check("'approve in app only' mode blocks agent sends", blocked.isError, blocked.text);
await sb.from("settings").upsert({ key: "agent_send_mode", value: "chat" });
const ok = await tool("send_approved_draft", { draft_id: draft.data.id, owner_approved: true });
check("approved draft sent in the same thread", !ok.isError && !!ok.data.message_id, ok.text);
const reply = await sb.from("messages").select("*").eq("id", ok.data.message_id).single();
check("reply kept the thread and subject", reply.data?.thread_key === first.thread_key && /^Re:/i.test(reply.data?.subject ?? ""), reply.data);
const afterSheet = await sb.from("leads").select("stage").eq("id", first.lead_id).single();
check("Duet's rewrite kept the line sheet: the email went with the PDF and the store is now 'line sheet sent'",
  reply.data?.attach_line_sheet === true && afterSheet.data?.stage === "line_sheet_sent", { msg: reply.data?.attach_line_sheet, stage: afterSheet.data });
const enr = await sb.from("enrollments").select("status").eq("lead_id", first.lead_id).single();
check("their reply stopped the sequence for that lead", enr.data?.status === "replied", enr.data);

// Owner path: AI draft needs a key; manual reply works
const gen = await app("generate_draft", { thread_id: threadId });
check("AI draft without a free key explains itself", gen.status === 409 && /Gemini/.test(JSON.stringify(gen.body)), gen.body);

// ---------------------------------------------------------------------------
// The weekly WhatsApp/Instagram cap ramp is wired into the hourly maintenance job.
// A store with no contact person must not be greeted "Hi there" (a bulk-mail tell).
const noContact = await app("import_leads", { rows: [{ store_name: "No Contact Jewels", city: "Surat", region: "india", instagram_handle: "nocontactjewels" }] });
const anonLead = await sb.from("leads").select("id, contact_name").eq("store_name", "No Contact Jewels").single();
check("a lead with no contact name imports", noContact.status === 200 && !anonLead.data?.contact_name, noContact.body);
const anonPrev = await app("preview_campaign", { campaign_id: campaignId });
const greetings = (anonPrev.body?.previews ?? []).flatMap((p: any) => p.steps.map((st: any) => st.body));
check("no message greets a store with 'Hi there'", greetings.length > 0 && !greetings.some((b: string) => /\b(Hi|Hello|Namaste) there\b/.test(b)), greetings.slice(0, 2));

const report = await app("run_job", { job: "daily-summary" });
const reportText = String(report.body?.text ?? "");
check("the daily report covers follow-ups and what is waiting", report.status === 200 && /first messages, \d+ follow-ups/.test(reportText) && /Follow-ups due tomorrow/.test(reportText), reportText || report.body);

const maint = await app("run_job", { job: "maintenance" });
check("maintenance reports the weekly cap ramp", maint.status === 200 && !!maint.body?.cap_ramp, maint.body?.cap_ramp ?? maint.body);

// A mailbox's email gap can be widened for warm-up, and maintenance restores it once the ramp climbs
// past the starting cap - with no manual follow-up needed.
await sb.from("senders").update({ min_gap_minutes: 30, max_gap_minutes: 35, base_cap: 5, max_cap: 30, ramp_step: 5, ramp_every_days: 7 }).eq("id", sender.data!.id);
await sb.from("settings").upsert({ key: "warmup_gap_senders", value: [{ sender_id: sender.data!.id, restore_min: 7, restore_max: 16 }] });
const stillWarm = await app("run_job", { job: "maintenance" });
const gapDuring = await sb.from("senders").select("min_gap_minutes, max_gap_minutes").eq("id", sender.data!.id).single();
// One ramp step in (cap 10 of 30): still warming up, so the gap stays wide.
await sb.from("senders").update({ ramp_start_date: new Date(Date.now() - 8 * 86400_000).toISOString().slice(0, 10) }).eq("id", sender.data!.id);
const midRamp = await app("run_job", { job: "maintenance" });
const gapMid = await sb.from("senders").select("min_gap_minutes").eq("id", sender.data!.id).single();
check("the gap stays wide after the first ramp step", midRamp.status === 200 && gapMid.data?.min_gap_minutes === 30, gapMid.data);
check("the widened gap is kept while the mailbox is still on its starting cap", stillWarm.status === 200 && gapDuring.data?.min_gap_minutes === 30, gapDuring.data);
// The owner's shorter gap starts on its day, not before, and only once.
await sb.from("settings").upsert({ key: "warmup_gap_next", value: { from: "2099-01-01", min: 15, max: 20 } });
await app("run_job", { job: "maintenance" });
const gapEarly = await sb.from("senders").select("min_gap_minutes").eq("id", sender.data!.id).single();
await sb.from("settings").upsert({ key: "warmup_gap_next", value: { from: "2026-01-01", min: 15, max: 20 } });
await app("run_job", { job: "maintenance" });
const gapShort = await sb.from("senders").select("min_gap_minutes, max_gap_minutes").eq("id", sender.data!.id).single();
const gapLeft = await sb.from("settings").select("value").eq("key", "warmup_gap_next").single();
check("the shorter gap starts on its day, not before, and is then cleared", gapEarly.data?.min_gap_minutes === 30 && gapShort.data?.min_gap_minutes === 15 && gapShort.data?.max_gap_minutes === 20 && gapLeft.data?.value?.from === null, { early: gapEarly.data, after: gapShort.data, left: gapLeft.data });
// Push the ramp start back far enough that today's cap has reached max_cap: warm-up over.
await sb.from("senders").update({ ramp_start_date: new Date(Date.now() - 36 * 86400_000).toISOString().slice(0, 10) }).eq("id", sender.data!.id);
const rampedUp = await app("run_job", { job: "maintenance" });
const gapAfter = await sb.from("senders").select("min_gap_minutes, max_gap_minutes").eq("id", sender.data!.id).single();
check("once the warm-up reaches its full cap, the gap is put back automatically", rampedUp.status === 200 && (rampedUp.body as any)?.warmup_gap_restore?.restored === 1 && gapAfter.data?.min_gap_minutes === 7 && gapAfter.data?.max_gap_minutes === 16, { report: (rampedUp.body as any)?.warmup_gap_restore, gap: gapAfter.data });
const trackedAfter = await sb.from("settings").select("value").eq("key", "warmup_gap_senders").single();
check("the restored mailbox is no longer tracked", Array.isArray(trackedAfter.data?.value) && trackedAfter.data!.value.length === 0, trackedAfter.data);

// Nothing waiting is thrown away because of a busy week: a WhatsApp message keeps its place in the queue.
const oldQueued = await sb.from("messages").select("id, lead_id").eq("direction", "out").limit(1);
check("there is an outbound message to age for the queue checks", !!oldQueued.data?.[0], oldQueued.data);
await sb.from("messages").update({ status: "queued", is_manual: true, scheduled_for: new Date(Date.now() - 2.5 * 86400_000).toISOString() }).eq("id", oldQueued.data![0].id);
{
  const old = new Date(Date.now() - 9 * 86400_000).toISOString();
  const waOld = await sb.from("messages").insert({ lead_id: oldQueued.data![0].lead_id, channel: "whatsapp", direction: "out", status: "queued", is_manual: true, body: "old", scheduled_for: old }).select("id").single();
  await app("run_job", { job: "maintenance" });
  const waStill = await sb.from("messages").select("status").eq("id", waOld.data!.id).single();
  check("a WhatsApp message that waited 9 days is still in the queue, not dropped", waStill.data?.status === "queued", waStill.data);
  await sb.from("messages").update({ status: "cancelled" }).eq("id", waOld.data!.id);
}

// A paused channel's messages must wait for it, not expire and skip the store to a follow-up.
const aged = await sb.from("messages").select("id, channel").eq("id", oldQueued.data![0].id).single();
await app("pause", { scope: "channel", channel: aged.data!.channel, reason: "Paused by owner" });
await sb.from("messages").update({ scheduled_for: new Date(Date.now() - 9 * 86400_000).toISOString() }).eq("id", aged.data!.id);
await app("run_job", { job: "maintenance" });
const stillThere = await sb.from("messages").select("status").eq("id", aged.data!.id).single();
check("a paused channel's queued message is not expired", stillThere.data?.status === "queued", stillThere.data);
await app("resume", { scope: "channel", channel: aged.data!.channel });

section("Unsubscribe and kill switch");
// "Resume everything" must really resume: the owner's own channel pauses lift too.
await app("pause", { scope: "channel", channel: "whatsapp", reason: "Paused by owner" });
await app("pause", { scope: "all", reason: "Kill switch by owner" });
const resumeAll = await app("resume", { scope: "all" });
const afterResume = await app("status");
check("'Resume everything' also lifts the owner's channel pauses", resumeAll.status === 200 && afterResume.body?.settings?.kill_switch === false && afterResume.body?.settings?.channel_paused?.whatsapp === false, { resume: resumeAll.body, paused: afterResume.body?.settings?.channel_paused });
// A channel the agent paused for safety stays paused.
await tool("pause_sending", { scope: "channel", channel: "instagram", reason: "Instagram warning" });
await app("pause", { scope: "all", reason: "Kill switch by owner" });
const resume2 = await app("resume", { scope: "all" });
const after2 = await app("status");
check("a channel Duet paused for safety stays paused", after2.body?.settings?.channel_paused?.instagram === true && (resume2.body?.still_paused ?? []).includes("instagram"), { resume: resume2.body, paused: after2.body?.settings?.channel_paused });
await app("resume", { scope: "channel", channel: "instagram" });
await sb.from("settings").upsert({ key: "mock_inbox", value: [{
  externalId: "in-2", threadKey: first.thread_key, rfcMessageId: "<reply-2@mail.test>", fromEmail: first.to_address, fromName: "Shop owner",
  subject: `Re: ${first.subject}`, text: "No thanks.", receivedAt: new Date().toISOString(), to: "raghav@trysutra.example",
}] });
await app("run_job", { job: "poll-inbox" });
const lead = await sb.from("leads").select("do_not_contact, email_status").eq("id", first.lead_id).single();
check("'No thanks' → do-not-contact", lead.data?.do_not_contact === true, lead.data);
const dncReply = await app("send_reply", { lead_id: first.lead_id, channel: "email", body: "One more thing" });
check("nothing can be sent to a do-not-contact lead", dncReply.status === 409 || dncReply.status === 403, dncReply.body);
const kill = await tool("pause_sending", { scope: "all", reason: "test" });
check("Duet can hit the kill switch", !kill.isError, kill.text);
const unkill = await tool("resume_sending", { scope: "all" } as never);
check("Duet cannot turn the kill switch off", unkill.isError, unkill.text);
const tickKilled = await app("run_job", { job: "tick" });
check("nothing sends while the kill switch is on", tickKilled.body.email.sent === 0, tickKilled.body);
const ownerResume = await app("resume", { scope: "all" });
check("owner turns it off", ownerResume.status === 200, ownerResume.body);

// ---------------------------------------------------------------------------
section("WhatsApp and Instagram webhooks");
await app("set_secret", { name: "wa_app_secret", value: "wa-test-secret" });
await app("set_secret", { name: "wa_verify_token", value: "verify-me" });
const vr = await fetch(`${FN}/whatsapp-webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
check("WhatsApp webhook verification", (await vr.text()) === "12345");
await tool("import_leads", { leads: [{ store_name: "WA Test Store", city: "Surat", country: "India", phone: "98123 45699", published_whatsapp: true }] });
const waLead = await sb.from("leads").select("id, phone_e164").eq("store_name", "WA Test Store").single();
check("Indian 10-digit phone stored as +91", waLead.data?.phone_e164 === "+919812345699", waLead.data);
const waBody = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
  messaging_product: "whatsapp", metadata: { phone_number_id: "1" },
  contacts: [{ wa_id: waLead.data!.phone_e164!.slice(1), profile: { name: "Store" } }],
  messages: [{ from: waLead.data!.phone_e164!.slice(1), id: "wamid.TEST1", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "Hello, please share the catalogue" } }],
} }] }] });
const wkey = await crypto.subtle.importKey("raw", enc.encode("wa-test-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const wsig = [...new Uint8Array(await crypto.subtle.sign("HMAC", wkey, enc.encode(waBody)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const badSig = await fetch(`${FN}/whatsapp-webhook`, { method: "POST", headers: { "X-Hub-Signature-256": "sha256=00", "Content-Type": "application/json" }, body: waBody });
check("WhatsApp webhook rejects a bad signature", badSig.status === 401 || badSig.status === 403, badSig.status);
await badSig.body?.cancel();
const goodSig = await fetch(`${FN}/whatsapp-webhook`, { method: "POST", headers: { "X-Hub-Signature-256": `sha256=${wsig}`, "Content-Type": "application/json" }, body: waBody });
check("WhatsApp webhook accepts a signed message", goodSig.status === 200, goodSig.status);
await goodSig.body?.cancel();
const waMsg = await sb.from("messages").select("id, lead_id, channel").eq("external_id", "wamid.TEST1").maybeSingle();
check("WhatsApp message stored on the right lead", waMsg.data?.lead_id === waLead.data!.id, waMsg.data);
await app("set_secret", { name: "ig_app_secret", value: "ig-test-secret" });
const igBody = JSON.stringify({ object: "instagram", entry: [{ id: "17841400000000000", time: Date.now(), messaging: [{
  sender: { id: "IGSID-123" }, recipient: { id: "17841400000000000" }, timestamp: Date.now(), message: { mid: "ig-mid-1", text: "Do you do wholesale?" },
}] }] });
const ikey = await crypto.subtle.importKey("raw", enc.encode("ig-test-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const isig = [...new Uint8Array(await crypto.subtle.sign("HMAC", ikey, enc.encode(igBody)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const igRes = await fetch(`${FN}/instagram-webhook`, { method: "POST", headers: { "X-Hub-Signature-256": `sha256=${isig}`, "Content-Type": "application/json" }, body: igBody });
check("Instagram webhook accepts a signed DM", igRes.status === 200, igRes.status);
await igRes.body?.cancel();
const igMsg = await sb.from("messages").select("id, lead_id").eq("external_id", "ig-mid-1").maybeSingle();
check("Instagram DM stored (new lead created for an unknown sender)", !!igMsg.data?.lead_id, igMsg.data);

// ---------------------------------------------------------------------------
section("DM queue + logging a manual DM");
const q = await tool("get_queue", { channel: "instagram" });
check("get_queue works", !q.isError && Array.isArray(q.data.items), q.text);
const rupa = await tool("search_leads", { q: "Rupa" });
const logged = await tool("log_sent_message", { lead_id: rupa.data[0].id, channel: "instagram", body: "Hi Rupa! Loved your silver edit…" });
check("Duet logs a DM it sent by hand", !logged.isError, logged.text);
const igOut = await sb.from("messages").select("id, status, actor").eq("lead_id", rupa.data[0].id).eq("channel", "instagram").eq("direction", "out");
check("the DM shows in the timeline as sent by the agent", igOut.data?.some((m) => m.status === "sent" && m.actor === "agent"), igOut.data);
const rupaId = rupa.data[0].id as string;
const rupaHas = await sb.from("enrollments").select("id").eq("lead_id", rupaId).eq("status", "active").maybeSingle();
const rupaEnr = rupaHas.data
  ? rupaHas
  : await sb.from("enrollments").insert({ campaign_id: campaignId, lead_id: rupaId, status: "active", next_step_no: 2, next_due_at: new Date(Date.now() + 86_400_000).toISOString() }).select("id").single();
await sb.from("messages").insert({ lead_id: rupaId, channel: "instagram", direction: "out", status: "queued", body: "follow-up", enrollment_id: rupaEnr.data?.id, step_no: 2, is_manual: true });
const handReply = await tool("log_received_message", { lead_id: rupaId, channel: "instagram", body: "Ok, send the line sheet" });
check("Duet logs a reply it read by hand", !handReply.isError && handReply.data?.status === "received", handReply.text);
const rupaAfter = await sb.from("enrollments").select("status").eq("id", rupaEnr.data!.id).single();
const rupaQueued = await sb.from("messages").select("id").eq("lead_id", rupaId).eq("direction", "out").eq("status", "queued");
const rupaLead = await sb.from("leads").select("last_reply_at, stage").eq("id", rupaId).single();
check("a logged reply stops the store's follow-ups and cancels its queued messages",
  rupaAfter.data?.status === "replied" && (rupaQueued.data ?? []).length === 0 && !!rupaLead.data?.last_reply_at,
  { enr: rupaAfter.data, queued: rupaQueued.data, lead: rupaLead.data });
const replyAgain = await tool("log_received_message", { lead_id: rupaId, channel: "instagram", body: "Ok, send the line sheet" });
const rupaIn = await sb.from("messages").select("id").eq("lead_id", rupaId).eq("direction", "in").eq("body", "Ok, send the line sheet");
check("logging the same reply twice keeps one copy", !replyAgain.isError && (rupaIn.data ?? []).length === 1, rupaIn.data);
const cap = await tool("get_capacity");
check("get_capacity works", !cap.isError, cap.text);
const stats = await tool("get_stats", { group_by: "segment", range: "7d" });
check("get_stats works", !stats.isError, stats.text);

// ---------------------------------------------------------------------------
section("Agent REST API (same rules)");
const restSum = await fetch(`${FN}/agent/summary`, { headers: { Authorization: `Bearer ${agentKey}` } });
check("GET /agent/summary", restSum.status === 200, restSum.status);
await restSum.body?.cancel();
const restRs = await fetch(`${FN}/agent/research/summary`, { headers: { "x-api-key": agentKey } });
check("x-api-key header also works", restRs.status === 200, restRs.status);
await restRs.body?.cancel();
const events = await sb.from("events").select("type, actor").eq("actor", "agent").eq("type", "agent_call");
check("every agent call is logged", (events.data ?? []).length >= 20, (events.data ?? []).length);

// ---------------------------------------------------------------------------
section("Backup when Duet stops");
const op0 = await app("status");
check("Duet is the active operator while it works", op0.body?.operator?.active === "duet", op0.body?.operator);
const aiBefore = await sb.from("drafts").select("id", { count: "exact", head: true }).eq("created_by", "ai");
check("no backup drafts while Duet is active", (aiBefore.count ?? 0) === 0, aiBefore.count);
// Duet has been quiet for 3 hours and two replies have waited 2 hours.
const threeH = new Date(Date.now() - 3 * 3600_000).toISOString();
const twoH = new Date(Date.now() - 2 * 3600_000).toISOString();
await sb.from("events").update({ created_at: threeH }).eq("type", "agent_call");
await sb.from("threads").update({ last_inbound_at: twoH }).eq("needs_action", true);
const w1 = await app("operator_check");
check("Duet quiet + replies waiting → failover; no free key → replies wait for the owner", w1.status === 200 && w1.body.failover === true && w1.body.active === "manual", w1.body);
check("without AI, replies are sorted by keywords", (w1.body.work?.keyword_sorted ?? 0) >= 2, w1.body.work);
const waSorted = await sb.from("messages").select("classification").eq("external_id", "wamid.TEST1").single();
check("'please share the catalogue' → interested", waSorted.data?.classification === "interested", waSorted.data);
const sw1 = await sb.from("events").select("payload").eq("type", "operator_switched").order("created_at", { ascending: false }).limit(1);
check("the switch is logged", sw1.data?.[0]?.payload?.to === "manual", sw1.data);
const told = await sb.from("events").select("payload").eq("type", "notification").order("created_at", { ascending: false }).limit(5);
check("the owner is told Duet is offline", (told.data ?? []).some((e: any) => e.payload?.type === "operator"), told.data);

await app("set_secret", { name: "gemini_api_key", value: "mock-ok" });
const w2 = await app("operator_check");
check("with a free Gemini key the backup AI takes over", w2.body.active === "backup", w2.body);
check("the backup drafts the waiting replies", (w2.body.work?.drafted ?? 0) >= 2, w2.body.work);
const aiWaiting = await sb.from("drafts").select("id, thread_id, body").eq("created_by", "ai").eq("status", "waiting");
check("backup drafts wait for the owner's OK (written by Gemini)", (aiWaiting.data ?? []).length >= 2 && (aiWaiting.data ?? []).every((d: any) => d.body.includes("[gemini]")), aiWaiting.data);
const aiState1 = await sb.from("settings").select("value").eq("key", "ai_state").single();
check("the first free model that answers is remembered", aiState1.data?.value?.models?.gemini?.model === "gemini-flash-latest", aiState1.data);
const w3 = await app("operator_check");
check("each reply is drafted once", (w3.body.work?.drafted ?? 0) === 0, w3.body.work);

// The free Gemini key reaches its daily limit while the backup is in charge (no second key yet).
await app("set_secret", { name: "gemini_api_key", value: "mock-quota" });
const waBody2 = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: {
  messaging_product: "whatsapp", metadata: { phone_number_id: "1" },
  contacts: [{ wa_id: waLead.data!.phone_e164!.slice(1), profile: { name: "Store" } }],
  messages: [{ from: waLead.data!.phone_e164!.slice(1), id: "wamid.TEST2", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "What is your MOQ for rings" } }],
} }] }] });
const wsig2 = [...new Uint8Array(await crypto.subtle.sign("HMAC", wkey, enc.encode(waBody2)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const wa2 = await fetch(`${FN}/whatsapp-webhook`, { method: "POST", headers: { "X-Hub-Signature-256": `sha256=${wsig2}`, "Content-Type": "application/json" }, body: waBody2 });
await wa2.body?.cancel();
const st3 = await app("status");
check("daily limit reached → the backup rests and replies wait for the owner", st3.body?.operator?.active === "manual" && /today's limit/i.test(st3.body?.operator?.backup_error ?? "") && !!st3.body?.operator?.backup_retry_at, st3.body?.operator);
const restUntil = Date.parse(st3.body?.operator?.backup_retry_at ?? "");
check("it rests until the free limit resets (midnight US Pacific, within a day)", restUntil > Date.now() && restUntil <= Date.now() + 24 * 3600_000 + 300_000, st3.body?.operator?.backup_retry_at);
const moq = await sb.from("messages").select("classification, thread_id").eq("external_id", "wamid.TEST2").single();
check("that reply is still sorted (keywords)", moq.data?.classification === "question", moq.data);
const genResting = await app("generate_draft", { thread_id: moq.data!.thread_id });
check("the AI draft button explains the daily limit", genResting.status === 429 && /today's limit/i.test(JSON.stringify(genResting.body)), genResting);
const errEvents = await sb.from("events").select("id").eq("type", "backup_ai_error");
check("the daily limit alerts the owner once", (errEvents.data ?? []).length === 1, errEvents.data);

// A free Groq key takes over while Gemini rests.
await app("set_secret", { name: "groq_api_key", value: "mock-ok" });
const st4 = await app("status");
check("with a Groq key saved, the backup works again", st4.body?.operator?.active === "backup" && !st4.body?.operator?.backup_error, st4.body?.operator);
const genGroq = await app("generate_draft", { thread_id: moq.data!.thread_id });
check("Groq writes the draft while Gemini rests", genGroq.status === 200 && String(genGroq.body?.body ?? "").includes("[groq]"), genGroq);
const gemProv = (st4.body?.operator?.backup_providers ?? []).find((p: any) => p.id === "gemini");
check("Settings shows Gemini resting", !!gemProv?.resting_until && gemProv?.saved === true, st4.body?.operator?.backup_providers);

// Saving a new Gemini key gives it a fresh try; when the usual models are gone it finds a new one.
await app("set_secret", { name: "gemini_api_key", value: "mock-new-models" });
const genNew = await app("generate_draft", { thread_id: moq.data!.thread_id });
const aiState2 = await sb.from("settings").select("value").eq("key", "ai_state").single();
check("a new key is tried at once and a new free model is found", genNew.status === 200 && String(genNew.body?.body ?? "").includes("[gemini]") && aiState2.data?.value?.models?.gemini?.model === "gemini-9-flash" && !aiState2.data?.value?.rest?.gemini, { gen: genNew.status, state: aiState2.data?.value });

// A rejected key (and no second key) is explained.
await app("set_secret", { name: "groq_api_key", value: "" });
await app("set_secret", { name: "gemini_api_key", value: "mock-bad-key" });
const genBad = await app("generate_draft", { thread_id: moq.data!.thread_id });
check("a rejected key is explained", genBad.status === 429 && /rejected the key/i.test(JSON.stringify(genBad.body)), genBad);

// Duet comes back.
const back = await tool("get_summary");
check("Duet uses the connector again → it takes back over", !back.isError && back.data.operator?.active === "duet", back.data?.operator ?? back.text);
const sw2 = await sb.from("events").select("payload").eq("type", "operator_switched").order("created_at", { ascending: false }).limit(1);
check("the switch back is logged", sw2.data?.[0]?.payload?.to === "duet", sw2.data);
await app("set_secret", { name: "gemini_api_key", value: "mock-ok" });

// Each first message gets its own opening line, written from the store's research notes.
const lineCamp = await sb.from("campaigns").insert({ name: "Opening line test", status: "running", created_by: "owner" }).select("id").single();
await sb.from("sequence_steps").insert({ campaign_id: lineCamp.data!.id, step_no: 1, channel: "whatsapp", day_offset: 0, body_template: "Hello! {custom_line} Would the line sheet help {store}?" });
await app("import_leads", { rows: [{ store_name: "Meena Mandir Jewels", city: "Jaipur", phone: "+919811100222", fit_reason: "Family store in Jaipur known for handmade Meenakari silver sets and bridal jewellery.", region: "india" }] });
const lineLead = await sb.from("leads").select("id").eq("store_name", "Meena Mandir Jewels").single();
await sb.from("leads").update({ whatsapp_ok: true, published_whatsapp: true }).eq("id", lineLead.data!.id);
await sb.rpc("enroll_leads", { p_campaign_id: lineCamp.data!.id, p_lead_ids: [lineLead.data!.id] });
await sb.from("enrollments").update({ next_due_at: new Date().toISOString() }).eq("campaign_id", lineCamp.data!.id);
await app("run_job", { job: "schedule" });
const lineAfter = await sb.from("leads").select("custom_line").eq("id", lineLead.data!.id).single();
const lineMsg = await sb.from("messages").select("body").eq("lead_id", lineLead.data!.id).eq("direction", "out").order("created_at", { ascending: false }).limit(1).single();
check("the free AI writes a personal opening line for a store", (lineAfter.data?.custom_line ?? "").length > 20 && !/!/.test(lineAfter.data?.custom_line ?? ""), lineAfter.data);
check("that line appears in the message that gets queued", !!lineMsg.data?.body && lineMsg.data.body.includes(lineAfter.data?.custom_line ?? "\u0000"), lineMsg.data);
await sb.from("campaigns").update({ status: "done" }).eq("id", lineCamp.data!.id);
const aiMid = await sb.from("drafts").select("id", { count: "exact", head: true }).eq("created_by", "ai");
const igBody2 = JSON.stringify({ object: "instagram", entry: [{ id: "17841400000000000", time: Date.now(), messaging: [{
  sender: { id: "IGSID-123" }, recipient: { id: "17841400000000000" }, timestamp: Date.now(), message: { mid: "ig-mid-2", text: "Please send the price list" },
}] }] });
const isig2 = [...new Uint8Array(await crypto.subtle.sign("HMAC", ikey, enc.encode(igBody2)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const ig2 = await fetch(`${FN}/instagram-webhook`, { method: "POST", headers: { "X-Hub-Signature-256": `sha256=${isig2}`, "Content-Type": "application/json" }, body: igBody2 });
await ig2.body?.cancel();
const aiAfter = await sb.from("drafts").select("id", { count: "exact", head: true }).eq("created_by", "ai");
const ig2Msg = await sb.from("messages").select("classification").eq("external_id", "ig-mid-2").single();
check("while Duet is active the backup stays out (no draft, no sorting)", aiAfter.count === aiMid.count && ig2Msg.data?.classification === null, { before: aiMid.count, after: aiAfter.count, msg: ig2Msg.data });

// "Duet only" never fails over.
await sb.from("settings").upsert({ key: "operator", value: { mode: "duet", offline_after_minutes: 120, reply_wait_minutes: 60 } });
await sb.from("events").update({ created_at: threeH }).eq("type", "agent_call");
await sb.from("threads").update({ last_inbound_at: twoH }).eq("needs_action", true);
const w4 = await app("operator_check");
check("'Duet only' mode never hands over", w4.body.active === "duet" && w4.body.failover === false, w4.body);
await sb.from("settings").upsert({ key: "operator", value: { mode: "auto", offline_after_minutes: 120, reply_wait_minutes: 60 } });

// ---------------------------------------------------------------------------
section("Follow-ups (two tracks, separate limits, nudges) and the replies view");
{
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  await sb.from("settings").upsert({ key: "kill_switch", value: false });
  await sb.from("settings").upsert({ key: "channel_paused", value: { email: false, whatsapp: false, instagram: false } });
  const tc = await sb.from("campaigns").insert({ name: "Tracks test", status: "running", created_by: "owner" }).select("id").single();
  const tcId = tc.data!.id as string;
  const tsteps = await sb.from("sequence_steps").insert([
    // Every row names the same columns: a bulk insert fills a column one row leaves out with null.
    { campaign_id: tcId, step_no: 1, channel: "whatsapp", day_offset: 0, subject_template: null, body_template: "Hello {store}, WhatsApp intro", is_followup_in_thread: false },
    { campaign_id: tcId, step_no: 2, channel: "email", day_offset: 0, subject_template: "Silver for {store}", body_template: "Email intro to {store}", is_followup_in_thread: false },
    { campaign_id: tcId, step_no: 3, channel: "email", day_offset: 3, subject_template: null, body_template: "Email follow-up", is_followup_in_thread: true },
    { campaign_id: tcId, step_no: 4, channel: "whatsapp", day_offset: 6, subject_template: null, body_template: "WhatsApp follow-up", is_followup_in_thread: false },
  ]);
  check("the test campaign's steps are saved", !tsteps.error, tsteps.error);
  await app("import_leads", { rows: [{ store_name: "Two Track Jewels", city: "Jaipur", region: "india", email: "owner@twotrack.example.in", phone: "+919811177001" }] });
  await app("run_job", { job: "verify-emails" });
  const tl = await sb.from("leads").select("id, email_status").eq("store_name", "Two Track Jewels").single();
  const tlId = tl.data!.id as string;
  await sb.from("leads").update({ whatsapp_ok: true, published_whatsapp: true }).eq("id", tlId);
  check("the test store's email is verified", ["ok", "catch_all"].includes(String(tl.data?.email_status)), tl.data);
  await sb.rpc("enroll_leads", { p_campaign_id: tcId, p_lead_ids: [tlId] });
  await app("run_job", { job: "schedule" });
  const firstTwo = await sb.from("messages").select("id, channel, step_no, kind, status").eq("lead_id", tlId).eq("direction", "out").order("step_no");
  check("both tracks start at once: the WhatsApp intro and the first email are queued together",
    (firstTwo.data ?? []).length === 2 && firstTwo.data!.every((m) => m.status === "queued" && m.kind === "new"), firstTwo.data);

  // The WhatsApp intro went 7 days ago; the first email is still waiting behind the mailbox's warm-up cap.
  const waIntro = firstTwo.data!.find((m) => m.channel === "whatsapp")!;
  await tool("log_sent_message", { message_id: waIntro.id, channel: "whatsapp", sent_at: ago(7) });
  await app("run_job", { job: "schedule" });
  const waFu = await sb.from("messages").select("id, step_no, kind, status").eq("lead_id", tlId).eq("step_no", 4).maybeSingle();
  const emailIntro = await sb.from("messages").select("status").eq("lead_id", tlId).eq("step_no", 2).single();
  check("the day-6 WhatsApp follow-up is queued while the first email still waits (tracks don't block each other)",
    waFu.data?.status === "queued" && waFu.data?.kind === "followup" && emailIntro.data?.status === "queued", { waFu: waFu.data, email: emailIntro.data });

  // A store whose WhatsApp intro was dropped unsent gets the intro in the follow-up's slot, not "following up".
  await app("import_leads", { rows: [{ store_name: "Missed Intro Jewels", city: "Jaipur", region: "india", phone: "+919811177002" }] });
  const mi = await sb.from("leads").select("id").eq("store_name", "Missed Intro Jewels").single();
  await sb.from("leads").update({ whatsapp_ok: true, published_whatsapp: true }).eq("id", mi.data!.id);
  await sb.rpc("enroll_leads", { p_campaign_id: tcId, p_lead_ids: [mi.data!.id] });
  await app("run_job", { job: "schedule" });
  const miIntro = await sb.from("messages").select("id").eq("lead_id", mi.data!.id).eq("step_no", 1).single();
  await tool("skip_queue_item", { message_id: miIntro.data!.id });
  await sb.from("enrollments").update({ next_due_at: ago(0.01) }).eq("lead_id", mi.data!.id).eq("status", "active");
  await app("run_job", { job: "schedule" });
  const miFu = await sb.from("messages").select("body, kind, status").eq("lead_id", mi.data!.id).eq("step_no", 4).maybeSingle();
  check("a store that never got its WhatsApp intro gets the intro, not the follow-up text",
    miFu.data?.status === "queued" && /WhatsApp intro/.test(miFu.data?.body ?? "") && miFu.data?.kind === "new", miFu.data);

  // Follow-ups have their own daily allowance: a mailbox with no room for new emails still sends one.
  await sb.from("messages").update({ status: "sent", sent_at: ago(4), sender_id: sender.data!.id, thread_key: "tt-thread", rfc_message_id: "<tt@x>" })
    .eq("lead_id", tlId).eq("step_no", 2);
  await app("run_job", { job: "schedule" });
  const emFu = await sb.from("messages").select("id, kind, status, subject").eq("lead_id", tlId).eq("step_no", 3).maybeSingle();
  check("the day-3 email follow-up is queued as a follow-up, in the same thread", emFu.data?.status === "queued" && emFu.data?.kind === "followup" && /^Re:/.test(emFu.data?.subject ?? ""), emFu.data);
  await sb.from("senders").update({ base_cap: 0, ramp_start_date: null, followup_cap: 2, next_send_at: ago(1), paused: false, min_gap_minutes: 1, max_gap_minutes: 2 }).eq("id", sender.data!.id);
  const fuTick = await app("run_job", { job: "tick" });
  const emFuAfter = await sb.from("messages").select("status").eq("id", emFu.data!.id).single();
  const stats = await sb.from("sender_stats").select("today_cap, new_sent_today, followup_sent_today, followup_cap_today").eq("id", sender.data!.id).single();
  check("with the new-email cap used up, the follow-up still goes (its own allowance)",
    emFuAfter.data?.status === "sent" && stats.data?.today_cap === 0 && (stats.data?.followup_sent_today ?? 0) >= 1, { tick: fuTick.body, msg: emFuAfter.data, stats: stats.data });

  const fu = await tool("followups_today");
  check("followups_today gives today's numbers per channel and a summary",
    !fu.isError && typeof fu.data?.today?.email?.followup_cap === "number" && /Email today: .* new \+ .* follow-ups/.test(fu.data?.summary ?? ""), fu.text?.slice(0, 400));

  // A store replies, we answer, then nothing for 4 days: a nudge is drafted for the owner's OK.
  await tool("log_received_message", { lead_id: tlId, channel: "whatsapp", body: "Please send me the line sheet", received_at: ago(5) });
  const waAuto = await sb.from("drafts").select("created_by, attach_line_sheet, channel, body").eq("lead_id", tlId).eq("status", "waiting").maybeSingle();
  check("a WhatsApp reply Duet logs gets the line-sheet answer drafted too (PDF attached in the chat, text as caption)",
    waAuto.data?.created_by === "auto" && waAuto.data?.attach_line_sheet === true && waAuto.data?.channel === "whatsapp" && !/https?:/.test(waAuto.data?.body ?? ""), waAuto.data);
  await tool("log_sent_message", { lead_id: tlId, channel: "whatsapp", body: "Here it is! https://example.test/sheet", sent_at: ago(4) });
  await sb.from("leads").update({ stage: "line_sheet_sent" }).eq("id", tlId);
  const m1 = await app("run_job", { job: "maintenance" });
  const nudge = await sb.from("drafts").select("id, channel, kind, status, body").eq("lead_id", tlId).eq("kind", "nudge").maybeSingle();
  check("a quiet store that got our answer gets a nudge drafted (not sent)",
    nudge.data?.status === "waiting" && nudge.data?.channel === "whatsapp" && /line sheet/i.test(nudge.data?.body ?? ""), { maint: m1.body?.nudges, nudge: nudge.data });
  const m2 = await app("run_job", { job: "maintenance" });
  const nudges = await sb.from("drafts").select("id").eq("lead_id", tlId).eq("kind", "nudge");
  check("only one nudge is drafted for it", (nudges.data ?? []).length === 1, { maint: m2.body?.nudges, n: nudges.data });
  const fu2 = await tool("followups_today");
  const row = (fu2.data?.replied_stores ?? []).find((r: any) => r.lead_id === tlId);
  check("followups_today lists the store as waiting on them, with its nudge", row?.waiting_on === "them" && row?.draft?.kind === "nudge", row);

  // On the owner's yes, a WhatsApp answer goes to the front of the WhatsApp queue to be sent by hand.
  const sentNudge = await tool("send_approved_draft", { draft_id: nudge.data!.id, owner_approved: true });
  check("an approved WhatsApp nudge waits in the WhatsApp queue (manual mode), with a wa.me link",
    !sentNudge.isError && sentNudge.data?.queued_for_hand === true && /wa\.me/.test(sentNudge.data?.wa_link ?? ""), sentNudge.text);
  const waq = await tool("get_queue", { channel: "whatsapp" });
  check("it is first in the WhatsApp queue", !waq.isError && waq.data?.items?.[0]?.message_id === sentNudge.data?.message_id && waq.data?.items?.[0]?.kind === "reply", waq.data?.items?.slice(0, 2));
  check("a nudge carries no line sheet (they have it)", waq.data?.items?.[0]?.attach_line_sheet === false, waq.data?.items?.[0]);
  await tool("log_sent_message", { message_id: sentNudge.data!.message_id, channel: "whatsapp" });
  const nudgeAfter = await sb.from("drafts").select("status").eq("id", nudge.data!.id).single();
  check("once sent by hand, the nudge shows as sent", nudgeAfter.data?.status === "sent", nudgeAfter.data);

  const rep = await tool("replies_today", { range: "week" });
  const store = (rep.data?.stores ?? []).find((x: any) => x.lead_id === tlId);
  check("replies_today lists who replied, what they want, and ends with a summary",
    !rep.isError && !!store && /line sheet/i.test(store.wants) && /store(s)? replied/.test(rep.data?.summary ?? ""), { summary: rep.data?.summary, store });
  const repApp = await app("replies_overview", { range: "today" });
  check("the app gets the same replies view", repApp.status === 200 && Array.isArray(repApp.body?.stores) && typeof repApp.body?.summary === "string", repApp.body?.summary);
  const lim = await app("set_followup_limits", { wa_followup_cap: 12, nudge_after_days: 4 });
  const fuApp = await app("followups_overview");
  check("the owner can change the follow-up limits", lim.status === 200 && fuApp.body?.settings?.wa_followup_cap === 12 && fuApp.body?.settings?.nudge_after_days === 4, { lim: lim.body, s: fuApp.body?.settings });
  await sb.from("campaigns").update({ status: "done" }).eq("id", tcId);
}

// A drafted answer that waits 20+ minutes for the owner's yes gets one phone reminder.
{
  const anyLead = await sb.from("leads").select("id").eq("do_not_contact", false).limit(1).single();
  const d = await sb.from("drafts").insert({ lead_id: anyLead.data!.id, channel: "email", body: "Test answer", created_by: "auto" }).select("id").single();
  await sb.from("drafts").update({ created_at: new Date(Date.now() - 30 * 60_000).toISOString() }).eq("id", d.data!.id);
  const s1 = await app("run_job", { job: "schedule" });
  const s2 = await app("run_job", { job: "schedule" });
  check("a waiting answer gets one reminder, not one every run", (s1.body?.reminders?.reminded ?? 0) >= 1 && s2.body?.reminders?.reminded === 0, { first: s1.body?.reminders, second: s2.body?.reminders });
  await sb.from("drafts").update({ status: "skipped" }).eq("id", d.data!.id);
}

// ---------------------------------------------------------------------------
section("Bounces: read once, and one refusal doesn't stop the mailbox");
{
  await app("import_leads", { rows: [{ store_name: "Refusing Jewels", city: "Jaipur", region: "india", email: "owner@refusing.example.in" }] });
  const rl = await sb.from("leads").select("id").eq("store_name", "Refusing Jewels").single();
  const mk = (h: number) => ({ lead_id: rl.data!.id, channel: "email", direction: "out", status: "sent", to_address: "owner@refusing.example.in", sender_id: sender.data!.id, body: "x", sent_at: new Date(Date.now() - h * 3600_000).toISOString() });
  await sb.from("messages").insert([mk(80), mk(2)]);
  await sb.from("senders").update({ paused: false, pause_reason: null }).eq("id", sender.data!.id);
  const report = (id: string, subject: string, text: string) => ({ externalId: id, threadKey: null, rfcMessageId: `<${id}@x>`, inReplyTo: null, fromEmail: "postmaster@outlook.example", fromName: "Postmaster", subject, text, receivedAt: new Date().toISOString(), to: "raghav@trysutra.example", isReport: true });
  const refusal = report("ndr-1", "Undeliverable: Hello", "Your message couldn't be delivered.\nFinal-Recipient: rfc822;owner@refusing.example.in\nAction: failed\nStatus: 5.0.350\nReported error: 550 5.0.350 Remote server returned an error -> 550 5.7.1 Message rejected by recipient policy\nThe error might tell you what went wrong and how to fix it. For example, if it says the message was blocked or determined to be spam, try again.");
  for (const mails of [[refusal], [refusal], [report("ndr-2", "Delivered: Hello", "Final-Recipient: rfc822;owner@refusing.example.in\nAction: delivered\nStatus: 2.0.0")]]) {
    await sb.from("settings").upsert({ key: "mock_inbox", value: mails });
    await app("run_job", { job: "poll-inbox" });
  }
  const after = await sb.from("messages").select("status").eq("lead_id", rl.data!.id);
  const box = await sb.from("senders").select("paused").eq("id", sender.data!.id).single();
  check("the same report read twice marks one email, and a 'delivered' notice none", after.data?.filter((m) => m.status === "bounced").length === 1 && after.data?.every((m) => m.status !== "received"), after.data);
  check("one store's refusal doesn't stop the mailbox", box.data?.paused === false, box.data);
  const refused = await sb.from("leads").select("email_status").eq("id", rl.data!.id).single();
  check("a store that refused our email isn't emailed again", refused.data?.email_status === "invalid", refused.data);
}

// ---------------------------------------------------------------------------
section("Automatic greetings are not replies");
{
  const gc = await sb.from("campaigns").insert({ name: "Greeting test", status: "running", created_by: "owner" }).select("id").single();
  await sb.from("sequence_steps").insert([
    { campaign_id: gc.data!.id, step_no: 1, channel: "whatsapp", day_offset: 0, body_template: "Intro" },
    { campaign_id: gc.data!.id, step_no: 2, channel: "whatsapp", day_offset: 6, body_template: "Follow-up" },
  ]);
  const start = async (name: string, phone: string) => {
    await app("import_leads", { rows: [{ store_name: name, city: "Jaipur", region: "india", phone }] });
    const l = (await sb.from("leads").select("id").eq("store_name", name).single()).data!.id as string;
    await sb.from("leads").update({ whatsapp_ok: true, published_whatsapp: true }).eq("id", l);
    await sb.rpc("enroll_leads", { p_campaign_id: gc.data!.id, p_lead_ids: [l] });
    await app("run_job", { job: "schedule" });
    return l;
  };
  const state = async (l: string) => ({
    enr: (await sb.from("enrollments").select("status, chat_step").eq("lead_id", l).single()).data,
    queued: (await sb.from("messages").select("id").eq("lead_id", l).eq("direction", "out").eq("status", "queued")).data?.length,
    drafts: (await sb.from("drafts").select("id").eq("lead_id", l).eq("status", "waiting")).data?.length,
    thread: (await sb.from("threads").select("needs_action, status").eq("lead_id", l).maybeSingle()).data,
  });
  const a = await start("Greeting Jewels", "+919811188001");
  await tool("log_received_message", { lead_id: a, channel: "whatsapp", body: "Thank you for contacting Greeting Jewels! Please let us know how we can help you." });
  const a1 = await state(a);
  check("an automatic greeting stops nothing and drafts nothing", a1.enr?.status === "active" && a1.queued === 1 && a1.drafts === 0 && !a1.thread?.needs_action, a1);
  await tool("log_received_message", { lead_id: a, channel: "whatsapp", body: "Yes please send pics" });
  await tool("log_received_message", { lead_id: a, channel: "whatsapp", body: "Our team will get back to you shortly." });
  const a2 = await state(a);
  check("a real reply stops the sequence, and a later greeting doesn't hide it", a2.enr?.status === "replied" && a2.queued === 0 && a2.drafts === 1 && a2.thread?.needs_action === true, a2);

  const b = await start("Odd Greeting Jewels", "+919811188002");
  const odd = await tool("log_received_message", { lead_id: b, channel: "whatsapp", body: "Namaste! Odd Greeting Jewels mein aapka swagat hai" });
  const b1 = await state(b);
  await tool("classify_reply", { message_id: odd.data.id, classification: "auto_reply" });
  await app("run_job", { job: "schedule" });
  const b2 = await state(b);
  check("sorting a missed greeting as auto_reply starts the store's messages again", b1.enr?.status === "replied" && b1.drafts === 1 && b2.enr?.status === "active" && b2.queued === 1 && b2.drafts === 0, { b1, b2 });
  await tool("classify_reply", { message_id: odd.data.id, classification: "interested" });
  const b3 = await state(b);
  check("sorting it back as a real reply stops them", b3.enr?.status === "replied" && b3.queued === 0, b3);
  await sb.from("campaigns").update({ status: "done" }).eq("id", gc.data!.id);
}

// ---------------------------------------------------------------------------
section("Duet knows and controls email");
{
  const er = await tool("email_report", { range: "week" });
  check("the email report lists sent, bounced with the reason, replies and a summary",
    !er.isError && er.data.sent.length >= 3 && er.data.sent.some((m: any) => m.result === "bounced" && /recipient policy/.test(m.why)) && er.data.replies.length >= 1 && /sent \(/.test(er.data.summary), er.text?.slice(0, 500));
  const el = await sb.from("leads").select("id").eq("store_name", "Two Track Jewels").single();
  const qm = await sb.from("messages").insert({ lead_id: el.data!.id, channel: "email", direction: "out", status: "queued", to_address: "owner@twotrack.example.in", subject: "Old", body: "Old text", scheduled_for: new Date(Date.now() - 1000).toISOString() }).select("id").single();
  const id = qm.data!.id;
  const no = await tool("edit_queued_email", { message_id: id, body: "New text" });
  const holes = await tool("edit_queued_email", { message_id: id, body: "Hi {first_name}", owner_approved: true });
  const yes = await tool("edit_queued_email", { message_id: id, subject: "New", body: "New text", owner_approved: true });
  check("a waiting email changes only on the owner's yes, with no unfilled fields", no.isError && holes.isError && !yes.isError && yes.data.subject === "New", [no.text, holes.text, yes.text]);
  const inNext = (await tool("email_report")).data.next.some((m: any) => m.message_id === id);
  await tool("hold_queued_email", { message_id: id, days: 3 });
  const later = (await tool("email_report")).data;
  check("a held email leaves the line and shows as held", inNext && !later.next.some((m: any) => m.message_id === id) && later.held.some((m: any) => m.message_id === id), later.held);
  await tool("skip_queue_item", { message_id: id });
  const pausedAs = async (reason: string) => { await sb.from("senders").update({ paused: true, pause_reason: reason }).eq("id", sender.data!.id); };
  await pausedAs("3 bounces in its last 40 emails");
  const r0 = await tool("resume_sending", { scope: "sender", id: sender.data!.id });
  const r1 = await tool("resume_sending", { scope: "sender", id: sender.data!.id, owner_approved: true });
  await pausedAs("Blocked by the receiving server (5.7.1): listed at Spamhaus");
  const r2 = await tool("resume_sending", { scope: "sender", id: sender.data!.id, owner_approved: true });
  check("Duet resumes a paused mailbox only on the owner's yes, and never when our address is blocked", r0.isError && /3 bounces/.test(r0.text ?? "") && !r1.isError && r2.isError, [r0.text, r1.text, r2.text]);
  await sb.from("senders").update({ paused: false, pause_reason: null }).eq("id", sender.data!.id);
}

// ---------------------------------------------------------------------------
section("Emails that would hurt us never leave");
{
  const mk = async (name: string, email: string) =>
    (await sb.from("leads").insert({ store_name: name, region: "india", country: "India", email }).select("id").single()).data!.id as string;
  const put = async (lead: string, to: string, kind: string, body: string) =>
    (await sb.from("messages").insert({ lead_id: lead, channel: "email", direction: "out", status: "queued", kind, to_address: to, subject: "Hello", body, scheduled_for: new Date(Date.now() - 60_000).toISOString() }).select("id").single()).data!.id as string;
  const one = async (id: string) => (await sb.from("messages").select("status, error").eq("id", id).single()).data!;
  const cap = (await sb.from("senders").select("followup_cap").eq("id", sender.data!.id).single()).data!.followup_cap;
  const turn = async () => {
    await sb.from("senders").update({ next_send_at: new Date(Date.now() - 1000).toISOString(), followup_cap: 200 }).eq("id", sender.data!.id);
    await app("run_job", { job: "tick" });
  };
  const a = await mk("Overtaken Jewels", "owner@overtaken.example.in");
  const b = await mk("No Mail Server Jewels", "owner@nomx.example.in");
  await app("run_job", { job: "verify-emails" });
  const was = (await sb.from("messages").select("id").eq("channel", "email").eq("status", "queued")).data!.map((m: any) => m.id);
  await sb.from("messages").update({ status: "cancelled" }).in("id", was);
  // The first email is held back, its follow-up is due.
  const first = await put(a, "owner@overtaken.example.in", "new", "First");
  await sb.from("messages").update({ scheduled_for: new Date(Date.now() + 86400_000).toISOString() }).eq("id", first);
  const second = await put(a, "owner@overtaken.example.in", "followup", "Second");
  await turn();
  const early = await one(second);
  await sb.from("messages").update({ status: "cancelled" }).eq("id", first);
  await turn();
  const late = await one(second);
  check("a follow-up waits until the first email has gone", early.status === "queued" && late.status === "sent", { early, late });
  const dead = await put(b, "owner@nomx.example.in", "followup", "Hello");
  await turn();
  const row = await one(dead);
  const lead = (await sb.from("leads").select("email_status").eq("id", b).single()).data!;
  check("a store whose domain has no mail server is skipped, not bounced", row.status === "failed" && /no mail server/.test(row.error ?? "") && lead.email_status === "invalid", { row, lead });
  // An address that already bounced but was marked fine again: checked once more right before sending.
  const twin = (await sb.from("leads").select("id").eq("store_name", "Refusing Jewels").single()).data!.id as string;
  for (const email of ["other@refusing.example.in", "owner@refusing.example.in"]) await sb.from("leads").update({ email }).eq("id", twin);
  await app("run_job", { job: "verify-emails" });
  const again = await put(twin, "Owner@Refusing.example.in", "followup", "Hello, I'm {sender_first_name}");
  const shown = (await tool("email_report", { full_text: true })).data.next.find((m: any) => m.message_id === again);
  check("a waiting email is shown with the sender's name filled in", !!shown && /I'm \w+/.test(shown.text) && !/\{/.test(shown.text), shown);
  await turn();
  const twice = await one(again);
  check("an address that bounced once is never written to again", twice.status === "failed" && /earlier email to this address bounced/.test(twice.error ?? ""), twice);
  await sb.from("senders").update({ followup_cap: cap }).eq("id", sender.data!.id);
}

// ---------------------------------------------------------------------------
section("Command view: live counters, today's plan, forecast");
{
  const lc = await sb.rpc("live_counts");
  check("the live counters load for the owner", !lc.error && typeof lc.data?.replies_today === "number" && lc.data.replies_today >= 1, lc.error ?? lc.data);
  const plan = await tool("todays_plan");
  const d = plan.data;
  check("today's plan lists alerts, who is next and 14 days ahead",
    !plan.isError && Array.isArray(d?.alerts) && Array.isArray(d?.email?.next) && Array.isArray(d?.whatsapp?.next) && d?.forecast?.length === 14 && typeof d?.summary === "string", plan.text?.slice(0, 600));
  await sb.from("senders").update({ paused: true, pause_reason: "test pause" }).eq("id", sender.data!.id);
  const stopped = await app("plan_overview");
  check("a paused mailbox is the first thing the plan says, and no email is promised",
    stopped.body?.alerts?.[0]?.level === "bad" && stopped.body.alerts.some((a: any) => /test pause/.test(a.body)) && stopped.body.email.paused === true &&
    stopped.body.email.next_send_at === null && stopped.body.forecast.every((x: any) => x.email_new === 0 && x.email_followup === 0), stopped.body?.alerts);
  await sb.from("senders").update({ paused: false, pause_reason: null }).eq("id", sender.data!.id);
  const run = await app("run_job", { job: "schedule" });
  const run2 = await app("run_job", { job: "schedule" });
  check("the watchdog runs with the scheduler and never repeats itself", Array.isArray(run.body?.watch?.told) && run2.body?.watch?.told?.length === 0, { first: run.body?.watch, second: run2.body?.watch });
  const anon = await fetch(`${BASE}/rest/v1/rpc/live_counts`, { method: "POST", headers: { apikey: keys.anonKey, Authorization: `Bearer ${keys.anonKey}`, "Content-Type": "application/json" }, body: "{}" });
  check("the counters are closed to anyone not signed in", anon.status === 401 || anon.status === 403 || anon.status === 404, anon.status);
  await anon.body?.cancel();
}

const revoke = await app("revoke_agent_key");
const afterRevoke = await mcp("tools/list");
check("revoking the key cuts Duet off immediately", revoke.status === 200 && afterRevoke.status === 401, afterRevoke);

console.log(failures ? `\n${failures} CHECK(S) FAILED` : "\nALL END-TO-END CHECKS PASSED");
Deno.exit(failures ? 1 : 0);
