-- The owner asked for at least 100 completed stores a day (was 60). Changeable in Settings.
insert into public.settings (key, value) values ('research_target_completed', '100')
on conflict (key) do update set value = excluded.value, updated_at = now();
