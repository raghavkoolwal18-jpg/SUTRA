-- Some WhatsApp intros were queued for stores that had already had one today: their first message was
-- filed under the old step number, so the step-based duplicate check missed it. Cancel any queued
-- WhatsApp message for a store that has already been sent a WhatsApp (the scheduler now counts by channel).
update public.messages q
set status = 'cancelled', error = 'Duplicate: this store already had its WhatsApp intro'
where q.direction = 'out' and q.channel = 'whatsapp' and q.status = 'queued' and q.step_no = 1
  and exists (
    select 1 from public.messages m
    where m.lead_id = q.lead_id and m.id <> q.id and m.direction = 'out' and m.channel = 'whatsapp'
      and m.status in ('sent', 'delivered', 'read')
  );
