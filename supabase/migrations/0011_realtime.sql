-- Live updates: let the browser subscribe to changes on the tables the screens read.
-- Row level security still applies to realtime, so people only receive rows they could already read.
do $$
declare t text;
begin
  foreach t in array array['crm_activities', 'crm_contacts', 'crm_deals', 'crm_tasks'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
