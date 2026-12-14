-- A ready email sequence, kept separate from the WhatsApp/Instagram campaign so email can start later,
-- once customercare@sutra-online.com has warmed up and the owner turns cold sending on. Draft until he
-- launches it. Four plain-text emails over two weeks, the first with no links, follow-ups in the thread.
do $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.campaigns where name = 'SUTRA - Email') then
    insert into public.campaigns (name, segment_filter, status, created_by, notes)
    values ('SUTRA - Email', '{"require_email": true}'::jsonb, 'draft', 'agent',
            'Email outreach. Launch only after the mailbox has warmed up (about a week of normal use) and cold sending is on in Settings - Mailboxes.')
    returning id into v_id;

    insert into public.sequence_steps (campaign_id, step_no, channel, day_offset, subject_template, body_template, is_followup_in_thread) values
      (v_id, 1, 'email', 0,
       '{Silver jewellery for {store}|Handmade 925 silver for {store}|Jaipur silver for {store}}',
       '{Hi|Hello|Namaste} {first_name},

{custom_line}

I''m {sender_first_name} from SUTRA in Johari Bazar, Jaipur. Our karigars hand-make 925 sterling silver jewellery in Kundan, Polki, Jadau and Meenakari: the heritage look, in silver, at prices a boutique can work with.

We supply stores in India and abroad, with low minimums for a first order.

Would it help if I sent our wholesale line sheet for {store}?

{Warm regards|Best regards|Thanks},
{sender_first_name}', false),

      (v_id, 2, 'email', 3, null,
       '{Hi|Hello} {first_name}, bringing this back to the top of your inbox.

Many of our store partners start with a small mixed trial order of 20 to 30 pieces to see what sells with their customers. Shall I send the line sheet with wholesale prices?

{sender_first_name}', true),

      (v_id, 3, 'email', 9, null,
       '{first_name}, one more idea for {store}: for a first order we can put together a mixed trial set with no per-design minimum, and custom or private-label pieces later once they sell.

Reply "yes" and I''ll send the line sheet today.

{sender_first_name}', true),

      (v_id, 4, 'email', 14, null,
       '{Hi|Hello} {first_name}, I won''t keep writing. If silver jewellery isn''t a fit for {store} right now, no problem at all.

If it ever is, just reply to this email and I''ll send our latest collection.

{Best|Warm regards},
{sender_first_name}', true);
  end if;
end $$;
