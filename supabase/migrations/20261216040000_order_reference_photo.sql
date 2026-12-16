alter table public.orders add column reference_photo_key text unique;

alter function public.apply_order_command(uuid,uuid,uuid,integer,jsonb) rename to apply_order_command_with_roles;
alter function public.apply_order_command_with_roles(uuid,uuid,uuid,integer,jsonb) set schema flora_internal;
revoke all on function flora_internal.apply_order_command_with_roles(uuid,uuid,uuid,integer,jsonb) from public, anon, authenticated, service_role;

create function public.apply_order_command(p_workspace uuid, p_command_id uuid, p_order uuid, p_version integer, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reference_key text := p_body ->> 'reference_key';
  command_kind text := p_body ->> 'kind';
  actor uuid := auth.uid();
  saved jsonb;
  saved_order uuid;
  saved_version integer;
begin
  if not (p_body ? 'reference_key') or p_body is null then
    return flora_internal.apply_order_command_with_roles(p_workspace, p_command_id, p_order, p_version, p_body);
  end if;

  if not exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace
    and m.user_id = actor and m.role in ('owner','manager')) then
    raise exception using errcode = '42501', message = 'Референс прикрепляет менеджер';
  end if;
  if command_kind is null or command_kind not in ('create','edit') or reference_key is null or p_command_id is null
    or reference_key <> p_workspace::text || '/reference/' || actor::text || '/' || p_command_id::text then
    raise exception using errcode = '22023', message = 'Некорректный путь фото-референса';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text || p_command_id::text, 0));
  if exists (select 1 from public.order_commands c where c.workspace_id = p_workspace and c.command_id = p_command_id) then
    return flora_internal.apply_order_command_with_roles(p_workspace, p_command_id, p_order, p_version, p_body);
  end if;

  if command_kind = 'edit' then
    perform 1 from public.orders o where o.id = p_order and o.workspace_id = p_workspace
      and o.status in ('new','assembling') for update;
    if not found then
      raise exception using errcode = '22023', message = 'Референс можно изменить во время подготовки заказа';
    end if;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'bouquets' and name = reference_key
    and metadata ->> 'mimetype' in ('image/jpeg','image/png','image/webp')
    and (metadata ->> 'size')::bigint between 1 and 5242880) then
    raise exception using errcode = 'FL404', message = 'Фото-референс ещё не загружен';
  end if;

  saved := flora_internal.apply_order_command_with_roles(p_workspace, p_command_id, p_order, p_version, p_body);
  saved_order := (saved ->> 'order_id')::uuid;
  update public.orders o set reference_photo_key = reference_key,
    version = o.version + case when o.version = p_version then 1 else 0 end,
    updated_at = clock_timestamp()
  where o.id = saved_order and o.workspace_id = p_workspace
  returning o.version into saved_version;
  update public.order_commands set result_version = saved_version
  where workspace_id = p_workspace and command_id = p_command_id;
  insert into public.order_events (workspace_id,order_id,actor_id,command_id,type,occurred_at)
  values (p_workspace,saved_order,actor,p_command_id,'reference.attached',clock_timestamp());
  return jsonb_build_object('order_id',saved_order,'version',saved_version);
end;
$$;

create function flora_internal.can_upload_reference(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_name ~ '^[0-9a-f-]{36}/reference/[0-9a-f-]{36}/[0-9a-f-]{36}$'
    and split_part(p_name, '/', 3) = (select auth.uid())::text
    and exists (select 1 from public.workspace_members m where m.workspace_id::text = split_part(p_name, '/', 1)
      and m.user_id = (select auth.uid()) and m.role in ('owner','manager'))
$$;

create function flora_internal.can_read_reference(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.orders o join public.workspace_members m on m.workspace_id = o.workspace_id
    where o.reference_photo_key = p_name and m.user_id = (select auth.uid())
      and (m.role in ('owner','manager') or o.status in ('new','assembling','ready')))
$$;

alter policy bouquet_upload on storage.objects with check (
  bucket_id = 'bouquets' and (flora_internal.can_upload_photo(name) or flora_internal.can_upload_reference(name))
);
alter policy bouquet_download on storage.objects using (
  bucket_id = 'bouquets' and (flora_internal.can_read_photo(name) or flora_internal.can_read_reference(name))
);

drop function public.florist_orders_for_day(uuid,date);
create function public.florist_orders_for_day(p_workspace uuid, p_day date)
returns table (
  id uuid, number integer, bouquet_description text, scheduled_start_at timestamptz, scheduled_end_at timestamptz,
  fulfillment_type text, card_text text, status text, assembled boolean, photo_key text, version integer, reference_photo_key text
)
language sql stable security definer set search_path = '' as $$
  select o.id, o.number, o.bouquet_description, o.scheduled_start_at, o.scheduled_end_at, o.fulfillment_type,
    o.card_text, o.status, o.checklist ? 'assembled', case when o.status in ('new','assembling','ready') then o.photo_key end,
    o.version, case when o.status in ('new','assembling','ready') then o.reference_photo_key end
  from public.orders o join public.workspaces w on w.id = o.workspace_id
  where o.workspace_id = p_workspace
    and o.scheduled_start_at >= p_day::timestamp at time zone w.timezone
    and o.scheduled_start_at < (p_day + 1)::timestamp at time zone w.timezone
    and exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace and m.role = 'florist'
      and m.user_id = (select auth.uid()))
  order by o.scheduled_start_at, o.id
$$;

revoke all on function public.apply_order_command(uuid,uuid,uuid,integer,jsonb), public.florist_orders_for_day(uuid,date),
  flora_internal.can_upload_reference(text), flora_internal.can_read_reference(text) from public, anon, authenticated, service_role;
grant execute on function public.apply_order_command(uuid,uuid,uuid,integer,jsonb), public.florist_orders_for_day(uuid,date),
  flora_internal.can_upload_reference(text), flora_internal.can_read_reference(text) to authenticated;
