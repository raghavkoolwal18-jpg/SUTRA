-- Raghav asked for a wider gap between cold emails (about 30-35 min) while customercare@sutra-online.com
-- is still on its starting cap of 5/day, reverting to its normal gap once the weekly ramp genuinely begins
-- (cap > base_cap). settings.warmup_gap_senders tracks which mailbox to restore and to what; maintenance.ts
-- restores it automatically (see restoreWarmupGaps), so no manual follow-up is needed.
do $$
declare
  v_sender record;
  v_tracked jsonb;
begin
  select id, min_gap_minutes, max_gap_minutes into v_sender
  from public.senders where email = 'customercare@sutra-online.com';

  if v_sender.id is null then
    raise notice 'customercare@sutra-online.com not found; nothing changed';
    return;
  end if;

  update public.senders set min_gap_minutes = 30, max_gap_minutes = 35 where id = v_sender.id;

  select coalesce(value, '[]'::jsonb) into v_tracked from public.settings where key = 'warmup_gap_senders';
  -- Replace any existing entry for this sender, then add the current one (with its pre-change gap).
  v_tracked := (select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(v_tracked) e
                where e->>'sender_id' <> v_sender.id::text)
               || jsonb_build_array(jsonb_build_object(
                    'sender_id', v_sender.id::text,
                    'restore_min', v_sender.min_gap_minutes,
                    'restore_max', v_sender.max_gap_minutes
                  ));
  insert into public.settings (key, value) values ('warmup_gap_senders', v_tracked)
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;
