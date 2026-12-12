-- SUTRA B2B Command Center: business rules that must hold whatever path writes the data
-- (Edge Functions, the agent API, the owner's app). Kept in the database on purpose.

-- ---------------------------------------------------------------------------
-- Sequences
-- ---------------------------------------------------------------------------

-- Move an enrolment past a finished (or skipped) step and schedule the next one.
-- Steps are anchored to the day the first step went out ("Day 3" = 3 days after
-- Day 0), with at least 12 hours between two steps.
create or replace function public.advance_enrollment(p_enrollment_id uuid, p_done_step int, p_at timestamptz default now())
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  e public.enrollments;
  nxt public.sequence_steps;
  v_anchor timestamptz;
  v_pause int;
begin
  select * into e from public.enrollments where id = p_enrollment_id for update;
  if not found or e.status <> 'active' then
    return;
  end if;
  -- Ignore stale calls for a step that is already behind us.
  if e.next_step_no is not null and p_done_step < e.next_step_no then
    return;
  end if;

  v_anchor := coalesce(e.first_sent_at, p_at);

  select * into nxt from public.sequence_steps
  where campaign_id = e.campaign_id and step_no > p_done_step
  order by step_no limit 1;

  if nxt.id is null then
    update public.enrollments
      set current_step = p_done_step, next_step_no = null, next_due_at = null,
          status = 'completed', first_sent_at = v_anchor
      where id = e.id;
    select coalesce((value #>> '{}')::int, 60) into v_pause from public.settings where key = 'pause_days_after_sequence';
    update public.leads set next_action_at = p_at + make_interval(days => coalesce(v_pause, 60))
      where id = e.lead_id;
  else
    update public.enrollments
      set current_step = p_done_step,
          next_step_no = nxt.step_no,
          first_sent_at = v_anchor,
          next_due_at = greatest(v_anchor + make_interval(days => nxt.day_offset), p_at + interval '12 hours')
      where id = e.id;
  end if;
end $$;

-- Claim enrolments whose next step is due, so the scheduler can queue their messages.
create or replace function public.claim_due_enrollments(p_limit int default 200)
returns table (enrollment_id uuid, campaign_id uuid, lead_id uuid, step_no int, sender_id uuid)
language plpgsql security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select e.id
    from public.enrollments e
    join public.campaigns c on c.id = e.campaign_id and c.status = 'running'
    where e.status = 'active'
      and e.next_step_no is not null
      and e.next_due_at is not null
      and e.next_due_at <= now()
    order by e.next_due_at
    limit p_limit
    for update of e skip locked
  )
  update public.enrollments e
    set next_due_at = null
  from due
  where e.id = due.id
  returning e.id, e.campaign_id, e.lead_id, e.next_step_no, e.sender_id;
end $$;

-- Leads matching a campaign's segment filter (never do-not-contact leads).
-- Filter keys (all optional): segments, regions, countries, cities, stages, sources,
-- tags, min_fit, email_status, require_email, require_instagram, require_whatsapp,
-- include_contacted (default false), lead_ids.
create or replace function public.leads_matching_filter(p jsonb)
returns setof public.leads
language sql stable
as $$
  select l.*
  from public.leads l
  where not l.do_not_contact
    and (l.next_action_at is null or l.next_action_at <= now())
    and (coalesce((p->>'include_contacted')::boolean, false) or l.last_touch_at is null)
    and (jsonb_array_length(coalesce(p->'lead_ids', '[]'::jsonb)) = 0
         or l.id::text in (select jsonb_array_elements_text(p->'lead_ids')))
    and (jsonb_array_length(coalesce(p->'segments', '[]'::jsonb)) = 0
         or l.segment in (select jsonb_array_elements_text(p->'segments')))
    and (jsonb_array_length(coalesce(p->'regions', '[]'::jsonb)) = 0
         or l.region in (select jsonb_array_elements_text(p->'regions')))
    and (jsonb_array_length(coalesce(p->'countries', '[]'::jsonb)) = 0
         or lower(l.country) in (select lower(x) from jsonb_array_elements_text(p->'countries') x))
    and (jsonb_array_length(coalesce(p->'cities', '[]'::jsonb)) = 0
         or lower(l.city) in (select lower(x) from jsonb_array_elements_text(p->'cities') x))
    and (jsonb_array_length(coalesce(p->'stages', '[]'::jsonb)) = 0
         or l.stage in (select jsonb_array_elements_text(p->'stages')))
    and (jsonb_array_length(coalesce(p->'sources', '[]'::jsonb)) = 0
         or l.source in (select jsonb_array_elements_text(p->'sources')))
    and (jsonb_array_length(coalesce(p->'tags', '[]'::jsonb)) = 0
         or l.tags && array(select jsonb_array_elements_text(p->'tags')))
    and (jsonb_array_length(coalesce(p->'email_status', '[]'::jsonb)) = 0
         or l.email_status in (select jsonb_array_elements_text(p->'email_status')))
    and (p->>'min_fit' is null or coalesce(l.fit_score, 0) >= (p->>'min_fit')::int)
    and (not coalesce((p->>'require_email')::boolean, false) or (l.email is not null and l.email_status in ('ok', 'catch_all')))
    and (not coalesce((p->>'require_instagram')::boolean, false) or l.instagram_handle is not null)
    and (not coalesce((p->>'require_whatsapp')::boolean, false) or (l.phone_e164 is not null and l.whatsapp_ok))
$$;

create or replace function public.count_matching_leads(p jsonb)
returns int
language sql stable
as $$
  select count(*)::int from public.leads_matching_filter(p)
$$;

-- Enrol leads into a campaign. Leads already in another active sequence are skipped.
-- If the campaign is running, their first step is due now; otherwise it waits for launch.
create or replace function public.enroll_leads(p_campaign_id uuid, p_lead_ids uuid[])
returns int
language plpgsql
set search_path = public
as $$
declare
  c public.campaigns;
  v_first int;
  v_count int;
begin
  select * into c from public.campaigns where id = p_campaign_id;
  if not found then
    raise exception 'Campaign not found';
  end if;
  select min(step_no) into v_first from public.sequence_steps where campaign_id = p_campaign_id;
  if v_first is null then
    raise exception 'Campaign has no steps';
  end if;
  insert into public.enrollments (campaign_id, lead_id, next_step_no, next_due_at)
  select p_campaign_id, l.id, v_first, case when c.status = 'running' then now() end
  from public.leads l
  where l.id = any(p_lead_ids)
    and not l.do_not_contact
    and not exists (select 1 from public.enrollments e where e.lead_id = l.id and e.status = 'active')
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Owner approval: enrol the segment, then start the first step for everyone waiting.
create or replace function public.launch_campaign(p_campaign_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  c public.campaigns;
  v_enrolled int := 0;
  v_ids uuid[];
begin
  select * into c from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'Campaign not found';
  end if;
  if not exists (select 1 from public.sequence_steps where campaign_id = p_campaign_id) then
    raise exception 'Campaign has no steps';
  end if;

  update public.campaigns
    set status = 'running', approved_at = coalesce(approved_at, now()), launched_at = coalesce(launched_at, now())
    where id = p_campaign_id;

  if c.segment_filter is not null and c.segment_filter <> '{}'::jsonb then
    select array_agg(id) into v_ids from public.leads_matching_filter(c.segment_filter);
    if v_ids is not null then
      v_enrolled := public.enroll_leads(p_campaign_id, v_ids);
    end if;
  end if;

  update public.enrollments
    set next_due_at = now()
    where campaign_id = p_campaign_id and status = 'active' and next_due_at is null
      and current_step = 0 and next_step_no is not null
      and not exists (select 1 from public.messages m where m.enrollment_id = enrollments.id and m.status in ('queued', 'sending'));

  return jsonb_build_object(
    'enrolled_now', v_enrolled,
    'active', (select count(*) from public.enrollments where campaign_id = p_campaign_id and status = 'active'));
end $$;

-- ---------------------------------------------------------------------------
-- Messages keep threads, leads and sequences in step
-- ---------------------------------------------------------------------------

create or replace function public.messages_before_write()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_real constant text[] := array['sent', 'delivered', 'read', 'received', 'bounced'];
  v_is_real boolean;
  v_was_real boolean;
  v_at timestamptz;
  v_thread_id uuid;
  v_class_changed boolean;
  v_lead public.leads;
begin
  if new.direction = 'in' then
    new.received_at := coalesce(new.received_at, now());
    if new.status not in ('received', 'cancelled') then
      new.status := 'received';
    end if;
  elsif new.status in ('sent', 'delivered', 'read') then
    new.sent_at := coalesce(new.sent_at, now());
  end if;

  v_is_real := new.status = any(v_real);
  v_was_real := tg_op = 'UPDATE' and old.status = any(v_real);

  -- 1. A message has just happened (sent or received): update its thread and lead.
  if v_is_real and not v_was_real then
    v_at := case when new.direction = 'in' then new.received_at else coalesce(new.sent_at, now()) end;

    insert into public.threads as t (lead_id, channel, thread_key, sender_id, subject,
                                      last_message_at, last_snippet, last_direction)
    values (new.lead_id, new.channel, new.thread_key, new.sender_id, new.subject,
            v_at, left(coalesce(new.body, ''), 200), new.direction)
    on conflict (lead_id, channel) do update set
      thread_key = coalesce(excluded.thread_key, t.thread_key),
      sender_id = coalesce(excluded.sender_id, t.sender_id),
      subject = coalesce(t.subject, excluded.subject),
      last_message_at = greatest(coalesce(t.last_message_at, excluded.last_message_at), excluded.last_message_at),
      last_snippet = case when excluded.last_message_at >= coalesce(t.last_message_at, '-infinity') then excluded.last_snippet else t.last_snippet end,
      last_direction = case when excluded.last_message_at >= coalesce(t.last_message_at, '-infinity') then excluded.last_direction else t.last_direction end
    returning id into v_thread_id;
    new.thread_id := v_thread_id;

    if new.direction = 'in' then
      update public.threads set
        last_inbound_at = greatest(coalesce(last_inbound_at, v_at), v_at),
        unread_count = unread_count + 1,
        needs_action = coalesce(new.classification, 'new') not in ('auto_reply', 'unsubscribe'),
        status = case when new.classification is null then 'new' else new.classification end
      where id = v_thread_id;

      if new.channel = 'whatsapp' then
        update public.leads set whatsapp_ok = true where id = new.lead_id and not whatsapp_ok;
      end if;

      if coalesce(new.classification, 'other') <> 'auto_reply' then
        update public.leads set
          last_reply_at = greatest(coalesce(last_reply_at, v_at), v_at),
          stage = case when public.stage_rank(stage) between 0 and 1 then 'replied' else stage end
        where id = new.lead_id;
        -- Any real reply on any channel stops every sequence for this lead.
        update public.enrollments
          set status = case when new.classification = 'unsubscribe' then 'unsubscribed' else 'replied' end
          where lead_id = new.lead_id and status = 'active';
        update public.messages set status = 'cancelled', error = 'Lead replied'
          where lead_id = new.lead_id and direction = 'out' and status = 'queued' and id <> new.id;
      end if;
    else
      update public.leads set
        last_touch_at = greatest(coalesce(last_touch_at, v_at), v_at),
        stage = case when stage = 'new' then 'contacted' else stage end
      where id = new.lead_id;
      if new.actor in ('owner', 'agent') and new.enrollment_id is null then
        update public.threads set needs_action = false, unread_count = 0 where id = v_thread_id;
      end if;
    end if;
  end if;

  -- 2. Classification effects (set at insert or later by the classifier).
  v_class_changed := new.direction = 'in' and new.classification is not null
    and (tg_op = 'INSERT' or new.classification is distinct from old.classification);
  if v_class_changed and new.thread_id is not null then
    update public.threads set
      status = new.classification,
      needs_action = new.classification not in ('auto_reply', 'unsubscribe')
    where id = new.thread_id;
  end if;
  if v_class_changed then
    if new.classification = 'unsubscribe' then
      select * into v_lead from public.leads where id = new.lead_id;
      update public.leads set do_not_contact = true,
        email_status = case when new.channel = 'email' then 'unsubscribed' else email_status end
      where id = new.lead_id;
      if new.channel = 'email' and v_lead.email is not null then
        insert into public.dnc_list (kind, value, reason) values ('email', v_lead.email, 'Unsubscribed by reply')
        on conflict do nothing;
      elsif new.channel = 'whatsapp' and v_lead.phone_e164 is not null then
        insert into public.dnc_list (kind, value, reason) values ('phone', v_lead.phone_e164, 'Unsubscribed on WhatsApp')
        on conflict do nothing;
      elsif new.channel = 'instagram' and v_lead.instagram_handle is not null then
        insert into public.dnc_list (kind, value, reason) values ('instagram', v_lead.instagram_handle, 'Unsubscribed on Instagram')
        on conflict do nothing;
      end if;
    elsif new.classification = 'interested' then
      update public.leads set stage = 'interested'
        where id = new.lead_id and public.stage_rank(stage) between 0 and 2;
    elsif new.classification = 'not_now' then
      update public.leads set next_action_at = now() + interval '60 days'
        where id = new.lead_id;
    end if;
  end if;

  -- 3. Outbound sequence steps move the sequence on when sent, failed or cancelled.
  if new.direction = 'out' and new.enrollment_id is not null and new.step_no is not null
     and tg_op = 'UPDATE' and old.status in ('queued', 'sending') and new.status <> old.status
     and new.status in ('sent', 'delivered', 'read', 'failed', 'cancelled') then
    if new.status in ('sent', 'delivered', 'read') then
      update public.enrollments set
        sender_id = case when new.channel = 'email' then coalesce(sender_id, new.sender_id) else sender_id end,
        email_thread_key = case when new.channel = 'email' then coalesce(new.thread_key, email_thread_key) else email_thread_key end,
        email_subject = case when new.channel = 'email' then coalesce(email_subject, new.subject) else email_subject end,
        last_rfc_message_id = case when new.channel = 'email' then coalesce(new.rfc_message_id, last_rfc_message_id) else last_rfc_message_id end,
        first_sent_at = coalesce(first_sent_at, new.sent_at)
      where id = new.enrollment_id;
    end if;
    perform public.advance_enrollment(new.enrollment_id, new.step_no, coalesce(new.sent_at, now()));
  end if;

  return new;
end $$;

create trigger messages_before_write
  before insert or update on public.messages
  for each row execute function public.messages_before_write();

-- Steps logged straight as sent (manual DMs via the agent API) also advance.
create or replace function public.messages_after_insert()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.direction = 'out' and new.enrollment_id is not null and new.step_no is not null
     and new.status in ('sent', 'delivered', 'read') then
    perform public.advance_enrollment(new.enrollment_id, new.step_no, coalesce(new.sent_at, now()));
  end if;
  return null;
end $$;

create trigger messages_after_insert
  after insert on public.messages
  for each row execute function public.messages_after_insert();

-- Do-not-contact stops all sequences and queued messages.
create or replace function public.leads_after_dnc()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.do_not_contact and not old.do_not_contact then
    update public.enrollments set status = 'unsubscribed' where lead_id = new.id and status = 'active';
    update public.messages set status = 'cancelled', error = 'Do not contact'
      where lead_id = new.id and direction = 'out' and status = 'queued';
  end if;
  return null;
end $$;

create trigger leads_after_dnc
  after update of do_not_contact on public.leads
  for each row execute function public.leads_after_dnc();

-- ---------------------------------------------------------------------------
-- Mailbox capacity and the email dispatcher
-- ---------------------------------------------------------------------------

create or replace function public.sender_cap(p_base int, p_max int, p_step int, p_every int, p_ramp_start date)
returns int
language sql stable
as $$
  select case
    when p_ramp_start is null then p_base
    else least(p_max, p_base + p_step * (greatest(0, public.ist_today() - p_ramp_start) / greatest(1, p_every)))
  end
$$;

create or replace view public.sender_stats
with (security_invoker = true)
as
select
  s.id, s.email, s.provider, s.display_name, s.domain_id, d.domain,
  coalesce(d.paused, false) as domain_paused, d.daily_cap as domain_cap,
  s.paused, s.pause_reason, s.paused_at, s.cold_enabled, s.warmup_status, s.warmup_provider,
  s.token_status, s.token_error, s.next_send_at, s.window_start, s.window_end, s.window_tz,
  s.base_cap, s.max_cap, s.ramp_step, s.ramp_every_days, s.min_gap_minutes, s.max_gap_minutes,
  s.warmup_start_date, s.ramp_start_date, s.last_polled_at, s.created_at,
  (public.ist_today() - s.warmup_start_date) + 1 as warmup_day,
  public.sender_cap(s.base_cap, s.max_cap, s.ramp_step, s.ramp_every_days, s.ramp_start_date) as today_cap,
  coalesce(t.sent_today, 0) as sent_today,
  coalesce(b.sends_last100, 0) as sends_last100,
  coalesce(b.bounces_last100, 0) as bounces_last100
from public.senders s
left join public.domains d on d.id = s.domain_id
left join lateral (
  select count(*)::int as sent_today
  from public.messages m
  where m.sender_id = s.id and m.channel = 'email' and m.direction = 'out'
    and m.sent_at >= public.ist_day_start()
) t on true
left join lateral (
  select count(*)::int as sends_last100, count(*) filter (where x.status = 'bounced')::int as bounces_last100
  from (
    select m.status from public.messages m
    where m.sender_id = s.id and m.channel = 'email' and m.direction = 'out' and m.sent_at is not null
    order by m.sent_at desc limit 100
  ) x
) b on true;

create or replace function public.is_freemail(p_domain text)
returns boolean
language sql immutable
as $$
  select coalesce(p_domain, '') in (
    'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com',
    'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
    'rediffmail.com', 'protonmail.com', 'proton.me', 'zoho.com', 'zohomail.in', 'gmx.com', 'mail.com',
    'yandex.com', 'hotmail.co.uk', 'yahoo.co.uk', 'btinternet.com', 'outlook.in')
$$;

create or replace function public.local_hours_ok(p_tz text, p_start time, p_end time, p_days int[])
returns boolean
language sql stable
as $$
  select extract(isodow from (now() at time zone p_tz))::int = any(p_days)
     and (now() at time zone p_tz)::time >= p_start
     and (now() at time zone p_tz)::time < p_end
$$;

-- Mailboxes that may send one email right now.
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
    and st.next_send_at <= now()
    and st.sent_today < st.today_cap
    and (st.domain_id is null or coalesce(dom.domain_sent_today, 0) < st.domain_cap)
    and (now() at time zone st.window_tz)::time between st.window_start and st.window_end
  order by st.next_send_at
$$;

-- Lease a mailbox so two dispatcher runs never send from it at the same time.
create or replace function public.lease_sender(p_sender_id uuid, p_seconds int default 300)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_ok uuid;
begin
  update public.senders set next_send_at = now() + make_interval(secs => p_seconds)
  where id = p_sender_id and next_send_at <= now()
  returning id into v_ok;
  return v_ok is not null;
end $$;

-- Today's totals and the 65/35 region allowance for the email dispatcher.
create or replace function public.email_dispatch_context()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_global_cap int := coalesce((select (value #>> '{}')::int from public.settings where key = 'global_email_cap'), 450);
  v_split numeric := coalesce((select (value->>'india')::numeric from public.settings where key = 'region_split'), 65);
  v_catch_share numeric := coalesce((select (value #>> '{}')::numeric from public.settings where key = 'catch_all_share'), 0.10);
  v_sent int; v_sent_india int; v_sent_intl int; v_sent_catch int;
  v_capacity int;
  v_india_backlog boolean;
  v_intl_backlog boolean;
begin
  select count(*), count(*) filter (where l.region = 'india'), count(*) filter (where l.region = 'international'),
         count(*) filter (where l.email_status = 'catch_all')
    into v_sent, v_sent_india, v_sent_intl, v_sent_catch
  from public.messages m join public.leads l on l.id = m.lead_id
  where m.channel = 'email' and m.direction = 'out' and m.sent_at >= public.ist_day_start();

  select coalesce(sum(st.today_cap), 0)::int into v_capacity
  from public.sender_stats st
  where not st.paused and st.cold_enabled and not st.domain_paused and st.token_status = 'ok';
  v_capacity := least(v_capacity, v_global_cap);

  select exists (select 1 from public.messages m join public.leads l on l.id = m.lead_id
                 where m.channel = 'email' and m.status = 'queued' and m.direction = 'out' and l.region = 'india'
                   and m.scheduled_for <= now() + interval '12 hours'),
         exists (select 1 from public.messages m join public.leads l on l.id = m.lead_id
                 where m.channel = 'email' and m.status = 'queued' and m.direction = 'out' and l.region = 'international'
                   and m.scheduled_for <= now() + interval '12 hours')
    into v_india_backlog, v_intl_backlog;

  return jsonb_build_object(
    'global_cap', v_global_cap,
    'capacity', v_capacity,
    'sent_today', v_sent,
    'sent_india', v_sent_india,
    'sent_international', v_sent_intl,
    'sent_catch_all', v_sent_catch,
    'at_global_cap', v_sent >= v_global_cap,
    'allow_india', (not v_intl_backlog) or v_sent_india < ceil(v_capacity * v_split / 100.0),
    'allow_international', (not v_india_backlog) or v_sent_intl < ceil(v_capacity * (100 - v_split) / 100.0),
    'allow_catch_all', v_sent_catch < floor(v_capacity * v_catch_share)
  );
end $$;

-- Claim the next email for one mailbox: follow-ups owned by this mailbox first, then the
-- best new lead inside its business hours, never the same company domain twice in a row.
create or replace function public.claim_next_email(
  p_sender_id uuid, p_allow_india boolean, p_allow_international boolean, p_allow_catch_all boolean)
returns setof public.messages
language plpgsql security definer
set search_path = public
as $$
declare
  v_cfg jsonb := coalesce((select value from public.settings where key = 'business_hours'), '{}'::jsonb);
  v_start time := coalesce(v_cfg->>'start', '09:30')::time;
  v_end time := coalesce(v_cfg->>'end', '18:00')::time;
  v_india_days int[] := coalesce((select array_agg(x::int) from jsonb_array_elements_text(v_cfg->'india_days') x), array[1, 2, 3, 4, 5, 6]);
  v_intl_days int[] := coalesce((select array_agg(x::int) from jsonb_array_elements_text(v_cfg->'intl_days') x), array[1, 2, 3, 4, 5]);
  v_last_domain text;
  v_id uuid;
begin
  select l.email_domain into v_last_domain
  from public.messages m join public.leads l on l.id = m.lead_id
  where m.channel = 'email' and m.direction = 'out' and m.sent_at is not null
  order by m.sent_at desc limit 1;
  if public.is_freemail(v_last_domain) then
    v_last_domain := null;
  end if;

  select m.id into v_id
  from public.messages m
  join public.leads l on l.id = m.lead_id
  left join public.campaigns c on c.id = m.campaign_id
  where m.channel = 'email' and m.direction = 'out' and m.status = 'queued'
    and m.scheduled_for <= now()
    and (m.sender_id = p_sender_id
         or (m.sender_id is null and (c.id is null or cardinality(c.sender_ids) = 0 or p_sender_id = any(c.sender_ids))))
    and (c.id is null or c.status = 'running')
    and not l.do_not_contact
    and l.email is not null
    and (l.email_status = 'ok' or (p_allow_catch_all and l.email_status = 'catch_all'))
    and ((l.region = 'india' and p_allow_india) or (l.region = 'international' and p_allow_international))
    and public.local_hours_ok(l.timezone, v_start, v_end, case when l.region = 'india' then v_india_days else v_intl_days end)
    and (v_last_domain is null or l.email_domain is distinct from v_last_domain)
  order by (m.sender_id is not null) desc, (l.email_status = 'ok') desc, coalesce(l.fit_score, 0) desc, m.scheduled_for
  limit 1
  for update of m skip locked;

  if v_id is null then
    return;
  end if;

  return query
    update public.messages
      set status = 'sending', locked_at = now(), sender_id = p_sender_id, attempts = attempts + 1
      where id = v_id
      returning *;
end $$;

-- The WhatsApp dispatcher: the next API message inside 10:00–19:00 (Mon–Sat) local time.
create or replace function public.claim_next_whatsapp()
returns setof public.messages
language plpgsql security definer
set search_path = public
as $$
declare
  v_cfg jsonb := coalesce((select value from public.settings where key = 'wa_hours'), '{}'::jsonb);
  v_start time := coalesce(v_cfg->>'start', '10:00')::time;
  v_end time := coalesce(v_cfg->>'end', '19:00')::time;
  v_id uuid;
begin
  select m.id into v_id
  from public.messages m
  join public.leads l on l.id = m.lead_id
  left join public.campaigns c on c.id = m.campaign_id
  where m.channel = 'whatsapp' and m.direction = 'out' and m.status = 'queued'
    and not m.is_manual
    and m.wa_template is not null
    and m.scheduled_for <= now()
    and (c.id is null or c.status = 'running')
    and not l.do_not_contact
    and l.whatsapp_ok
    and l.phone_e164 is not null
    and public.local_hours_ok(l.timezone, v_start, v_end, array[1, 2, 3, 4, 5, 6])
  order by m.scheduled_for
  limit 1
  for update of m skip locked;

  if v_id is null then
    return;
  end if;

  return query
    update public.messages
      set status = 'sending', locked_at = now(), attempts = attempts + 1
      where id = v_id
      returning *;
end $$;

-- Count of outbound messages sent today (IST) on a channel, manual ones included.
create or replace function public.sent_today(p_channel text)
returns int
language sql stable
set search_path = public
as $$
  select count(*)::int from public.messages
  where channel = p_channel and direction = 'out' and sent_at >= public.ist_day_start()
$$;

-- Reliable setting of a verified email status (the only path allowed to mark 'ok').
create or replace function public.set_email_status(p_kind text, p_id uuid, p_status text)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform set_config('app.email_verifier', 'on', true);
  if p_kind = 'lead' then
    update public.leads set email_status = p_status, email_checked_at = now() where id = p_id;
  elsif p_kind = 'store' then
    update public.stores set email_status = p_status, email_checked_at = now() where id = p_id;
  else
    raise exception 'Unknown kind %', p_kind;
  end if;
  perform set_config('app.email_verifier', 'off', true);
end $$;

-- Lock a WhatsApp queue item for manual sending so the API never sends it too.
create or replace function public.claim_manual_whatsapp(p_message_id uuid)
returns void
language sql
set search_path = public
as $$
  update public.messages set is_manual = true
  where id = p_message_id and channel = 'whatsapp' and status = 'queued'
$$;

-- ---------------------------------------------------------------------------
-- Access to the functions above
-- ---------------------------------------------------------------------------

revoke execute on function public.advance_enrollment(uuid, int, timestamptz) from public, anon, authenticated;
revoke execute on function public.claim_due_enrollments(int) from public, anon, authenticated;
revoke execute on function public.enroll_leads(uuid, uuid[]) from public, anon;
revoke execute on function public.launch_campaign(uuid) from public, anon, authenticated;
revoke execute on function public.eligible_senders() from public, anon, authenticated;
revoke execute on function public.lease_sender(uuid, int) from public, anon, authenticated;
revoke execute on function public.email_dispatch_context() from public, anon, authenticated;
revoke execute on function public.claim_next_email(uuid, boolean, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.claim_next_whatsapp() from public, anon, authenticated;
revoke execute on function public.set_email_status(text, uuid, text) from public, anon, authenticated;
revoke execute on function public.sent_today(text) from public, anon;
revoke execute on function public.claim_manual_whatsapp(uuid) from public, anon;
revoke execute on function public.count_matching_leads(jsonb) from public, anon;
revoke execute on function public.leads_matching_filter(jsonb) from public, anon;

grant execute on function public.advance_enrollment(uuid, int, timestamptz) to service_role;
grant execute on function public.claim_due_enrollments(int) to service_role;
grant execute on function public.enroll_leads(uuid, uuid[]) to service_role, authenticated;
grant execute on function public.launch_campaign(uuid) to service_role;
grant execute on function public.eligible_senders() to service_role;
grant execute on function public.lease_sender(uuid, int) to service_role;
grant execute on function public.email_dispatch_context() to service_role;
grant execute on function public.claim_next_email(uuid, boolean, boolean, boolean) to service_role;
grant execute on function public.claim_next_whatsapp() to service_role;
grant execute on function public.set_email_status(text, uuid, text) to service_role;
grant execute on function public.sent_today(text) to service_role, authenticated;
grant execute on function public.claim_manual_whatsapp(uuid) to service_role, authenticated;
grant execute on function public.count_matching_leads(jsonb) to service_role, authenticated;
grant execute on function public.leads_matching_filter(jsonb) to service_role, authenticated;
