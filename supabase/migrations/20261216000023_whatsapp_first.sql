-- WhatsApp sat behind email: its first message was step 2, a day after the store's first email. While the
-- new mailbox warms up at 5 emails a day, that held WhatsApp to about 5 a day as well, with 78 stores ready.
-- Now WhatsApp goes first (day 0) for every store with a number, and the first email follows on its own
-- warm-up pace. Stores with no number start at the email; stores with no email get only the WhatsApp steps.

do $$
declare v_campaign uuid;
begin
  select id into v_campaign from public.campaigns where name = 'SUTRA - Email + WhatsApp';
  if v_campaign is null then return; end if;

  -- Swap steps 1 and 2 (through spare numbers, so the unique step numbers never collide).
  update public.sequence_steps set step_no = step_no + 100 where campaign_id = v_campaign and step_no in (1, 2);
  update public.sequence_steps set step_no = 1, day_offset = 0 where campaign_id = v_campaign and step_no = 102 and channel = 'whatsapp';
  update public.sequence_steps set step_no = 2, day_offset = 0 where campaign_id = v_campaign and step_no = 101 and channel = 'email';

  -- Relabel the messages already written for those steps, so history and the duplicate guard agree with
  -- the new order. Only step_no changes: the triggers on messages react to status, not to this.
  update public.messages set step_no = step_no + 100
  where campaign_id = v_campaign and direction = 'out' and step_no in (1, 2);
  update public.messages set step_no = case step_no when 101 then 2 when 102 then 1 end
  where campaign_id = v_campaign and direction = 'out' and step_no in (101, 102);

  -- Every store still on its first two steps goes back to step 1 now. A store whose first email already
  -- went gets its WhatsApp intro next, and the scheduler skips the email step it has already had.
  update public.enrollments
  set next_step_no = 1, current_step = 0, next_due_at = now()
  where campaign_id = v_campaign and status = 'active' and next_step_no in (1, 2);
end $$;
