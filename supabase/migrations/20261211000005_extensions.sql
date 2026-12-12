-- Extensions used for automation (Supabase provides both). The scheduled jobs
-- themselves are created from the app with "Activate automation", which calls
-- public.setup_cron() with this project's URL and a fresh secret.
do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron is not available here: %', sqlerrm;
  end;
  begin
    create extension if not exists pg_net with schema extensions;
  exception when others then
    raise notice 'pg_net is not available here: %', sqlerrm;
  end;
end $$;
