-- The owner, 25 Dec 2026: the first email no longer singles out the new rings. Campaign steps and waiting emails.
do $$
declare
  c_old constant text := '122 designs, including 27 new gemstone rings, each with its wholesale price in our line sheet.';
  c_new constant text := '122 designs, each with its wholesale price in our line sheet.';
  v_steps int;
  v_emails int;
begin
  update public.sequence_steps set body_template = replace(body_template, c_old, c_new)
    where position(c_old in body_template) > 0;
  get diagnostics v_steps = row_count;
  update public.messages set body = replace(body, c_old, c_new)
    where direction = 'out' and status = 'queued' and position(c_old in body) > 0;
  get diagnostics v_emails = row_count;
  if v_steps + v_emails > 0 then
    insert into public.events (type, actor, payload)
      values ('email_wording_changed', 'owner', jsonb_build_object('ring_count_steps', v_steps, 'ring_count_emails', v_emails));
  end if;
end $$;
