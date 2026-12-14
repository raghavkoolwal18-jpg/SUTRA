-- New WhatsApp number and new mailbox: start slowly. The owner raises these in Settings → Daily limits
-- (about +5 a week while nothing is flagged).
insert into public.settings (key, value) values
  ('wa_daily_cap', '10'),
  ('dm_daily_cap', '10')
on conflict (key) do update set value = excluded.value, updated_at = now();
