-- Extra guards: the primary website domain is never used for cold email, and mailboxes
-- are linked to their domain automatically.

create or replace function public.senders_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_domain public.domains;
begin
  new.email := lower(trim(new.email));
  if new.domain_id is null then
    select * into v_domain from public.domains where domain = split_part(new.email, '@', 2);
    new.domain_id := v_domain.id;
  else
    select * into v_domain from public.domains where id = new.domain_id;
  end if;
  if new.cold_enabled and (coalesce(v_domain.is_primary, false)
      or exists (select 1 from public.domains d where d.is_primary and d.domain = split_part(new.email, '@', 2))) then
    raise exception 'Cold email from the primary website domain is blocked. Use a secondary sending domain.';
  end if;
  if new.cold_enabled and new.ramp_start_date is null then
    new.ramp_start_date := (now() at time zone 'Asia/Kolkata')::date;
  end if;
  if new.max_gap_minutes < new.min_gap_minutes then
    new.max_gap_minutes := new.min_gap_minutes;
  end if;
  if new.paused and (tg_op = 'INSERT' or not old.paused) then
    new.paused_at := now();
  end if;
  if not new.paused then
    new.pause_reason := null;
    new.paused_at := null;
  end if;
  return new;
end $$;

create or replace function public.domains_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.domain := lower(trim(both '.' from trim(new.domain)));
  new.domain := regexp_replace(new.domain, '^(https?://)?(www\.)?', '');
  new.domain := split_part(new.domain, '/', 1);
  if new.paused and (tg_op = 'INSERT' or not old.paused) then
    new.paused_at := now();
  end if;
  if not new.paused then
    new.pause_reason := null;
    new.paused_at := null;
  end if;
  return new;
end $$;

drop trigger if exists domains_before_write on public.domains;
create trigger domains_before_write
  before insert or update on public.domains
  for each row execute function public.domains_before_write();

-- Marking a domain as the primary website domain switches cold email off for its mailboxes.
create or replace function public.domains_after_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.is_primary then
    update public.senders set cold_enabled = false
      where cold_enabled and (domain_id = new.id or split_part(email, '@', 2) = new.domain);
  end if;
  update public.senders set domain_id = new.id
    where domain_id is null and split_part(email, '@', 2) = new.domain;
  return null;
end $$;

drop trigger if exists domains_after_write on public.domains;
create trigger domains_after_write
  after insert or update of is_primary, domain on public.domains
  for each row execute function public.domains_after_write();

-- Mailboxes that may send one email right now (never on a primary domain).
create or replace function public.eligible_senders()
returns setof public.sender_stats
language sql stable security definer
set search_path = public
as $$
  with st as (select * from public.sender_stats),
  dom as (
    select domain_id, sum(sent_today)::int as domain_sent_today
    from st where domain_id is not null group by domain_id
  )
  select st.*
  from st
  left join dom on dom.domain_id = st.domain_id
  where not st.paused
    and st.cold_enabled
    and st.token_status = 'ok'
    and st.provider in ('gmail', 'microsoft365', 'mock')
    and not st.domain_paused
    and not exists (select 1 from public.domains d where d.id = st.domain_id and d.is_primary)
    and st.next_send_at <= now()
    and st.sent_today < st.today_cap
    and (st.domain_id is null or coalesce(dom.domain_sent_today, 0) < st.domain_cap)
    and (now() at time zone st.window_tz)::time between st.window_start and st.window_end
  order by (st.today_cap - st.sent_today) desc, st.next_send_at
$$;

revoke execute on function public.eligible_senders() from public, anon, authenticated;

insert into public.settings (key, value) values
  ('dm_paused_until', 'null'),
  ('warmup_filter', '[]'),
  ('agent_send_mode', '"chat"'),
  ('agent_can_enroll_running', 'false'),
  ('channel_paused_by', '{}')
on conflict (key) do nothing;

-- Leads: an email is only 'ok' / 'catch_all' after the verifier said so (or when it is
-- copied from a store whose same email was verified).
create or replace function public.leads_email_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.email_status in ('ok', 'catch_all')
     and (tg_op = 'INSERT' or new.email_status is distinct from old.email_status or new.email is distinct from old.email)
     and coalesce(current_setting('app.email_verifier', true), 'off') <> 'on'
     and not (new.store_id is not null and exists (
       select 1 from public.stores s
       where s.id = new.store_id and lower(s.email) = new.email and s.email_status = new.email_status)) then
    new.email_status := 'unverified';
  end if;
  if new.email is null and new.email_status in ('ok', 'catch_all', 'unverified') then
    new.email_status := 'unverified';
  end if;
  return new;
end $$;

drop trigger if exists leads_email_guard on public.leads;
create trigger leads_email_guard
  before insert or update of email, email_status on public.leads
  for each row execute function public.leads_email_guard();

-- Duplicate finder used by every import path (owner CSV, agent API).
-- Input: a JSON array of rows. Output: one row per (input index, existing record) match.
create or replace function public.find_store_matches(p jsonb)
returns table (idx int, store_id uuid, matched_on text)
language sql stable security definer
set search_path = public
as $$
  with input as (
    select (t.ord - 1)::int as idx,
           public.normalize_domain(t.x->>'website') as dom,
           nullif(t.x->>'phone_e164', '') as phone,
           public.normalize_handle(t.x->>'instagram_handle') as handle,
           lower(trim(coalesce(t.x->>'name', ''))) as name,
           lower(trim(coalesce(t.x->>'city', ''))) as city
    from jsonb_array_elements(p) with ordinality as t(x, ord)
  )
  select i.idx, s.id,
    case when i.dom is not null and s.website_domain = i.dom then 'website'
         when i.phone is not null and s.phone_e164 = i.phone then 'phone'
         when i.handle is not null and s.instagram_handle = i.handle then 'instagram'
         else 'name_city' end
  from input i
  join public.stores s on (i.dom is not null and s.website_domain = i.dom)
     or (i.phone is not null and s.phone_e164 = i.phone)
     or (i.handle is not null and s.instagram_handle = i.handle)
     or (i.name <> '' and lower(s.name) = i.name and lower(coalesce(s.city, '')) = i.city)
$$;

create or replace function public.find_lead_matches(p jsonb)
returns table (idx int, lead_id uuid, matched_on text)
language sql stable security definer
set search_path = public
as $$
  with input as (
    select (t.ord - 1)::int as idx,
           nullif(lower(trim(coalesce(t.x->>'email', ''))), '') as email,
           nullif(t.x->>'phone_e164', '') as phone,
           public.normalize_handle(t.x->>'instagram_handle') as handle,
           public.normalize_domain(t.x->>'website') as dom
    from jsonb_array_elements(p) with ordinality as t(x, ord)
  )
  select i.idx, l.id,
    case when i.email is not null and lower(l.email) = i.email then 'email'
         when i.phone is not null and l.phone_e164 = i.phone then 'phone'
         when i.handle is not null and l.instagram_handle = i.handle then 'instagram'
         else 'website' end
  from input i
  join public.leads l on (i.email is not null and lower(l.email) = i.email)
     or (i.phone is not null and l.phone_e164 = i.phone)
     or (i.handle is not null and l.instagram_handle = i.handle)
     or (i.dom is not null and l.website_domain = i.dom)
$$;

-- Normalised keys for in-batch de-duplication (same rules as the unique indexes).
create or replace function public.normalize_keys(p jsonb)
returns table (idx int, dom text, handle text)
language sql immutable
as $$
  select (t.ord - 1)::int, public.normalize_domain(t.x->>'website'), public.normalize_handle(t.x->>'instagram_handle')
  from jsonb_array_elements(p) with ordinality as t(x, ord)
$$;

revoke execute on function public.find_store_matches(jsonb) from public, anon, authenticated;
revoke execute on function public.find_lead_matches(jsonb) from public, anon, authenticated;
