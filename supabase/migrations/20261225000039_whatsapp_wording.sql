-- New WhatsApp wording, asked for by the owner on 25 Dec 2026: no trial order, no count of new rings, more selling.
-- Changes the campaign steps and every waiting message with the old sentences. Greeting, personal line, store
-- name, order and dates stay as they are.
do $$
declare
  c_old1 constant text := 'Our karigars hand-make 925 silver: Kundan, Polki, Jadau and Meenakari. Most stores start with a small mixed trial rather than a big first order. Would the wholesale line sheet be useful for ';
  c_new1 constant text := 'We make handcrafted 925 silver jewellery in Kundan, Polki, Jadau and Meenakari: the royal Jaipur look, in real silver. 122 designs, from everyday rings to statement bridal chokers, at wholesale prices. Shall I send the line sheet for ';
  c_old2 constant text := 'One thing stores tell us: silver moves when gold feels too steep for a gift. A trial is 20 to 30 mixed pieces, so it is a small test rather than a commitment. Shall I send the line sheet?';
  c_new2 constant text := 'If your customers love the look of Kundan and Polki but not the price of gold, these pieces are made for them. Every design in our line sheet has its wholesale price, so you can pick your favourites in minutes. Shall I send it to you?';
  v_steps int;
  v_waiting int;
begin
  update public.sequence_steps set body_template = replace(replace(body_template, c_old1, c_new1), c_old2, c_new2)
    where channel = 'whatsapp' and (position(c_old1 in body_template) > 0 or position(c_old2 in body_template) > 0);
  get diagnostics v_steps = row_count;
  update public.messages set body = replace(replace(body, c_old1, c_new1), c_old2, c_new2)
    where channel = 'whatsapp' and direction = 'out' and status = 'queued'
      and (position(c_old1 in body) > 0 or position(c_old2 in body) > 0);
  get diagnostics v_waiting = row_count;
  -- The backup AI's saved brand notes, if they still have the original sentences.
  update public.settings
    set value = replace(replace(replace(value::text, 'small trial orders, a sample kit', 'custom pieces, a sample kit'), 'low minimum trial orders, ', ''), 'to show pieces, or a small trial order.', 'to show pieces, or a custom piece. Never offer a trial order.')::jsonb
    where key = 'ai' and value::text like '%trial order%';
  if v_steps + v_waiting > 0 then
    insert into public.events (type, actor, payload)
      values ('whatsapp_wording_changed', 'owner', jsonb_build_object('steps', v_steps, 'waiting', v_waiting));
  end if;
end $$;
