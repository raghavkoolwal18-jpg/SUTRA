-- The owner, 25 Dec 2026: stores are never told how the wholesale price relates to retail. Takes that sentence
-- out of the running campaign's first email and every waiting message that has it. Nothing else changes.
do $$
declare
  c_old constant text := '27 new gemstone rings. Your wholesale price is 40% below retail on every piece.';
  c_new constant text := '27 new gemstone rings, each with its wholesale price in our line sheet.';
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
      values ('email_wording_changed', 'owner', jsonb_build_object('discount_line_steps', v_steps, 'discount_line_emails', v_emails));
  end if;
end $$;
