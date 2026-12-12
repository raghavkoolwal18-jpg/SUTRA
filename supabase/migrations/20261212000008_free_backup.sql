-- The backup AI runs on free keys (Google Gemini, then Groq) instead of a paid API key.
-- Drop the old paid key and model setting; the free keys are added from Settings → Backup.
delete from public.app_secrets where name = 'anthropic_api_key';

update public.settings
set value = (value - 'model') || '{"gemini_model": "", "groq_model": ""}'::jsonb, updated_at = now()
where key = 'ai';

update public.settings
set value = value - 'backup_error' - 'backup_error_at', updated_at = now()
where key = 'operator_state';

insert into public.settings (key, value) values
  ('ai_state', '{"rest": {}, "models": {}, "down_notified": false}')
on conflict (key) do nothing;
