-- Messages are rendered when they are queued, so the ones already waiting still say "Hi there!",
-- which reads like bulk mail. Repair the queued, unsent ones; nothing already sent is touched.
update public.messages
set body = regexp_replace(body, '^(Hi|Hello|Namaste) there([!,.])', '\1\2')
where direction = 'out' and status = 'queued' and body ~ '^(Hi|Hello|Namaste) there[!,.]';

update public.messages
set body = replace(body, 'Thank you, there!', 'Thank you!')
where direction = 'out' and status = 'queued' and body like '%Thank you, there!%';
