alter table public.workspaces add column telegram_enabled boolean not null default false,
  add constraint telegram_demo_only check (not telegram_enabled or kind = 'demo');

create table public.telegram_notifications (
  event_id bigint primary key references public.order_events(id),
  workspace_id uuid not null,
  order_id uuid not null,
  order_number integer not null,
  status text not null default 'pending'
    check (status in ('pending','sending','sent','failed','unknown','skipped')),
  attempted_at timestamptz,
  finished_at timestamptz,
  result text,
  telegram_message_id bigint,
  check ((status = 'sent') = (telegram_message_id is not null)),
  foreign key (workspace_id, order_id) references public.orders(workspace_id, id)
);

create index telegram_notifications_by_order on public.telegram_notifications (workspace_id, order_id, event_id desc);
create index telegram_pending on public.telegram_notifications (event_id) where status = 'pending';
create index telegram_sending on public.telegram_notifications (attempted_at) where status = 'sending';
create index order_status_events on public.order_events (order_id, id desc) where type = 'order.status_changed';

alter table public.telegram_notifications enable row level security;
revoke all on public.telegram_notifications from public, anon, authenticated, service_role;
grant select on public.telegram_notifications to authenticated;
create policy telegram_members_read on public.telegram_notifications for select to authenticated using (
  exists (select 1 from public.workspace_members m where m.workspace_id = telegram_notifications.workspace_id and m.user_id = (select auth.uid()))
);

create function public.set_telegram_enabled(p_workspace uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.workspaces w set telegram_enabled = p_enabled
  where w.id = p_workspace and w.kind = 'demo' and exists (
    select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = auth.uid() and m.role = 'owner'
  );
  if not found then
    raise exception using errcode = '42501', message = 'Интеграцию может изменить только владелец учебного пространства';
  end if;
  if not p_enabled then
    update public.telegram_notifications set status = 'skipped', result = 'disabled', finished_at = now()
    where workspace_id = p_workspace and status = 'pending';
  end if;
  return p_enabled;
end;
$$;

create function public.queue_telegram_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.telegram_notifications (event_id, workspace_id, order_id, order_number)
  select new.id, o.workspace_id, o.id, o.number
  from public.orders o join public.workspaces w on w.id = o.workspace_id
  where o.id = new.order_id and o.workspace_id = new.workspace_id and w.kind = 'demo' and w.telegram_enabled
    and o.status = 'ready' and o.fulfillment_type = 'delivery' and not (o.checklist ? 'courier')
  for share of w
  on conflict (event_id) do nothing;
  return new;
end;
$$;

create trigger telegram_after_ready after insert on public.order_events for each row
when (new.type = 'order.status_changed' and new.payload ->> 'to' = 'ready')
execute function public.queue_telegram_notification();

create function public.claim_telegram_notification()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.telegram_notifications%rowtype;
  order_data jsonb;
begin
  update public.telegram_notifications set status = 'unknown', result = 'interrupted', finished_at = now()
  where status = 'sending' and attempted_at < now() - interval '2 minutes';

  loop
    select * into job from public.telegram_notifications n
    where n.status = 'pending' order by n.event_id limit 1 for update skip locked;
    if not found then return null; end if;

    select jsonb_build_object('event_id', job.event_id::text, 'order_id', o.id, 'order_number', job.order_number,
      'description', o.bouquet_description, 'start_at', o.scheduled_start_at, 'end_at', o.scheduled_end_at, 'timezone', w.timezone)
    into order_data from public.orders o join public.workspaces w on w.id = o.workspace_id
    where o.id = job.order_id and o.workspace_id = job.workspace_id and w.kind = 'demo' and w.telegram_enabled
      and o.status = 'ready' and o.fulfillment_type = 'delivery' and not (o.checklist ? 'courier')
      and not exists (select 1 from public.order_events e
        where e.order_id = o.id and e.type = 'order.status_changed' and e.id > job.event_id);

    if order_data is not null then
      update public.telegram_notifications set status = 'sending', attempted_at = now() where event_id = job.event_id;
      return order_data;
    end if;
    update public.telegram_notifications set status = 'skipped', result = 'no_longer_needed', finished_at = now()
    where event_id = job.event_id;
  end loop;
end;
$$;

create function public.finish_telegram_notification(p_event bigint, p_status text, p_result text, p_message_id bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('sent','failed','unknown') then
    raise exception using errcode = '22023', message = 'Недопустимый результат отправки';
  end if;
  update public.telegram_notifications
  set status = p_status, result = p_result, telegram_message_id = p_message_id, finished_at = now()
  where event_id = p_event and status = 'sending';
  return found;
end;
$$;

revoke all on function public.queue_telegram_notification(), public.set_telegram_enabled(uuid, boolean),
  public.claim_telegram_notification(), public.finish_telegram_notification(bigint, text, text, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.set_telegram_enabled(uuid, boolean) to authenticated;
grant execute on function public.claim_telegram_notification(),
  public.finish_telegram_notification(bigint, text, text, bigint) to service_role;
