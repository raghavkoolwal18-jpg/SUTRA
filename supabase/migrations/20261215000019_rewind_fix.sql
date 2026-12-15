-- The previous re-queue did not rewind anything. Cancelling a queued message advances its enrolment,
-- and advancing stamps first_sent_at, so the rewind's "first_sent_at is null" filter matched nothing:
-- every store sat at step 2, due in four days, with its step 1 message cancelled and never re-queued.
-- Rewind by what was actually delivered instead, and clear the stamp so the follow-up dates are right.
update public.enrollments e
set current_step = 0, next_step_no = 1, next_due_at = now(), first_sent_at = null
from public.campaigns c
where c.id = e.campaign_id
  and c.name in ('SUTRA - WhatsApp + Instagram', 'SUTRA - Email')
  and e.status = 'active'
  and not exists (
    select 1 from public.messages m
    where m.enrollment_id = e.id and m.direction = 'out'
      and m.status in ('sent', 'delivered', 'read')
  );
