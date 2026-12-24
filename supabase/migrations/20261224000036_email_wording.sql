-- New wording for the first email and its follow-up, approved by the owner on 24 Dec 2026: shorter, says what
-- there is and at what price, asks one question, and makes no claims about other stores.
-- Changes the running campaign's steps and every waiting email that still has the old wording. The queue order,
-- subjects, personal opening lines and any email edited by hand stay as they are.
do $$
declare
  c_first constant text := 'I''m {sender_first_name} from SUTRA in Johari Bazar, Jaipur. We make 925 silver jewellery by hand: Kundan, Polki, Jadau and Meenakari.

We have 122 designs, including 27 new gemstone rings. Your wholesale price is 40% below retail on every piece.

Shall I send the line sheet for {store}?';
  c_follow constant text := 'just checking you saw my note about handmade silver from Jaipur. Should I send the line sheet to you, or does someone else do the buying for {store}?';
  v_campaign uuid;
  v_first int;
  v_follow int;
begin
  select id into v_campaign from public.campaigns where name = 'SUTRA - Email + WhatsApp' order by created_at limit 1;
  if v_campaign is null then
    return;
  end if;

  update public.sequence_steps
    set body_template = E'Hi {first_name},\n\n{custom_line}\n\n' || c_first
    where campaign_id = v_campaign and channel = 'email' and body_template like '%heritage work, in silver, at prices%';
  update public.sequence_steps
    set body_template = 'Hi {first_name}, ' || c_follow
    where campaign_id = v_campaign and channel = 'email' and body_template like '%bringing this back to the top of your inbox%';

  update public.messages m
    set body = 'Hi' || coalesce(substring(m.body from '^(?:Hi|Hello)( [^,\n]+),'), '') || E',\n\n'
      || coalesce(nullif(trim(l.custom_line), '') || E'\n\n', '') || replace(c_first, '{store}', l.store_name)
    from public.leads l
    where l.id = m.lead_id and m.campaign_id = v_campaign and m.channel = 'email' and m.direction = 'out'
      and m.status = 'queued' and m.body like '%heritage work, in silver, at prices%';
  get diagnostics v_first = row_count;

  update public.messages m
    set body = 'Hi' || coalesce(substring(m.body from '^(?:Hi|Hello)( [^,\n]+),'), '') || ', ' || replace(c_follow, '{store}', l.store_name)
    from public.leads l
    where l.id = m.lead_id and m.campaign_id = v_campaign and m.channel = 'email' and m.direction = 'out'
      and m.status = 'queued' and m.body like '%bringing this back to the top of your inbox%';
  get diagnostics v_follow = row_count;

  insert into public.events (type, actor, payload)
    values ('email_wording_changed', 'owner', jsonb_build_object('first_emails', v_first, 'follow_ups', v_follow));
end $$;
