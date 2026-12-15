-- Instagram is out of the plan: the account was suspended once and restored on appeal, and cold DMs are
-- the riskiest channel we have. Email becomes the main channel with WhatsApp secondary, in one sequence.
-- Stores with no email skip the email steps and get the WhatsApp ones, and the other way round, so every
-- message stands on its own and never refers to one the store may not have received.

update public.campaigns set name = 'SUTRA - Email + WhatsApp',
  notes = 'Email is the main channel, WhatsApp secondary. Instagram was dropped on 2026-12-15 after the account was suspended.'
where name = 'SUTRA - WhatsApp + Instagram';

delete from public.sequence_steps s using public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - Email + WhatsApp';

insert into public.sequence_steps (campaign_id, step_no, channel, day_offset, subject_template, body_template, is_followup_in_thread)
select c.id, v.step_no, v.channel, v.day_offset, v.subject_template, v.body_template, v.is_followup
from public.campaigns c, (values
  (1, 'email', 0,
   '{Wholesale silver for {store}|Handmade silver for {store}|Jaipur silver for {store}}',
   '{Hi|Hello} {first_name},

{custom_line}

I''m {sender_first_name} at SUTRA, a family workshop in Johari Bazar, Jaipur. Our karigars hand-make 925 sterling silver in Kundan, Polki, Jadau and Meenakari: heritage work, in silver, at prices a boutique can price sensibly.

We supply stores across India and abroad, and most start with a small mixed trial rather than a large first order.

Would it help if I sent the wholesale line sheet for {store}?

{Warm regards|Best regards},
{sender_first_name}', false),

  (2, 'whatsapp', 1, null,
   '{Hi|Hello} {first_name}! I''m {sender_first_name} from SUTRA in Johari Bazar, Jaipur. {custom_line} Our karigars hand-make 925 silver: Kundan, Polki, Jadau and Meenakari. Most stores start with a small mixed trial rather than a big first order. Would the wholesale line sheet be useful for {store}?', false),

  (3, 'email', 3, null,
   '{Hi|Hello} {first_name}, bringing this back to the top of your inbox.

One thing stores tell us: silver moves when gold feels too steep for a gift or a second purchase. A trial is 20 to 30 mixed pieces, so it is a small test rather than a commitment.

If someone else handles buying for {store}, could you point me their way?

{sender_first_name}', true),

  (4, 'whatsapp', 6, null,
   '{Hi|Hello} {first_name}, following up on SUTRA''s handmade silver. One thing stores tell us: silver moves when gold feels too steep for a gift. A trial is 20 to 30 mixed pieces, so it is a small test rather than a commitment. Shall I send the line sheet?', false),

  (5, 'email', 9, null,
   '{first_name}, one more idea for {store}: we can put together a mixed trial set with no per-design minimum, and look at custom or private-label pieces once they sell.

Reply "yes" and I''ll send the line sheet today.

{sender_first_name}', true),

  (6, 'email', 14, null,
   '{Hi|Hello} {first_name}, I won''t keep writing.

If handmade silver isn''t a fit for {store} right now, that is completely fine. If it ever is, just reply here and I''ll send our latest collection.

{Best|Warm regards},
{sender_first_name}', true)
) as v(step_no, channel, day_offset, subject_template, body_template, is_followup)
where c.name = 'SUTRA - Email + WhatsApp';

-- The second campaign is now redundant: one sequence covers both channels.
update public.campaigns set status = 'done', notes = 'Superseded by SUTRA - Email + WhatsApp.'
where name = 'SUTRA - Email' and status = 'draft';

-- Instagram messages still queued are cancelled; the stores go back to step 1 of the new sequence.
update public.messages set status = 'cancelled', error = 'Instagram dropped from the plan'
where direction = 'out' and status = 'queued' and channel = 'instagram';

update public.enrollments e
set current_step = 0, next_step_no = 1, next_due_at = now(), first_sent_at = null
from public.campaigns c
where c.id = e.campaign_id
  and c.name = 'SUTRA - Email + WhatsApp'
  and e.status = 'active'
  and not exists (
    select 1 from public.messages m
    where m.enrollment_id = e.id and m.direction = 'out'
      and m.status in ('sent', 'delivered', 'read')
  );

-- WhatsApp is secondary and runs on a number that is days old: 20 a day now, 25 at the Monday step.
-- Instagram is off, so its cap is zero and it no longer climbs.
insert into public.settings (key, value) values
  ('wa_daily_cap', '20'),
  ('dm_daily_cap', '0'),
  ('cap_ramp', '{"enabled": true, "step": 5, "max_whatsapp": 25, "max_instagram": 0, "last_run": null}')
on conflict (key) do update set value = excluded.value, updated_at = now();
