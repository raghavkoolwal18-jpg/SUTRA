-- A step a store skips (an email step for a store with no email, say) waited 12 hours before the next one,
-- the gap meant only for between two real messages. After a re-queue that pushed WhatsApp-only stores to
-- the next day, and the first email of stores with no WhatsApp 12 hours late. Skips now carry no gap.

drop function if exists public.advance_enrollment(uuid, int, timestamptz);

create or replace function public.advance_enrollment(p_enrollment_id uuid, p_done_step int, p_at timestamptz default now(), p_gap interval default interval '12 hours')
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

  -- A store with nothing sent yet keeps no anchor, so its day offsets count from its first real message.
  v_anchor := coalesce(e.first_sent_at, case when p_gap > interval '0' then p_at end);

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
          next_due_at = greatest(coalesce(v_anchor, p_at) + make_interval(days => nxt.day_offset), p_at + p_gap)
      where id = e.id;
  end if;
end $$;

revoke execute on function public.advance_enrollment(uuid, int, timestamptz, interval) from public, anon, authenticated;
grant execute on function public.advance_enrollment(uuid, int, timestamptz, interval) to service_role;

-- Stores held back by that gap without a message ever sent go now.
update public.enrollments e
set next_due_at = now(), first_sent_at = null
from public.campaigns c
where c.id = e.campaign_id and c.name = 'SUTRA - Email + WhatsApp'
  and e.status = 'active' and e.next_due_at > now()
  and not exists (
    select 1 from public.messages m
    where m.enrollment_id = e.id and m.direction = 'out'
      and m.status in ('queued', 'sending', 'sent', 'delivered', 'read')
  );
