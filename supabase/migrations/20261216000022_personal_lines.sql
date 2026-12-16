-- Messages carry the text they were rendered with when queued, and the ones waiting were rendered with an
-- empty personal line, so they would all read the same. Cancel the unsent ones and rewind their stores to
-- step 1: the scheduler re-queues them and now writes each store's own opening line first.
-- Two statements, not one: cancelling a message advances its enrolment (see 20261215000019).
update public.messages m
set status = 'cancelled', error = 'Re-queued with a personal opening line'
from public.enrollments e, public.campaigns c
where m.enrollment_id = e.id and e.campaign_id = c.id
  and c.name = 'SUTRA - Email + WhatsApp'
  and m.direction = 'out' and m.status = 'queued';

update public.enrollments e
set current_step = 0, next_step_no = 1, next_due_at = now(), first_sent_at = null
from public.campaigns c
where c.id = e.campaign_id
  and c.name = 'SUTRA - Email + WhatsApp'
  and e.status = 'active'
  and not exists (
    select 1 from public.messages m
    where m.enrollment_id = e.id and m.direction = 'out'
      and m.status in ('sent', 'delivered', 'read')
  );
