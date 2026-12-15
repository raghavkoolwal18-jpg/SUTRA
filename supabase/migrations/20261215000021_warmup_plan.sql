-- The owner's warm-up plan: about 5 to 10 a day in weeks 1 and 2, then 15, 20, 25 and 30 week by week.
-- One step of 5 every 7 days matches it, and is gentler than the previous 3 every 3 days.
alter table public.senders alter column ramp_step set default 5;
alter table public.senders alter column ramp_every_days set default 7;

update public.senders
set base_cap = 5, ramp_step = 5, ramp_every_days = 7
where not cold_enabled or ramp_start_date is null;
