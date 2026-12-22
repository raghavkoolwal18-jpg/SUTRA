-- Raghav, 22 Dec: from 30 December the warming mailbox sends 15-20 minutes apart (30-35 until then), so its
-- growing daily limits fit in the day. maintenance() applies it on the day; the daily limits don't change.
insert into public.settings (key, value) values ('warmup_gap_next', '{"from": "2026-12-30", "min": 15, "max": 20}')
on conflict (key) do update set value = excluded.value, updated_at = now();
