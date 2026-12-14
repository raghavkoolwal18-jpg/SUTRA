-- find_store_matches and find_lead_matches were revoked from public (so the app's own users can't call
-- them directly) but never granted back to the server role, so saving stores and importing leads failed
-- with "permission denied for function find_store_matches". The Edge Functions run as service_role.
grant execute on function public.find_store_matches(jsonb) to service_role;
grant execute on function public.find_lead_matches(jsonb) to service_role;
