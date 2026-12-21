-- Local test of the database rules. Run after dev/reset-db.sh.
\set ON_ERROR_STOP 1
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'owner@example.com');

-- ---------- Stores: scoring, readiness, completion ----------
insert into stores (name, city, country, website, legit_checks, sells_silver, email, phone_e164, phone_type, whatsapp_status, instagram_handle, instagram_status, instagram_last_post_date, store_type, fit_score)
values ('Silver Bloom', 'Mumbai', 'India', 'https://www.silverbloom.in/shop',
  '{"website_store": true, "listing_address": true, "jewellery_retailer": true, "contact_official": true, "not_manufacturer": true}',
  'yes', 'Hello@SilverBloom.in', '+91 98765 43210', 'mobile', 'listed', '@SilverBloom', 'verified_active', current_date - 10, 'silver_jewellery_store', 80);

do $$ declare s stores; begin
  select * into s from stores where name = 'Silver Bloom';
  assert s.legit_score = 100, 'score ' || s.legit_score;
  assert s.legit_status = 'legit', s.legit_status;
  assert s.email = 'hello@silverbloom.in' and s.email_status = 'unverified', s.email_status;
  assert s.website_domain = 'silverbloom.in', s.website_domain;
  assert s.instagram_handle = 'silverbloom', s.instagram_handle;
  assert s.phone_e164 = '+919876543210', s.phone_e164;
  assert not s.ready_email, 'email must not be ready before verification';
  assert s.ready_whatsapp and s.ready_dm, 'wa/dm ready';
  assert s.research_status = 'completed' and s.completed_at is not null, s.research_status;
  assert s.region = 'india';
end $$;

-- An owner/agent cannot mark the email ok directly; the verifier can.
update stores set email_status = 'ok' where name = 'Silver Bloom';
do $$ begin assert (select email_status from stores where name='Silver Bloom') = 'unverified', 'guard failed'; end $$;
select set_email_status('store', (select id from stores where name='Silver Bloom'), 'ok');
do $$ begin assert (select ready_email from stores where name='Silver Bloom'), 'ready_email after verify'; end $$;

-- Dedupe by website domain / phone / handle / name+city.
do $$ begin
  begin insert into stores (name, city, website) values ('Other name', 'Pune', 'http://silverbloom.in'); assert false, 'dup domain allowed';
  exception when unique_violation then null; end;
  begin insert into stores (name, city, instagram_handle) values ('X', 'Y', 'https://instagram.com/silverbloom/'); assert false, 'dup handle allowed';
  exception when unique_violation then null; end;
  begin insert into stores (name, city) values ('silver bloom', 'MUMBAI'); assert false, 'dup name+city allowed';
  exception when unique_violation then null; end;
end $$;

-- Pending (checks incomplete), suspicious (no silver sign), rejected (manufacturer), gold-only.
insert into stores (name, city, legit_checks) values ('Pending Co', 'Delhi', '{"website_store": true}');
insert into stores (name, city, legit_checks, sells_silver, email, instagram_handle, instagram_status, instagram_last_post_date)
values ('Maybe Jewels', 'Delhi', '{"website_store": true, "listing_address": true, "jewellery_retailer": true, "contact_official": true, "not_manufacturer": true}', 'unknown', 'a@maybe.com', 'maybejewels', 'verified_active', current_date - 5);
insert into stores (name, city, legit_checks, sells_silver) values ('Factory Ltd', 'Jaipur', '{"jewellery_retailer": true, "not_manufacturer": false}', 'yes');
insert into stores (name, city, legit_checks, sells_silver) values ('Gold Only', 'Surat', '{"website_store": true, "listing_address": true, "jewellery_retailer": true, "contact_official": true, "not_manufacturer": true, "instagram_active": true}', 'no');
do $$ begin
  assert (select legit_status from stores where name='Pending Co') = 'pending', 'pending';
  assert (select legit_status from stores where name='Maybe Jewels') = 'suspicious', 'suspicious: ' || (select legit_status from stores where name='Maybe Jewels');
  assert (select research_status from stores where name='Maybe Jewels') <> 'completed', 'suspicious must not complete';
  assert (select legit_status from stores where name='Factory Ltd') = 'rejected', 'manufacturer';
  assert (select reject_reason from stores where name='Gold Only') like '%No silver range%', 'gold only';
end $$;

-- Suspicious can never be pushed; owner approval makes it pushable once a channel is ready.
do $$ declare r jsonb; begin
  r := push_stores_to_leads(array[(select id from stores where name='Maybe Jewels')]);
  assert (r->>'created')::int = 0 and jsonb_array_length(r->'skipped') = 1, r::text;
end $$;
update stores set legit_override = 'approved' where name = 'Maybe Jewels';
do $$ begin assert (select research_status from stores where name='Maybe Jewels') = 'completed', 'approved suspicious completes via DM'; end $$;

-- Push to leads, twice: no duplicates.
do $$ declare r jsonb; begin
  r := push_stores_to_leads(array(select id from stores where research_status = 'completed'));
  assert (r->>'created')::int = 2, r::text;
  r := push_stores_to_leads(array(select id from stores where research_status = 'completed'));
  assert (r->>'created')::int = 0 and (r->>'linked')::int = 2, r::text;
  assert (select count(*) from leads) = 2;
  assert (select email_status from leads where store_name = 'Silver Bloom') = 'ok', 'verified email carried over';
end $$;

-- ---------- Campaign: enrol, launch, send, reply stops ----------
insert into campaigns (id, name, segment_filter) values ('00000000-0000-0000-0000-0000000000c1', 'Test', '{"regions": ["india"]}');
insert into sequence_steps (campaign_id, step_no, channel, day_offset, subject_template, body_template) values
  ('00000000-0000-0000-0000-0000000000c1', 1, 'email', 0, 'Hi {store}', 'Body 1'),
  ('00000000-0000-0000-0000-0000000000c1', 2, 'social', 1, null, 'DM'),
  ('00000000-0000-0000-0000-0000000000c1', 3, 'email', 3, null, 'Follow up');
do $$ declare r jsonb; begin
  r := launch_campaign('00000000-0000-0000-0000-0000000000c1');
  assert (r->>'enrolled_now')::int = 2, r::text;
end $$;
do $$ declare n int; begin
  -- Two tracks per store (email, and the chat step): 2 stores x 2 tracks.
  select count(*) into n from claim_due_enrollments(10);
  assert n = 4, 'claimed ' || n;
end $$;

-- Simulate the scheduler queueing step 1 for Silver Bloom, then the dispatcher sending it.
insert into messages (id, lead_id, channel, direction, campaign_id, enrollment_id, step_no, subject, body, status)
select '00000000-0000-0000-0000-0000000000a1', e.lead_id, 'email', 'out', e.campaign_id, e.id, 1, 'Hi Silver Bloom', 'Body 1', 'queued'
from enrollments e join leads l on l.id = e.lead_id where l.store_name = 'Silver Bloom';
update messages set status = 'sent', sent_at = now() - interval '2 days', thread_key = 'gm-thread-1', rfc_message_id = '<abc@x>' where id = '00000000-0000-0000-0000-0000000000a1';
do $$ declare e enrollments; t threads; l leads; begin
  select e2.* into e from enrollments e2 join leads l2 on l2.id = e2.lead_id where l2.store_name = 'Silver Bloom';
  -- The email track moved on to step 3, due 3 days after its first email (sent 2 days ago); the chat
  -- step (2) was claimed and waits for its own message, whatever the email track does.
  assert e.current_step = 1 and e.email_step = 3 and e.chat_step = 2, 'advanced ' || e.current_step || '/' || e.email_step || '/' || e.chat_step;
  assert e.email_thread_key = 'gm-thread-1' and e.last_rfc_message_id = '<abc@x>';
  assert e.email_due_at > now() + interval '23 hours' and e.email_due_at < now() + interval '25 hours', 'email track anchored to its first email + 3 days: ' || e.email_due_at;
  assert e.chat_due_at is null and e.next_step_no = 3 and e.next_due_at = e.email_due_at, 'summary columns follow the tracks';
  select * into t from threads where lead_id = e.lead_id and channel = 'email';
  assert t.id is not null and t.last_direction = 'out' and not t.needs_action;
  select * into l from leads where id = e.lead_id;
  assert l.stage = 'contacted' and l.last_touch_at is not null, l.stage;
end $$;

-- A queued step 3 exists; the lead replies on WhatsApp -> sequence stops, queue cancelled.
insert into messages (id, lead_id, channel, direction, campaign_id, enrollment_id, step_no, body, status)
select '00000000-0000-0000-0000-0000000000a2', lead_id, 'email', 'out', campaign_id, id, 2, 'queued', 'queued' from enrollments
where lead_id = (select id from leads where store_name='Silver Bloom');
insert into messages (lead_id, channel, direction, body, external_id)
values ((select id from leads where store_name='Silver Bloom'), 'whatsapp', 'in', 'Yes please send the catalogue', 'wamid.1');
do $$ begin
  assert (select status from enrollments where lead_id = (select id from leads where store_name='Silver Bloom')) = 'replied', 'enrollment stopped';
  assert (select status from messages where id = '00000000-0000-0000-0000-0000000000a2') = 'cancelled', 'queued cancelled';
  assert (select stage from leads where store_name='Silver Bloom') = 'replied';
  assert (select needs_action and unread_count = 1 from threads where channel='whatsapp' and lead_id = (select id from leads where store_name='Silver Bloom')), 'thread needs action';
  assert (select whatsapp_status from stores where name = 'Silver Bloom') = 'confirmed', 'store WA confirmed by inbound';
end $$;

-- Classification: interested moves the stage; unsubscribe sets do-not-contact.
update messages set classification = 'interested' where external_id = 'wamid.1';
do $$ begin
  assert (select stage from leads where store_name='Silver Bloom') = 'interested';
  assert (select status from threads where channel='whatsapp' and lead_id = (select id from leads where store_name='Silver Bloom')) = 'interested';
end $$;
insert into messages (lead_id, channel, direction, body, external_id, classification)
values ((select id from leads where store_name='Maybe Jewels'), 'instagram', 'in', 'please stop', 'ig.1', 'unsubscribe');
do $$ begin
  assert (select do_not_contact from leads where store_name='Maybe Jewels'), 'dnc set';
  assert (select status from enrollments where lead_id = (select id from leads where store_name='Maybe Jewels')) = 'unsubscribed', 'enrollment unsubscribed: ' || (select status from enrollments where lead_id = (select id from leads where store_name='Maybe Jewels'));
  assert exists (select 1 from dnc_list where kind = 'instagram' and value = 'maybejewels');
  assert (select do_not_contact from stores where name = 'Maybe Jewels'), 'store dnc';
  assert not (select ready_dm from stores where name = 'Maybe Jewels'), 'store no longer ready';
end $$;

-- Auto-replies do not stop a sequence.
insert into leads (id, store_name, email, email_status, region) values ('00000000-0000-0000-0000-0000000000b1', 'Auto Shop', 'x@autoshop.com', 'ok', 'international');
select enroll_leads('00000000-0000-0000-0000-0000000000c1', array['00000000-0000-0000-0000-0000000000b1'::uuid]);
insert into messages (lead_id, channel, direction, body, external_id, classification)
values ('00000000-0000-0000-0000-0000000000b1', 'email', 'in', 'I am out of office', 'gm.ooo', 'auto_reply');
do $$ begin
  assert (select status from enrollments where lead_id = '00000000-0000-0000-0000-0000000000b1') = 'active', 'auto reply kept sequence';
  assert not (select needs_action from threads where lead_id = '00000000-0000-0000-0000-0000000000b1');
end $$;


-- The primary website domain is blocked for cold email; mailboxes link to their domain.
insert into domains (domain, is_primary) values ('https://www.SutraJewels.com/', true), ('trysutra.com', false);
do $$ begin
  assert exists (select 1 from domains where domain = 'sutrajewels.com'), 'domain normalized';
end $$;
insert into senders (email, provider, cold_enabled) values ('raghav@trysutra.com', 'mock', true);
do $$
declare v_blocked boolean := false;
begin
  assert (select domain_id from senders where email = 'raghav@trysutra.com') = (select id from domains where domain = 'trysutra.com'), 'sender linked to domain';
  begin
    insert into senders (email, provider, cold_enabled) values ('hello@sutrajewels.com', 'mock', true);
  exception when others then v_blocked := true;
  end;
  assert v_blocked, 'primary domain cold sender blocked';
  insert into senders (email, provider, cold_enabled) values ('hello@sutrajewels.com', 'mock', false);
  update domains set is_primary = true where domain = 'trysutra.com';
  assert not (select cold_enabled from senders where email = 'raghav@trysutra.com'), 'cold off when domain becomes primary';
  assert not exists (select 1 from eligible_senders() where email in ('raghav@trysutra.com', 'hello@sutrajewels.com')), 'primary senders never eligible';
end $$;


-- Lead emails become 'ok' only through the verifier.
insert into leads (id, store_name, email, email_status, region) values ('00000000-0000-0000-0000-0000000000e1', 'Guard Test', 'Owner@GuardTest.com', 'ok', 'india');
do $$ begin
  assert (select email_status from leads where id = '00000000-0000-0000-0000-0000000000e1') = 'unverified', 'import cannot set ok';
  perform set_email_status('lead', '00000000-0000-0000-0000-0000000000e1', 'ok');
  assert (select email_status from leads where id = '00000000-0000-0000-0000-0000000000e1') = 'ok', 'verifier sets ok';
  update leads set email_status = 'catch_all' where id = '00000000-0000-0000-0000-0000000000e1';
  assert (select email_status from leads where id = '00000000-0000-0000-0000-0000000000e1') = 'unverified', 'manual catch_all reverted';
  assert (select count(*) from find_lead_matches('[{"email":"owner@guardtest.com"},{"email":"nobody@x.com"}]'::jsonb)) = 1, 'lead match by email';
end $$;

-- Dashboard and research numbers run.
select (dashboard_stats('all')->'cards') as cards;
select research_summary() as research;
select * from research_days limit 2;
select stores_export() -> 'email' as email_sheet;
select * from campaign_step_stats('00000000-0000-0000-0000-0000000000c1');
select count(*) as todo from stores_todo(10);
rollback;
\echo ALL LOGIC TESTS PASSED
