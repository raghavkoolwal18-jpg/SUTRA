-- New outreach copy, approved by the owner on 2026-12-15. Shorter, one ask per message, no links in a
-- first touch, and a {custom_line} the agent fills per store from its research, which is what separates
-- a real approach from a mail merge. Messages already queued carry their old text, so the unsent ones
-- are cancelled and their enrolments rewound to step 1; the scheduler re-queues them with this copy.
-- Nothing has been sent on these campaigns yet, so nothing is lost.

-- --------------------------------------------------------------------------
-- WhatsApp / Instagram
-- --------------------------------------------------------------------------
update public.sequence_steps s set body_template =
'{Hi|Hello} {first_name}! I''m {sender_first_name} from SUTRA in Johari Bazar, Jaipur. {custom_line} Our karigars hand-make 925 silver: Kundan, Polki, Jadau and Meenakari. Most stores start with a small mixed trial rather than a big first order. Would the wholesale line sheet be useful for {store}?'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - WhatsApp + Instagram' and s.step_no = 1;

update public.sequence_steps s set body_template =
'{Hi|Hello} {first_name}, following up on my note about SUTRA''s handmade silver. One thing stores tell us: silver moves when gold feels too steep for a gift. A trial is 20 to 30 mixed pieces, so it is a small test rather than a commitment. Shall I send the line sheet?'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - WhatsApp + Instagram' and s.step_no = 2;

update public.sequence_steps s set body_template =
'{Hi|Hello} {first_name}, I''ll leave it here. If handmade silver isn''t right for {store} just now, no problem at all. Reply any time and I''ll send our new collection.'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - WhatsApp + Instagram' and s.step_no = 3;

-- --------------------------------------------------------------------------
-- Email
-- --------------------------------------------------------------------------
update public.sequence_steps s set
  subject_template = '{Wholesale silver for {store}|Handmade silver for {store}|Jaipur silver for {store}}',
  body_template =
'{Hi|Hello} {first_name},

{custom_line}

I''m {sender_first_name} at SUTRA, a family workshop in Johari Bazar, Jaipur. Our karigars hand-make 925 sterling silver in Kundan, Polki, Jadau and Meenakari: heritage work, in silver, at prices a boutique can price sensibly.

We supply stores across India and abroad, and most start with a small mixed trial rather than a large first order.

Would it help if I sent the wholesale line sheet for {store}?

{Warm regards|Best regards},
{sender_first_name}'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - Email' and s.step_no = 1;

update public.sequence_steps s set body_template =
'{Hi|Hello} {first_name}, bringing this back to the top of your inbox.

One thing stores tell us: silver moves when gold feels too steep for a gift or a second purchase. A trial is 20 to 30 mixed pieces, so it is a small test rather than a commitment.

If someone else handles buying for {store}, could you point me their way?

{sender_first_name}'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - Email' and s.step_no = 2;

update public.sequence_steps s set body_template =
'{first_name}, one more idea for {store}: we can put together a mixed trial set with no per-design minimum, and look at custom or private-label pieces once they sell.

Reply "yes" and I''ll send the line sheet today.

{sender_first_name}'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - Email' and s.step_no = 3;

update public.sequence_steps s set body_template =
'{Hi|Hello} {first_name}, I won''t keep writing.

If handmade silver isn''t a fit for {store} right now, that is completely fine. If it ever is, just reply here and I''ll send our latest collection.

{Best|Warm regards},
{sender_first_name}'
from public.campaigns c
where c.id = s.campaign_id and c.name = 'SUTRA - Email' and s.step_no = 4;

-- --------------------------------------------------------------------------
-- Re-queue what is waiting, so it goes out in the new words
-- --------------------------------------------------------------------------
-- Two statements, not one: cancelling a message fires a trigger that updates its enrolment, so
-- rewinding enrolments in the same command hits "tuple to be updated was already modified".
update public.messages m
set status = 'cancelled', error = 'Re-queued with the new wording'
from public.enrollments e, public.campaigns c
where m.enrollment_id = e.id and e.campaign_id = c.id
  and c.name in ('SUTRA - WhatsApp + Instagram', 'SUTRA - Email')
  and m.direction = 'out' and m.status = 'queued';

-- NOTE: this rewind matched nothing, because cancelling a message advances the enrolment and that
-- stamps first_sent_at. 20261215000019_rewind_fix.sql rewinds by what was actually delivered instead.
update public.enrollments e
set current_step = 0, next_step_no = 1, next_due_at = now()
from public.campaigns c
where c.id = e.campaign_id
  and c.name in ('SUTRA - WhatsApp + Instagram', 'SUTRA - Email')
  and e.status = 'active'
  and e.first_sent_at is null;
