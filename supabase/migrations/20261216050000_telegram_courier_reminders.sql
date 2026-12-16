create unique index order_courier_reminder_slot on public.order_events (order_id, (payload ->> 'start_epoch'))
where type = 'delivery.courier_reminder_due';

create or replace function public.claim_telegram_notification()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.telegram_notifications%rowtype;
  order_data jsonb;
begin
  update public.telegram_notifications set status = 'unknown', result = 'interrupted', finished_at = now()
  where status = 'sending' and attempted_at < now() - interval '2 minutes';

  with due_events as (
    insert into public.order_events (workspace_id,order_id,command_id,type,occurred_at,payload)
    select o.workspace_id,o.id,gen_random_uuid(),'delivery.courier_reminder_due',now(),
      jsonb_build_object('start_epoch',extract(epoch from o.scheduled_start_at))
    from public.orders o join public.workspaces w on w.id = o.workspace_id
    where w.kind = 'demo' and w.telegram_enabled
      and o.fulfillment_type = 'delivery' and o.status in ('new','assembling','ready')
      and not (o.checklist ? 'courier')
      and o.scheduled_start_at > now() and o.scheduled_start_at <= now() + interval '20 minutes'
      and not exists (
        select 1 from public.order_events e where e.order_id = o.id and e.type = 'delivery.courier_reminder_due'
          and e.payload ->> 'start_epoch' = extract(epoch from o.scheduled_start_at)::text
      )
    for share of w
    on conflict do nothing
    returning id,workspace_id,order_id
  )
  insert into public.telegram_notifications (event_id,workspace_id,order_id,order_number)
  select e.id,e.workspace_id,e.order_id,o.number from due_events e join public.orders o
    on o.id = e.order_id and o.workspace_id = e.workspace_id;

  loop
    select n.* into job from public.telegram_notifications n
    join public.orders o on o.id = n.order_id and o.workspace_id = n.workspace_id
    where n.status = 'pending' order by o.scheduled_start_at, n.event_id limit 1 for update of n skip locked;
    if not found then return null; end if;

    select jsonb_build_object('event_id', job.event_id::text, 'order_id', o.id, 'order_number', job.order_number,
      'description', o.bouquet_description, 'start_at', o.scheduled_start_at, 'end_at', o.scheduled_end_at,
      'timezone', w.timezone, 'kind', case when event.type = 'delivery.courier_reminder_due' then 'courier' else 'assembled' end)
    into order_data from public.orders o join public.workspaces w on w.id = o.workspace_id
    join public.order_events event on event.id = job.event_id
    where o.id = job.order_id and o.workspace_id = job.workspace_id and w.kind = 'demo' and w.telegram_enabled
      and o.fulfillment_type = 'delivery' and not (o.checklist ? 'courier')
      and (
        (event.type = 'delivery.courier_reminder_due' and o.status in ('new','assembling','ready')
          and o.scheduled_start_at > now() and event.payload ->> 'start_epoch' = extract(epoch from o.scheduled_start_at)::text)
        or
        (event.type <> 'delivery.courier_reminder_due' and o.status in ('assembling','ready') and o.checklist ? 'assembled'
          and not exists (select 1 from public.order_events e
            where e.order_id = o.id and e.type = 'checklist.updated' and (e.payload -> 'changed') ? 'assembled' and e.id > job.event_id))
      );

    if order_data is not null then
      update public.telegram_notifications set status = 'sending', attempted_at = now() where event_id = job.event_id;
      return order_data;
    end if;
    update public.telegram_notifications set status = 'skipped', result = 'no_longer_needed', finished_at = now()
    where event_id = job.event_id;
  end loop;
end;
$$;
