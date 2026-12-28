// Tools the SUTRA connector offers to Claude / Claude Duet (MCP).
import * as core from "../_shared/agentcore.ts";
import { CLASSES } from "../_shared/ai.ts";
import { HttpError } from "../_shared/http.ts";
import { editQueuedEmail, emailReport, type EmailRange, holdQueuedEmail } from "../_shared/emaildesk.ts";
import { planOverview } from "../_shared/plan.ts";
import { followupsOverview, repliesOverview, type ReplyRange } from "../_shared/followups.ts";

type Args = Record<string, unknown>;
type Schema = Record<string, unknown>;

export interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Schema;
  annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: Args) => Promise<unknown>;
}

const channel = { type: "string", enum: ["email", "whatsapp", "instagram"] };
const region = { type: "string", enum: ["india", "international"] };
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: "object", properties, required, additionalProperties: false });
const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const STORE_SCHEMA: Schema = {
  type: "object",
  description: "One jewellery retailer. Only real jewellery stores (no fashion/concept stores, manufacturers, wholesalers, gold-only jewellers, imitation resellers or marketplaces).",
  properties: {
    name: { type: "string" }, segment: { type: "string" }, region, country: { type: "string" }, state: { type: "string" },
    city: { type: "string" }, address: { type: "string" }, website: { type: "string" }, google_maps_url: { type: "string" },
    instagram_handle: { type: "string" }, instagram_followers: { type: "integer" },
    instagram_last_post_date: { type: "string", description: "YYYY-MM-DD of the latest post" },
    contact_name: { type: "string" }, email: { type: "string" },
    email_source_url: { type: "string", description: "Page where the email was found (prefer the official site)" },
    phone_e164: { type: "string", description: "Phone, ideally +countrycode format" },
    phone_type: { type: "string", enum: ["mobile", "landline", "unknown"] },
    whatsapp_status: { type: "string", enum: ["not_found", "likely", "listed", "confirmed", "not_on_whatsapp"] },
    whatsapp_source_url: { type: "string" },
    instagram_status: { type: "string", enum: ["not_found", "found", "verified_active", "inactive", "dms_closed"] },
    store_type: { type: "string", enum: ["jewellery_store", "silver_jewellery_store", "indian_ethnic_jeweller", "fine_demi_fine", "online_jeweller"] },
    sells_silver: { type: "string", enum: ["yes", "likely", "unknown", "no"] },
    silver_evidence_url: { type: "string" }, fit_notes: { type: "string" }, fit_score: { type: "integer", minimum: 0, maximum: 100 },
    source: { type: "string", enum: ["google_maps", "instagram", "website", "directory", "stockist_page", "marketplace", "other"] },
    evidence_urls: { type: "array", items: { type: "string" } }, notes: { type: "string" },
    legit_checks: {
      type: "object",
      description: "true/false for each check you actually verified; leave a key out if not checked yet",
      properties: {
        website_store: { type: "boolean", description: "Has its own working website or online store" },
        listing_address: { type: "boolean", description: "Google/directory listing with a physical address" },
        instagram_active: { type: "boolean", description: "Posted on Instagram within 90 days" },
        jewellery_retailer: { type: "boolean", description: "Is a jewellery retailer (false = not a jewellery store)" },
        contact_official: { type: "boolean", description: "Email/phone found on the official site or listing" },
        not_manufacturer: { type: "boolean", description: "false if it is a manufacturer/wholesaler" },
      },
      additionalProperties: false,
    },
  },
  required: ["name"],
  additionalProperties: false,
};

const LEAD_SCHEMA: Schema = {
  type: "object",
  properties: {
    store_name: { type: "string" }, contact_name: { type: "string" }, segment: { type: "string" }, region,
    country: { type: "string" }, city: { type: "string" }, email: { type: "string" }, phone: { type: "string" },
    instagram_handle: { type: "string" }, website: { type: "string" }, published_whatsapp: { type: "boolean" },
    fit_score: { type: "integer", minimum: 0, maximum: 5 }, fit_reason: { type: "string" },
    custom_line: { type: "string", description: "One personal opening line used in the first email" },
    source: { type: "string" }, notes: { type: "string" }, tags: { type: "array", items: { type: "string" } },
  },
  required: ["store_name"],
  additionalProperties: false,
};

const STEP_SCHEMA: Schema = {
  type: "object",
  properties: {
    step_no: { type: "integer", minimum: 1 },
    channel: { type: "string", enum: ["email", "whatsapp", "instagram", "social"] },
    day_offset: { type: "integer", minimum: 0 },
    subject_template: { type: "string" }, body_template: { type: "string" },
    wa_template_name: { type: "string" }, wa_template_lang: { type: "string" },
    wa_template_params: { type: "array", items: { type: "string" } },
    is_followup_in_thread: { type: "boolean" },
  },
  required: ["step_no", "channel", "day_offset"],
  additionalProperties: false,
};

function s(v: unknown): string | undefined {
  return v === undefined || v === null || v === "" ? undefined : String(v);
}
function n(v: unknown): number | undefined {
  return typeof v === "number" ? v : v === undefined ? undefined : Number(v);
}

export const TOOLS: Tool[] = [
  {
    name: "get_summary", title: "Today's summary", annotations: READ,
    description: "Today's numbers: touches vs target, sent per channel, replies, threads waiting, drafts waiting, DM/WhatsApp queue sizes, research progress, and whether anything is paused. Call this first.",
    inputSchema: obj({}), run: () => core.summary(),
  },
  {
    name: "todays_plan", title: "Today's plan", annotations: READ,
    description: "Start here. What needs attention now (stopped mailbox, replies waiting, WhatsApp not started), exactly who gets the next emails and WhatsApp messages in order, today's counts against the limits, a 14-day forecast, and the date by which every waiting store will have had its first message at today's limits. Do the alerts first, top to bottom, then replies, then the WhatsApp queue.",
    inputSchema: obj({}),
    run: () => planOverview(),
  },
  {
    name: "email_report", title: "Everything about email", annotations: READ,
    description: "The full email picture for today, yesterday or the last 7 days: each email sent (store, address, subject, time, first email / follow-up / answer, whether it bounced and the server's reason, or got a reply), what couldn't be sent, every email reply, the next emails in the order they go, any held back, and each mailbox's state, limits, next send time and bounces. Ends with `summary`. Use it whenever the owner asks about emails, and in the morning and evening reports.",
    inputSchema: obj({ range: { type: "string", enum: ["today", "yesterday", "week"], description: "Default today" }, full_text: { type: "boolean", description: "Whole email texts instead of the first lines" } }),
    run: (a) => emailReport((["today", "yesterday", "week"].includes(String(a.range)) ? a.range : "today") as EmailRange, a.full_text === true),
  },
  {
    name: "edit_queued_email", title: "Change an email before it goes", annotations: WRITE,
    description: "Change the subject or text of an email still waiting to go (message_id from email_report.next). Show the owner the new text first and call this only on his yes. Keep {sender_first_name}: it becomes his name. The footer and signature are added by the app. To drop an email use skip_queue_item.",
    inputSchema: obj({ message_id: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, owner_approved: { type: "boolean", description: "Must be true: the owner approved this exact text" } }, ["message_id", "owner_approved"]),
    run: (a) => {
      if (a.owner_approved !== true) throw new HttpError(400, "Show the owner the new text and get his yes first");
      return editQueuedEmail({ message_id: String(a.message_id), subject: s(a.subject), body: s(a.body) }, "agent");
    },
  },
  {
    name: "hold_queued_email", title: "Hold an email back", annotations: WRITE,
    description: "Hold a waiting email for some days (0 = let it go now, in its normal turn). Use when the owner asks to wait with a store.",
    inputSchema: obj({ message_id: { type: "string" }, days: { type: "number", minimum: 0, maximum: 60 } }, ["message_id", "days"]),
    run: (a) => holdQueuedEmail({ message_id: String(a.message_id), days: Number(a.days) }, "agent"),
  },
  {
    name: "replies_today", title: "Who replied (with answers to approve)", annotations: READ,
    description: "Every store that replied (email + WhatsApp + Instagram) today, yesterday or this week: what each wrote, what they want (one line), whether it's answered, and the answer drafted for it (draft id, text). Ends with `summary`, a plain-English wrap-up. Use it when the owner asks who replied / for the replies: show each store with its draft, then the summary, and ask which to send. Send only the ones he says yes to (send_approved_draft). A store in state needs_draft has no draft yet: write one with create_reply_draft first.",
    inputSchema: obj({ range: { type: "string", enum: ["today", "yesterday", "week"], description: "Default today" } }),
    run: (a) => repliesOverview((["today", "yesterday", "week"].includes(String(a.range)) ? a.range : "today") as ReplyRange),
  },
  {
    name: "followups_today", title: "Follow-ups (email + WhatsApp)", annotations: READ,
    description: "The follow-up picture: today's counts (new vs follow-ups, email and WhatsApp, against their separate daily limits), follow-ups going out today, those scheduled for the next 7 days, and every store that replied: who we're waiting on, when it gets a nudge, and any nudge drafted for the owner's OK. Ends with `summary`. Automatic sequence follow-ups need no approval; nudges to stores that replied do: show them and send only on his yes (send_approved_draft).",
    inputSchema: obj({}),
    run: () => followupsOverview(),
  },
  {
    name: "set_line_sheet_link", title: "Set the line-sheet link", annotations: WRITE,
    description: "Save the Google Drive link of the current line-sheet PDF (shared 'anyone with the link') in Settings. The app attaches this PDF to email replies; the link itself is never sent to a store. Use it when the owner gives you a new line-sheet link.",
    inputSchema: obj({ link: { type: "string", description: "https://drive.google.com/file/d/<id>/view..." } }, ["link"]),
    run: (a) => core.setLineSheetLink(String(a.link ?? ""), "agent"),
  },
  {
    name: "list_conversations", title: "List conversations", annotations: READ,
    description: "Threads (newest reply first) with their last messages and any waiting draft. Use needs_action=true to get replies that still need an answer.",
    inputSchema: obj({
      needs_action: { type: "boolean", description: "Only threads waiting for a reply (default true)" },
      channel, unread_only: { type: "boolean" }, region,
      limit: { type: "integer", minimum: 1, maximum: 50 }, messages_per_thread: { type: "integer", minimum: 1, maximum: 20 },
    }),
    run: (a) => core.listThreads({
      needs_action: a.needs_action === undefined ? true : !!a.needs_action, channel: s(a.channel), unread_only: !!a.unread_only,
      region: s(a.region), limit: n(a.limit), messages_per_thread: n(a.messages_per_thread),
    }),
  },
  {
    name: "get_conversation", title: "Open a conversation", annotations: READ,
    description: "Full history with one lead across email, WhatsApp and Instagram, the lead's profile, waiting drafts, and whether the 24-hour WhatsApp/Instagram reply window is open.",
    inputSchema: obj({ thread_id: { type: "string" } }, ["thread_id"]),
    run: (a) => core.getThread(String(a.thread_id)),
  },
  {
    name: "classify_reply", title: "Classify a reply", annotations: WRITE,
    description: "Set the category of an inbound message. unsubscribe = stop all contact (do-not-contact); interested = stage Interested; not_now = pause 60 days; auto_reply = out-of-office or a shop's automatic greeting: its follow-ups carry on (or start again) and the drafted answer is dropped.",
    inputSchema: obj({
      message_id: { type: "string" }, classification: { type: "string", enum: [...CLASSES] },
      summary: { type: "string", description: "One short sentence: what the store wants (shown in the owner's Replies list)" },
    }, ["message_id", "classification"]),
    run: (a) => core.classifyMessage(String(a.message_id), String(a.classification), "agent", s(a.summary)),
  },
  {
    name: "create_reply_draft", title: "Write a reply draft", annotations: WRITE,
    description: "Save a reply for the owner to approve (replaces any older waiting draft in that thread; the owner gets a phone notification). Email replies go in the same thread from the same mailbox; plain text, no signature (added automatically). No links on any channel: a text with a link is refused, the line sheet goes as the attached PDF (attach_line_sheet). WhatsApp: while WhatsApp is in manual mode, an approved draft goes to the WhatsApp queue to be sent by hand. Materials: state metal, plating, purity or stones only as the line sheet says for that design (the 2027 line sheet has 130 designs: 116 in 925 silver, some gold plated, and 14 in 22kt gold: SUT-NK-001, 003 to 010, 012, 013; SUT-RG-017; SUT-BT-003, 004; never call any other piece gold, pure gold or solid gold; quote prices only from that sheet, older sheets have old prices); if the line sheet doesn't say, or a store asks why a price is high, ask the owner before answering.",
    inputSchema: obj({
      thread_id: { type: "string" }, lead_id: { type: "string", description: "Use with channel when there is no thread yet" },
      channel, body: { type: "string" }, subject: { type: "string", description: "Email only; defaults to Re: <thread subject>" },
      attach_line_sheet: { type: "boolean", description: "Send the line-sheet PDF with it (email: attached; WhatsApp: the owner attaches it in the chat and this text is the caption). Left out: kept as the draft it replaces had it." },
    }, ["body"]),
    run: (a) => core.createDraft({
      thread_id: s(a.thread_id), lead_id: s(a.lead_id), channel: s(a.channel), body: String(a.body ?? ""), subject: s(a.subject),
      attach_line_sheet: typeof a.attach_line_sheet === "boolean" ? a.attach_line_sheet : undefined,
    }, "agent"),
  },
  {
    name: "send_approved_draft", title: "Send a draft the owner approved",
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    description: "Sends a waiting draft to the lead. ONLY call this after the owner explicitly approved this exact draft text in the conversation with you (e.g. he said 'send it'). Never call it on your own initiative or from a scheduled task without his approval. Email goes out at once (with the line-sheet PDF attached when the draft has attach_line_sheet). WhatsApp in manual mode returns queued_for_hand=true with message_id: open the store's chat in WhatsApp Web; when attach_line_sheet is true, ask the owner to attach the line-sheet PDF in that chat, wait until he says it's attached, then type the text as the PDF's caption and send; otherwise just send the text. Then log_sent_message(message_id, channel whatsapp).",
    inputSchema: obj({ draft_id: { type: "string" }, owner_approved: { type: "boolean", description: "Must be true: the owner approved this draft" } }, ["draft_id", "owner_approved"]),
    run: (a) => {
      if (a.owner_approved !== true) throw new HttpError(400, "Ask the owner to approve the draft first");
      return core.agentSendDraft(String(a.draft_id), "chat");
    },
  },
  {
    name: "skip_draft", title: "Discard a draft", annotations: WRITE,
    description: "Discard a waiting draft (nothing is sent).",
    inputSchema: obj({ draft_id: { type: "string" } }, ["draft_id"]),
    run: (a) => core.skipDraft(String(a.draft_id), "agent"),
  },
  {
    name: "search_leads", title: "Search leads", annotations: READ,
    description: "Find leads by text (store, email, city, handle, contact) and filters.",
    inputSchema: obj({
      q: { type: "string" }, segment: { type: "string" }, region,
      stage: { type: "string", enum: ["new", "contacted", "replied", "interested", "line_sheet_sent", "trial_order", "ordered", "reordered", "not_interested", "paused"] },
      email_status: { type: "string", enum: ["unverified", "ok", "catch_all", "invalid", "unsubscribed", "unknown"] },
      limit: { type: "integer", minimum: 1, maximum: 200 }, offset: { type: "integer", minimum: 0 },
    }),
    run: (a) => core.searchLeads({ q: s(a.q), segment: s(a.segment), region: s(a.region), stage: s(a.stage), email_status: s(a.email_status), limit: n(a.limit), offset: n(a.offset) }),
  },
  {
    name: "get_lead", title: "Lead details", annotations: READ,
    description: "A lead's profile, every message in and out (timeline), deals and sequence status.",
    inputSchema: obj({ lead_id: { type: "string" } }, ["lead_id"]),
    run: (a) => core.getLead(String(a.lead_id)),
  },
  {
    name: "update_lead", title: "Update a lead", annotations: WRITE,
    description: "Change a lead's stage, notes or details. do_not_contact can only be set to true (stop contact).",
    inputSchema: obj({
      lead_id: { type: "string" },
      stage: { type: "string", enum: ["new", "contacted", "replied", "interested", "line_sheet_sent", "trial_order", "ordered", "reordered", "not_interested", "paused"] },
      notes: { type: "string" }, contact_name: { type: "string" }, custom_line: { type: "string" }, segment: { type: "string" },
      fit_score: { type: "integer", minimum: 0, maximum: 5 }, fit_reason: { type: "string" }, instagram_handle: { type: "string" },
      phone_e164: { type: "string" }, email: { type: "string" }, website: { type: "string" }, city: { type: "string" },
      country: { type: "string" }, tags: { type: "array", items: { type: "string" } },
      next_action_at: { type: "string", description: "ISO date-time for a follow-up reminder" },
      do_not_contact: { type: "boolean", enum: [true] },
    }, ["lead_id"]),
    run: (a) => {
      const { lead_id, ...patch } = a;
      return core.updateLead(String(lead_id), patch, "agent");
    },
  },
  {
    name: "import_leads", title: "Import leads", annotations: WRITE,
    description: "Add up to 500 leads. Duplicates (same email, phone, Instagram handle or website) are skipped. New emails are verified automatically before any email is sent.",
    inputSchema: obj({ leads: { type: "array", items: LEAD_SCHEMA, maxItems: 500 }, source: { type: "string" } }, ["leads"]),
    run: (a) => core.bulkLeads(a.leads, "agent", s(a.source) ?? "duet"),
  },
  {
    name: "get_queue", title: "Today's manual queue", annotations: READ,
    description: "Instagram DMs (or manual WhatsApp messages) due today, within today's cap: lead, profile link or wa.me link, and the message to send. After sending one by hand, call log_sent_message.",
    inputSchema: obj({ channel: { type: "string", enum: ["instagram", "whatsapp"] } }, ["channel"]),
    run: (a) => core.queueItems(a.channel === "whatsapp" ? "whatsapp" : "instagram"),
  },
  {
    name: "log_sent_message", title: "Log a DM / WhatsApp sent by hand", annotations: WRITE,
    description: "Record an Instagram DM or WhatsApp message that was sent manually (it moves the lead's sequence on). Pass the queue item's message_id, or lead_id.",
    inputSchema: obj({
      message_id: { type: "string" }, lead_id: { type: "string" }, channel: { type: "string", enum: ["instagram", "whatsapp"] },
      body: { type: "string", description: "The text actually sent, if different" }, sent_at: { type: "string" },
    }, ["channel"]),
    run: (a) => core.logTouch({ message_id: s(a.message_id), lead_id: s(a.lead_id), channel: String(a.channel), body: s(a.body), sent_at: s(a.sent_at) }, "agent"),
  },
  {
    name: "log_received_message", title: "Log a reply read by hand", annotations: WRITE,
    description: "Record a reply a store sent on WhatsApp (or Instagram) that you read by hand. It counts in the reply rate, shows in the inbox as needing action, and stops that store's follow-ups at once. Then classify_reply and create_reply_draft as for any reply.",
    inputSchema: obj({
      lead_id: { type: "string" }, channel: { type: "string", enum: ["whatsapp", "instagram"] },
      body: { type: "string", description: "The reply's text, exactly as the store wrote it" },
      received_at: { type: "string", description: "When it arrived (ISO date-time); default now" },
    }, ["lead_id", "channel", "body"]),
    run: (a) => core.logReply({ lead_id: String(a.lead_id), channel: String(a.channel), body: String(a.body), received_at: s(a.received_at) }, "agent"),
  },
  {
    name: "skip_queue_item", title: "Skip a queue item", annotations: WRITE,
    description: "Skip a queued DM/WhatsApp item (e.g. DMs closed); the sequence moves on.",
    inputSchema: obj({ message_id: { type: "string" } }, ["message_id"]),
    run: (a) => core.skipQueued(String(a.message_id), "agent"),
  },
  {
    name: "create_campaign_draft", title: "Draft a campaign", annotations: WRITE,
    description: "Create a campaign in Draft (uses the default SUTRA 6-step sequence unless steps are given). It never starts by itself: the owner reviews and launches it in the app.",
    inputSchema: obj({
      name: { type: "string" },
      segment_filter: {
        type: "object",
        description: "Which leads: segments, regions, countries, cities, stages, sources, tags (arrays), min_fit, require_email/require_instagram/require_whatsapp (booleans)",
        additionalProperties: true,
      },
      notes: { type: "string" }, steps: { type: "array", items: STEP_SCHEMA },
    }, ["name"]),
    run: (a) => core.createCampaign({ name: String(a.name), segment_filter: a.segment_filter as Args | undefined, notes: s(a.notes), steps: a.steps as never }, "agent"),
  },
  {
    name: "pause_sending", title: "Pause sending", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    description: "Pause a mailbox (sender), a domain, a channel, the Instagram DM queue (dm_queue, e.g. after an Instagram warning; default 48 h) or everything (all = kill switch). The owner is notified.",
    inputSchema: obj({
      scope: { type: "string", enum: ["sender", "domain", "channel", "dm_queue", "all"] }, id: { type: "string" }, channel,
      reason: { type: "string" }, hours: { type: "integer", minimum: 1, maximum: 336 },
    }, ["scope", "reason"]),
    run: (a) => core.pause({ scope: String(a.scope), id: s(a.id), channel: s(a.channel), reason: s(a.reason), hours: n(a.hours) }, "agent"),
  },
  {
    name: "resume_sending", title: "Resume sending", annotations: WRITE,
    description: "Undo a pause you made. A mailbox the system paused (bounces, refusals): tell the owner the reason and resume with owner_approved=true only on his yes. A block on our own address, a DNS pause and the kill switch can only be lifted by the owner in the app.",
    inputSchema: obj({ scope: { type: "string", enum: ["sender", "domain", "channel", "dm_queue"] }, id: { type: "string" }, channel, owner_approved: { type: "boolean", description: "The owner said yes to resuming, after hearing the reason" } }, ["scope"]),
    run: (a) => core.resume({ scope: String(a.scope), id: s(a.id), channel: s(a.channel), owner_approved: a.owner_approved === true }, "agent"),
  },
  {
    name: "get_capacity", title: "Capacity and limits", annotations: READ,
    description: "Today's sending capacity and usage per mailbox, domain and channel, WhatsApp tier and quality, and the 65/35 India/international progress.",
    inputSchema: obj({}), run: () => core.capacity(),
  },
  {
    name: "get_stats", title: "Results", annotations: READ,
    description: "Reply and positive rates grouped by segment, subject line, sequence step, region or channel.",
    inputSchema: obj({
      group_by: { type: "string", enum: ["segment", "subject", "step", "region", "channel"] },
      range: { type: "string", enum: ["today", "7d", "30d", "all"] },
    }),
    run: (a) => core.stats({ group_by: s(a.group_by), range: s(a.range) }),
  },
  {
    name: "research_summary", title: "Research progress", annotations: READ,
    description: "Store research today vs target (default 60 completed/day, 65/35 India/international), suspicious stores waiting for the owner, and stores ready to contact.",
    inputSchema: obj({}), run: () => core.researchSummary(),
  },
  {
    name: "stores_todo", title: "Stores to finish", annotations: READ,
    description: "Stores still being researched (best fit first, keeping the 65/35 mix), with what is missing.",
    inputSchema: obj({ limit: { type: "integer", minimum: 1, maximum: 200 } }),
    run: (a) => core.storesTodo(n(a.limit) ?? 50),
  },
  {
    name: "list_stores", title: "List stores", annotations: READ,
    description: "The research store list with filters.",
    inputSchema: obj({
      status: { type: "string", enum: ["gathered", "in_progress", "completed", "rejected"] },
      legit: { type: "string", enum: ["pending", "legit", "suspicious", "rejected"] },
      ready: { type: "string", enum: ["email", "whatsapp", "dm"] }, region, q: { type: "string" },
      batch_date: { type: "string" }, not_pushed: { type: "boolean" },
      limit: { type: "integer", minimum: 1, maximum: 500 }, offset: { type: "integer", minimum: 0 },
    }),
    run: (a) => core.listStores({
      status: s(a.status), legit: s(a.legit), ready: s(a.ready), region: s(a.region), q: s(a.q), batch_date: s(a.batch_date),
      not_pushed: a.not_pushed === true, limit: n(a.limit), offset: n(a.offset),
    }),
  },
  {
    name: "check_store_duplicates", title: "Check for duplicates", annotations: READ,
    description: "Before researching, check which stores are already in the list (same website, phone, Instagram handle, or name + city).",
    inputSchema: obj({ stores: { type: "array", items: STORE_SCHEMA, maxItems: 500 } }, ["stores"]),
    run: (a) => core.checkStoreDuplicates(a.stores),
  },
  {
    name: "save_stores", title: "Save researched stores", annotations: WRITE,
    description: "Add or update up to 500 stores. Duplicates are merged into the existing store. The legit score, status and ready flags are computed automatically; emails are verified by MillionVerifier before they count as ready.",
    inputSchema: obj({ stores: { type: "array", items: STORE_SCHEMA, maxItems: 500 } }, ["stores"]),
    run: (a) => core.bulkStores(a.stores, "agent"),
  },
  {
    name: "update_store", title: "Update a store", annotations: WRITE,
    description: "Change fields of one store (same fields as save_stores). Approving or rejecting a suspicious store is the owner's job.",
    inputSchema: obj({ store_id: { type: "string" }, fields: { ...STORE_SCHEMA, required: [] } }, ["store_id", "fields"]),
    run: (a) => core.patchStore(String(a.store_id), (a.fields ?? {}) as Args, "agent"),
  },
  {
    name: "list_campaigns", title: "List campaigns", annotations: READ,
    description: "Every campaign with its id, name, status and counts. Use it to get the campaign_id for push_stores_to_outreach.",
    inputSchema: obj({}, []),
    run: () => core.listCampaigns(),
  },
  {
    name: "push_stores_to_outreach", title: "Move stores to outreach", annotations: WRITE,
    description: "Turn completed, legit stores into leads (suspicious stores never move). Optionally add them to a campaign (list_campaigns gives the id; stores already pushed are enrolled too): a draft campaign starts only when the owner launches it.",
    inputSchema: obj({ store_ids: { type: "array", items: { type: "string" }, maxItems: 500 }, campaign_id: { type: "string" } }, ["store_ids"]),
    run: (a) => core.pushStores(a.store_ids, s(a.campaign_id) ?? null, "agent"),
  },
];

export const INSTRUCTIONS = `You are operating SUTRA's B2B Command Center. SUTRA hand-makes heritage jewellery (Kundan, Polki, Jadau, Meenakari) in 925 silver, with a small 22kt gold collection, in Johari Bazar, Jaipur, and sells wholesale to boutiques: about 65% India, 35% international.
Email is yours to watch and report as closely as WhatsApp: email_report (every email sent, bounced, answered, and next), edit_queued_email, hold_queued_email, skip_queue_item.
Routine: todays_plan (alerts first) → email_report → replies_today (who replied, what they want, the drafted answers, a summary at the end) → for each reply without a draft: classify_reply (with a one-line summary), then create_reply_draft → show the owner every draft and the summary, and ask → only after he approves that exact text, send_approved_draft. followups_today shows today's follow-ups (email + WhatsApp, counted apart from new messages) and nudges drafted for stores that replied and went quiet: those also go only on his yes. Then get_queue(channel="instagram"): send each DM by hand from @sutra.jewelry in your browser and call log_sent_message right after each one. When a store replies on WhatsApp or Instagram, call log_received_message with its text: that stops its follow-ups, drafts the standard line-sheet answer and alerts the owner's phone. Drafts with created_by "auto" are that standard answer: if the store asked something specific, rewrite it with create_reply_draft (the line sheet stays attached).
Rules: never send without the owner's approval; never put a link or web address in a message to a store, on any channel, even if they ask: only the written message, with the line sheet attached as a PDF; never contact anyone marked do-not-contact; if someone says no or stop, classify_reply(unsubscribe) and stop; never offer a trial order; never tell a store how the wholesale price relates to retail (no "40% off", no retail prices): that is internal; never invent prices, discounts or delivery dates; state metal, plating, purity or stones only as the line sheet says for that design (the 2027 line sheet has 130 designs: 116 in 925 silver, some gold plated, and 14 in 22kt gold: SUT-NK-001, 003 to 010, 012, 013; SUT-RG-017; SUT-BT-003, 004; never call any other piece gold, pure gold or solid gold; quote prices only from that sheet, older sheets have old prices); if the line sheet doesn't say, or a store asks why a price is high, ask the owner before answering; stay inside the daily caps the tools report; if Instagram shows any warning or limit, call pause_sending(scope="dm_queue") at once. Campaign launches are the owner's click in the app, never yours.
Backup: when you are away (usage limit, app closed) the Command Center's own backup AI drafts replies for the owner; get_summary.operator says who is active. Drafts with created_by "ai" came from that backup: check them and improve or keep them instead of writing a second draft.
Store research: only real jewellery retailers that sell or could sell silver (no fashion/concept stores, manufacturers, wholesalers, gold-only jewellers, imitation resellers, marketplaces). check_store_duplicates first, then save_stores with evidence URLs and legit_checks.`;
