-- The command view: live counters, what is waiting and what falls due, for the day plan and its forecast.

-- Light enough to ask for every few seconds: who replied, what waits for the owner, what went out today.
create or replace function public.live_counts()
returns jsonb
language sql stable
set search_path = public
as $$
  with inb as (
    select lead_id, received_at from public.messages
    where direction = 'in' and status = 'received' and coalesce(classification, 'other') <> 'auto_reply'
      and received_at >= public.ist_day_start(6)
  ),
  sent as (
    select channel, coalesce(kind, 'new') as kind, count(*)::int as n from public.messages
    where direction = 'out' and sent_at >= public.ist_day_start() group by 1, 2
  ),
  dr as (
    select count(*) filter (where kind = 'reply')::int as replies, count(*) filter (where kind = 'nudge')::int as nudges
    from public.drafts where status = 'waiting'
  )
  select jsonb_build_object(
    'replies_today', (select count(distinct lead_id) from inb where received_at >= public.ist_day_start())::int,
    'replies_week', (select count(distinct lead_id) from inb)::int,
    'last_reply_at', (select max(received_at) from inb),
    'to_answer', (select count(*) from public.threads t join public.leads l on l.id = t.lead_id where t.needs_action and not l.do_not_contact)::int,
    'reply_drafts', (select replies from dr),
    'nudge_drafts', (select nudges from dr),
    'email_new', coalesce((select n from sent where channel = 'email' and kind = 'new'), 0),
    'email_followup', coalesce((select n from sent where channel = 'email' and kind = 'followup'), 0),
    'email_reply', coalesce((select n from sent where channel = 'email' and kind = 'reply'), 0),
    'wa_new', coalesce((select n from sent where channel = 'whatsapp' and kind = 'new'), 0),
    'wa_followup', coalesce((select n from sent where channel = 'whatsapp' and kind = 'followup'), 0),
    'wa_reply', coalesce((select n from sent where channel = 'whatsapp' and kind = 'reply'), 0),
    'mailbox_paused', (select count(*) from public.senders where cold_enabled and paused)::int)
$$;

revoke execute on function public.live_counts() from public, anon;
grant execute on function public.live_counts() to authenticated, service_role;

-- What is queued now, and what each store's schedule adds per day (its first message on a channel is
-- 'new' even in a later step's slot: see sequence.ts). Only stores that can really be reached.
create or replace function public.plan_backlog(p_days int default 14)
returns jsonb
language sql stable
set search_path = public
as $$
  with queued as (
    select m.channel, coalesce(m.kind, 'new') as kind, count(*)::int as n
    from public.messages m
    join public.leads l on l.id = m.lead_id
    left join public.campaigns c on c.id = m.campaign_id
    where m.direction = 'out' and m.status = 'queued' and m.channel in ('email', 'whatsapp')
      and not l.do_not_contact and (c.id is null or c.status = 'running')
      and (m.channel <> 'email' or l.email_status in ('ok', 'catch_all'))
    group by 1, 2
  ),
  tracks as (
    select e.lead_id, 'email' as channel, e.email_due_at as due from public.enrollments e
      join public.campaigns c on c.id = e.campaign_id and c.status = 'running'
      join public.leads l on l.id = e.lead_id
      where e.status = 'active' and e.email_step is not null and e.email_due_at is not null
        and not l.do_not_contact and l.email is not null and l.email_status in ('ok', 'catch_all')
    union all
    select e.lead_id, 'whatsapp', e.chat_due_at from public.enrollments e
      join public.campaigns c on c.id = e.campaign_id and c.status = 'running'
      join public.leads l on l.id = e.lead_id
      where e.status = 'active' and e.chat_step is not null and e.chat_due_at is not null
        and not l.do_not_contact and l.phone_e164 is not null and l.whatsapp_ok
  ),
  due as (
    select greatest((t.due at time zone 'Asia/Kolkata')::date, public.ist_today()) as day, t.channel,
      case when exists (select 1 from public.messages m where m.lead_id = t.lead_id and m.channel = t.channel
        and m.direction = 'out' and m.status not in ('cancelled', 'failed', 'bounced')) then 'followup' else 'new' end as kind
    from tracks t
    where t.due < public.ist_day_start() + make_interval(days => p_days)
  )
  select jsonb_build_object(
    'today', public.ist_today(),
    'queued', coalesce((select jsonb_agg(to_jsonb(queued)) from queued), '[]'::jsonb),
    'due', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'channel', channel, 'kind', kind, 'n', n))
                     from (select day, channel, kind, count(*)::int as n from due group by 1, 2, 3) x), '[]'::jsonb))
$$;

revoke execute on function public.plan_backlog(int) from public, anon;
grant execute on function public.plan_backlog(int) to authenticated, service_role;

-- Owner's plan of 21 Dec: about 40 researched stores a day keeps the queue full; the rest of Duet's time
-- goes to WhatsApp and replies.
insert into public.settings (key, value) values ('research_target_completed', '40')
on conflict (key) do update set value = excluded.value, updated_at = now();

-- Bounce reports already dealt with. The inbox is read with a 10-minute overlap, so without this the same
-- report was read several times, and each reading marked one more email to that store as bounced.
create table if not exists public.bounce_reports (
  external_id text primary key,
  sender_id uuid references public.senders(id) on delete cascade,
  processed_at timestamptz not null default now()
);
alter table public.bounce_reports enable row level security;
revoke all on public.bounce_reports from anon, authenticated;
grant all on public.bounce_reports to service_role;

-- Bounces filed as "block" from Microsoft's help paragraph alone (the server's real answer was never read)
-- don't count as an earlier block.
update public.messages set error = 'unclear' || substr(error, 6)
where status = 'bounced' and error like 'block bounce%' and error ilike '%Reported Error%Error Details%';
