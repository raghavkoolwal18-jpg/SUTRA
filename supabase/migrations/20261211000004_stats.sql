-- SUTRA B2B Command Center: dashboard numbers, campaign stats and automation setup.
-- Every number is computed from the messages, leads and stores tables, so the
-- dashboard always matches them.

create or replace function public.range_start(p_range text)
returns timestamptz
language sql stable
as $$
  select case p_range
    when 'today' then public.ist_day_start(0)
    when '7d' then public.ist_day_start(6)
    when '30d' then public.ist_day_start(29)
    else '-infinity'::timestamptz
  end
$$;

create or replace function public.dashboard_stats(p_range text default '7d')
returns jsonb
language plpgsql stable
set search_path = public
as $$
declare
  v_from timestamptz := public.range_start(p_range);
  v_result jsonb;
begin
  with
  outb as (
    select m.* from public.messages m
    where m.direction = 'out' and m.sent_at is not null and m.status in ('sent', 'delivered', 'read', 'bounced')
  ),
  inb as (
    select m.* from public.messages m
    where m.direction = 'in' and coalesce(m.classification, 'other') <> 'auto_reply'
  ),
  -- Leads first contacted inside the range (the cohort for rates and the funnel).
  first_touch as (
    select lead_id, min(sent_at) as first_at from outb group by lead_id
  ),
  cohort as (
    select l.*, ft.first_at,
      exists (select 1 from inb where inb.lead_id = l.id) as has_reply,
      exists (select 1 from inb where inb.lead_id = l.id and inb.classification = 'interested') as has_positive
    from public.leads l join first_touch ft on ft.lead_id = l.id
    where ft.first_at >= v_from
  ),
  cards as (
    select
      (select count(*) from outb where sent_at >= public.ist_day_start(0))::int as sent_today,
      (select count(*) from outb where sent_at >= public.ist_day_start(6))::int as sent_7d,
      (select count(*) from inb where received_at >= public.ist_day_start(0))::int as replies_today,
      (select count(*) from public.threads where needs_action)::int as waiting_action,
      (select count(*) from public.drafts where status = 'waiting')::int as drafts_waiting,
      (select count(*) from cohort)::int as contacted,
      (select count(*) from cohort where has_reply)::int as replied,
      (select count(*) from cohort where has_positive)::int as positive,
      (select count(*) from public.leads where stage in ('trial_order', 'ordered', 'reordered'))::int as orders_won,
      (select count(*) from outb where sent_at >= v_from)::int as sent_in_range,
      (select count(*) from inb where received_at >= v_from)::int as replies_in_range,
      (select (value #>> '{}')::int from public.settings where key = 'daily_touch_target') as daily_touch_target
  ),
  channels as (
    select ch.channel,
      (select count(*) from outb o where o.channel = ch.channel and o.sent_at >= v_from)::int as sent,
      (select count(*) from outb o where o.channel = ch.channel and o.sent_at >= v_from
         and (o.status in ('delivered', 'read') or (o.channel <> 'whatsapp' and o.status = 'sent')))::int as delivered,
      ((select count(*) from outb o where o.channel = ch.channel and o.sent_at >= v_from and o.status = 'bounced')
       + (select count(*) from public.messages f where f.channel = ch.channel and f.direction = 'out'
            and f.status = 'failed' and f.created_at >= v_from))::int as bounced_failed,
      (select count(distinct o.lead_id) from outb o where o.channel = ch.channel and o.sent_at >= v_from)::int as leads_contacted,
      (select count(distinct i.lead_id) from inb i where i.channel = ch.channel and i.received_at >= v_from)::int as replies,
      (select count(distinct i.lead_id) from inb i where i.channel = ch.channel and i.received_at >= v_from
         and i.classification = 'interested')::int as positive
    from (values ('email'), ('whatsapp'), ('instagram')) as ch(channel)
  ),
  funnel as (
    select
      (select count(*) from cohort)::int as contacted,
      (select count(*) from cohort where has_reply or public.stage_rank(stage) >= 2)::int as replied,
      (select count(*) from cohort where public.stage_rank(stage) >= 3)::int as interested,
      (select count(*) from cohort where public.stage_rank(stage) >= 4)::int as line_sheet_sent,
      (select count(*) from cohort where public.stage_rank(stage) >= 5)::int as trial_order,
      (select count(*) from cohort where public.stage_rank(stage) >= 6)::int as ordered,
      (select count(*) from cohort where public.stage_rank(stage) >= 7)::int as reordered
  ),
  regions as (
    select r.region,
      (select count(*) from cohort c where c.region = r.region)::int as contacted,
      (select count(*) from cohort c where c.region = r.region and c.has_reply)::int as replied
    from (values ('india'), ('international')) as r(region)
  ),
  segments as (
    select coalesce(segment, 'Unsegmented') as segment, count(*)::int as contacted,
      count(*) filter (where has_reply)::int as replied,
      count(*) filter (where has_positive)::int as positive
    from cohort group by 1
  ),
  -- Reply rate per email subject template (first step of each campaign and follow-ups).
  subjects as (
    select st.subject_template as subject, c.name as campaign, st.step_no,
      count(distinct o.lead_id)::int as sent,
      count(distinct o.lead_id) filter (where exists (
        select 1 from inb i where i.lead_id = o.lead_id and i.received_at > o.sent_at))::int as replied
    from outb o
    join public.sequence_steps st on st.campaign_id = o.campaign_id and st.step_no = o.step_no
    join public.campaigns c on c.id = o.campaign_id
    where o.channel = 'email' and o.sent_at >= v_from and st.subject_template is not null
      and not st.is_followup_in_thread
    group by st.subject_template, c.name, st.step_no
  ),
  senders as (
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'email', s.email, 'domain', s.domain, 'provider', s.provider,
      'warmup_day', s.warmup_day, 'warmup_status', s.warmup_status, 'cold_enabled', s.cold_enabled,
      'today_cap', s.today_cap, 'sent_today', s.sent_today,
      'bounce_rate', case when s.sends_last100 > 0 then round(100.0 * s.bounces_last100 / s.sends_last100, 1) else 0 end,
      'paused', s.paused or s.domain_paused, 'pause_reason', coalesce(s.pause_reason, case when s.domain_paused then 'Domain paused' end),
      'token_status', s.token_status) order by s.domain, s.email) as list
    from public.sender_stats s
  )
  select jsonb_build_object(
    'range', p_range,
    'cards', (select to_jsonb(cards) from cards),
    'today', jsonb_build_object(
      'email', public.sent_today('email'),
      'whatsapp', public.sent_today('whatsapp'),
      'instagram', public.sent_today('instagram'),
      'queued_email', (select count(*) from public.messages where channel = 'email' and status = 'queued')::int,
      'queued_whatsapp', (select count(*) from public.messages where channel = 'whatsapp' and status = 'queued'
                            and scheduled_for < public.ist_day_start(-1))::int,
      'queued_instagram', (select count(*) from public.messages where channel = 'instagram' and status = 'queued'
                            and scheduled_for < public.ist_day_start(-1))::int),
    'channels', (select jsonb_agg(to_jsonb(channels)) from channels),
    'funnel', (select to_jsonb(funnel) from funnel),
    'regions', (select jsonb_agg(to_jsonb(regions)) from regions),
    'region_target', coalesce((select value from public.settings where key = 'region_split'), '{"india":65,"international":35}'::jsonb),
    'segments', coalesce((select jsonb_agg(to_jsonb(segments) order by
        case when contacted > 0 then replied::numeric / contacted else 0 end desc, contacted desc) from segments), '[]'::jsonb),
    'subjects', coalesce((select jsonb_agg(to_jsonb(subjects) order by
        case when sent > 0 then replied::numeric / sent else 0 end desc, sent desc) from subjects), '[]'::jsonb),
    'senders', coalesce((select list from senders), '[]'::jsonb),
    'research', public.research_summary()
  ) into v_result;
  return v_result;
end $$;

-- Per-step counts for one campaign. A reply is credited to the last step sent before it.
create or replace function public.campaign_step_stats(p_campaign_id uuid)
returns table (step_no int, channel text, day_offset int, queued int, sent int, bounced int, failed int, replied int)
language sql stable
set search_path = public
as $$
  with msgs as (
    select m.* from public.messages m where m.campaign_id = p_campaign_id and m.direction = 'out'
  ),
  first_reply as (
    select i.lead_id, min(i.received_at) as at
    from public.messages i
    where i.direction = 'in' and coalesce(i.classification, 'other') <> 'auto_reply'
      and i.lead_id in (select lead_id from msgs)
    group by i.lead_id
  ),
  credited as (
    select fr.lead_id, max(m.step_no) as step_no
    from first_reply fr
    join msgs m on m.lead_id = fr.lead_id and m.sent_at is not null and m.sent_at < fr.at
    group by fr.lead_id
  )
  select s.step_no, s.channel, s.day_offset,
    (select count(*) from msgs m where m.step_no = s.step_no and m.status in ('queued', 'sending'))::int,
    (select count(*) from msgs m where m.step_no = s.step_no and m.sent_at is not null)::int,
    (select count(*) from msgs m where m.step_no = s.step_no and m.status = 'bounced')::int,
    (select count(*) from msgs m where m.step_no = s.step_no and m.status = 'failed')::int,
    (select count(*) from credited c where c.step_no = s.step_no)::int
  from public.sequence_steps s
  where s.campaign_id = p_campaign_id
  order by s.step_no
$$;

create or replace view public.campaign_overview
with (security_invoker = true)
as
select c.*,
  coalesce(e.enrolled, 0) as enrolled,
  coalesce(e.active, 0) as active,
  coalesce(e.replied, 0) as replied,
  coalesce(e.completed, 0) as completed,
  coalesce(m.queued, 0) as queued,
  coalesce(m.sent, 0) as sent,
  coalesce(m.bounced, 0) as bounced,
  (select count(*) from public.sequence_steps s where s.campaign_id = c.id)::int as step_count
from public.campaigns c
left join lateral (
  select count(*)::int as enrolled,
    count(*) filter (where status = 'active')::int as active,
    count(*) filter (where status = 'replied')::int as replied,
    count(*) filter (where status = 'completed')::int as completed
  from public.enrollments where campaign_id = c.id
) e on true
left join lateral (
  select count(*) filter (where status in ('queued', 'sending'))::int as queued,
    count(*) filter (where sent_at is not null)::int as sent,
    count(*) filter (where status = 'bounced')::int as bounced
  from public.messages where campaign_id = c.id and direction = 'out'
) m on true;

-- ---------------------------------------------------------------------------
-- Automation (pg_cron + pg_net). Called once from the app ("Activate automation").
-- ---------------------------------------------------------------------------

create or replace function public.setup_cron(p_base_url text, p_secret text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_jobs jsonb := '[
    {"name": "sutra-tick", "schedule": "* * * * *", "job": "tick"},
    {"name": "sutra-poll-inbox", "schedule": "*/2 * * * *", "job": "poll-inbox"},
    {"name": "sutra-schedule", "schedule": "*/5 * * * *", "job": "schedule"},
    {"name": "sutra-verify", "schedule": "*/10 * * * *", "job": "verify-emails"},
    {"name": "sutra-maintenance", "schedule": "7 * * * *", "job": "maintenance"},
    {"name": "sutra-dns", "schedule": "17 3 * * *", "job": "dns-check"},
    {"name": "sutra-daily-summary", "schedule": "30 15 * * *", "job": "daily-summary"}
  ]'::jsonb;
  j jsonb;
  v_cmd text;
begin
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;

  for j in select * from jsonb_array_elements(v_jobs) loop
    begin
      perform cron.unschedule(j->>'name');
    exception when others then
      null;
    end;
    v_cmd := format(
      $f$select net.http_post(url := %L, headers := %L::jsonb, body := '{}'::jsonb, timeout_milliseconds := 120000)$f$,
      rtrim(p_base_url, '/') || '/functions/v1/cron?job=' || (j->>'job'),
      jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', p_secret)::text);
    perform cron.schedule(j->>'name', j->>'schedule', v_cmd);
  end loop;

  return (select jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule))
          from cron.job where jobname like 'sutra-%');
end $$;

create or replace function public.cron_status()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  begin
    execute $q$select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule, 'active', active)), '[]'::jsonb)
               from cron.job where jobname like 'sutra-%'$q$ into v;
  exception when others then
    v := '[]'::jsonb;
  end;
  return v;
end $$;

-- Secrets that are set (names only, never values) for the Settings page.
create or replace function public.secret_status()
returns table (name text, updated_at timestamptz)
language sql stable security definer
set search_path = public
as $$
  select name, updated_at from public.app_secrets where public.is_owner() or auth.uid() is null
$$;

-- ---------------------------------------------------------------------------
-- Realtime: the inbox updates live
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages, public.threads, public.drafts;
  end if;
end $$;

revoke execute on function public.dashboard_stats(text) from public, anon;
revoke execute on function public.campaign_step_stats(uuid) from public, anon;
revoke execute on function public.setup_cron(text, text) from public, anon, authenticated;
revoke execute on function public.cron_status() from public, anon, authenticated;
revoke execute on function public.secret_status() from public, anon;
grant execute on function public.dashboard_stats(text) to authenticated, service_role;
grant execute on function public.campaign_step_stats(uuid) to authenticated, service_role;
grant execute on function public.setup_cron(text, text) to service_role;
grant execute on function public.cron_status() to service_role;
grant execute on function public.secret_status() to authenticated, service_role;
