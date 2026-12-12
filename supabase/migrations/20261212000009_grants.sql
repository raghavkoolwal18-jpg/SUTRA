-- Newer Supabase projects no longer give the API roles access to new tables by default, and this app
-- relied on that. Grant it explicitly: row-level security still limits every table to the owner.
-- The signed-in owner (authenticated) and the server (service_role) get the tables; anon gets none;
-- stored secrets and mailbox credentials stay server-only. Function rights are set where each
-- function is created.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke all on all tables in schema public from anon;
revoke all on public.app_secrets from anon, authenticated;
revoke all on public.sender_credentials from anon, authenticated;

-- Tables and sequences added by later changes get the same access.
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
