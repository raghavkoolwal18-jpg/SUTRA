-- A follow-up email never goes out while that store's first email is still waiting in the queue.
-- (A first email held up by the daily limits could be overtaken by its own "bringing this back" follow-up.)
create or replace function public.claim_next_email(
  p_sender_id uuid, p_allow_india boolean, p_allow_international boolean, p_allow_catch_all boolean,
  p_allow_new boolean default true, p_allow_followup boolean default true)
returns setof public.messages
language plpgsql security definer
set search_path = public
as $$
declare
  v_cfg jsonb := coalesce((select value from public.settings where key = 'business_hours'), '{}'::jsonb);
  v_start time := coalesce(v_cfg->>'start', '09:30')::time;
  v_end time := coalesce(v_cfg->>'end', '18:00')::time;
  v_india_days int[] := coalesce((select array_agg(x::int) from jsonb_array_elements_text(v_cfg->'india_days') x), array[1, 2, 3, 4, 5, 6]);
  v_intl_days int[] := coalesce((select array_agg(x::int) from jsonb_array_elements_text(v_cfg->'intl_days') x), array[1, 2, 3, 4, 5]);
  v_last_domain text;
  v_id uuid;
begin
  select l.email_domain into v_last_domain
  from public.messages m join public.leads l on l.id = m.lead_id
  where m.channel = 'email' and m.direction = 'out' and m.sent_at is not null
  order by m.sent_at desc limit 1;
  if public.is_freemail(v_last_domain) then
    v_last_domain := null;
  end if;

  select m.id into v_id
  from public.messages m
  join public.leads l on l.id = m.lead_id
  left join public.campaigns c on c.id = m.campaign_id
  where m.channel = 'email' and m.direction = 'out' and m.status = 'queued'
    and m.scheduled_for <= now()
    and (m.sender_id = p_sender_id
         or (m.sender_id is null and (c.id is null or cardinality(c.sender_ids) = 0 or p_sender_id = any(c.sender_ids))))
    and (c.id is null or c.status = 'running')
    and not l.do_not_contact
    and l.email is not null
    and (
      (m.kind = 'followup' and p_allow_followup and l.email_status in ('ok', 'catch_all')
        -- The first email always goes first, even when it was held up for days.
        and not exists (
          select 1 from public.messages f
          where f.lead_id = m.lead_id and f.channel = 'email' and f.direction = 'out'
            and f.status in ('queued', 'sending') and f.kind = 'new'))
      or (coalesce(m.kind, 'new') <> 'followup' and p_allow_new
          and (l.email_status = 'ok' or (p_allow_catch_all and l.email_status = 'catch_all'))
          and ((l.region = 'india' and p_allow_india) or (l.region = 'international' and p_allow_international)))
    )
    and public.local_hours_ok(l.timezone, v_start, v_end, case when l.region = 'india' then v_india_days else v_intl_days end)
    and (v_last_domain is null or l.email_domain is distinct from v_last_domain)
  order by (m.kind = 'followup') desc, (m.sender_id is not null) desc, (l.email_status = 'ok') desc, coalesce(l.fit_score, 0) desc, m.scheduled_for
  limit 1
  for update of m skip locked;

  if v_id is null then
    return;
  end if;

  return query
    update public.messages
      set status = 'sending', locked_at = now(), sender_id = p_sender_id, attempts = attempts + 1
      where id = v_id
      returning *;
end $$;
