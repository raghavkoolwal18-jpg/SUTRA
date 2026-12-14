-- The owner asked (2026-12-14) to start outreach on the free channels and to have researched stores flow
-- into sending by themselves. This adds a ready draft campaign that uses WhatsApp for stores that publish
-- a WhatsApp number and an Instagram DM otherwise (no email until sending mailboxes exist). The owner
-- still launches it with one tap. It also lets Duet add new stores to it while it runs; the owner can
-- turn that off in Settings → Claude Duet.
do $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.campaigns where name = 'SUTRA - WhatsApp + Instagram') then
    insert into public.campaigns (name, segment_filter, status, created_by, notes)
    values ('SUTRA - WhatsApp + Instagram', '{}'::jsonb, 'draft', 'agent',
            'Free channels first: WhatsApp to stores that publish a WhatsApp number, otherwise an Instagram DM. Email joins once sending mailboxes are set up.')
    returning id into v_id;

    insert into public.sequence_steps (campaign_id, step_no, channel, day_offset, body_template) values
      (v_id, 1, 'social', 0,
       '{Hi|Hello|Namaste} {first_name}! I''m {sender_first_name} from SUTRA, a family workshop in Johari Bazar, Jaipur. Our karigars hand-make 925 silver jewellery in Kundan, Polki, Jadau and Meenakari. We supply stores like {store} with low minimums for a first order. Shall I send you our wholesale line sheet here?'),
      (v_id, 2, 'social', 4,
       '{Hi|Hello} {first_name}, a quick follow-up from SUTRA, Jaipur. Many stores start with a mixed trial of 20 to 30 pieces to see what sells. I can share wholesale prices and photos of our new Polki and Meenakari pieces in 925 silver. Would that help {store}?'),
      (v_id, 3, 'social', 10,
       '{Hi|Hello} {first_name}, last note from me. If silver heritage jewellery isn''t right for {store} now, no problem at all. Whenever it is, just reply here and I''ll send our latest collection. Thank you!');
  end if;
end $$;

insert into public.settings (key, value) values ('agent_can_enroll_running', 'true')
on conflict (key) do update set value = excluded.value, updated_at = now();
