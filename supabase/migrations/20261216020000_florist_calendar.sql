create or replace function public.apply_order_command(p_workspace uuid, p_command_id uuid, p_order uuid, p_version integer, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  access_role text;
  command_kind text := p_body ->> 'kind';
  order_status text;
begin
  select m.role into access_role from public.workspace_members m
  where m.workspace_id = p_workspace and m.user_id = auth.uid();
  if access_role is null then
    raise exception using errcode = '42501', message = 'Нет доступа к этому действию';
  end if;
  if access_role = 'florist' then
    if command_kind = 'status' and p_body ->> 'status' = 'assembling' then
      perform pg_advisory_xact_lock(hashtextextended(p_workspace::text || p_command_id::text, 0));
      if not exists (
        select 1 from public.order_commands c where c.workspace_id = p_workspace
          and c.command_id = p_command_id and c.actor_id = auth.uid()
      ) then
        select o.status into order_status from public.orders o
        where o.workspace_id = p_workspace and o.id = p_order for update;
        if order_status is null or order_status not in ('new','assembling') then
          raise exception using errcode = '42501', message = 'В работу можно взять только новый заказ';
        end if;
      end if;
    elsif command_kind is distinct from 'photo' and
      ((command_kind, p_body ->> 'task', p_body -> 'done') is distinct from ('task'::text, 'assembled'::text, 'true'::jsonb)) then
      raise exception using errcode = '42501', message = 'Флористу доступны только действия подготовки букета';
    end if;
  end if;
  return flora_internal.apply_order_command(p_workspace, p_command_id, p_order, p_version, p_body);
end;
$$;

create function flora_internal.apply_order_preparation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.photo_key is not null and new.photo_key is distinct from old.photo_key and not (new.checklist ? 'assembled') then
    new.checklist := new.checklist || jsonb_build_object('assembled', new.updated_at);
  end if;
  if new.status = 'new' and new.checklist ? 'assembled'
    and (not (old.checklist ? 'assembled') or new.photo_key is distinct from old.photo_key) then
    new.status := 'assembling';
  end if;
  return new;
end;
$$;

revoke all on function flora_internal.apply_order_preparation() from public, anon, authenticated, service_role;

create trigger orders_update_preparation before update of photo_key, checklist on public.orders
for each row when (new.photo_key is distinct from old.photo_key or new.checklist is distinct from old.checklist)
execute function flora_internal.apply_order_preparation();

create function public.florist_orders_for_day(p_workspace uuid, p_day date)
returns table (
  id uuid, number integer, bouquet_description text, scheduled_start_at timestamptz, scheduled_end_at timestamptz,
  fulfillment_type text, card_text text, status text, assembled boolean, photo_key text, version integer
)
language sql stable security definer set search_path = '' as $$
  select o.id, o.number, o.bouquet_description, o.scheduled_start_at, o.scheduled_end_at, o.fulfillment_type,
    o.card_text, o.status, o.checklist ? 'assembled', case when o.status in ('new','assembling','ready') then o.photo_key end, o.version
  from public.orders o join public.workspaces w on w.id = o.workspace_id
  where o.workspace_id = p_workspace
    and o.scheduled_start_at >= p_day::timestamp at time zone w.timezone
    and o.scheduled_start_at < (p_day + 1)::timestamp at time zone w.timezone
    and exists (select 1 from public.workspace_members m where m.workspace_id = p_workspace and m.role = 'florist'
      and m.user_id = (select auth.uid()))
  order by o.scheduled_start_at, o.id
$$;

revoke all on function public.florist_orders_for_day(uuid,date) from public, anon, authenticated, service_role;
grant execute on function public.florist_orders_for_day(uuid,date) to authenticated;
