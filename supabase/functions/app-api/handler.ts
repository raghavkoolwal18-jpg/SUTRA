// The owner's actions from the app: POST /functions/v1/app-api { action, ...params } with the owner's session.
// Plain reads and simple edits go straight to the database (row-level security: owner only);
// everything that sends, launches, touches secrets or calls a provider comes through here.
import * as core from "../_shared/agentcore.ts";
import { requireOwner } from "../_shared/auth.ts";
import { operatorWatch } from "../_shared/backup.ts";
import { randomToken, sha256Hex } from "../_shared/crypto.ts";
import { db, maybe, must } from "../_shared/db.ts";
import { DEFAULT_STEPS } from "../_shared/defaults.ts";
import { FUNCTIONS_BASE, MOCK_PROVIDERS } from "../_shared/env.ts";
import { logEvent } from "../_shared/events.ts";
import { HttpError, json, readJson } from "../_shared/http.ts";
import { importLeads, importStores } from "../_shared/importer.ts";
import { history, writeAiDraft } from "../_shared/inbound.ts";
import { planOverview } from "../_shared/plan.ts";
import { createNudges, followupsOverview, repliesOverview, type ReplyRange } from "../_shared/followups.ts";
import { sendEmail } from "../_shared/mail/index.ts";
import { oauthRedirectUri, oauthStartUrl } from "../_shared/mail/oauth.ts";
import { buildContext, lintStep, render, withFooter } from "../_shared/merge.ts";
import { ensureVapid, notify, testTelegram } from "../_shared/notify.ts";
import { describeAiError, noteAiFailure, operatorView } from "../_shared/operator.ts";
import { aiStatus, clearProviderRest } from "../_shared/ai.ts";
import { getSecret, OWNER_EDITABLE, type SecretName, setSecret } from "../_shared/secrets.ts";
import { sendDraft, sendReply } from "../_shared/send.ts";
import { wrap } from "../_shared/serve.ts";
import { getSettings, setSetting } from "../_shared/settings.ts";
import { runDnsChecks } from "../_shared/dns.ts";
import { verifyPending } from "../_shared/verify.ts";
import { refreshPhoneStatus, syncTemplates } from "../_shared/whatsapp.ts";
import { JOBS, runJob } from "../cron/handler.ts";
import { makeState } from "../oauth/handler.ts";
import type { Lead, Step } from "../_shared/types.ts";

type Row = Record<string, unknown>;
type Ctx = { req: Request; owner: { userId: string; email: string | null }; p: Row };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v: unknown, name = "id"): string {
  const s = String(v ?? "");
  if (!UUID_RE.test(s)) throw new HttpError(400, `${name} is missing`);
  return s;
}
function text(v: unknown, name: string, max = 20000): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) throw new HttpError(400, `${name} is empty`);
  if (s.length > max) throw new HttpError(400, `${name} is too long`);
  return s;
}
function opt(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}
function rows(v: unknown, max: number): Row[] {
  if (!Array.isArray(v)) throw new HttpError(400, "rows must be a list");
  if (v.length > max) throw new HttpError(400, `At most ${max} rows per upload; the app sends them in parts`);
  return v as Row[];
}

// ---------------------------------------------------------------------------
// Setup and status
// ---------------------------------------------------------------------------

async function status({ req }: Ctx) {
  let settings = await getSettings();
  const origin = req.headers.get("origin");
  if (!settings.app_url && origin && !/localhost|127\.0\.0\.1/.test(origin)) {
    await setSetting("app_url", origin.replace(/\/$/, ""));
    settings = await getSettings();
  }
  const vapid = await ensureVapid();
  const secrets = await must<{ name: string; updated_at: string }[]>(db().rpc("secret_status"));
  const has = (n: string) => secrets.some((s) => s.name === n) || !!Deno.env.get(n.toUpperCase());
  const cron = await maybe<Row[]>(db().rpc("cron_status"));
  const cronJobs = Array.isArray(cron) ? cron : [];
  const [senders, domains, pushes, leads, stores, templates] = await Promise.all([
    must<Row[]>(db().from("senders").select("id, email, cold_enabled, token_status, paused, domain_id")),
    must<Row[]>(db().from("domains").select("id, domain, is_primary, spf_ok, dkim_ok, dmarc_ok, paused")),
    db().from("push_subscriptions").select("id", { count: "exact", head: true }),
    db().from("leads").select("id", { count: "exact", head: true }),
    db().from("stores").select("id", { count: "exact", head: true }),
    db().from("wa_templates").select("name", { count: "exact", head: true }),
  ]);
  const coldSenders = senders.filter((s) => s.cold_enabled && s.token_status === "ok" && !s.paused).length;
  const dnsOk = domains.filter((d) => !d.is_primary).some((d) => d.spf_ok && d.dkim_ok && d.dmarc_ok);
  const checklist = [
    { key: "domain", label: "Add a secondary sending domain (not your main website domain)", done: domains.some((d) => !d.is_primary) },
    { key: "dns", label: "SPF, DKIM and DMARC pass on a sending domain", done: dnsOk },
    { key: "mailbox", label: "Connect at least one mailbox (Google Workspace or Microsoft 365)", done: senders.length > 0 },
    { key: "cold", label: "Turn on cold sending for a warmed-up mailbox", done: coldSenders > 0 },
    { key: "verifier", label: "Email checking is on (free built-in check; a MillionVerifier key is optional)", done: true },
    { key: "push", label: "Turn on phone notifications", done: (pushes.count ?? 0) > 0 },
    { key: "cron", label: "Start the scheduler", done: cronJobs.length >= 7 && cronJobs.every((j) => j.active !== false) },
    { key: "agent", label: "Create the agent key and connect Claude Duet", done: has("agent_api_key_hash") },
    { key: "backup", label: "Add a free Gemini key for the backup AI (for when Duet stops)", done: has("gemini_api_key") || has("groq_api_key") },
    { key: "whatsapp", label: "WhatsApp: connect the new SIM's number (Cloud API) or keep manual mode", done: settings.whatsapp.send_mode === "manual" || (has("wa_access_token") && !!settings.whatsapp.phone_number_id) },
    { key: "instagram", label: "Instagram: connect @sutra.jewelry so replies come in", done: has("ig_access_token") && !!settings.instagram.ig_user_id },
    { key: "footer", label: "Check the email footer (address and opt-out line)", done: !!settings.footer_text.trim() },
  ];
  return {
    settings,
    vapid_public_key: vapid.publicKey,
    secrets: secrets.map((s) => s.name),
    env_secrets: OWNER_EDITABLE.filter((n) => !secrets.some((s) => s.name === n) && !!Deno.env.get(n.toUpperCase())),
    owner_editable: OWNER_EDITABLE,
    cron: cronJobs,
    counts: { senders: senders.length, cold_senders: coldSenders, domains: domains.length, push_devices: pushes.count ?? 0, leads: leads.count ?? 0, stores: stores.count ?? 0, wa_templates: templates.count ?? 0 },
    checklist,
    connector: {
      mcp_url: `${FUNCTIONS_BASE}/mcp`,
      agent_base_url: `${FUNCTIONS_BASE}/agent`,
      header_name: "authorization",
      header_value_hint: "Bearer <agent key>",
      has_key: has("agent_api_key_hash"),
    },
    webhooks: {
      whatsapp: `${FUNCTIONS_BASE}/whatsapp-webhook`,
      instagram: `${FUNCTIONS_BASE}/instagram-webhook`,
      oauth_redirect: oauthRedirectUri(),
    },
    operator: await operatorView(settings),
    mock_providers: MOCK_PROVIDERS,
  };
}

async function setupCron() {
  const secret = randomToken(32);
  await setSecret("cron_secret", secret);
  // setup_cron adds /functions/v1/cron itself, so it gets the project URL.
  const projectUrl = FUNCTIONS_BASE.replace(/\/functions\/v1$/, "");
  const result = await must<Row>(db().rpc("setup_cron", { p_base_url: projectUrl, p_secret: secret }));
  await logEvent("cron_setup", "owner", { base: FUNCTIONS_BASE });
  return result;
}

async function saveSecret({ p }: Ctx) {
  const name = String(p.name ?? "") as SecretName;
  if (!OWNER_EDITABLE.includes(name)) throw new HttpError(400, "This key can't be set here");
  const value = typeof p.value === "string" ? p.value.trim() : "";
  await setSecret(name, value || null);
  await logEvent(value ? "secret_set" : "secret_cleared", "owner", { name });
  // A new free AI key gets a fresh try at once (after a daily limit or a rejected key).
  if (name === "gemini_api_key") await clearProviderRest("gemini");
  if (name === "groq_api_key") await clearProviderRest("groq");
  return { ok: true, name, set: !!value };
}

async function newAgentKey() {
  const key = `sutra_${randomToken(32)}`;
  await setSecret("agent_api_key_hash", await sha256Hex(key));
  await logEvent("agent_key_created", "owner", {});
  return {
    key,
    shown_once: true,
    mcp_url: `${FUNCTIONS_BASE}/mcp`,
    header_name: "authorization",
    header_value: `Bearer ${key}`,
  };
}

async function revokeAgentKey() {
  await setSecret("agent_api_key_hash", null);
  await logEvent("agent_key_revoked", "owner", {});
  return { ok: true };
}

async function oauthStart({ p }: Ctx) {
  const provider = p.provider === "microsoft365" ? "microsoft365" : p.provider === "gmail" ? "gmail" : null;
  if (!provider) throw new HttpError(400, "provider must be gmail or microsoft365");
  const settings = await getSettings();
  const clientId = provider === "gmail" ? settings.google_oauth.client_id : settings.microsoft_oauth.client_id;
  const secret = await getSecret(provider === "gmail" ? "google_client_secret" : "microsoft_client_secret");
  if (!clientId || !secret) {
    throw new HttpError(409, `Add the ${provider === "gmail" ? "Google" : "Microsoft"} OAuth client ID and secret in Settings → Mailboxes first`);
  }
  const hint = opt(p.login_hint) ?? null;
  // A company's own Microsoft app only signs in people of its own tenant, and "common" is refused for it.
  // The mailbox's domain names that tenant, so use it when no tenant is set.
  const domain = hint?.includes("@") ? hint.split("@")[1].toLowerCase() : null;
  if (provider === "microsoft365" && domain && (!settings.microsoft_oauth.tenant || settings.microsoft_oauth.tenant === "common")) {
    await setSetting("microsoft_oauth", { ...settings.microsoft_oauth, tenant: domain });
  }
  return { url: await oauthStartUrl(provider, await makeState(provider, hint), hint) };
}

async function testMailbox({ p, owner }: Ctx) {
  const sender = await maybe<{ id: string; email: string; provider: "gmail" | "microsoft365" | "mock"; display_name: string | null; signature: string | null }>(
    db().from("senders").select("id, email, provider, display_name, signature").eq("id", id(p.sender_id, "sender_id")).maybeSingle(),
  );
  if (!sender) throw new HttpError(404, "Mailbox not found");
  const to = opt(p.to) ?? owner.email;
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new HttpError(400, "Give an address to send the test to");
  const sent = await sendEmail(sender, {
    to,
    subject: "SUTRA Command Center: mailbox test",
    text: withFooter(`This is a test from ${sender.email}. If you can read this, the mailbox can send.`, sender.signature, null),
  });
  await logEvent("mailbox_test", "owner", { sender: sender.email, to });
  return { ok: true, external_id: sent.externalId };
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

async function previewCampaign({ p }: Ctx) {
  const campaignId = id(p.campaign_id, "campaign_id");
  const campaign = await must<Row>(db().from("campaigns").select("*").eq("id", campaignId).single());
  const steps = await must<Step[]>(db().from("sequence_steps").select("*").eq("campaign_id", campaignId).order("step_no"));
  const settings = await getSettings();
  const filter = (campaign.segment_filter ?? {}) as Row;
  const count = await must<number>(db().rpc("count_matching_leads", { p: filter }));
  const sample = await must<Lead[]>(db().rpc("leads_matching_filter", { p: filter }).limit(Math.min(Number(p.count ?? 5), 10)));
  const senderIds = (campaign.sender_ids as string[] | null) ?? [];
  let senderQuery = db().from("senders").select("id, email, display_name, signature").eq("cold_enabled", true);
  if (senderIds.length) senderQuery = senderQuery.in("id", senderIds);
  const senders = await must<{ id: string; email: string; display_name: string | null; signature: string | null }[]>(senderQuery.limit(10));
  const previews = sample.map((lead, i) => {
    const sender = senders.length ? senders[i % senders.length] : null;
    const ctx = buildContext(lead, sender, { wholesale_link: settings.wholesale_link, owner_name: settings.owner_name });
    return {
      lead: { id: lead.id, store_name: lead.store_name, contact_name: lead.contact_name, city: lead.city, country: lead.country, email: lead.email, instagram_handle: lead.instagram_handle, phone_e164: lead.phone_e164 },
      sender: sender?.email ?? null,
      steps: steps.map((s) => {
        const body = render(s.body_template, ctx);
        return {
          step_no: s.step_no,
          channel: s.channel,
          day_offset: s.day_offset,
          subject: s.channel === "email" ? (s.is_followup_in_thread && s.step_no > 1 ? "Re: (first email's subject)" : render(s.subject_template, ctx)) : null,
          body: s.channel === "email" ? withFooter(body, sender?.signature ?? null, settings.footer_text) : body,
        };
      }),
    };
  });
  const lint = steps.map((s) => ({ step_no: s.step_no, issues: lintStep(s) }));
  return { matching: count, previews, lint, senders: senders.map((s) => s.email) };
}

async function launch({ p }: Ctx) {
  const campaignId = id(p.campaign_id, "campaign_id");
  const settings = await getSettings();
  if (settings.kill_switch) throw new HttpError(409, "The kill switch is on. Turn it off before launching.");
  const campaign = await must<Row>(db().from("campaigns").select("id, name, status").eq("id", campaignId).single());
  if (campaign.status === "running") throw new HttpError(409, "This campaign is already running");
  if (campaign.status === "done") throw new HttpError(409, "This campaign is finished");
  const steps = await must<Step[]>(db().from("sequence_steps").select("*").eq("campaign_id", campaignId).order("step_no"));
  if (!steps.length) throw new HttpError(400, "Add at least one step first");
  // Everything but the length hint blocks a launch.
  const blocking = steps.flatMap((s) => lintStep(s).filter((m) => !m.includes("keep the first email under")));
  if (blocking.length) throw new HttpError(400, blocking.join("\n"));
  if (steps.some((s) => s.channel === "email")) {
    const { count } = await db().from("senders").select("id", { count: "exact", head: true }).eq("cold_enabled", true).eq("paused", false).eq("token_status", "ok");
    if (!count && !MOCK_PROVIDERS) throw new HttpError(409, "No mailbox has cold sending turned on yet (Settings → Mailboxes)");
  }
  const result = await must<Row>(db().rpc("launch_campaign", { p_campaign_id: campaignId }));
  await logEvent("campaign_launched", "owner", { campaign_id: campaignId, name: campaign.name, ...result });
  return result;
}

async function setCampaignStatus({ p }: Ctx, status: "paused" | "running" | "done") {
  const campaignId = id(p.campaign_id, "campaign_id");
  const c = await must<Row>(db().from("campaigns").select("status").eq("id", campaignId).single());
  if (status === "running" && c.status !== "paused") throw new HttpError(409, "Only a paused campaign can be resumed. Use Launch for a draft.");
  await must(db().from("campaigns").update({ status }).eq("id", campaignId));
  if (status === "done") {
    await db().from("enrollments").update({ status: "stopped" }).eq("campaign_id", campaignId).eq("status", "active");
    await db().from("messages").update({ status: "cancelled", error: "Campaign ended" }).eq("campaign_id", campaignId).eq("status", "queued");
  }
  await logEvent(`campaign_${status}`, "owner", { campaign_id: campaignId });
  return { ok: true, status };
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

async function generateDraft({ p }: Ctx) {
  if (!(await aiStatus()).keys_saved) throw new HttpError(409, "Add a free Gemini key in Settings → Backup, use a quick reply, or ask Duet to write the draft");
  const thread = await must<{ id: string; lead_id: string; channel: "email" | "whatsapp" | "instagram"; subject: string | null }>(
    db().from("threads").select("id, lead_id, channel, subject").eq("id", id(p.thread_id, "thread_id")).single(),
  );
  const lead = await must<Lead>(db().from("leads").select("*").eq("id", thread.lead_id).single());
  let row: Row | null;
  try {
    row = (await writeAiDraft(thread, lead, await history(lead.id))).row;
  } catch (e) {
    const d = describeAiError(e);
    if (d.kind === "account") {
      await noteAiFailure(e);
      throw new HttpError(429, `${d.message} Meanwhile, use a quick reply or ask Duet.`);
    }
    if (d.kind === "thread") throw new HttpError(502, "The free AI couldn't write a draft for this one. Write it yourself, use a quick reply or ask Duet.");
    throw new HttpError(503, "The free AI is busy just now. Try again in a minute, or use a quick reply.");
  }
  if (!row) throw new HttpError(422, "The AI thinks this message needs no answer. Write one yourself if you'd like to reply.");
  return row;
}

/** The owner's follow-up limits: a mailbox's daily follow-up allowance, WhatsApp's, and the nudge timing. */
async function setFollowupLimits({ p }: Ctx) {
  const out: Row = {};
  if (p.sender_id !== undefined) {
    const v = p.followup_cap === null || p.followup_cap === "" ? null : Math.round(Number(p.followup_cap));
    if (v !== null && !(v >= 0 && v <= 200)) throw new HttpError(400, "Follow-ups per day must be between 0 and 200");
    await must(db().from("senders").update({ followup_cap: v }).eq("id", id(p.sender_id, "sender_id")));
    out.followup_cap = v;
  }
  const nums: [string, number, number][] = [["wa_followup_cap", 0, 200], ["nudge_after_days", 1, 30], ["nudge_max", 0, 5]];
  for (const [key, min, max] of nums) {
    if (p[key] === undefined) continue;
    const v = Math.round(Number(p[key]));
    if (!(v >= min && v <= max)) throw new HttpError(400, `${key} must be between ${min} and ${max}`);
    await setSetting(key as never, v as never);
    out[key] = v;
  }
  await logEvent("followup_limits_changed", "owner", out);
  return out;
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const ACTIONS: Record<string, (c: Ctx) => Promise<unknown>> = {
  status,
  setup_cron: setupCron,
  set_secret: saveSecret,
  regenerate_agent_key: newAgentKey,
  revoke_agent_key: revokeAgentKey,
  oauth_start: oauthStart,
  test_mailbox: testMailbox,
  test_push: async () => await notify({ type: "test", title: "SUTRA notifications work", body: "You'll get replies, drafts and alerts here.", url: "/" }, { force: true }),
  test_telegram: async () => await testTelegram(),

  default_steps: async () => ({ steps: DEFAULT_STEPS }),
  lint_steps: async ({ p }) => rows(p.steps, 20).map((s) => ({ step_no: s.step_no, issues: lintStep(s as never) })),
  create_campaign: async ({ p }) => await core.createCampaign(p as never, "owner"),
  preview_campaign: previewCampaign,
  launch_campaign: launch,
  pause_campaign: (c) => setCampaignStatus(c, "paused"),
  resume_campaign: (c) => setCampaignStatus(c, "running"),
  end_campaign: (c) => setCampaignStatus(c, "done"),

  send_draft: async ({ p }) => await sendDraft(id(p.draft_id, "draft_id"), "owner", "app", { body: opt(p.body) ?? null, subject: opt(p.subject) ?? null }),
  skip_draft: async ({ p }) => await core.skipDraft(id(p.draft_id, "draft_id"), "owner"),
  send_reply: async ({ p }) => {
    const channel = p.channel === "whatsapp" || p.channel === "instagram" ? p.channel : p.channel === "email" ? "email" : null;
    if (!channel) throw new HttpError(400, "channel must be email, whatsapp or instagram");
    return await sendReply({ leadId: id(p.lead_id, "lead_id"), channel, body: text(p.body, "Message"), subject: opt(p.subject) ?? null, actor: "owner", approvedVia: "app" });
  },
  generate_draft: generateDraft,
  operator_check: async () => await operatorWatch(),
  classify: async ({ p }) => await core.classifyMessage(id(p.message_id, "message_id"), String(p.classification ?? ""), "owner"),
  mark_read: async ({ p }) => {
    await must(db().from("threads").update({ unread_count: 0 }).eq("id", id(p.thread_id, "thread_id")));
    return { ok: true };
  },

  import_leads: async ({ p }) => await importLeads(rows(p.rows, 2000), "owner", opt(p.source) ?? "csv"),
  import_stores: async ({ p }) => await importStores(rows(p.rows, 2000), "owner", "owner", opt(p.source) ?? null),
  update_store: async ({ p }) => await core.patchStore(id(p.store_id, "store_id"), (p.patch ?? {}) as Row, "owner"),
  push_stores: async ({ p }) => await core.pushStores(p.store_ids, opt(p.campaign_id) ?? null, "owner"),
  update_lead: async ({ p }) => await core.updateLead(id(p.lead_id, "lead_id"), (p.patch ?? {}) as Row, "owner"),

  queue: async ({ p }) => await core.queueItems(p.channel === "whatsapp" ? "whatsapp" : "instagram"),
  log_touch: async ({ p }) => await core.logTouch({ message_id: opt(p.message_id), lead_id: opt(p.lead_id), channel: String(p.channel ?? ""), body: opt(p.body) }, "owner"),
  skip_queue_item: async ({ p }) => await core.skipQueued(id(p.message_id, "message_id"), "owner"),
  capacity: async () => await core.capacity(),
  replies_overview: async ({ p }) => await repliesOverview((["today", "yesterday", "week"].includes(String(p.range)) ? p.range : "today") as ReplyRange),
  plan_overview: async () => await planOverview(),
  followups_overview: async () => await followupsOverview(),
  set_followup_limits: setFollowupLimits,
  check_nudges: async () => await createNudges(),
  set_draft_line_sheet: async ({ p }) => await must(db().from("drafts").update({ attach_line_sheet: p.attach === true })
    .eq("id", id(p.draft_id, "draft_id")).eq("status", "waiting").neq("channel", "instagram").select("id, attach_line_sheet").single()),
  stats: async ({ p }) => await core.stats({ group_by: opt(p.group_by), range: opt(p.range) }),

  pause: async ({ p }) => await core.pause(p as never, "owner"),
  resume: async ({ p }) => await core.resume(p as never, "owner"),

  dns_check: async ({ p }) => await runDnsChecks(opt(p.domain_id)),
  verify_now: async () => await verifyPending(50),
  wa_sync_templates: async () => ({ synced: await syncTemplates() }),
  wa_refresh_status: async () => await refreshPhoneStatus(),
  run_job: async ({ p }) => {
    const job = String(p.job ?? "");
    if (!(JOBS as readonly string[]).includes(job)) throw new HttpError(400, `job must be one of ${JOBS.join(", ")}`);
    return await runJob(job);
  },
};

export const handler = wrap(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "Use POST");
  const owner = await requireOwner(req);
  const p = await readJson<Row>(req);
  const action = String(p.action ?? "");
  const fn = ACTIONS[action];
  if (!fn) throw new HttpError(400, `Unknown action: ${action}`);
  return json(await fn({ req, owner, p }) ?? { ok: true });
}, { cors: true });
