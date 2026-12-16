alter table public.workspace_members drop constraint workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check
  check (role in ('owner', 'manager', 'florist'));

alter policy orders_members_read on public.orders using (
  exists (select 1 from public.workspace_members m where m.workspace_id = orders.workspace_id
    and m.user_id = (select auth.uid()) and m.role in ('owner', 'manager'))
);
alter policy events_members_read on public.order_events using (
  exists (select 1 from public.workspace_members m where m.workspace_id = order_events.workspace_id
    and m.user_id = (select auth.uid()) and m.role in ('owner', 'manager'))
);
alter policy telegram_members_read on public.telegram_notifications using (
  exists (select 1 from public.workspace_members m where m.workspace_id = telegram_notifications.workspace_id
    and m.user_id = (select auth.uid()) and m.role in ('owner', 'manager'))
);

create schema if not exists flora_internal;
revoke all on schema flora_internal from public, anon, authenticated;
grant usage on schema flora_internal to authenticated;

alter function public.apply_order_command(uuid,uuid,uuid,integer,jsonb) set schema flora_internal;
revoke all on function flora_internal.apply_order_command(uuid,uuid,uuid,integer,jsonb) from public, anon, authenticated, service_role;

create function public.apply_order_command(p_workspace uuid, p_command_id uuid, p_order uuid, p_version integer, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare access_role text;
begin
  select m.role into access_role from public.workspace_members m
  where m.workspace_id = p_workspace and m.user_id = auth.uid();
  if access_role is null or (access_role = 'florist' and (p_body ->> 'kind') is distinct from 'photo') then
    raise exception using errcode = '42501', message = 'Нет доступа к этому действию';
  end if;
  return flora_internal.apply_order_command(p_workspace, p_command_id, p_order, p_version, p_body);
end;
$$;

create function public.florist_photo_orders(p_workspace uuid)
returns table (id uuid, number integer, bouquet_description text, scheduled_start_at timestamptz, status text, photo_key text, version integer)
language sql stable security definer set search_path = '' as $$
  select o.id, o.number, o.bouquet_description, o.scheduled_start_at, o.status, o.photo_key, o.version
  from public.orders o
  where o.workspace_id = p_workspace and o.status in ('new','assembling','ready')
    and exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace and m.role = 'florist'
      and m.user_id = (select auth.uid()))
  order by o.scheduled_start_at, o.id
$$;

create function flora_internal.can_upload_photo(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
    and split_part(p_name, '/', 3) = (select auth.uid())::text
    and exists (select 1 from public.orders o join public.workspace_members m on m.workspace_id = o.workspace_id
      where o.workspace_id::text = split_part(p_name, '/', 1) and o.id::text = split_part(p_name, '/', 2)
        and o.status in ('new','assembling') and m.user_id = (select auth.uid()))
$$;

create function flora_internal.can_read_photo(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders o join public.workspace_members m on m.workspace_id = o.workspace_id
    where o.photo_key = p_name and m.user_id = (select auth.uid())
      and (m.role in ('owner','manager') or o.status in ('new','assembling','ready')))
$$;

alter policy bouquet_upload on storage.objects with check (
  bucket_id = 'bouquets' and flora_internal.can_upload_photo(name)
);
alter policy bouquet_download on storage.objects using (
  bucket_id = 'bouquets' and flora_internal.can_read_photo(name)
);

revoke all on function public.apply_order_command(uuid,uuid,uuid,integer,jsonb), public.florist_photo_orders(uuid),
  flora_internal.can_upload_photo(text), flora_internal.can_read_photo(text) from public, anon, authenticated, service_role;
grant execute on function public.apply_order_command(uuid,uuid,uuid,integer,jsonb), public.florist_photo_orders(uuid),
  flora_internal.can_upload_photo(text), flora_internal.can_read_photo(text) to authenticated;
