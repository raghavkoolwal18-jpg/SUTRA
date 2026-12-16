-- A store answered "Ok" on WhatsApp at 14:53 IST on 16 Dec, before the app could record replies read by
-- hand (log_received_message now does). Record it, so it counts and its sequence stops before tonight's
-- follow-up. The messages trigger stops the enrolment and cancels anything queued for the store.
insert into public.messages (lead_id, channel, direction, status, received_at, actor, body, is_manual)
select l.id, 'whatsapp', 'in', 'received', timestamptz '2026-12-16 09:23:00+00', 'agent', 'Ok', true
from public.leads l
where l.id = 'ccb9b759-1802-460e-b5ac-1ce8be5d3aa0'
  and not exists (
    select 1 from public.messages m
    where m.lead_id = l.id and m.direction = 'in' and m.channel = 'whatsapp'
  );
