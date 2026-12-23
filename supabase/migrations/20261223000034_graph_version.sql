-- Meta switches off Graph API v21.0 in January 2027. Move the saved setting on, keeping any other version chosen by hand.
update public.settings set value = jsonb_set(value, '{graph_version}', '"v25.0"')
where key in ('whatsapp', 'instagram') and value ->> 'graph_version' = 'v21.0';
