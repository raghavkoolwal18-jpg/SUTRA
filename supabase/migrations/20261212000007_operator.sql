-- Backup when Claude Duet stops: who handles replies (Duet, the backup AI, or the owner),
-- the quick-reply templates, and a per-thread mark so the backup AI tries each reply once.

alter table public.threads add column if not exists backup_attempt_at timestamptz;

insert into public.settings (key, value) values
  ('operator', '{"mode": "auto", "offline_after_minutes": 120, "reply_wait_minutes": 60}'),
  ('operator_state', '{"failover": false, "since": null, "reason": "", "backup_error": null, "backup_error_at": null, "last_active": null}'),
  ('reply_templates', '[
    {"id": "catalogue", "label": "Send catalogue", "body": "Thank you, {first_name}! I''m sharing our wholesale catalogue and price list with you now. Would a short WhatsApp video call this week work, so I can show you the pieces live?"},
    {"id": "question", "label": "Answer a question", "body": "Hi {first_name}, thanks for asking. Our trial orders start small, we ship across India and abroad, and every piece is 925 silver, handmade by our karigars in Jaipur. I''ll send you the exact details for {store} today."},
    {"id": "not_now", "label": "Not now", "body": "Completely understood, {first_name}. I''ll check back in a couple of months. If you''d like our catalogue for later, just reply ''yes''."},
    {"id": "wrong_person", "label": "Wrong person", "body": "Thank you for letting me know! Could you share the name or email of the person who handles buying for {store}? I''d be grateful."},
    {"id": "thanks", "label": "Thank you", "body": "Thank you, {first_name}! Have a wonderful day."}
  ]')
on conflict (key) do nothing;
