-- The owner approved this wording on 28 Dec 2026 with the new line sheet (130 designs: 116 silver, 14 in 22kt gold).
-- Campaign steps, waiting messages and waiting drafts. Greeting, personal line, store name, order and dates stay.
do $$
declare
  p text[][] := array[
    array['We make 925 silver jewellery by hand: Kundan, Polki, Jadau and Meenakari.',
          'We make jewellery by hand in 925 silver, with a small 22kt gold collection: Kundan, Polki, Jadau and Meenakari.'],
    array['We have 122 designs, each with its wholesale price in our line sheet.',
          'We have 130 designs, each with its wholesale price in our line sheet.'],
    array['We make handcrafted 925 silver jewellery in Kundan, Polki, Jadau and Meenakari: the royal Jaipur look, in real silver. 122 designs, from',
          'We make handcrafted jewellery in Kundan, Polki, Jadau and Meenakari: the royal Jaipur look, in 925 silver, with a small 22kt gold collection. 130 designs, from'],
    array['but not the price of gold, these pieces are made for them.',
          'but not the price of gold, our silver pieces are made for them.'],
    array['with our current silver designs and wholesale prices.',
          'with our current designs and wholesale prices.']];
  i int;
  n int;
  v_steps int := 0;
  v_waiting int := 0;
  v_drafts int := 0;
begin
  for i in 1 .. array_length(p, 1) loop
    update public.sequence_steps set body_template = replace(body_template, p[i][1], p[i][2])
      where position(p[i][1] in body_template) > 0;
    get diagnostics n = row_count; v_steps := v_steps + n;
    update public.messages set body = replace(body, p[i][1], p[i][2])
      where direction = 'out' and status = 'queued' and position(p[i][1] in body) > 0;
    get diagnostics n = row_count; v_waiting := v_waiting + n;
    update public.drafts set body = replace(body, p[i][1], p[i][2])
      where status = 'waiting' and position(p[i][1] in body) > 0;
    get diagnostics n = row_count; v_drafts := v_drafts + n;
  end loop;
  -- The backup AI's saved brand notes.
  update public.settings
    set value = replace(value::text, 'handcrafting 925 sterling silver jewellery: Kundan',
      'handcrafting jewellery in 925 sterling silver, with a small 22kt gold collection (14 of 130 designs): Kundan')::jsonb
    where key = 'ai' and value::text like '%handcrafting 925 sterling silver jewellery: Kundan%';
  if v_steps + v_waiting + v_drafts > 0 then
    insert into public.events (type, actor, payload)
      values ('line_sheet_wording_changed', 'owner', jsonb_build_object('steps', v_steps, 'waiting', v_waiting, 'drafts', v_drafts));
  end if;
end $$;
