# Build prompt: SUTRA B2B Command Center (v2, multi-domain, 500+ touches/day)

Read `01_B2B_STRATEGY.md` first for the reasons. Changes from v1: several sending domains (not one), a target of 500+ touches a day, a 65/35 daily region quota, warm-up integration, a lead-sourcing import, WhatsApp tier/quality tracking, and an email provider adapter.

Paste everything below into your builder (Lovable, Bolt, Claude Code, Cursor). It is written for React + Supabase (Postgres, Auth, Edge Functions, pg_cron), which all of these support.

---

## 1. What to build

A private web app called **SUTRA B2B Command Center** for SUTRA, a handcrafted 925 silver heritage jewellery brand from Johari Bazar, Jaipur (Kundan, Polki, Jadau, Meenakari, gemstones). It runs wholesale (B2B) outreach to boutiques and stores, about 65% in India and 35% international.

There are only two users:
1. **Owner** (Raghav): logs in with email + password (Supabase Auth). Only this one account can log in. Turn off sign-ups.
2. **AI agent** (Claude): has no login. It uses a private REST API with a secret Bearer key (section 9).

There are only three channels: **Email, WhatsApp, Instagram DM.** No calls, no physical visits.

The app must:
- show every message sent and received on all three channels
- send bulk email slowly from our own mail-merge engine, rotating across many mailboxes on several secondary domains, so it lands in the inbox (target about 450 emails/day once warmed, plus WhatsApp and DMs for 500+ touches)
- receive replies on all three channels and alert the owner on his phone
- let the owner (or the agent, on the owner's instruction) approve and send replies
- show replies, reply rate and conversions on a dashboard

It must be installable on a phone home screen as a PWA (manifest, icons, service worker, standalone display) and work well on mobile first.

## 2. Pages

1. **Dashboard** (home)
   - Top cards: total touches today vs 500 target, sent today, sent in last 7 days, replies today, replies waiting for action, overall reply rate, positive replies, orders won.
   - Per channel table (Email / WhatsApp / Instagram): sent, delivered, bounced or failed, replies, reply rate %, positive %.
   - Funnel: Contacted → Replied → Interested → Line sheet sent → Trial order → Ordered → Reordered, with counts and % between stages.
   - India vs international: leads contacted and replies, shown against the 65/35 target.
   - Sender health: grouped by domain (DNS status, domain cap, paused) then each mailbox's warm-up status, warm-up day, today's cap, sent today, bounce rate, paused yes or no.
   - Best segments and best subject lines by reply rate.
   - Date range filter: today, 7 days, 30 days, all.

2. **Conversations: three columns side by side**, Email | WhatsApp | Instagram. On mobile these become 3 swipeable tabs.
   - Each column lists threads, newest reply first, with: store name, country flag, last message snippet, time, unread badge, status chip (New, Interested, Question, Not now, Wrong person, Unsubscribe, Auto-reply).
   - Click a thread to open a drawer with the full history across ALL channels for that lead, a notes box, the stage dropdown, and the reply composer.
   - The composer shows any waiting draft (written by the agent) with buttons **Approve & send**, **Edit**, **Skip**.
   - Filters: unread only, needs action, India / international, segment.

3. **Leads**: a table with search, filters (segment, region, country, city, stage, channel touched, last touch date, email verified) and bulk actions (add to campaign, change stage, mark do-not-contact).
   - CSV import with column mapping, including saved presets for Apify/Outscraper Google Maps exports, JustDial, and Store Leads. Duplicates are blocked by email, phone, Instagram handle and website domain.
   - Auto-tag region from country, and timezone from city/country.
   - After import, send unverified emails to MillionVerifier in the background.
   - Lead page: profile fields plus a full timeline of every touch.

4. **Campaigns**
   - Create a campaign: name, segment filter, sender mailboxes, sequence (steps below), templates per step.
   - Preview 5 merged emails before launch. Status: Draft → Approved (owner clicks) → Running → Paused → Done.
   - Shows queued, sent, replied and bounced counts per step.

5. **Queues**
   - **DM queue**: Instagram DMs due today (lead, handle, message to send). The agent sends these in the browser, then logs them.
   - **WhatsApp queue**: WhatsApp messages due today, sent by the API, plus a manual **Open in WhatsApp** (wa.me) button for each.
   - **Approvals**: every draft waiting for the owner.

6. **Senders and settings**: add sending domains (with a DNS health check for SPF, DKIM, DMARC and MX, shown green or red), connect mailboxes, set caps and ramp, sending windows, kill switch, notification settings, API key regeneration, a do-not-contact list, and the business footer text.

## 3. Database (Supabase Postgres)

Turn on row-level security everywhere: only the owner and the service role can access data.

- `leads`: id, store_name, fit_reason, google_maps_url, rating, reviews_count, published_whatsapp bool (the number is publicly listed by the business), contact_name, segment, region ('india' | 'international'), country, city, timezone, email, email_status ('unverified' | 'ok' | 'catch_all' | 'invalid' | 'unsubscribed'), phone_e164, whatsapp_ok bool, instagram_handle, website, source, fit_score int, stage, do_not_contact bool, notes, created_at, last_touch_at, next_action_at
- `domains`: id, domain, is_primary bool (the primary website domain is NEVER used for cold email: block it), spf_ok, dkim_ok, dmarc_ok, mx_ok, last_dns_check_at, daily_cap (default 120), paused bool, pause_reason
- `senders`: id, domain_id, email, provider ('microsoft365' | 'gmail'), oauth tokens (encrypted), display_name, signature, warmup_start_date, base_cap, max_cap, ramp_step, ramp_every_days, window_start, window_end, next_send_at, sent_today, paused bool, pause_reason, warmup_provider, warmup_status ('off' | 'warming' | 'ready'), cold_enabled bool (only true once warmed for 14+ days or set by the owner)
- `campaigns`: id, name, segment_filter jsonb, sender_ids, status, created_at, approved_at
- `sequence_steps`: id, campaign_id, step_no, channel ('email' | 'whatsapp' | 'instagram'), day_offset, subject_template, body_template, wa_template_name, is_followup_in_thread bool
- `messages` (one row per message in or out on any channel): id, lead_id, channel, direction ('out' | 'in'), campaign_id, step_no, sender_id, subject, body, status ('queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'bounced' | 'failed'), external_id, thread_key, scheduled_for, sent_at, received_at, error, classification, actor ('owner' | 'agent' | 'system')
- `threads`: id, lead_id, channel, thread_key, last_message_at, unread_count, status, needs_action bool
- `drafts`: id, thread_id, lead_id, channel, body, subject, created_by ('agent' | 'owner'), status ('waiting' | 'approved' | 'sent' | 'skipped'), approved_via ('app' | 'chat'), created_at, sent_message_id
- `deals`: id, lead_id, stage, pieces, value, currency, advance_paid, notes, updated_at
- `events`: id, type, payload jsonb, created_at (audit log of every send, approval, pause, import)
- `settings`: key/value
- `daily_quota`: date, region, planned, sent (enforces the 65/35 split)
- `lead_sources`: id, name ('google_maps' | 'instagram' | 'justdial' | 'indiamart' | 'store_list' | 'trade_show' | 'manual'), import batch, count, created_at

## 4. Email engine (our own mail merge, MANY mailboxes on 4–5 secondary domains)

All sending runs server-side in Edge Functions called by pg_cron. The goal is about 450 safe emails a day spread across about 15 mailboxes on 4–5 secondary domains (about 30 per mailbox), all landing in the inbox. Volume comes from more mailboxes, never from pushing one mailbox harder.

**Provider adapter:** put all sending and inbox reading behind one interface (`sendEmail`, `replyInThread`, `fetchNewMessages`) with implementations for Microsoft Graph, Gmail API, and SMTP/IMAP. Leave a stub for Instantly/Smartlead API so the owner can switch engines later without changing the rest of the app.

**Warm-up:** mailboxes are warmed by an external warm-up service (the owner connects it outside the app). The app stores warmup_status per mailbox and refuses cold sends from a mailbox until `cold_enabled = true`. Warm-up emails are not shown in Conversations (filter by a warm-up label or tag the service uses).

**Connecting mailboxes**
- Microsoft 365: OAuth via a Microsoft Entra app (delegated scopes `Mail.Send`, `Mail.ReadWrite`, `offline_access`, `User.Read`). Send with Graph `POST /me/sendMail`; reply in thread with `createReply`.
- Gmail: OAuth (Gmail API `gmail.send`, `gmail.modify`).
- If the GoDaddy-managed Microsoft 365 tenant blocks app consent, fall back to SMTP with OAuth plus IMAP polling.
- Support many mailboxes across several domains (at least 25 mailboxes, 10 domains). Each mailbox has its own cap; each domain has its own cap.

**Ramp and caps** (all editable in Settings)
- Per mailbox: start at 8 a day, add 4 every 2 days, default maximum 30 a day (owner can set up to 40).
- Per domain hard cap: default 120 a day.
- Global daily email cap: default 450. Raise it only manually.
- Show on the dashboard: today's total capacity (sum of all mailbox caps that are active and cold-enabled) vs today's target.
- Warm-up day count starts on `warmup_start_date`.

**Dispatcher** (pg_cron every minute calls `dispatch-email`)
- Skip any sender that is paused, outside its window, at today's cap, or before its `next_send_at`.
- Pick the next queued email using the **region quota**: aim for 65% India and 35% international each day (settings, editable), by picking whichever region is furthest behind its share so far today. Among those, pick a lead whose local time is a business hour: 09:30–18:00 Monday to Friday abroad, Monday to Saturday in India.
- Send exactly ONE email, then set `next_send_at = now + random(7 to 16 minutes)`. This works out to about 4–6 emails per hour per mailbox, spread across the day.
- Never send two emails in a row to the same recipient domain, from any mailbox.
- Follow-ups always go from the same mailbox that sent email 1 (same thread).
- Spread leads across mailboxes evenly (round-robin by remaining capacity).
- Lock each row while sending so it is never sent twice.

**Content rules for deliverability**
- First email: plain text only, no links, no images, no tracking pixel, no attachments, under about 120 words.
- Follow-ups go in the same thread (`Re:`) and may contain at most one link.
- Merge fields: `{first_name}`, `{store}`, `{city}`, `{country}`, `{custom_line}`. If first_name is empty, fall back to "there".
- Spintax: `{Hi|Hello|Namaste}` picks one at random per email, so every email is slightly different.
- Footer on every email: SUTRA, 2290 2nd floor, Ram Lala Ji Ka Rasta, Johari Bazar, Jaipur 302003, India. Plus: "Not relevant? Reply 'no' and I won't write again."
- Add a `List-Unsubscribe: <mailto:...>` header.
- No open or click tracking at all.

**Before sending**
- Every imported email is verified through the MillionVerifier API (key in secrets). Only `ok` is sent. `catch_all` is sent last and capped at 10% of a day's volume. `invalid` is never sent.

**Reading replies**
- Microsoft Graph change-notification subscription on the Inbox (renewed automatically), with a 3-minute polling fallback. Gmail: poll every 3 minutes.
- Match replies to leads by conversation or thread id, else by sender email.
- Detect auto-replies and out-of-office messages; these do NOT stop the sequence.
- Detect bounces (NDR): mark the email invalid and the message bounced.

**Automatic safety pauses**
- Pause a mailbox if 3 or more bounces in its last 100 sends, or any 5.7.x block or spam rejection. Notify the owner.
- Pause a domain if 2 of its mailboxes pause on the same day, or its DNS check fails.
- Pause ALL email if 3 domains pause on the same day.
- Daily DNS check per domain (SPF, DKIM, DMARC via DNS-over-HTTPS lookup); warn on failure.
- A global kill switch is always visible in the header.

**Sequence default** (editable per campaign; any reply on any channel stops all further steps for that lead)
- Day 0 email intro
- Day 1 Instagram DM (goes to the DM queue) or WhatsApp (India or UAE leads whose number the business publishes)
- Day 3 email follow-up in thread
- Day 6 WhatsApp or DM nudge
- Day 9 email with the offer
- Day 14 short last email, then the lead pauses for 60 days

## 5. WhatsApp (official WhatsApp Cloud API on a new SIM number)

- Settings fields: Meta app id, phone number id, WhatsApp Business account id, permanent system-user access token, webhook verify token, app secret.
- Webhook endpoint `/functions/v1/whatsapp-webhook`:
  - GET verification
  - POST messages and status updates
  - check the `X-Hub-Signature-256` signature using the app secret
- Outbound first contact: approved template messages only (template name + parameters picked per step).
- Free-text replies are allowed only inside the 24-hour window after the lead's last message. Show a countdown on the thread.
- Store statuses: sent, delivered, read, failed. A `failed` because the user isn't on WhatsApp sets `whatsapp_ok = false`.
- Daily WhatsApp cap setting: default 30, maximum 1,000. Show the number's current Meta messaging limit tier and quality rating (from the API / webhooks) next to the cap, and never let the cap exceed the tier.
- Auto-pause WhatsApp sending if quality rating drops to Medium or Low, or if blocks/reports rise; notify the owner.
- Templates: store template name, language, category and approval status (synced from the WhatsApp Business account). Every marketing template should carry a "Not interested" quick-reply button; tapping it sets do_not_contact for WhatsApp. Never send outside 10:00–19:00 in the lead's time zone.
- Each queued WhatsApp row also has an **Open in WhatsApp** button (`https://wa.me/<number>?text=<encoded>`) and a **Mark as sent** button, for manual sending.

## 6. Instagram DM

- Inbound: connect the @sutra.jewelry professional account with the Instagram API (Instagram Login) and subscribe to the `messages` webhook. Store every incoming DM, match it by handle, and notify.
- Replies to inbound DMs can be sent from the app through the Send API within 24 hours.
- Cold outbound DMs are NOT sent through the API. They appear in the **DM queue**. The agent sends them from the owner's browser and then calls `POST /agent/touches` to log each one. The owner can also log one manually.
- Daily DM cap setting: default 35. The DM queue shows each lead's Instagram profile link and a short personalised opener written by the agent.
- A button "Instagram warning seen" pauses the DM queue for 48 hours.

## 7. Notifications (to the owner's phone)

- Web Push (VAPID keys) from the PWA. On iPhone, this requires iOS 16.4 or later and the app added to the home screen.
- A Telegram bot as backup: bot token + owner chat id in settings; send with `sendMessage`.
- Notify on:
  - any new reply on any channel (store name, channel, first 120 characters, deep link to the thread)
  - a reply classified Interested
  - a mailbox or domain auto-pause
  - a WhatsApp quality-rating drop
- Daily summary at 21:00 IST: sent and replies per channel, waiting approvals.
- Settings let the owner turn each notification type on or off.

## 8. Reply classification

When a reply arrives, classify it as `interested | question | not_now | wrong_person | unsubscribe | auto_reply | other`. Use the Anthropic API (model `claude-sonnet-5-5`, key in secrets) with a short prompt that includes the lead and thread. If no key is set, leave it as `other` for the agent to classify through the API.
- `unsubscribe` sets do_not_contact = true and stops everything for that lead.
- `interested` moves the stage to Interested.

## 9. Agent API (for Claude)

Base path `/functions/v1/agent/*`. Header `Authorization: Bearer <AGENT_API_KEY>`, stored hashed. The owner can regenerate it in Settings. Rate limit: 60 requests per minute. Log every call in `events` with actor = 'agent'. Return JSON.

- `GET /agent/summary`: dashboard numbers plus counts of unread threads, waiting drafts and today's queues
- `GET /agent/threads?needs_action=true&channel=` : threads with their last 20 messages
- `GET /agent/leads?segment=&region=&stage=&q=&limit=` and `GET /agent/leads/:id` (with timeline)
- `POST /agent/leads`: bulk import, up to 500 leads per call, deduplicated; returns created, skipped and errors
- `PATCH /agent/leads/:id`: stage, notes, fields
- `GET /agent/queue/instagram` and `GET /agent/queue/whatsapp`: today's due items
- `POST /agent/touches`: log a sent DM or WhatsApp `{lead_id, channel, body, sent_at, external_id?}`, which advances the sequence
- `POST /agent/drafts`: create a draft reply `{thread_id, body, subject?}`; this notifies the owner
- `POST /agent/drafts/:id/send` with `{approved_via: 'chat'}`: sends a draft through the right channel (email via its thread, WhatsApp within the window, Instagram within the window). Only used when the owner has told the agent to send it.
- `POST /agent/campaigns`: create a campaign in Draft. Launching it always needs the owner's click in the app.
- `POST /agent/pause` and `POST /agent/resume` for a sender, a domain, a channel, or everything
- `GET /agent/capacity`: today's capacity and usage per mailbox, domain and channel, plus region quota progress
- `GET /agent/stats?group_by=segment|subject|step|region|channel&range=`: reply and positive rates for learning

CORS: allow the app's own origin only.

## 10. Security

- All tokens and keys live in Supabase secrets or encrypted columns, never in the frontend bundle.
- Row-level security on every table; Edge Functions use the service role.
- Every send writes an `events` row (who, what, when).

## 11. Look and feel

- Clean, calm, premium: off-white background, deep maroon (#6B1E2E) accent, gold (#B8935A) highlights, Inter or a similar sans-serif.
- Mobile-first. Bottom tab bar on mobile: Dashboard, Conversations, Queues, Leads, Settings.
- Fast: lists paginate, and conversations update in realtime with Supabase Realtime.

## 12. Done when

- [ ] The owner can log in; sign-ups are off; the PWA installs on a phone and receives a test push and a test Telegram message.
- [ ] Two domains and three mailboxes are added; the primary website domain is blocked for cold sending; DNS check shows status.
- [ ] A mailbox with cold_enabled = false never sends a campaign email.
- [ ] Over a test day, the region quota keeps India near 65%.
- [ ] A Microsoft 365 mailbox connects, and a 3-lead test campaign sends one email every 7–16 minutes inside the window, with the cap enforced.
- [ ] A reply to a test email shows in the Email column within 3 minutes, stops the sequence and sends a notification.
- [ ] The WhatsApp webhook verifies, receives a test message and shows it in the WhatsApp column with a notification.
- [ ] An Instagram test DM arrives in the Instagram column with a notification.
- [ ] Agent API: summary, lead import, touch logging, draft creation and draft send all work with the Bearer key and fail without it.
- [ ] Bounce, auto-pause and kill switch all work.
- [ ] The dashboard numbers match the messages table.

After deployment, send the owner:
1. the app URL
2. the AGENT_API_KEY
3. the list of secrets still to fill in: sending domains and mailboxes, Microsoft Entra app id and secret, Google OAuth client, Meta app and WhatsApp ids and token, Instagram app, Telegram bot token and chat id, VAPID keys, MillionVerifier key, Anthropic key
