-- New wording for the last email, approved by the owner on 25 Dec 2026: custom pieces instead of a trial set.
-- Changes the running campaign's step and every waiting email that still has the old wording. Order, dates,
-- subjects and any email edited by hand stay as they are.
do $$
declare
  c_last constant text := 'one last idea for {store}: we also make custom pieces. Reply ''yes'' and I''ll send the line sheet with prices.';
  v_campaign uuid;
  v_steps int;
  v_emails int;
begin
  select id into v_campaign from public.campaigns where name = 'SUTRA - Email + WhatsApp' order by created_at limit 1;
  if v_campaign is null then
    return;
  end if;

  update public.sequence_steps
    set body_template = 'Hi {first_name}, ' || c_last
    where campaign_id = v_campaign and channel = 'email' and body_template ilike '%one more idea for%mixed trial set%';
  get diagnostics v_steps = row_count;

  -- "Priya, one more idea" keeps the name; "One more idea" had none.
  update public.messages m
    set body = 'Hi' || coalesce(' ' || substring(m.body from '^([^,\n]{1,40}), one more idea'), '') || ', ' || replace(c_last, '{store}', l.store_name)
    from public.leads l
    where l.id = m.lead_id and m.campaign_id = v_campaign and m.channel = 'email' and m.direction = 'out'
      and m.status = 'queued' and m.body ilike '%one more idea for%mixed trial set%';
  get diagnostics v_emails = row_count;

  insert into public.events (type, actor, payload)
    values ('email_wording_changed', 'owner', jsonb_build_object('last_email_steps', v_steps, 'last_emails', v_emails));
end $$;
