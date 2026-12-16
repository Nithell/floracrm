create function flora_internal.record_checklist_event_results()
returns trigger language plpgsql security definer set search_path = '' as $$
declare results jsonb;
begin
  select coalesce(jsonb_object_agg(task.code,
    jsonb_build_object('done', o.checklist ? task.code, 'checked_at', o.checklist -> task.code)), '{}'::jsonb)
  into results
  from public.orders o
  cross join lateral jsonb_array_elements_text(new.payload -> 'changed') as task(code)
  where o.id = new.order_id and o.workspace_id = new.workspace_id;

  new.payload := new.payload || jsonb_build_object('results', results);
  return new;
end;
$$;

revoke all on function flora_internal.record_checklist_event_results() from public, anon, authenticated, service_role;

create trigger checklist_event_result before insert on public.order_events for each row
when (new.type = 'checklist.updated' and jsonb_typeof(new.payload -> 'changed') = 'array')
execute function flora_internal.record_checklist_event_results();
