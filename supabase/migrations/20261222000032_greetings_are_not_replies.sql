-- A shop's automatic WhatsApp greeting ("Thank you for contacting us!") is not a reply. It arrives before
-- anyone has sorted it, so it stopped the store's sequence for good and drafted an answer. Sorting a message
-- as an auto-reply now undoes that; sorting one back as a real reply stops the sequence after all. And a
-- greeting that comes in after a real message no longer hides that the store is waiting for an answer.

create or replace function public.resume_after_auto_reply(p_lead_id uuid)
returns boolean
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  -- Only when nothing the store sent was a real message.
  if exists (select 1 from public.messages where lead_id = p_lead_id and direction = 'in' and status = 'received'
             and coalesce(classification, 'other') <> 'auto_reply') then
    return false;
  end if;

  update public.drafts set status = 'skipped', error = 'Only an automatic greeting', updated_at = now()
    where lead_id = p_lead_id and status = 'waiting' and created_by in ('auto', 'ai');
  update public.leads set last_reply_at = null, stage = case when stage = 'replied' then 'contacted' else stage end
    where id = p_lead_id and not do_not_contact;
  if not found then
    return false;
  end if;

  select e.id into v_id from public.enrollments e join public.campaigns c on c.id = e.campaign_id and c.status = 'running'
    where e.lead_id = p_lead_id and e.status = 'replied' and e.lanes_on and (e.email_step is not null or e.chat_step is not null)
      and not exists (select 1 from public.enrollments a where a.lead_id = p_lead_id and a.status = 'active')
    order by e.enrolled_at desc limit 1;
  if v_id is null then
    return false;
  end if;
  -- A track whose message was cancelled by the "reply" goes again; the others keep their own dates.
  update public.enrollments e set status = 'active',
    email_due_at = case when e.email_step is not null and e.email_due_at is null and not exists (
        select 1 from public.messages m where m.enrollment_id = e.id and m.step_no = e.email_step and m.status in ('queued', 'sending'))
      then now() else e.email_due_at end,
    chat_due_at = case when e.chat_step is not null and e.chat_due_at is null and not exists (
        select 1 from public.messages m where m.enrollment_id = e.id and m.step_no = e.chat_step and m.status in ('queued', 'sending'))
      then now() else e.chat_due_at end
    where e.id = v_id;
  return true;
end $$;

revoke execute on function public.resume_after_auto_reply(uuid) from public, anon, authenticated;
grant execute on function public.resume_after_auto_reply(uuid) to service_role;

create or replace function public.messages_auto_reply()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  v_in public.messages;
  v_answered timestamptz;
begin
  if tg_op = 'UPDATE' and new.classification is not distinct from old.classification then
    return null;
  end if;
  if new.classification = 'auto_reply' then
    if tg_op = 'UPDATE' then
      perform public.resume_after_auto_reply(new.lead_id);
    end if;
    -- An earlier real message on this thread may still be waiting for its answer.
    select * into v_in from public.messages where thread_id = new.thread_id and direction = 'in' and status = 'received'
      and coalesce(classification, 'other') <> 'auto_reply' order by received_at desc limit 1;
    if v_in.id is not null then
      select max(sent_at) into v_answered from public.messages
        where thread_id = new.thread_id and direction = 'out' and kind = 'reply' and sent_at is not null;
      update public.threads set status = coalesce(v_in.classification, 'new'),
        needs_action = coalesce(v_in.classification, 'new') <> 'unsubscribe' and (v_answered is null or v_answered < v_in.received_at)
        where id = new.thread_id;
    end if;
  elsif tg_op = 'UPDATE' and old.classification = 'auto_reply' then
    -- It was a real message after all: the sequence stops, as it would have at once.
    update public.leads set last_reply_at = greatest(coalesce(last_reply_at, new.received_at), new.received_at),
      stage = case when stage in ('new', 'contacted') then 'replied' else stage end where id = new.lead_id;
    update public.enrollments set status = case when new.classification = 'unsubscribe' then 'unsubscribed' else 'replied' end
      where lead_id = new.lead_id and status = 'active';
    update public.messages set status = 'cancelled', error = 'Lead replied'
      where lead_id = new.lead_id and direction = 'out' and status = 'queued' and coalesce(kind, 'new') <> 'reply';
  end if;
  return null;
end $$;

drop trigger if exists messages_auto_reply on public.messages;
create trigger messages_auto_reply
  after insert or update of classification on public.messages
  for each row when (new.direction = 'in') execute function public.messages_auto_reply();

-- Stores already stopped by nothing but a greeting go back on their schedule.
do $$
declare
  r record;
  n int := 0;
begin
  for r in select distinct e.lead_id from public.enrollments e
           where e.status = 'replied' and exists (select 1 from public.messages m where m.lead_id = e.lead_id
             and m.direction = 'in' and m.classification = 'auto_reply') loop
    if public.resume_after_auto_reply(r.lead_id) then
      n := n + 1;
    end if;
  end loop;
  raise notice '% stores resumed after an automatic greeting', n;
end $$;
