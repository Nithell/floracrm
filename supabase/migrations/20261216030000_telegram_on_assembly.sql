drop trigger telegram_after_ready on public.order_events;

create or replace function public.queue_telegram_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.telegram_notifications (event_id, workspace_id, order_id, order_number)
  select new.id, o.workspace_id, o.id, o.number
  from public.orders o join public.workspaces w on w.id = o.workspace_id
  where o.id = new.order_id and o.workspace_id = new.workspace_id and w.kind = 'demo' and w.telegram_enabled
    and o.status in ('assembling','ready') and o.fulfillment_type = 'delivery'
    and o.checklist ? 'assembled' and not (o.checklist ? 'courier')
  for share of w
  on conflict (event_id) do nothing;
  return new;
end;
$$;

create trigger telegram_after_assembly after insert on public.order_events for each row
when (new.type = 'checklist.updated' and (new.payload -> 'changed') ? 'assembled')
execute function public.queue_telegram_notification();

create index order_assembly_events on public.order_events (order_id, id desc)
where type = 'checklist.updated' and (payload -> 'changed') ? 'assembled';

create or replace function public.claim_telegram_notification()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.telegram_notifications%rowtype;
  order_data jsonb;
begin
  update public.telegram_notifications set status = 'unknown', result = 'interrupted', finished_at = now()
  where status = 'sending' and attempted_at < now() - interval '2 minutes';

  loop
    select n.* into job from public.telegram_notifications n
    join public.orders o on o.id = n.order_id and o.workspace_id = n.workspace_id
    where n.status = 'pending' order by o.scheduled_start_at, n.event_id limit 1 for update of n skip locked;
    if not found then return null; end if;

    select jsonb_build_object('event_id', job.event_id::text, 'order_id', o.id, 'order_number', job.order_number,
      'description', o.bouquet_description, 'start_at', o.scheduled_start_at, 'end_at', o.scheduled_end_at, 'timezone', w.timezone)
    into order_data from public.orders o join public.workspaces w on w.id = o.workspace_id
    where o.id = job.order_id and o.workspace_id = job.workspace_id and w.kind = 'demo' and w.telegram_enabled
      and o.status in ('assembling','ready') and o.fulfillment_type = 'delivery'
      and o.checklist ? 'assembled' and not (o.checklist ? 'courier')
      and not exists (select 1 from public.order_events e
        where e.order_id = o.id and e.type = 'checklist.updated' and (e.payload -> 'changed') ? 'assembled' and e.id > job.event_id);

    if order_data is not null then
      update public.telegram_notifications set status = 'sending', attempted_at = now() where event_id = job.event_id;
      return order_data;
    end if;
    update public.telegram_notifications set status = 'skipped', result = 'no_longer_needed', finished_at = now()
    where event_id = job.event_id;
  end loop;
end;
$$;
