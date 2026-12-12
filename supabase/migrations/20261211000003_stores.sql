-- SUTRA B2B Command Center: Store research and store list.
-- The agent gathers jewellery retailers every day, checks they are real and that they
-- sell silver, fills in contacts, and they become leads once Completed and pushed.
-- All scoring and status rules live here, so no client can bypass them.

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  -- Identity
  name text not null,
  segment text,
  region text not null check (region in ('india', 'international')),
  country text,
  state text,
  city text,
  address text,
  timezone text not null default 'Asia/Kolkata',
  website text,
  website_domain text generated always as (public.normalize_domain(website)) stored,
  google_maps_url text,
  instagram_handle text,
  instagram_followers int,
  instagram_last_post_date date,
  contact_name text,
  -- Contacts
  email text,
  email_source_url text,
  email_status text not null default 'not_found'
    check (email_status in ('not_found', 'unverified', 'ok', 'catch_all', 'invalid')),
  email_checked_at timestamptz,
  phone_e164 text,
  phone_type text not null default 'unknown' check (phone_type in ('mobile', 'landline', 'unknown')),
  whatsapp_status text not null default 'not_found'
    check (whatsapp_status in ('not_found', 'likely', 'listed', 'confirmed', 'not_on_whatsapp')),
  whatsapp_source_url text,
  instagram_status text not null default 'not_found'
    check (instagram_status in ('not_found', 'found', 'verified_active', 'inactive', 'dms_closed')),
  -- Legitimacy
  legit_checks jsonb not null default '{}'::jsonb,
  legit_score int not null default 0 check (legit_score between 0 and 100),
  legit_status text not null default 'pending' check (legit_status in ('pending', 'legit', 'suspicious', 'rejected')),
  legit_override text check (legit_override in ('approved', 'rejected')),
  reject_reason text,
  -- Fit
  store_type text check (store_type in (
    'jewellery_store', 'silver_jewellery_store', 'indian_ethnic_jeweller', 'fine_demi_fine', 'online_jeweller')),
  sells_silver text not null default 'unknown' check (sells_silver in ('yes', 'likely', 'unknown', 'no')),
  silver_evidence_url text,
  fit_notes text,
  fit_score int not null default 0 check (fit_score between 0 and 100),
  -- Workflow
  research_status text not null default 'gathered'
    check (research_status in ('gathered', 'in_progress', 'completed', 'rejected')),
  ready_email boolean not null default false,
  ready_whatsapp boolean not null default false,
  ready_dm boolean not null default false,
  do_not_contact boolean not null default false,
  gathered_at timestamptz not null default now(),
  completed_at timestamptz,
  rejected_at timestamptz,
  gathered_by text not null default 'agent' check (gathered_by in ('agent', 'owner')),
  batch_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  source text check (source in ('google_maps', 'instagram', 'website', 'directory', 'stockist_page', 'marketplace', 'other')),
  evidence_urls text[] not null default '{}',
  pushed_to_leads boolean not null default false,
  pushed_at timestamptz,
  lead_id uuid references public.leads(id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The same store is never stored twice.
create unique index stores_website_domain_uq on public.stores (website_domain) where website_domain is not null;
create unique index stores_phone_uq on public.stores (phone_e164) where phone_e164 is not null;
create unique index stores_instagram_uq on public.stores (instagram_handle) where instagram_handle is not null;
create unique index stores_name_city_uq on public.stores (lower(name), lower(coalesce(city, '')));
create index stores_email_idx on public.stores (lower(email)) where email is not null;
create index stores_status_idx on public.stores (research_status, legit_status);
create index stores_batch_idx on public.stores (batch_date desc);
create index stores_completed_idx on public.stores (completed_at desc) where completed_at is not null;
create index stores_fit_idx on public.stores (fit_score desc);

alter table public.leads
  add constraint leads_store_id_fkey foreign key (store_id) references public.stores(id) on delete set null;

-- Editable daily targets and notes for the research dashboard.
create table public.research_targets (
  batch_date date primary key,
  target_completed int,
  notes text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Scoring, readiness and status (runs on every insert and update)
-- ---------------------------------------------------------------------------
-- legit_checks keys (true/false; missing = not checked yet):
--   website_store      website loads and is clearly a store            20
--   listing_address    Google Maps or another listing with an address  20
--   instagram_active   Instagram posted in the last 90 days            20  (derived from instagram_last_post_date when set)
--   jewellery_retailer sells jewellery to consumers                    }
--   (sells_silver)     silver shown: 'yes' or 'likely'                 } 20 when both
--   contact_official   contacts appear on its own site/profile         10
--   not_manufacturer   not a manufacturer, wholesaler or marketplace   10
-- Rejection hits: jewellery_retailer = false, not_manufacturer = false, sells_silver = 'no'.
-- A jewellery retailer with no sign of silver (sells_silver = 'unknown') is at most suspicious.

create or replace function public.stores_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  c jsonb;
  v_probe timestamptz;
  v_verifier boolean := coalesce(current_setting('app.email_verifier', true), 'off') = 'on';
  v_website boolean; v_listing boolean; v_ig boolean; v_jewel boolean; v_silver boolean;
  v_contact boolean; v_notmfr boolean;
  v_complete boolean;
  v_score int;
  v_reject text;
  v_cap_suspicious boolean;
  v_status text;
begin
  -- Normalise identity and contacts.
  new.name := trim(new.name);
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
  if coalesce(new.timezone, '') = '' then
    new.timezone := 'Asia/Kolkata';
  end if;
  begin
    v_probe := now() at time zone new.timezone;
  exception when others then
    new.timezone := case when new.region = 'india' then 'Asia/Kolkata' else 'UTC' end;
  end;

  -- Email status: only the MillionVerifier job may mark an email 'ok' or 'catch_all'.
  if new.email is null then
    new.email_status := 'not_found';
  elsif tg_op = 'INSERT' then
    if not v_verifier or new.email_status = 'not_found' then
      new.email_status := 'unverified';
    end if;
  elsif new.email is distinct from old.email then
    new.email_status := 'unverified';
    new.email_checked_at := null;
  elsif new.email_status is distinct from old.email_status and not v_verifier
        and new.email_status in ('ok', 'catch_all', 'not_found') then
    new.email_status := old.email_status;
  end if;

  -- A delivered WhatsApp message upgrades the status; nothing else may set 'confirmed'
  -- except the webhook (which also runs as the service role) or the owner.
  if new.phone_e164 is null and new.whatsapp_status in ('listed', 'confirmed', 'likely') then
    new.whatsapp_status := 'not_found';
  end if;
  if new.instagram_handle is null then
    new.instagram_status := 'not_found';
  end if;

  if not new.do_not_contact then
    new.do_not_contact := public.is_dnc(new.email, new.phone_e164, new.instagram_handle);
  end if;

  -- Legitimacy score.
  c := coalesce(new.legit_checks, '{}'::jsonb);
  v_website := (c->>'website_store')::boolean;
  v_listing := (c->>'listing_address')::boolean;
  v_ig := case
    when new.instagram_last_post_date is not null then new.instagram_last_post_date >= public.ist_today() - 90
    else (c->>'instagram_active')::boolean
  end;
  v_jewel := (c->>'jewellery_retailer')::boolean;
  v_silver := new.sells_silver in ('yes', 'likely');
  v_contact := (c->>'contact_official')::boolean;
  v_notmfr := (c->>'not_manufacturer')::boolean;

  v_score := 20 * coalesce(v_website, false)::int
           + 20 * coalesce(v_listing, false)::int
           + 20 * coalesce(v_ig, false)::int
           + 20 * (coalesce(v_jewel, false) and v_silver)::int
           + 10 * coalesce(v_contact, false)::int
           + 10 * coalesce(v_notmfr, false)::int;

  new.legit_checks := c || jsonb_build_object(
    'instagram_active', v_ig,
    'jewellery_silver', coalesce(v_jewel, false) and v_silver);
  new.legit_score := v_score;

  v_reject := null;
  if v_jewel is false then
    v_reject := 'Not a jewellery retailer';
  end if;
  if v_notmfr is false then
    v_reject := concat_ws('; ', v_reject, 'Manufacturer, wholesaler or marketplace');
  end if;
  if new.sells_silver = 'no' then
    v_reject := concat_ws('; ', v_reject, 'No silver range');
  end if;
  v_cap_suspicious := coalesce(v_jewel, false) and new.sells_silver = 'unknown';
  v_complete := v_website is not null and v_listing is not null and v_ig is not null
            and v_jewel is not null and v_contact is not null and v_notmfr is not null;

  if new.legit_override = 'rejected' then
    v_status := 'rejected';
    v_reject := coalesce(nullif(new.reject_reason, ''), 'Rejected by owner');
  elsif new.legit_override = 'approved' then
    v_status := 'legit';
    v_reject := null;
  elsif v_reject is not null then
    v_status := 'rejected';
  elsif not v_complete then
    v_status := 'pending';
  elsif v_score >= 70 and not v_cap_suspicious then
    v_status := 'legit';
  elsif v_score >= 40 then
    v_status := 'suspicious';
  else
    v_status := 'rejected';
    v_reject := 'Legit score ' || v_score || ' is below 40';
  end if;
  new.legit_status := v_status;
  new.reject_reason := case when v_status = 'rejected' then v_reject else null end;

  -- Ready per channel.
  new.ready_email := v_status = 'legit' and new.email_status = 'ok' and not new.do_not_contact;
  new.ready_whatsapp := v_status = 'legit' and new.phone_type = 'mobile'
                        and new.whatsapp_status in ('listed', 'confirmed') and not new.do_not_contact;
  new.ready_dm := v_status = 'legit' and new.instagram_status = 'verified_active' and not new.do_not_contact;

  -- Research status.
  if v_status = 'rejected' then
    new.research_status := 'rejected';
    new.rejected_at := coalesce(case when tg_op = 'UPDATE' then old.rejected_at end, now());
  elsif v_status = 'legit' and (new.ready_email or new.ready_whatsapp or new.ready_dm) then
    new.research_status := 'completed';
    new.completed_at := coalesce(case when tg_op = 'UPDATE' then old.completed_at end, now());
    new.rejected_at := null;
  else
    new.rejected_at := null;
    if new.research_status in ('completed', 'rejected') then
      new.research_status := 'in_progress';
    elsif new.research_status is null then
      new.research_status := 'gathered';
    end if;
  end if;

  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger stores_before_write
  before insert or update on public.stores
  for each row execute function public.stores_before_write();

-- The do-not-contact list also covers stores.
create or replace function public.dnc_after_insert_stores()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  update public.stores s set do_not_contact = true
  where not s.do_not_contact and (
    (new.kind = 'email' and s.email = new.value)
    or (new.kind = 'domain' and (split_part(coalesce(s.email, ''), '@', 2) = new.value or s.website_domain = new.value))
    or (new.kind = 'phone' and regexp_replace(coalesce(s.phone_e164, ''), '[^0-9]', '', 'g') = new.value)
    or (new.kind = 'instagram' and s.instagram_handle = new.value));
  return new;
end $$;

create trigger dnc_after_insert_stores
  after insert on public.dnc_list
  for each row execute function public.dnc_after_insert_stores();

-- WhatsApp delivery feedback from the Cloud API flows back to the store.
create or replace function public.messages_whatsapp_feedback()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_store uuid;
begin
  if new.channel <> 'whatsapp' then
    return null;
  end if;
  select store_id into v_store from public.leads where id = new.lead_id;
  if v_store is null then
    return null;
  end if;
  if new.direction = 'in' or (new.direction = 'out' and new.status in ('delivered', 'read')) then
    update public.stores set whatsapp_status = 'confirmed'
      where id = v_store and whatsapp_status <> 'confirmed';
  elsif new.direction = 'out' and new.status = 'failed' and new.error ilike '%not on whatsapp%' then
    update public.stores set whatsapp_status = 'not_on_whatsapp' where id = v_store;
  end if;
  return null;
end $$;

create trigger messages_whatsapp_feedback
  after insert or update of status on public.messages
  for each row execute function public.messages_whatsapp_feedback();

-- ---------------------------------------------------------------------------
-- Daily research numbers (a view, so it always matches the table)
-- ---------------------------------------------------------------------------

create or replace view public.research_days
with (security_invoker = true)
as
with bounds as (
  select least(coalesce((select min(batch_date) from public.stores), public.ist_today()), public.ist_today() - 13) as first_day
),
days as (
  select generate_series((select first_day from bounds), public.ist_today(), interval '1 day')::date as d
),
g as (
  select batch_date as d, count(*)::int as gathered,
         count(*) filter (where region = 'india')::int as g_india,
         count(*) filter (where region = 'international')::int as g_intl
  from public.stores group by batch_date
),
c as (
  select public.ist_date(completed_at) as d, count(*)::int as completed,
         count(*) filter (where region = 'india')::int as c_india,
         count(*) filter (where region = 'international')::int as c_intl
  from public.stores where completed_at is not null group by 1
),
r as (
  select public.ist_date(rejected_at) as d, count(*)::int as rejected
  from public.stores where rejected_at is not null group by 1
)
select
  days.d as batch_date,
  coalesce(g.gathered, 0) as gathered_count,
  coalesce(c.completed, 0) as completed_count,
  coalesce(c.c_india, 0) as india_count,
  coalesce(c.c_intl, 0) as international_count,
  coalesce(g.g_india, 0) as gathered_india,
  coalesce(g.g_intl, 0) as gathered_international,
  coalesce(r.rejected, 0) as rejected_count,
  coalesce(t.target_completed,
           (select (value #>> '{}')::int from public.settings where key = 'research_target_completed'), 60) as target_completed,
  t.notes
from days
left join g on g.d = days.d
left join c on c.d = days.d
left join r on r.d = days.d
left join public.research_targets t on t.batch_date = days.d;

create or replace function public.research_summary()
returns jsonb
language sql stable
set search_path = public
as $$
  with today as (select * from public.research_days where batch_date = public.ist_today()),
  totals as (
    select
      count(*)::int as gathered_total,
      count(*) filter (where completed_at is not null)::int as completed_total,
      count(*) filter (where research_status = 'completed' and region = 'india')::int as completed_india,
      count(*) filter (where research_status = 'completed' and region = 'international')::int as completed_international,
      count(*) filter (where legit_status = 'suspicious' and legit_override is null)::int as suspicious_waiting,
      count(*) filter (where research_status in ('gathered', 'in_progress'))::int as todo,
      count(*) filter (where research_status = 'completed' and not pushed_to_leads)::int as completed_not_pushed,
      count(*) filter (where ready_email)::int as ready_email,
      count(*) filter (where ready_whatsapp)::int as ready_whatsapp,
      count(*) filter (where ready_dm)::int as ready_dm
    from public.stores
  ),
  waiting as (
    select count(*)::int as n
    from public.stores s left join public.leads l on l.id = s.lead_id
    where s.research_status = 'completed' and (not s.pushed_to_leads or l.last_touch_at is null)
  )
  select jsonb_build_object(
    'date', public.ist_today(),
    'gathered_today', coalesce((select gathered_count from today), 0),
    'completed_today', coalesce((select completed_count from today), 0),
    'completed_today_india', coalesce((select india_count from today), 0),
    'completed_today_international', coalesce((select international_count from today), 0),
    'rejected_today', coalesce((select rejected_count from today), 0),
    'target_completed', coalesce((select target_completed from today), 60),
    'gap_to_target', greatest(0, coalesce((select target_completed from today), 60) - coalesce((select completed_count from today), 0)),
    'waiting_to_contact', (select n from waiting),
    'split_target', coalesce((select value from public.settings where key = 'region_split'), '{"india":65,"international":35}'::jsonb)
  ) || (select to_jsonb(totals) from totals)
$$;

-- The agent's work queue: unfinished stores, best fit first, keeping the 65/35 mix.
create or replace function public.stores_todo(p_limit int default 100)
returns setof public.stores
language plpgsql stable
set search_path = public
as $$
declare
  v_split numeric := coalesce((select (value->>'india')::numeric from public.settings where key = 'region_split'), 65);
  v_india int := ceil(p_limit * v_split / 100.0);
  v_intl int := p_limit - ceil(p_limit * v_split / 100.0);
  v_got_india int;
  v_got_intl int;
begin
  select count(*) into v_got_india from (
    select 1 from public.stores where research_status in ('gathered', 'in_progress') and region = 'india' limit v_india) x;
  select count(*) into v_got_intl from (
    select 1 from public.stores where research_status in ('gathered', 'in_progress') and region = 'international' limit v_intl) x;
  -- Fill a short region from the other one.
  if v_got_india < v_india then v_intl := v_intl + (v_india - v_got_india); end if;
  if v_got_intl < v_intl then v_india := v_india + (v_intl - v_got_intl); end if;

  return query (
    select * from public.stores
    where research_status in ('gathered', 'in_progress') and region = 'india'
    order by fit_score desc, gathered_at asc limit v_india
  ) union all (
    select * from public.stores
    where research_status in ('gathered', 'in_progress') and region = 'international'
    order by fit_score desc, gathered_at asc limit v_intl
  );
end $$;

-- Rows for the three export sheets.
create or replace function public.stores_export(
  p_region text default null, p_segment text default null,
  p_batch_from date default null, p_batch_to date default null,
  p_only_uncontacted boolean default true)
returns jsonb
language sql stable
set search_path = public
as $$
  with base as (
    select s.*
    from public.stores s
    left join public.leads l on l.id = s.lead_id
    where s.research_status = 'completed'
      and (p_region is null or s.region = p_region)
      and (p_segment is null or s.segment = p_segment)
      and (p_batch_from is null or s.batch_date >= p_batch_from)
      and (p_batch_to is null or s.batch_date <= p_batch_to)
      and (not p_only_uncontacted or not s.pushed_to_leads or l.last_touch_at is null)
  )
  select jsonb_build_object(
    'email', coalesce((select jsonb_agg(jsonb_build_object(
        'store', name, 'contact_name', contact_name, 'email', email, 'city', city, 'country', country,
        'segment', segment, 'fit_note', fit_notes, 'website', website) order by fit_score desc)
      from base where ready_email), '[]'::jsonb),
    'whatsapp', coalesce((select jsonb_agg(jsonb_build_object(
        'store', name, 'phone_e164', phone_e164,
        'wa_link', 'https://wa.me/' || regexp_replace(phone_e164, '[^0-9]', '', 'g'),
        'city', city, 'country', country, 'segment', segment, 'fit_note', fit_notes) order by fit_score desc)
      from base where ready_whatsapp), '[]'::jsonb),
    'dm', coalesce((select jsonb_agg(jsonb_build_object(
        'store', name, 'instagram_handle', instagram_handle,
        'profile_link', 'https://instagram.com/' || instagram_handle, 'followers', instagram_followers,
        'city', city, 'country', country, 'segment', segment, 'fit_note', fit_notes) order by fit_score desc)
      from base where ready_dm), '[]'::jsonb)
  )
$$;

-- Push Completed stores to leads (deduplicated) and optionally into a campaign.
-- Only legit + completed stores can ever be pushed: suspicious ones need the owner first.
create or replace function public.push_stores_to_leads(p_store_ids uuid[], p_campaign_id uuid default null)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  s public.stores;
  v_lead_id uuid;
  v_created int := 0;
  v_linked int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_lead_ids uuid[] := '{}';
  v_enrolled int := 0;
begin
  for s in select * from public.stores where id = any(p_store_ids) order by fit_score desc loop
    if s.legit_status <> 'legit' or s.research_status <> 'completed' then
      v_skipped := v_skipped || jsonb_build_object('id', s.id, 'name', s.name,
        'reason', 'Not completed or not legit (' || s.legit_status || ')');
      continue;
    end if;

    v_lead_id := s.lead_id;
    if v_lead_id is null then
      select l.id into v_lead_id from public.leads l
      where (s.ready_email and lower(l.email) = s.email)
         or (s.phone_e164 is not null and l.phone_e164 = s.phone_e164)
         or (s.instagram_handle is not null and l.instagram_handle = s.instagram_handle)
         or (s.website_domain is not null and l.website_domain = s.website_domain)
      limit 1;
    end if;

    if v_lead_id is null then
      perform set_config('app.email_verifier', 'on', true);
      insert into public.leads (
        store_id, store_name, contact_name, segment, region, country, city, timezone,
        email, email_status, email_checked_at, phone_e164, whatsapp_ok, published_whatsapp,
        instagram_handle, website, google_maps_url, source, fit_score, fit_reason)
      values (
        s.id, s.name, s.contact_name, s.segment, s.region, s.country, s.city, s.timezone,
        case when s.ready_email then s.email end,
        case when s.ready_email then 'ok' else 'unverified' end,
        case when s.ready_email then s.email_checked_at end,
        case when s.ready_whatsapp then s.phone_e164 end,
        s.ready_whatsapp, s.ready_whatsapp,
        case when s.instagram_status in ('verified_active', 'found') then s.instagram_handle end,
        s.website, s.google_maps_url, 'stores:' || coalesce(s.source, 'other'),
        greatest(1, least(5, round(s.fit_score / 20.0)::int)), s.fit_notes)
      returning id into v_lead_id;
      perform set_config('app.email_verifier', 'off', true);
      v_created := v_created + 1;
    else
      update public.leads l set
        store_id = coalesce(l.store_id, s.id),
        contact_name = coalesce(l.contact_name, s.contact_name),
        segment = coalesce(l.segment, s.segment),
        instagram_handle = coalesce(l.instagram_handle,
          case when s.instagram_status in ('verified_active', 'found') then s.instagram_handle end),
        website = coalesce(l.website, s.website),
        google_maps_url = coalesce(l.google_maps_url, s.google_maps_url),
        fit_reason = coalesce(l.fit_reason, s.fit_notes)
      where l.id = v_lead_id;
      v_linked := v_linked + 1;
    end if;

    update public.stores set pushed_to_leads = true, pushed_at = coalesce(pushed_at, now()), lead_id = v_lead_id
      where id = s.id;
    v_lead_ids := v_lead_ids || v_lead_id;
  end loop;

  if p_campaign_id is not null and cardinality(v_lead_ids) > 0 then
    v_enrolled := public.enroll_leads(p_campaign_id, v_lead_ids);
  end if;

  return jsonb_build_object('created', v_created, 'linked', v_linked, 'skipped', v_skipped,
                            'lead_ids', to_jsonb(v_lead_ids), 'enrolled', v_enrolled);
end $$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.stores enable row level security;
alter table public.research_targets enable row level security;
create policy owner_all on public.stores for all to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));
create policy owner_all on public.research_targets for all to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));
revoke all on public.stores from anon;
revoke all on public.research_targets from anon;

revoke execute on function public.research_summary() from public, anon;
revoke execute on function public.stores_todo(int) from public, anon;
revoke execute on function public.stores_export(text, text, date, date, boolean) from public, anon;
revoke execute on function public.push_stores_to_leads(uuid[], uuid) from public, anon;
grant execute on function public.research_summary() to authenticated, service_role;
grant execute on function public.stores_todo(int) to authenticated, service_role;
grant execute on function public.stores_export(text, text, date, date, boolean) to authenticated, service_role;
grant execute on function public.push_stores_to_leads(uuid[], uuid) to authenticated, service_role;
