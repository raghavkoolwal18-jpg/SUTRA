-- Faster: the mailbox is checked for replies every minute (was every 2), a drafted answer that has waited
-- 20 minutes for the owner's yes gets one phone reminder, and the WhatsApp limit grows by 5 a week to 40
-- (next step on Monday 28 Dec; the owner's plan).

alter table public.drafts add column if not exists reminded_at timestamptz;

-- Future runs of "Start the scheduler" use the new timing too.
create or replace function public.setup_cron(p_base_url text, p_secret text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_jobs jsonb := '[
    {"name": "sutra-tick", "schedule": "* * * * *", "job": "tick"},
    {"name": "sutra-poll-inbox", "schedule": "* * * * *", "job": "poll-inbox"},
    {"name": "sutra-schedule", "schedule": "*/5 * * * *", "job": "schedule"},
    {"name": "sutra-verify", "schedule": "*/10 * * * *", "job": "verify-emails"},
    {"name": "sutra-maintenance", "schedule": "7 * * * *", "job": "maintenance"},
    {"name": "sutra-dns", "schedule": "17 3 * * *", "job": "dns-check"},
    {"name": "sutra-daily-summary", "schedule": "30 15 * * *", "job": "daily-summary"}
  ]'::jsonb;
  j jsonb;
  v_cmd text;
begin
  create extension if not exists pg_cron;
  create extension if not exists pg_net with schema extensions;

  for j in select * from jsonb_array_elements(v_jobs) loop
    begin
      perform cron.unschedule(j->>'name');
    exception when others then
      null;
    end;
    v_cmd := format(
      $f$select net.http_post(url := %L, headers := %L::jsonb, body := '{}'::jsonb, timeout_milliseconds := 120000)$f$,
      rtrim(p_base_url, '/') || '/functions/v1/cron?job=' || (j->>'job'),
      jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', p_secret)::text);
    perform cron.schedule(j->>'name', j->>'schedule', v_cmd);
  end loop;

  return (select jsonb_agg(jsonb_build_object('name', jobname, 'schedule', schedule))
          from cron.job where jobname like 'sutra-%');
end $$;

-- The running scheduler: check the inbox every minute now.
do $$
begin
  perform cron.alter_job(job_id := jobid, schedule := '* * * * *') from cron.job where jobname = 'sutra-poll-inbox';
exception when others then
  raise notice 'inbox check timing not changed here (%): it changes the next time the scheduler is started', sqlerrm;
end $$;

-- WhatsApp new messages: +5 every Monday up to 40. Today's run is marked done, so the next step is 28 Dec.
update public.settings
set value = jsonb_set(jsonb_set(value, '{max_whatsapp}', '40'), '{last_run}', '"2026-12-21"'),
    updated_at = now()
where key = 'cap_ramp';
