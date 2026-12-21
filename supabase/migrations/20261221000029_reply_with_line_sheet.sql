-- Every reply from a store gets an answer drafted at once (the standard line-sheet message), with the
-- line-sheet PDF going along: attached to the email, or attached by hand in WhatsApp with the message as
-- its caption. The owner is told on his phone and nothing goes until he says send.

alter table public.drafts
  add column if not exists attach_line_sheet boolean not null default false;

-- 'auto' = the app's standard answer, written the moment a reply comes in (Duet or the backup AI may
-- rewrite it; the owner approves whichever is there).
alter table public.drafts drop constraint if exists drafts_created_by_check;
alter table public.drafts add constraint drafts_created_by_check check (created_by in ('agent', 'owner', 'ai', 'auto'));

-- An outbound message that carries (or, on WhatsApp by hand, must carry) the line-sheet PDF.
alter table public.messages
  add column if not exists attach_line_sheet boolean not null default false;
