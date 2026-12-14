-- A new mailbox on a domain that has not sent cold email before: ramp slower than the old default
-- (8/day, +4 every 2 days). Now 5/day, +3 every 3 days, still up to 30. Reaches 30 in about 4 weeks.
-- Editable per mailbox in Settings - Mailboxes.
alter table public.senders alter column base_cap set default 5;
alter table public.senders alter column ramp_step set default 3;
alter table public.senders alter column ramp_every_days set default 3;

update public.senders
set base_cap = 5, ramp_step = 3, ramp_every_days = 3
where not cold_enabled and ramp_start_date is null;
