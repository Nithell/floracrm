with scope as (
  select c.oid, c.relname, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('workspaces','workspace_members','orders','order_events','order_commands','order_photos')
)
select jsonb_pretty(jsonb_build_object(
  'version', current_setting('server_version'),
  'tables', (select jsonb_agg(jsonb_build_object('name',s.relname,'rls',s.relrowsecurity,
    'columns',(select jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull) order by a.attnum) from pg_attribute a where a.attrelid=s.oid and a.attnum>0 and not a.attisdropped),
    'constraints',(select jsonb_agg(jsonb_build_object('name',c.conname,'definition',pg_get_constraintdef(c.oid)) order by c.conname) from pg_constraint c where c.conrelid=s.oid),
    'indexes',(select jsonb_agg(pg_get_indexdef(i.indexrelid) order by i.indexrelid) from pg_index i where i.indrelid=s.oid),
    'authenticated_select',has_table_privilege('authenticated',s.oid,'select'),
    'authenticated_insert',has_table_privilege('authenticated',s.oid,'insert'),
    'authenticated_update',has_table_privilege('authenticated',s.oid,'update'),
    'authenticated_delete',has_table_privilege('authenticated',s.oid,'delete')
  ) order by s.relname) from scope s),
  'policies', (select jsonb_agg(to_jsonb(p) order by p.tablename,p.policyname) from pg_policies p where (schemaname='public' and tablename in (select relname from scope)) or (schemaname='storage' and tablename='objects')),
  'bucket', (select to_jsonb(b) from (select id, public, file_size_limit, allowed_mime_types from storage.buckets where id='bouquets') b),
  'rpc', (select jsonb_build_object('security_definer',prosecdef,'settings',proconfig,
    'anon_execute',has_function_privilege('anon',p.oid,'execute'),
    'authenticated_execute',has_function_privilege('authenticated',p.oid,'execute'))
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='apply_order_command')
));
