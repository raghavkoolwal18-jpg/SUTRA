-- The region split had drifted to 90/10; the owner's plan is 65% India, 35% international.
insert into public.settings (key, value) values ('region_split', '{"india": 65, "international": 35}')
on conflict (key) do update set value = excluded.value, updated_at = now();
