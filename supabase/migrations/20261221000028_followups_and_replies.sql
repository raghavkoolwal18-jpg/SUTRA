-- Follow-ups and replies, done properly.
--
-- 1. Two tracks per store. A sequence used to move one step at a time, and a step moved on only once it was
--    sent. With email held to a few a day by the mailbox warm-up, 317 stores sat behind their first email
--    and their WhatsApp follow-up waited with it, for weeks. Now every enrollment runs an email track and a
--    chat track (WhatsApp / Instagram) side by side: each track's steps follow that track's own first message
--    (the day-6 WhatsApp is 6 days after the WhatsApp intro), and neither waits for the other.
-- 2. New messages and follow-ups are counted apart. Each mailbox has its warm-up cap for new emails and its
--    own allowance for follow-ups (by default the same number), so "5 new + 5 follow-ups" a day; WhatsApp
--    likewise (wa_daily_cap new + wa_followup_cap follow-ups). Replies to stores never count against either.
-- 3. A store that replied, got our answer and then went quiet gets a nudge drafted after nudge_after_days
--    (3), at most nudge_max (2) times; the owner approves each one before it goes.
-- 4. Inbound messages keep the AI's one-line summary of what the store wants (for "who replied today").

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.messages
  add column if not exists kind text check (kind in ('new', 'followup', 'reply')),
  add column if not exists summary text;

alter table public.drafts
  add column if not exists kind text not null default 'reply' check (kind in ('reply', 'nudge'));

alter table public.senders
  add column if not exists followup_cap int check (followup_cap between 0 and 200);

alter table public.enrollments
  add column if not exists lanes_on boolean not null default false,
  add column if not exists email_step int,
  add column if not exists email_due_at timestamptz,
  add column if not exists email_anchor timestamptz,
  add column if not exists chat_step int,
  add column if not exists chat_due_at timestamptz,
  add column if not exists chat_anchor timestamptz;

create index if not exists enrollments_email_due_idx on public.enrollments (email_due_at) where status = 'active';
create index if not exists enrollments_chat_due_idx on public.enrollments (chat_due_at) where status = 'active';
create index if not exists messages_kind_sent_idx on public.messages (channel, kind, sent_at) where sent_at is not null;

insert into public.settings (key, value) values
  ('wa_followup_cap', '15'),
  ('nudge_after_days', '3'),
  ('nudge_max', '2')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- What kind of message each outbound one is
-- ---------------------------------------------------------------------------

-- Past messages: a one-to-one answer is a reply; a sequence message is a follow-up when the store had
-- already had a message on that channel, otherwise it was new.
update public.messages m set kind = case
    when m.enrollment_id is null and m.actor in ('owner', 'agent') then 'reply'
    when exists (
      select 1 from public.messages p
      where p.lead_id = m.lead_id and p.channel = m.channel and p.direction = 'out' and p.enrollment_id is not null
        and p.status not in ('cancelled', 'failed', 'bounced')
        and (p.created_at < m.created_at or (p.created_at = m.created_at and p.step_no < m.step_no))
    ) then 'followup'
    else 'new' end
where m.direction = 'out' and m.kind is null;

-- New messages that don't say: one-to-one answers are replies, everything else counts as new.
create or replace function public.messages_kind()
returns trigger
language plpgsql
as $$
begin
  if new.direction = 'out' and new.kind is null then
    new.kind := case when new.enrollment_id is null and new.actor in ('owner', 'agent') then 'reply' else 'new' end;
  end if;
  return new;
end $$;

drop trigger if exists messages_kind on public.messages;
create trigger messages_kind
  before insert on public.messages
  for each row execute function public.messages_kind();

-- ---------------------------------------------------------------------------
-- Two tracks per enrollment
-- ---------------------------------------------------------------------------

create or replace function public.step_lane(p_channel text)
returns text
language sql immutable
as $$
  select case when p_channel = 'email' then 'email' else 'chat' end
$$;

-- Keeps next_step_no / next_due_at (read by the app and the reports) as the earlier of the two tracks,
-- starts the tracks on a new enrollment, and turns a direct write of next_due_at (launching a campaign,
-- a retry) into the same time on every track that isn't waiting on a queued message.
create or replace function public.enrollments_lanes()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_email int;
  v_chat int;
begin
  if tg_op = 'INSERT' and not new.lanes_on and new.next_step_no is not null then
    select min(s.step_no) into v_email from public.sequence_steps s
      where s.campaign_id = new.campaign_id and s.channel = 'email' and s.step_no >= new.next_step_no;
    select min(s.step_no) into v_chat from public.sequence_steps s
      where s.campaign_id = new.campaign_id and s.channel <> 'email' and s.step_no >= new.next_step_no;
    new.email_step := v_email;
    new.chat_step := v_chat;
    new.email_due_at := case when v_email is not null then new.next_due_at end;
    new.chat_due_at := case when v_chat is not null then new.next_due_at end;
    new.lanes_on := true;
  elsif tg_op = 'UPDATE' and new.lanes_on and old.lanes_on
        and new.next_due_at is distinct from old.next_due_at and new.next_due_at is not null
        and new.email_due_at is not distinct from old.email_due_at and new.chat_due_at is not distinct from old.chat_due_at
        and new.email_step is not distinct from old.email_step and new.chat_step is not distinct from old.chat_step then
    if new.email_step is not null and (new.email_due_at is not null or not exists (
        select 1 from public.messages m where m.enrollment_id = new.id and m.step_no = new.email_step and m.status in ('queued', 'sending'))) then
      new.email_due_at := new.next_due_at;
    end if;
    if new.chat_step is not null and (new.chat_due_at is not null or not exists (
        select 1 from public.messages m where m.enrollment_id = new.id and m.step_no = new.chat_step and m.status in ('queued', 'sending'))) then
      new.chat_due_at := new.next_due_at;
    end if;
  end if;

  if new.lanes_on then
    new.next_due_at := least(new.email_due_at, new.chat_due_at);
    new.next_step_no := case
      when new.email_due_at is not null and (new.chat_due_at is null or new.email_due_at <= new.chat_due_at) then new.email_step
      when new.chat_due_at is not null then new.chat_step
      else least(new.email_step, new.chat_step)
    end;
  end if;
  return new;
end $$;

drop trigger if exists enrollments_lanes on public.enrollments;
create trigger enrollments_lanes
  before insert or update on public.enrollments
  for each row execute function public.enrollments_lanes();

-- Claim every track that is due: one row per track, so a store's email and WhatsApp steps are queued
-- independently. A claimed track waits (due time empty) until its message is sent, fails or is cancelled.
create or replace function public.claim_due_enrollments(p_limit int default 200)
returns table (enrollment_id uuid, campaign_id uuid, lead_id uuid, step_no int, sender_id uuid)
language plpgsql security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  r record;
begin
  for r in
    select e.id, e.campaign_id as camp, e.lead_id as lead, e.sender_id as snd, e.email_step as es, e.chat_step as cs,
           (e.email_step is not null and e.email_due_at is not null and e.email_due_at <= now()) as em,
           (e.chat_step is not null and e.chat_due_at is not null and e.chat_due_at <= now()) as ch
    from public.enrollments e
    join public.campaigns c on c.id = e.campaign_id and c.status = 'running'
    where e.status = 'active' and e.lanes_on
      and ((e.email_step is not null and e.email_due_at <= now()) or (e.chat_step is not null and e.chat_due_at <= now()))
    order by least(e.email_due_at, e.chat_due_at)
    limit p_limit
    for update of e skip locked
  loop
    update public.enrollments x
      set email_due_at = case when r.em then null else x.email_due_at end,
          chat_due_at = case when r.ch then null else x.chat_due_at end
      where x.id = r.id;
    if r.ch then
      enrollment_id := r.id; campaign_id := r.camp; lead_id := r.lead; step_no := r.cs; sender_id := r.snd;
      return next;
    end if;
    if r.em then
      enrollment_id := r.id; campaign_id := r.camp; lead_id := r.lead; step_no := r.es; sender_id := r.snd;
      return next;
    end if;
  end loop;
end $$;

revoke execute on function public.claim_due_enrollments(int) from public, anon, authenticated;
grant execute on function public.claim_due_enrollments(int) to service_role;

-- A step is done (sent, failed, cancelled or skipped): its track moves to its next step. Day offsets count
-- from the track's first real message; a real message also keeps p_gap (12 hours) before the next one.
create or replace function public.advance_enrollment(p_enrollment_id uuid, p_done_step int, p_at timestamptz default now(), p_gap interval default interval '12 hours')
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  e public.enrollments;
  done public.sequence_steps;
  nxt public.sequence_steps;
  v_lane text;
  v_cur int;
  v_anchor timestamptz;
  v_first int;
  v_next int;
  v_due timestamptz;
  v_pause int;
begin
  select * into e from public.enrollments where id = p_enrollment_id for update;
  if not found or e.status <> 'active' then
    return;
  end if;

  if not e.lanes_on then
    -- Not expected after this migration; kept so an old row can never get stuck.
    if e.next_step_no is not null and p_done_step < e.next_step_no then
      return;
    end if;
    v_anchor := coalesce(e.first_sent_at, case when p_gap > interval '0' then p_at end);
    select * into nxt from public.sequence_steps where campaign_id = e.campaign_id and step_no > p_done_step order by step_no limit 1;
    if nxt.id is null then
      update public.enrollments set current_step = p_done_step, next_step_no = null, next_due_at = null, status = 'completed', first_sent_at = v_anchor where id = e.id;
    else
      update public.enrollments set current_step = p_done_step, next_step_no = nxt.step_no, first_sent_at = v_anchor,
        next_due_at = greatest(coalesce(v_anchor, p_at) + make_interval(days => nxt.day_offset), p_at + p_gap)
      where id = e.id;
    end if;
    return;
  end if;

  select * into done from public.sequence_steps where campaign_id = e.campaign_id and step_no = p_done_step;
  if not found then
    return;
  end if;
  v_lane := public.step_lane(done.channel);
  v_cur := case when v_lane = 'email' then e.email_step else e.chat_step end;
  -- A stale call: the track is already past this step, or finished.
  if v_cur is null or p_done_step < v_cur then
    return;
  end if;

  v_anchor := case when v_lane = 'email' then e.email_anchor else e.chat_anchor end;
  if p_gap > interval '0' then
    v_anchor := coalesce(v_anchor, p_at);
  end if;
  select s.day_offset into v_first from public.sequence_steps s
    where s.campaign_id = e.campaign_id and public.step_lane(s.channel) = v_lane order by s.step_no limit 1;
  select * into nxt from public.sequence_steps s
    where s.campaign_id = e.campaign_id and public.step_lane(s.channel) = v_lane and s.step_no > p_done_step
    order by s.step_no limit 1;
  if nxt.id is not null then
    v_next := nxt.step_no;
    v_due := greatest(coalesce(v_anchor, p_at) + make_interval(days => greatest(0, nxt.day_offset - coalesce(v_first, 0))), p_at + p_gap);
  end if;

  if v_lane = 'email' then
    update public.enrollments set email_step = v_next, email_due_at = v_due, email_anchor = v_anchor,
      current_step = greatest(current_step, p_done_step),
      first_sent_at = coalesce(first_sent_at, case when p_gap > interval '0' then p_at end)
    where id = e.id;
  else
    update public.enrollments set chat_step = v_next, chat_due_at = v_due, chat_anchor = v_anchor,
      current_step = greatest(current_step, p_done_step),
      first_sent_at = coalesce(first_sent_at, case when p_gap > interval '0' then p_at end)
    where id = e.id;
  end if;

  -- Both tracks finished: the sequence is complete.
  if exists (select 1 from public.enrollments where id = e.id and email_step is null and chat_step is null) then
    update public.enrollments set status = 'completed' where id = e.id;
    select coalesce((value #>> '{}')::int, 60) into v_pause from public.settings where key = 'pause_days_after_sequence';
    update public.leads set next_action_at = p_at + make_interval(days => coalesce(v_pause, 60)) where id = e.lead_id;
  end if;
end $$;

revoke execute on function public.advance_enrollment(uuid, int, timestamptz, interval) from public, anon, authenticated;
grant execute on function public.advance_enrollment(uuid, int, timestamptz, interval) to service_role;

-- The scheduler holds one track back a few minutes (waiting for the AI, or after a failed insert).
create or replace function public.delay_enrollment_step(p_enrollment_id uuid, p_step_no int, p_minutes int)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_lane text;
begin
  select public.step_lane(s.channel) into v_lane
  from public.enrollments e join public.sequence_steps s on s.campaign_id = e.campaign_id and s.step_no = p_step_no
  where e.id = p_enrollment_id;
  if v_lane = 'email' then
    update public.enrollments set email_due_at = now() + make_interval(mins => p_minutes)
      where id = p_enrollment_id and status = 'active' and email_step = p_step_no;
  elsif v_lane = 'chat' then
    update public.enrollments set chat_due_at = now() + make_interval(mins => p_minutes)
      where id = p_enrollment_id and status = 'active' and chat_step = p_step_no;
  end if;
end $$;

revoke execute on function public.delay_enrollment_step(uuid, int, int) from public, anon, authenticated;
grant execute on function public.delay_enrollment_step(uuid, int, int) to service_role;

-- Launching a campaign starts both tracks of everyone who hasn't started.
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
    set email_due_at = case when email_step is not null then now() end,
        chat_due_at = case when chat_step is not null then now() end
    where campaign_id = p_campaign_id and status = 'active' and lanes_on
      and email_due_at is null and chat_due_at is null and current_step = 0
      and not exists (select 1 from public.messages m where m.enrollment_id = enrollments.id and m.status in ('queued', 'sending', 'sent', 'delivered', 'read'));

  return jsonb_build_object(
    'enrolled_now', v_enrolled,
    'active', (select count(*) from public.enrollments where campaign_id = p_campaign_id and status = 'active'));
end $$;

-- Every active enrollment gets its two tracks from what it has actually had so far.
do $$
declare
  e public.enrollments;
  v_lane text;
  v_last record;
  v_step int;
  v_due timestamptz;
  v_anchor timestamptz;
  v_first int;
  nxt public.sequence_steps;
  v_email_step int; v_email_due timestamptz; v_email_anchor timestamptz;
  v_chat_step int; v_chat_due timestamptz; v_chat_anchor timestamptz;
begin
  for e in select * from public.enrollments where status = 'active' and not lanes_on loop
    foreach v_lane in array array['email', 'chat'] loop
      v_step := null; v_due := null; v_anchor := null;
      select min(m.sent_at) into v_anchor
        from public.messages m join public.sequence_steps s on s.campaign_id = e.campaign_id and s.step_no = m.step_no
        where m.enrollment_id = e.id and m.direction = 'out' and m.sent_at is not null and public.step_lane(s.channel) = v_lane;
      select m.step_no, m.status, m.sent_at, m.created_at into v_last
        from public.messages m join public.sequence_steps s on s.campaign_id = e.campaign_id and s.step_no = m.step_no
        where m.enrollment_id = e.id and m.direction = 'out' and public.step_lane(s.channel) = v_lane
        order by m.step_no desc, m.created_at desc limit 1;
      if v_last.step_no is null then
        -- Nothing on this track yet: start it now.
        select min(s.step_no) into v_step from public.sequence_steps s
          where s.campaign_id = e.campaign_id and public.step_lane(s.channel) = v_lane;
        v_due := case when v_step is not null then now() end;
      elsif v_last.status in ('queued', 'sending') then
        -- Its message is waiting to go: the track moves on once it is sent.
        v_step := v_last.step_no;
      else
        select s.day_offset into v_first from public.sequence_steps s
          where s.campaign_id = e.campaign_id and public.step_lane(s.channel) = v_lane order by s.step_no limit 1;
        select * into nxt from public.sequence_steps s
          where s.campaign_id = e.campaign_id and public.step_lane(s.channel) = v_lane and s.step_no > v_last.step_no
          order by s.step_no limit 1;
        if nxt.id is not null then
          v_step := nxt.step_no;
          v_due := greatest(
            coalesce(v_anchor, now()) + make_interval(days => greatest(0, nxt.day_offset - coalesce(v_first, 0))),
            coalesce(v_last.sent_at, now()) + case when v_last.sent_at is not null then interval '12 hours' else interval '0' end);
        end if;
      end if;
      if v_lane = 'email' then
        v_email_step := v_step; v_email_due := v_due; v_email_anchor := v_anchor;
      else
        v_chat_step := v_step; v_chat_due := v_due; v_chat_anchor := v_anchor;
      end if;
    end loop;

    if v_email_step is null and v_chat_step is null then
      update public.enrollments set lanes_on = true, email_step = null, chat_step = null, email_due_at = null, chat_due_at = null,
        status = 'completed' where id = e.id;
    else
      update public.enrollments set lanes_on = true,
        email_step = v_email_step, email_due_at = v_email_due, email_anchor = v_email_anchor,
        chat_step = v_chat_step, chat_due_at = v_chat_due, chat_anchor = v_chat_anchor
      where id = e.id;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Separate daily counts: new emails (warm-up cap) and follow-ups (their own allowance)
-- ---------------------------------------------------------------------------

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
  coalesce(b.bounces_last100, 0) as bounces_last100,
  coalesce(t.new_today, 0) as new_sent_today,
  coalesce(t.followup_today, 0) as followup_sent_today,
  coalesce(s.followup_cap, public.sender_cap(s.base_cap, s.max_cap, s.ramp_step, s.ramp_every_days, s.ramp_start_date)) as followup_cap_today,
  s.followup_cap
from public.senders s
left join public.domains d on d.id = s.domain_id
left join lateral (
  select count(*)::int as sent_today,
         count(*) filter (where coalesce(m.kind, 'new') = 'new')::int as new_today,
         count(*) filter (where m.kind = 'followup')::int as followup_today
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

-- A mailbox may send while it has room for new emails or for follow-ups.
create or replace function public.eligible_senders()
returns setof public.sender_stats
language sql stable security definer
set search_path = public
as $$
  with st as (select * from public.sender_stats),
  dom as (
    select domain_id, sum(new_sent_today + followup_sent_today)::int as domain_sent_today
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
    and (st.new_sent_today < st.today_cap or st.followup_sent_today < st.followup_cap_today)
    and (st.domain_id is null or coalesce(dom.domain_sent_today, 0) < st.domain_cap)
    and (now() at time zone st.window_tz)::time between st.window_start and st.window_end
  order by (st.today_cap - st.new_sent_today) desc, st.next_send_at
$$;

revoke execute on function public.eligible_senders() from public, anon, authenticated;

-- The 65/35 region split and the catch-all share apply to new emails only.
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
  select count(*),
         count(*) filter (where l.region = 'india' and coalesce(m.kind, 'new') = 'new'),
         count(*) filter (where l.region = 'international' and coalesce(m.kind, 'new') = 'new'),
         count(*) filter (where l.email_status = 'catch_all' and coalesce(m.kind, 'new') = 'new')
    into v_sent, v_sent_india, v_sent_intl, v_sent_catch
  from public.messages m join public.leads l on l.id = m.lead_id
  where m.channel = 'email' and m.direction = 'out' and m.sent_at >= public.ist_day_start();

  select coalesce(sum(st.today_cap), 0)::int into v_capacity
  from public.sender_stats st
  where not st.paused and st.cold_enabled and not st.domain_paused and st.token_status = 'ok';
  v_capacity := least(v_capacity, v_global_cap);

  select exists (select 1 from public.messages m join public.leads l on l.id = m.lead_id
                 where m.channel = 'email' and m.status = 'queued' and m.direction = 'out' and l.region = 'india'
                   and coalesce(m.kind, 'new') = 'new' and m.scheduled_for <= now() + interval '12 hours'),
         exists (select 1 from public.messages m join public.leads l on l.id = m.lead_id
                 where m.channel = 'email' and m.status = 'queued' and m.direction = 'out' and l.region = 'international'
                   and coalesce(m.kind, 'new') = 'new' and m.scheduled_for <= now() + interval '12 hours')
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

-- Claim the next email for one mailbox: a follow-up first (when the mailbox has follow-up room), then the
-- best new lead (when it has room for new). The region split and catch-all share limit new emails only.
drop function if exists public.claim_next_email(uuid, boolean, boolean, boolean);
create or replace function public.claim_next_email(
  p_sender_id uuid, p_allow_india boolean, p_allow_international boolean, p_allow_catch_all boolean,
  p_allow_new boolean default true, p_allow_followup boolean default true)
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
    and (
      (m.kind = 'followup' and p_allow_followup and l.email_status in ('ok', 'catch_all'))
      or (coalesce(m.kind, 'new') <> 'followup' and p_allow_new
          and (l.email_status = 'ok' or (p_allow_catch_all and l.email_status = 'catch_all'))
          and ((l.region = 'india' and p_allow_india) or (l.region = 'international' and p_allow_international)))
    )
    and public.local_hours_ok(l.timezone, v_start, v_end, case when l.region = 'india' then v_india_days else v_intl_days end)
    and (v_last_domain is null or l.email_domain is distinct from v_last_domain)
  order by (m.kind = 'followup') desc, (m.sender_id is not null) desc, (l.email_status = 'ok') desc, coalesce(l.fit_score, 0) desc, m.scheduled_for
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

revoke execute on function public.claim_next_email(uuid, boolean, boolean, boolean, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claim_next_email(uuid, boolean, boolean, boolean, boolean, boolean) to service_role;

-- Today's outbound messages on a channel, by kind (manual ones included).
create or replace function public.sent_today_by_kind(p_channel text)
returns jsonb
language sql stable
set search_path = public
as $$
  select jsonb_build_object(
    'new', count(*) filter (where coalesce(kind, 'new') = 'new'),
    'followup', count(*) filter (where kind = 'followup'),
    'reply', count(*) filter (where kind = 'reply'),
    'total', count(*))
  from public.messages
  where channel = p_channel and direction = 'out' and sent_at >= public.ist_day_start()
$$;

-- ---------------------------------------------------------------------------
-- Stores that replied: where each conversation stands, and who is due a nudge
-- ---------------------------------------------------------------------------

-- One row per store that has written to us (auto-replies aside) in the last p_days days.
create or replace function public.reply_conversations(p_days int default 60)
returns table (
  lead_id uuid, store_name text, contact_name text, city text, country text, stage text, phone_e164 text, email text,
  last_in_at timestamptz, last_in_channel text, last_in_body text, last_in_class text, last_in_summary text, last_in_thread uuid,
  last_out_at timestamptz, last_out_channel text, last_out_thread uuid,
  waiting_on text, nudges_sent int, nudge_due_at timestamptz, nudge_blocked text)
language sql stable security definer
set search_path = public
as $$
  with cfg as (
    select coalesce((select (value #>> '{}')::int from public.settings where key = 'nudge_after_days'), 3) as days,
           coalesce((select (value #>> '{}')::int from public.settings where key = 'nudge_max'), 2) as maxn
  ),
  last_in as (
    select distinct on (m.lead_id) m.lead_id, m.received_at, m.channel, m.body, m.classification, m.summary, m.thread_id
    from public.messages m
    where m.direction = 'in' and m.status = 'received' and coalesce(m.classification, 'other') <> 'auto_reply'
      and m.received_at >= now() - make_interval(days => p_days)
    order by m.lead_id, m.received_at desc
  ),
  last_out as (
    select distinct on (m.lead_id) m.lead_id, m.sent_at, m.channel, m.thread_id
    from public.messages m
    -- Our own answers to the store (not the automatic sequence messages).
    where m.direction = 'out' and m.kind = 'reply' and m.status in ('sent', 'delivered', 'read') and m.lead_id in (select lead_id from last_in)
    order by m.lead_id, m.sent_at desc
  )
  select l.id, l.store_name, l.contact_name, l.city, l.country, l.stage, l.phone_e164, l.email,
    i.received_at, i.channel, left(i.body, 500), i.classification, i.summary, i.thread_id,
    o.sent_at, o.channel, o.thread_id,
    case when l.do_not_contact or i.classification = 'unsubscribe' then 'closed'
         when o.sent_at is null or o.sent_at < i.received_at then 'us' else 'them' end,
    n.sent,
    case when o.sent_at >= i.received_at and blk.reason is null then o.sent_at + make_interval(days => cfg.days) end,
    blk.reason
  from last_in i
  join public.leads l on l.id = i.lead_id
  left join last_out o on o.lead_id = i.lead_id
  cross join cfg
  cross join lateral (
    select count(*)::int as sent from public.drafts d
    where d.lead_id = l.id and d.kind = 'nudge' and d.status = 'sent' and d.created_at > i.received_at
  ) n
  cross join lateral (
    select case
      when l.do_not_contact then 'do not contact'
      when l.stage in ('not_interested', 'trial_order', 'ordered', 'reordered', 'paused') then 'stage: ' || l.stage
      when coalesce(i.classification, 'other') in ('not_now', 'wrong_person', 'unsubscribe') then 'they said ' || replace(i.classification, '_', ' ')
      when n.sent >= cfg.maxn then 'nudged ' || n.sent || ' times already'
      when exists (select 1 from public.drafts d where d.lead_id = l.id and d.kind = 'nudge' and d.status = 'skipped'
                   and d.created_at > coalesce(o.sent_at, i.received_at)) then 'you skipped the nudge'
    end as reason
  ) blk
  order by i.received_at desc
$$;

revoke execute on function public.reply_conversations(int) from public, anon;
grant execute on function public.reply_conversations(int) to authenticated, service_role;

-- Stores due a nudge now: they replied, we answered, nothing since for nudge_after_days, no draft waiting.
create or replace function public.due_nudges(p_limit int default 50)
returns table (lead_id uuid, channel text, thread_id uuid, last_out_at timestamptz, nudges_sent int, stage text)
language sql stable security definer
set search_path = public
as $$
  select c.lead_id, c.last_out_channel, c.last_out_thread, c.last_out_at, c.nudges_sent, c.stage
  from public.reply_conversations(90) c
  where c.waiting_on = 'them' and c.nudge_due_at is not null and c.nudge_due_at <= now()
    and c.last_out_channel in ('email', 'whatsapp')
    and not exists (select 1 from public.drafts d where d.lead_id = c.lead_id and d.status in ('waiting', 'approved'))
    and not exists (select 1 from public.drafts d where d.lead_id = c.lead_id and d.kind = 'nudge' and d.created_at > c.last_out_at)
  order by c.last_out_at
  limit p_limit
$$;

revoke execute on function public.due_nudges(int) from public, anon, authenticated;
grant execute on function public.due_nudges(int) to service_role;

revoke execute on function public.sent_today_by_kind(text) from public, anon;
grant execute on function public.sent_today_by_kind(text) to service_role, authenticated;
