-- SUTRA B2B Command Center: core schema
-- Every table has row-level security. Only the owner (the first account created in
-- Supabase Auth) and the service role (Edge Functions) can read or write data.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The owner is the earliest user in auth.users. Sign-ups are switched off, so this
-- is the one account Raghav creates in the Supabase dashboard.
create or replace function public.owner_user_id()
returns uuid
language sql stable security definer
set search_path = public, auth
as $$
  select id from auth.users order by created_at asc limit 1
$$;

create or replace function public.is_owner()
returns boolean
language sql stable security definer
set search_path = public, auth
as $$
  select auth.uid() is not null and auth.uid() = public.owner_user_id()
$$;

-- Start of an IST day, `p_days_ago` days back (0 = today).
create or replace function public.ist_day_start(p_days_ago int default 0)
returns timestamptz
language sql stable
as $$
  select (date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => p_days_ago))
         at time zone 'Asia/Kolkata'
$$;

create or replace function public.ist_date(p_ts timestamptz)
returns date
language sql immutable
as $$
  select (p_ts at time zone 'Asia/Kolkata')::date
$$;

create or replace function public.ist_today()
returns date
language sql stable
as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

-- Normalise a URL or bare domain to "example.com". Returns null for social and
-- link-in-bio platforms, which are not a store's own website.
create or replace function public.normalize_domain(p_url text)
returns text
language sql immutable
as $$
  select case
    when d is null or d = '' then null
    when d ~ '(^|\.)(instagram\.com|facebook\.com|fb\.com|linktr\.ee|wa\.me|whatsapp\.com|google\.com|goo\.gl|g\.page|maps\.app\.goo\.gl|youtube\.com|twitter\.com|x\.com|pinterest\.com|linkedin\.com|justdial\.com|indiamart\.com|amazon\.[a-z.]+|flipkart\.com|etsy\.com|faire\.com|myshopify\.com|bit\.ly|tinyurl\.com|beacons\.ai|linkin\.bio|taplink\.cc|carrd\.co|wixsite\.com|blogspot\.com|wordpress\.com|sites\.google\.com)$' then null
    else d
  end
  from (
    select lower(regexp_replace(regexp_replace(regexp_replace(trim(coalesce(p_url, '')),
      '^[a-zA-Z]+://', ''), '^www\.', ''), '[/?#:].*$', '')) as d
  ) x
$$;

create or replace function public.normalize_handle(p_handle text)
returns text
language sql immutable
as $$
  select nullif(lower(regexp_replace(regexp_replace(regexp_replace(trim(coalesce(p_handle, '')),
    '^(https?://)?(www\.)?instagram\.com/', '', 'i'), '[/?#].*$', ''), '^@', '')), '')
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.stage_rank(p_stage text)
returns int
language sql immutable
as $$
  select case p_stage
    when 'new' then 0
    when 'contacted' then 1
    when 'replied' then 2
    when 'interested' then 3
    when 'line_sheet_sent' then 4
    when 'trial_order' then 5
    when 'ordered' then 6
    when 'reordered' then 7
    else -1  -- not_interested, paused
  end
$$;

-- ---------------------------------------------------------------------------
-- Settings and secrets
-- ---------------------------------------------------------------------------

create table public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- Secrets (API keys, tokens, app secrets). Encrypted by the Edge Functions before
-- they are stored. No RLS policy exists, so only the service role can read them.
create table public.app_secrets (
  name text primary key,
  value_enc text not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Sending domains and mailboxes
-- ---------------------------------------------------------------------------

create table public.domains (
  id uuid primary key default gen_random_uuid(),
  domain text not null unique,
  is_primary boolean not null default false,
  daily_cap int not null default 120 check (daily_cap >= 0),
  spf_ok boolean,
  dkim_ok boolean,
  dmarc_ok boolean,
  mx_ok boolean,
  dns_details jsonb,
  last_dns_check_at timestamptz,
  paused boolean not null default false,
  pause_reason text,
  paused_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.senders (
  id uuid primary key default gen_random_uuid(),
  domain_id uuid references public.domains(id) on delete set null,
  email text not null unique,
  provider text not null check (provider in ('gmail', 'microsoft365', 'mock')),
  display_name text,
  signature text,
  warmup_start_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  ramp_start_date date,
  base_cap int not null default 8 check (base_cap >= 0),
  max_cap int not null default 30 check (max_cap between 0 and 60),
  ramp_step int not null default 4 check (ramp_step >= 0),
  ramp_every_days int not null default 2 check (ramp_every_days >= 1),
  window_start time not null default '00:00',
  window_end time not null default '23:59',
  window_tz text not null default 'Asia/Kolkata',
  min_gap_minutes int not null default 7 check (min_gap_minutes >= 1),
  max_gap_minutes int not null default 16 check (max_gap_minutes >= 1),
  next_send_at timestamptz not null default now(),
  paused boolean not null default false,
  pause_reason text,
  paused_at timestamptz,
  warmup_provider text,
  warmup_status text not null default 'warming' check (warmup_status in ('off', 'warming', 'ready')),
  cold_enabled boolean not null default false,
  token_status text not null default 'ok' check (token_status in ('ok', 'error')),
  token_error text,
  last_polled_at timestamptz,
  created_at timestamptz not null default now()
);

-- OAuth tokens per mailbox, encrypted. Service role only.
create table public.sender_credentials (
  sender_id uuid primary key references public.senders(id) on delete cascade,
  refresh_token_enc text,
  access_token_enc text,
  expires_at timestamptz,
  scope text,
  updated_at timestamptz not null default now()
);

-- The ramp counts from the day cold sending is switched on.
create or replace function public.senders_before_write()
returns trigger
language plpgsql
as $$
begin
  new.email := lower(trim(new.email));
  if new.cold_enabled and new.ramp_start_date is null then
    new.ramp_start_date := (now() at time zone 'Asia/Kolkata')::date;
  end if;
  if new.max_gap_minutes < new.min_gap_minutes then
    new.max_gap_minutes := new.min_gap_minutes;
  end if;
  if new.paused and (tg_op = 'INSERT' or not old.paused) then
    new.paused_at := now();
  end if;
  return new;
end $$;

create trigger senders_before_write
  before insert or update on public.senders
  for each row execute function public.senders_before_write();

create or replace function public.domains_before_write()
returns trigger
language plpgsql
as $$
begin
  new.domain := public.normalize_domain(new.domain);
  if new.domain is null then
    raise exception 'Not a valid sending domain';
  end if;
  if new.paused and (tg_op = 'INSERT' or not old.paused) then
    new.paused_at := now();
  end if;
  return new;
end $$;

create trigger domains_before_write
  before insert or update on public.domains
  for each row execute function public.domains_before_write();

-- ---------------------------------------------------------------------------
-- Leads
-- ---------------------------------------------------------------------------

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  store_id uuid,
  store_name text not null,
  contact_name text,
  segment text,
  region text not null check (region in ('india', 'international')),
  country text,
  city text,
  timezone text not null default 'Asia/Kolkata',
  email text,
  email_domain text generated always as (nullif(lower(split_part(coalesce(email, ''), '@', 2)), '')) stored,
  email_status text not null default 'unverified'
    check (email_status in ('unverified', 'ok', 'catch_all', 'invalid', 'unsubscribed', 'unknown')),
  email_checked_at timestamptz,
  phone_e164 text,
  whatsapp_ok boolean not null default true,
  published_whatsapp boolean not null default false,
  instagram_handle text,
  instagram_igsid text,
  website text,
  website_domain text generated always as (public.normalize_domain(website)) stored,
  google_maps_url text,
  rating numeric,
  reviews_count int,
  source text,
  fit_score int check (fit_score between 0 and 5),
  fit_reason text,
  custom_line text,
  stage text not null default 'new' check (stage in (
    'new', 'contacted', 'replied', 'interested', 'line_sheet_sent', 'trial_order',
    'ordered', 'reordered', 'not_interested', 'paused')),
  do_not_contact boolean not null default false,
  notes text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_touch_at timestamptz,
  last_reply_at timestamptz,
  next_action_at timestamptz
);

create unique index leads_email_uq on public.leads (lower(email)) where email is not null;
create unique index leads_phone_uq on public.leads (phone_e164) where phone_e164 is not null;
create unique index leads_instagram_uq on public.leads (instagram_handle) where instagram_handle is not null;
create unique index leads_igsid_uq on public.leads (instagram_igsid) where instagram_igsid is not null;
create index leads_website_domain_idx on public.leads (website_domain) where website_domain is not null;
create index leads_email_domain_idx on public.leads (email_domain);
create index leads_stage_idx on public.leads (stage);
create index leads_region_idx on public.leads (region);
create index leads_segment_idx on public.leads (segment);
create index leads_created_idx on public.leads (created_at desc);
create index leads_store_idx on public.leads (store_id);

create or replace function public.leads_before_write()
returns trigger
language plpgsql
as $$
declare
  v_probe timestamptz;
begin
  new.store_name := trim(new.store_name);
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');
  new.phone_e164 := nullif(regexp_replace(coalesce(new.phone_e164, ''), '[^0-9+]', '', 'g'), '');
  if new.phone_e164 is not null and left(new.phone_e164, 1) <> '+' then
    new.phone_e164 := '+' || new.phone_e164;
  end if;
  new.instagram_handle := public.normalize_handle(new.instagram_handle);
  new.country := nullif(trim(coalesce(new.country, '')), '');
  new.city := nullif(trim(coalesce(new.city, '')), '');
  if new.region is null then
    new.region := case when new.country is null or lower(new.country) in ('india', 'in', 'bharat') then 'india' else 'international' end;
  end if;
  if new.timezone is null or new.timezone = '' then
    new.timezone := 'Asia/Kolkata';
  end if;
  begin
    v_probe := now() at time zone new.timezone;
  exception when others then
    new.timezone := case when new.region = 'india' then 'Asia/Kolkata' else 'UTC' end;
  end;
  if tg_op = 'UPDATE' and new.email is distinct from old.email then
    new.email_status := 'unverified';
    new.email_checked_at := null;
  end if;
  return new;
end $$;

create trigger leads_before_write
  before insert or update on public.leads
  for each row execute function public.leads_before_write();

create trigger leads_updated_at
  before update on public.leads
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Do-not-contact list
-- ---------------------------------------------------------------------------

create table public.dnc_list (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('email', 'domain', 'phone', 'instagram')),
  value text not null,
  reason text,
  created_at timestamptz not null default now()
);

create unique index dnc_list_uq on public.dnc_list (kind, value);

create or replace function public.dnc_before_write()
returns trigger
language plpgsql
as $$
begin
  new.value := case new.kind
    when 'email' then lower(trim(new.value))
    when 'domain' then coalesce(public.normalize_domain(new.value), lower(trim(new.value)))
    when 'phone' then regexp_replace(new.value, '[^0-9]', '', 'g')
    when 'instagram' then public.normalize_handle(new.value)
  end;
  if new.value is null or new.value = '' then
    raise exception 'Empty do-not-contact value';
  end if;
  return new;
end $$;

create trigger dnc_before_write
  before insert or update on public.dnc_list
  for each row execute function public.dnc_before_write();

create or replace function public.is_dnc(p_email text, p_phone text, p_handle text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.dnc_list d
    where (d.kind = 'email' and d.value = lower(trim(p_email)))
       or (d.kind = 'domain' and d.value = lower(split_part(coalesce(p_email, ''), '@', 2)))
       or (d.kind = 'phone' and p_phone is not null and d.value = regexp_replace(p_phone, '[^0-9]', '', 'g'))
       or (d.kind = 'instagram' and d.value = public.normalize_handle(p_handle))
  )
$$;

-- Leads that match the list are marked do-not-contact straight away.
create or replace function public.dnc_after_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.leads l set do_not_contact = true
  where not l.do_not_contact and (
    (new.kind = 'email' and lower(l.email) = new.value)
    or (new.kind = 'domain' and l.email_domain = new.value)
    or (new.kind = 'domain' and l.website_domain = new.value)
    or (new.kind = 'phone' and regexp_replace(coalesce(l.phone_e164, ''), '[^0-9]', '', 'g') = new.value)
    or (new.kind = 'instagram' and l.instagram_handle = new.value));
  return new;
end $$;

create trigger dnc_after_insert
  after insert on public.dnc_list
  for each row execute function public.dnc_after_insert();

create or replace function public.leads_check_dnc()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if not new.do_not_contact and public.is_dnc(new.email, new.phone_e164, new.instagram_handle) then
    new.do_not_contact := true;
  end if;
  return new;
end $$;

create trigger leads_check_dnc
  before insert or update of email, phone_e164, instagram_handle on public.leads
  for each row execute function public.leads_check_dnc();

-- ---------------------------------------------------------------------------
-- Campaigns, sequences and enrolments
-- ---------------------------------------------------------------------------

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  segment_filter jsonb not null default '{}'::jsonb,
  sender_ids uuid[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'approved', 'running', 'paused', 'done')),
  created_by text not null default 'owner' check (created_by in ('owner', 'agent')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz,
  launched_at timestamptz
);

create trigger campaigns_updated_at
  before update on public.campaigns
  for each row execute function public.set_updated_at();

create table public.sequence_steps (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  step_no int not null check (step_no >= 1),
  channel text not null check (channel in ('email', 'whatsapp', 'instagram', 'social')),
  day_offset int not null default 0 check (day_offset >= 0),
  subject_template text,
  body_template text,
  wa_template_name text,
  wa_template_lang text not null default 'en',
  wa_template_params jsonb not null default '[]'::jsonb,
  is_followup_in_thread boolean not null default false,
  unique (campaign_id, step_no)
);

create table public.enrollments (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  sender_id uuid references public.senders(id) on delete set null,
  current_step int not null default 0,
  next_step_no int,
  next_due_at timestamptz,
  status text not null default 'active'
    check (status in ('active', 'replied', 'completed', 'stopped', 'bounced', 'unsubscribed')),
  email_thread_key text,
  email_subject text,
  last_rfc_message_id text,
  first_sent_at timestamptz,
  enrolled_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, lead_id)
);

-- A lead is in at most one active sequence at a time.
create unique index enrollments_one_active_uq on public.enrollments (lead_id) where status = 'active';
create index enrollments_due_idx on public.enrollments (next_due_at) where status = 'active';

create trigger enrollments_updated_at
  before update on public.enrollments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Threads, messages and drafts
-- ---------------------------------------------------------------------------

create table public.threads (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'instagram')),
  thread_key text,
  sender_id uuid references public.senders(id) on delete set null,
  subject text,
  last_message_at timestamptz,
  last_inbound_at timestamptz,
  last_snippet text,
  last_direction text,
  unread_count int not null default 0,
  status text not null default 'new' check (status in (
    'new', 'interested', 'question', 'not_now', 'wrong_person', 'unsubscribe', 'auto_reply', 'other')),
  needs_action boolean not null default false,
  created_at timestamptz not null default now(),
  unique (lead_id, channel)
);

create index threads_channel_last_idx on public.threads (channel, last_message_at desc nulls last);
create index threads_needs_action_idx on public.threads (needs_action) where needs_action;

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  thread_id uuid references public.threads(id) on delete set null,
  channel text not null check (channel in ('email', 'whatsapp', 'instagram')),
  direction text not null check (direction in ('out', 'in')),
  campaign_id uuid references public.campaigns(id) on delete set null,
  enrollment_id uuid references public.enrollments(id) on delete set null,
  step_no int,
  sender_id uuid references public.senders(id) on delete set null,
  to_address text,
  from_address text,
  subject text,
  body text,
  wa_template jsonb,
  status text not null default 'queued' check (status in (
    'queued', 'sending', 'sent', 'delivered', 'read', 'bounced', 'failed', 'received', 'cancelled')),
  external_id text,
  thread_key text,
  rfc_message_id text,
  in_reply_to text,
  scheduled_for timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  received_at timestamptz,
  error text,
  classification text check (classification in (
    'interested', 'question', 'not_now', 'wrong_person', 'unsubscribe', 'auto_reply', 'other')),
  actor text not null default 'system' check (actor in ('owner', 'agent', 'system')),
  is_manual boolean not null default false,
  attempts int not null default 0,
  created_at timestamptz not null default now()
);

create unique index messages_external_uq on public.messages (channel, external_id) where external_id is not null;
create index messages_lead_idx on public.messages (lead_id, created_at desc);
create index messages_queue_idx on public.messages (channel, scheduled_for) where status = 'queued';
create index messages_sender_sent_idx on public.messages (sender_id, sent_at desc) where sent_at is not null;
create index messages_sent_idx on public.messages (sent_at) where sent_at is not null;
create index messages_received_idx on public.messages (received_at) where received_at is not null;
create index messages_thread_key_idx on public.messages (thread_key) where thread_key is not null;
create index messages_enrollment_idx on public.messages (enrollment_id);

create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid references public.threads(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'instagram')),
  subject text,
  body text not null,
  created_by text not null default 'agent' check (created_by in ('agent', 'owner', 'ai')),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'sent', 'skipped', 'failed')),
  approved_via text check (approved_via in ('app', 'chat')),
  error text,
  sent_message_id uuid references public.messages(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index drafts_waiting_idx on public.drafts (created_at desc) where status = 'waiting';
create index drafts_thread_idx on public.drafts (thread_id);

create trigger drafts_updated_at
  before update on public.drafts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Deals, events, notifications, templates, imports
-- ---------------------------------------------------------------------------

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  stage text not null default 'trial_order' check (stage in ('quote', 'trial_order', 'ordered', 'reordered', 'lost')),
  pieces int,
  value numeric,
  currency text not null default 'INR',
  advance_paid numeric,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger deals_updated_at
  before update on public.deals
  for each row execute function public.set_updated_at();

create table public.events (
  id bigint generated always as identity primary key,
  type text not null,
  actor text not null default 'system' check (actor in ('owner', 'agent', 'system')),
  lead_id uuid,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index events_created_idx on public.events (created_at desc);
create index events_actor_created_idx on public.events (actor, created_at desc);
create index events_lead_idx on public.events (lead_id, created_at desc) where lead_id is not null;
create index events_type_idx on public.events (type, created_at desc);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  failed_count int not null default 0
);

create table public.wa_templates (
  name text not null,
  language text not null,
  category text,
  status text,
  body_text text,
  param_count int not null default 0,
  components jsonb,
  synced_at timestamptz not null default now(),
  primary key (name, language)
);

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('leads', 'stores')),
  source text,
  actor text not null default 'owner' check (actor in ('owner', 'agent', 'system')),
  created_count int not null default 0,
  merged_count int not null default 0,
  skipped_count int not null default 0,
  error_count int not null default 0,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Default settings (all editable in the app)
-- ---------------------------------------------------------------------------

insert into public.settings (key, value) values
  ('kill_switch', 'false'),
  ('channel_paused', '{"email": false, "whatsapp": false, "instagram": false}'),
  ('global_email_cap', '450'),
  ('wa_daily_cap', '30'),
  ('dm_daily_cap', '35'),
  ('daily_touch_target', '500'),
  ('region_split', '{"india": 65, "international": 35}'),
  ('business_hours', '{"start": "09:30", "end": "18:00", "india_days": [1,2,3,4,5,6], "intl_days": [1,2,3,4,5]}'),
  ('wa_hours', '{"start": "10:00", "end": "19:00"}'),
  ('catch_all_share', '0.10'),
  ('pause_days_after_sequence', '60'),
  ('manual_queue_expiry_days', '3'),
  ('footer_text', '"SUTRA · Handcrafted 925 silver jewellery\n2290, 2nd floor, Ram Lala Ji Ka Rasta, Johari Bazar, Jaipur 302003, India\nNot relevant? Reply ''no'' and I won''t write again."'),
  ('unsubscribe_mailto', '""'),
  ('wholesale_link', '""'),
  ('owner_name', '"Raghav"'),
  ('app_url', '""'),
  ('notify', '{"new_reply": true, "interested": true, "auto_pause": true, "wa_quality": true, "daily_summary": true, "draft_ready": true, "suspicious_stores": true}'),
  ('telegram_chat_id', '""'),
  ('whatsapp', '{"send_mode": "manual", "phone_number_id": "", "waba_id": "", "app_id": "", "display_phone": "", "quality_rating": null, "messaging_limit": null, "graph_version": "v21.0"}'),
  ('instagram', '{"ig_user_id": "", "username": "sutra.jewelry", "graph_version": "v21.0"}'),
  ('ai', '{"model": "claude-sonnet-5-5", "auto_classify": true, "auto_draft": true, "brand_brief": "SUTRA is a family workshop in Johari Bazar, Jaipur, handcrafting 925 sterling silver jewellery: Kundan, Polki, Jadau, Meenakari and gemstone pieces. We sell wholesale to jewellery stores in India and abroad. Offer: small trial orders, a sample kit, exchange on slow movers, area exclusivity for regular stockists, and free product photos and reels for the store''s social media. Ask for the store''s interest before sending prices."}'),
  ('google_oauth', '{"client_id": ""}'),
  ('microsoft_oauth', '{"client_id": "", "tenant": "common"}'),
  ('email_capture_unknown', 'false'),
  ('research_target_completed', '60'),
  ('vapid_public_key', '""')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'settings', 'domains', 'senders', 'leads', 'dnc_list', 'campaigns', 'sequence_steps',
    'enrollments', 'threads', 'messages', 'drafts', 'deals', 'events', 'push_subscriptions',
    'wa_templates', 'import_batches'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated using ((select public.is_owner())) with check ((select public.is_owner()))',
      t);
  end loop;
end $$;

-- Service-role-only tables: RLS on, no policies, and no grants for app users.
alter table public.app_secrets enable row level security;
alter table public.sender_credentials enable row level security;
revoke all on public.app_secrets from anon, authenticated;
revoke all on public.sender_credentials from anon, authenticated;

-- Nobody but the owner reaches any table through the anon key.
revoke all on all tables in schema public from anon;

-- Owner-callable helpers.
revoke execute on function public.owner_user_id() from public, anon, authenticated;
grant execute on function public.owner_user_id() to service_role;
