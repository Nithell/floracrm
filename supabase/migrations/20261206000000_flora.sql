create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 100),
  kind text not null check (kind in ('demo', 'work')),
  timezone text not null default 'Europe/Moscow',
  pickup_address text not null,
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner', 'manager')),
  primary key (workspace_id, user_id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces,
  number integer generated always as identity (start with 101) unique,
  channel text not null check (channel in ('site','vk','max','other')),
  status text not null default 'new' check (status in ('new','assembling','ready','transit','completed','cancelled')),
  bouquet_description text not null check (length(btrim(bouquet_description)) between 1 and 500),
  fulfillment_type text not null check (fulfillment_type in ('delivery','pickup')),
  scheduled_start_at timestamptz not null check (isfinite(scheduled_start_at)),
  scheduled_end_at timestamptz,
  customer_name text not null check (length(btrim(customer_name)) between 1 and 100),
  customer_phone text not null check (customer_phone ~ '^\+[1-9][0-9]{9,14}$'),
  recipient_name text not null default '' check (length(recipient_name) <= 100),
  recipient_phone text not null default '' check (recipient_phone = '' or recipient_phone ~ '^\+[1-9][0-9]{9,14}$'),
  delivery_address text not null default '' check (length(delivery_address) <= 300),
  card_text text not null default '' check (length(card_text) <= 500),
  comments text not null default '' check (length(comments) <= 1000),
  photo_required boolean not null default false,
  total_minor bigint not null check (total_minor between 1 and 10000000000),
  prepayment_minor bigint not null default 0 check (prepayment_minor >= 0),
  additional_paid_minor bigint not null default 0 check (additional_paid_minor >= 0),
  checklist jsonb not null default '{}' check (jsonb_typeof(checklist) = 'object'),
  photo_key text,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  version integer not null default 1 check (version >= 1),
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (prepayment_minor <= total_minor and additional_paid_minor <= total_minor - prepayment_minor),
  check ((fulfillment_type = 'delivery' and scheduled_end_at is not null and isfinite(scheduled_end_at)
    and scheduled_end_at > scheduled_start_at and btrim(recipient_name) <> '' and recipient_phone <> '' and btrim(delivery_address) <> '')
    or (fulfillment_type = 'pickup' and scheduled_end_at is null and delivery_address = '' and status <> 'transit')),
  check ((status = 'cancelled') = (btrim(cancel_reason) <> ''))
);

create table public.order_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  order_id uuid not null,
  actor_id uuid references auth.users on delete set null,
  command_id uuid not null,
  type text not null,
  occurred_at timestamptz not null,
  payload jsonb not null default '{}',
  foreign key (workspace_id, order_id) references public.orders(workspace_id, id),
  unique (workspace_id, command_id, type)
);

create table public.order_commands (
  workspace_id uuid not null,
  command_id uuid not null,
  actor_id uuid references auth.users on delete set null,
  input_digest bytea not null,
  order_id uuid not null,
  result_version integer not null,
  created_at timestamptz not null,
  primary key (workspace_id, command_id),
  foreign key (workspace_id, order_id) references public.orders(workspace_id, id)
);

create table public.order_photos (
  object_key text primary key,
  workspace_id uuid not null,
  order_id uuid not null,
  uploaded_by uuid references auth.users on delete set null,
  activated_at timestamptz not null,
  retired_at timestamptz,
  foreign key (workspace_id, order_id) references public.orders(workspace_id, id)
);

create unique index order_active_photo on public.order_photos (workspace_id, order_id) where retired_at is null;
create index memberships_by_user on public.workspace_members (user_id);
create index orders_by_schedule on public.orders (workspace_id, scheduled_start_at);
create index orders_by_creation on public.orders (workspace_id, created_at);
create index events_by_workspace on public.order_events (workspace_id, id);
create index events_by_time on public.order_events (workspace_id, type, occurred_at);

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.orders enable row level security;
alter table public.order_events enable row level security;
alter table public.order_commands enable row level security;
alter table public.order_photos enable row level security;

revoke all on public.workspaces, public.workspace_members, public.orders, public.order_events, public.order_commands, public.order_photos from anon, authenticated;
grant select on public.workspaces, public.workspace_members, public.orders, public.order_events to authenticated;
grant select, insert, update, delete on public.workspaces, public.workspace_members, public.orders, public.order_events, public.order_commands, public.order_photos to service_role;
grant usage, select on sequence public.orders_number_seq, public.order_events_id_seq to service_role;

create policy membership_self on public.workspace_members for select to authenticated using (user_id = (select auth.uid()));
create policy workspace_members_read on public.workspaces for select to authenticated using (
  exists (select 1 from public.workspace_members m where m.workspace_id = workspaces.id and m.user_id = (select auth.uid()))
);
create policy orders_members_read on public.orders for select to authenticated using (
  exists (select 1 from public.workspace_members m where m.workspace_id = orders.workspace_id and m.user_id = (select auth.uid()))
);
create policy events_members_read on public.order_events for select to authenticated using (
  exists (select 1 from public.workspace_members m where m.workspace_id = order_events.workspace_id and m.user_id = (select auth.uid()))
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bouquets', 'bouquets', false, 5242880, array['image/jpeg','image/png','image/webp']);

create policy bouquet_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'bouquets' and split_part(name, '/', 3) = (select auth.uid())::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
  and exists (select 1 from public.orders o where o.workspace_id::text = split_part(name, '/', 1)
    and o.id::text = split_part(name, '/', 2) and o.status in ('new','assembling'))
);
create policy bouquet_download on storage.objects for select to authenticated using (
  bucket_id = 'bouquets' and exists (select 1 from public.orders o where o.photo_key = name)
);

create function public.apply_order_command(p_workspace uuid, p_command_id uuid, p_order uuid, p_version integer, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  kind text := p_body ->> 'kind';
  current_order public.orders%rowtype;
  saved public.orders%rowtype;
  previous public.order_commands%rowtype;
  digest bytea;
  stamp timestamptz;
  input jsonb;
  task text;
  desired text;
  completed boolean;
  target_key text;
  upload_found boolean;
  change_types text[] := '{}';
  event_type text;
  event_payload jsonb;
begin
  if actor is null or not exists (
    select 1 from public.workspace_members where workspace_id = p_workspace and user_id = actor
  ) then raise exception using errcode = '42501', message = 'Нет доступа к пространству'; end if;
  if p_command_id is null or kind is null or kind not in ('create','edit','payment','task','status','photo') then
    raise exception using errcode = '22023', message = 'Некорректное действие';
  end if;
  digest := sha256(convert_to(jsonb_build_array(p_order, p_version, p_body)::text, 'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text || p_command_id::text, 0));
  select * into previous from public.order_commands where workspace_id = p_workspace and command_id = p_command_id;
  if found then
    if previous.actor_id is distinct from actor or previous.input_digest <> digest then
      raise exception using errcode = '22023', message = 'Повторите сохранение исходного действия';
    end if;
    return jsonb_build_object('order_id', previous.order_id, 'version', previous.result_version);
  end if;

  if kind <> 'create' then
    select * into current_order from public.orders where id = p_order and workspace_id = p_workspace for update;
    if not found then raise exception using errcode = '42501', message = 'Заказ недоступен'; end if;
    if current_order.version is distinct from p_version then
      raise exception using errcode = 'FL409', message = 'Версия заказа изменилась';
    end if;
  elsif p_order is not null or p_version is not null then
    raise exception using errcode = '22023', message = 'Некорректный запрос создания';
  end if;
  stamp := clock_timestamp();
  saved := current_order;

  if kind in ('create','edit') then
    input := p_body -> 'input';
    if jsonb_typeof(input) is distinct from 'object' or not (input ?& array[
      'channel','bouquet_description','fulfillment_type','scheduled_start_at','scheduled_end_at','customer_name','customer_phone','recipient_name',
      'recipient_phone','delivery_address','card_text','comments','photo_required','total_minor','prepayment_minor','additional_paid_minor'
    ]) then raise exception using errcode = '22023', message = 'Заполните данные заказа'; end if;
    if current_order.status in ('completed','cancelled') then raise exception using errcode = '22023', message = 'Заказ уже закрыт'; end if;
    saved.channel := input ->> 'channel';
    saved.bouquet_description := btrim(input ->> 'bouquet_description');
    saved.fulfillment_type := input ->> 'fulfillment_type';
    saved.scheduled_start_at := (input ->> 'scheduled_start_at')::timestamptz;
    saved.scheduled_end_at := (input ->> 'scheduled_end_at')::timestamptz;
    saved.customer_name := btrim(input ->> 'customer_name');
    saved.customer_phone := btrim(input ->> 'customer_phone');
    saved.recipient_name := btrim(input ->> 'recipient_name');
    saved.recipient_phone := btrim(input ->> 'recipient_phone');
    saved.delivery_address := btrim(input ->> 'delivery_address');
    saved.card_text := btrim(input ->> 'card_text');
    saved.comments := btrim(input ->> 'comments');
    saved.photo_required := (input ->> 'photo_required')::boolean;
    saved.total_minor := (input ->> 'total_minor')::bigint;
    saved.prepayment_minor := (input ->> 'prepayment_minor')::bigint;
    saved.additional_paid_minor := (input ->> 'additional_paid_minor')::bigint;

    if kind = 'edit' then
      if current_order.status in ('ready','transit') and (
        (saved.fulfillment_type,saved.bouquet_description,saved.card_text,saved.photo_required) is distinct from
        (current_order.fulfillment_type,current_order.bouquet_description,current_order.card_text,current_order.photo_required)
      ) then raise exception using errcode = '22023', message = 'Сначала верните заказ в сборку'; end if;
      if (saved.scheduled_start_at,saved.scheduled_end_at,saved.delivery_address,saved.fulfillment_type) is distinct from
         (current_order.scheduled_start_at,current_order.scheduled_end_at,current_order.delivery_address,current_order.fulfillment_type) then
        if current_order.status = 'transit' then raise exception using errcode = '22023', message = 'Расписание зафиксировано после передачи'; end if;
        saved.checklist := saved.checklist - 'courier';
      end if;
      if saved.card_text is distinct from current_order.card_text then saved.checklist := saved.checklist - 'card'; end if;
      if saved.bouquet_description is distinct from current_order.bouquet_description then saved.checklist := saved.checklist - 'assembled'; end if;
      if not saved.photo_required then saved.checklist := saved.checklist - 'sent'; end if;
    end if;
  elsif kind = 'payment' then
    if saved.status = 'cancelled' then raise exception using errcode = '22023', message = 'Заказ отменён'; end if;
    saved.prepayment_minor := (p_body ->> 'prepayment')::bigint;
    saved.additional_paid_minor := (p_body ->> 'additional')::bigint;
    if saved.status = 'completed' and (saved.prepayment_minor is distinct from current_order.prepayment_minor
      or saved.additional_paid_minor < current_order.additional_paid_minor) then
      raise exception using errcode = '22023', message = 'После закрытия можно только увеличить доплату';
    end if;
  elsif kind = 'task' then
    task := p_body ->> 'task';
    completed := (p_body ->> 'done')::boolean;
    if completed is null or task is null or not (task = 'assembled' or (task = 'card' and saved.card_text <> '')
      or (task = 'sent' and saved.photo_required and (not completed or saved.photo_key is not null))
      or (task = 'courier' and saved.fulfillment_type = 'delivery')) then
      raise exception using errcode = '22023', message = 'Проверьте применимость задачи и загрузку фотографии';
    end if;
    if saved.status in ('completed','cancelled','transit') or (saved.status = 'ready' and task <> 'courier') then
      raise exception using errcode = '22023', message = 'Эту задачу сейчас нельзя изменить';
    end if;
    if completed then
      if not (saved.checklist ? task) then saved.checklist := saved.checklist || jsonb_build_object(task, stamp); end if;
    else saved.checklist := saved.checklist - task;
    end if;
  elsif kind = 'status' then
    desired := p_body ->> 'status';
    if desired is null then raise exception using errcode = '22023', message = 'Выберите статус'; end if;
    if desired <> saved.status then
      if saved.status in ('completed','cancelled') then raise exception using errcode = '22023', message = 'Заказ уже закрыт'; end if;
      if desired = 'cancelled' then
        saved.cancel_reason := btrim(p_body ->> 'reason');
        if saved.cancel_reason is null or length(saved.cancel_reason) not between 1 and 500 then
          raise exception using errcode = '22023', message = 'Укажите причину отмены до 500 символов';
        end if;
      elsif not ((saved.status = 'new' and desired = 'assembling') or
        (saved.status = 'assembling' and desired = 'ready') or (saved.status = 'ready' and desired = 'assembling') or
        (saved.status = 'ready' and saved.fulfillment_type = 'delivery' and desired = 'transit') or
        (saved.status = 'ready' and saved.fulfillment_type = 'pickup' and desired = 'completed') or
        (saved.status = 'transit' and desired = 'completed')) then
        raise exception using errcode = '22023', message = 'Этот переход статуса недоступен';
      end if;
      if desired = 'ready' and (not (saved.checklist ? 'assembled') or
        (saved.card_text <> '' and not (saved.checklist ? 'card')) or
        (saved.photo_required and (saved.photo_key is null or not (saved.checklist ? 'sent')))) then
        raise exception using errcode = '22023', message = 'Отметьте обязательные задачи подготовки';
      end if;
      if desired = 'transit' and not (saved.checklist ? 'courier') then
        raise exception using errcode = '22023', message = 'Сначала отметьте вызов курьера';
      end if;
      if desired = 'completed' and saved.total_minor > saved.prepayment_minor + saved.additional_paid_minor
        and (p_body -> 'confirmDebt') is distinct from 'true'::jsonb then
        raise exception using errcode = '22023', message = 'Подтвердите закрытие с остатком к оплате';
      end if;
      if desired = 'transit' or (desired = 'completed' and saved.fulfillment_type = 'pickup') then
        saved.checklist := saved.checklist || jsonb_build_object('handed', stamp);
      end if;
      saved.status := desired;
    end if;
  elsif kind = 'photo' then
    if saved.status not in ('new','assembling') then raise exception using errcode = '22023', message = 'Фото можно изменить во время подготовки заказа'; end if;
    target_key := p_workspace::text || '/' || p_order::text || '/' || actor::text || '/' || p_command_id::text;
    if (p_body ->> 'key') is distinct from target_key then raise exception using errcode = '22023', message = 'Некорректный путь фотографии'; end if;
    select exists (select 1 from storage.objects where bucket_id = 'bouquets' and name = target_key
      and metadata ->> 'mimetype' in ('image/jpeg','image/png','image/webp')
      and (metadata ->> 'size')::bigint between 1 and 5242880) into upload_found;
    if not upload_found then raise exception using errcode = 'FL404', message = 'Фотография ещё не загружена'; end if;
    update public.order_photos set retired_at = stamp where workspace_id = p_workspace and order_id = p_order and retired_at is null;
    insert into public.order_photos (object_key,workspace_id,order_id,uploaded_by,activated_at)
      values (target_key,p_workspace,p_order,actor,stamp);
    saved.photo_key := target_key;
    saved.checklist := saved.checklist - 'sent';
  end if;

  if kind = 'create' then
    insert into public.orders (workspace_id,channel,bouquet_description,fulfillment_type,scheduled_start_at,scheduled_end_at,
      customer_name,customer_phone,recipient_name,recipient_phone,delivery_address,card_text,comments,photo_required,total_minor,
      prepayment_minor,additional_paid_minor,created_by,created_at,updated_at)
    values (p_workspace,saved.channel,saved.bouquet_description,saved.fulfillment_type,saved.scheduled_start_at,saved.scheduled_end_at,
      saved.customer_name,saved.customer_phone,saved.recipient_name,saved.recipient_phone,saved.delivery_address,saved.card_text,saved.comments,
      saved.photo_required,saved.total_minor,saved.prepayment_minor,saved.additional_paid_minor,actor,stamp,stamp)
    returning * into saved;
    change_types := array['order.created'];
  elsif saved is distinct from current_order then
    update public.orders set channel = saved.channel, status = saved.status, bouquet_description = saved.bouquet_description,
      fulfillment_type = saved.fulfillment_type, scheduled_start_at = saved.scheduled_start_at, scheduled_end_at = saved.scheduled_end_at,
      customer_name = saved.customer_name, customer_phone = saved.customer_phone, recipient_name = saved.recipient_name,
      recipient_phone = saved.recipient_phone, delivery_address = saved.delivery_address, card_text = saved.card_text, comments = saved.comments,
      photo_required = saved.photo_required, total_minor = saved.total_minor, prepayment_minor = saved.prepayment_minor,
      additional_paid_minor = saved.additional_paid_minor, checklist = saved.checklist, photo_key = saved.photo_key,
      cancel_reason = saved.cancel_reason, version = current_order.version + 1, updated_at = stamp
    where id = p_order and workspace_id = p_workspace returning * into saved;
    if kind = 'edit' then change_types := array_append(change_types, 'order.updated'); end if;
    if kind = 'photo' then change_types := array_append(change_types, 'photo.attached'); end if;
    if (saved.prepayment_minor,saved.additional_paid_minor) is distinct from (current_order.prepayment_minor,current_order.additional_paid_minor) then
      change_types := array_append(change_types, 'payment.updated');
    end if;
    if saved.checklist is distinct from current_order.checklist then change_types := array_append(change_types, 'checklist.updated'); end if;
    if saved.status <> current_order.status then
      change_types := array_append(change_types, 'order.status_changed');
      if saved.status = 'completed' then change_types := array_append(change_types, 'order.completed'); end if;
      if saved.status = 'cancelled' then change_types := array_append(change_types, 'order.cancelled'); end if;
    end if;
  end if;

  foreach event_type in array change_types loop
    event_payload := case event_type
      when 'order.created' then jsonb_build_object('channel', saved.channel)
      when 'order.status_changed' then jsonb_build_object('from', current_order.status, 'to', saved.status)
      when 'checklist.updated' then jsonb_build_object('changed', (select coalesce(jsonb_agg(code), '[]'::jsonb) from
        (select jsonb_object_keys(current_order.checklist || saved.checklist) as code) codes
        where saved.checklist -> code is distinct from current_order.checklist -> code))
      when 'order.completed' then jsonb_build_object('fulfillment_type',saved.fulfillment_type,'scheduled_start_at',saved.scheduled_start_at,
        'due_at',coalesce(saved.scheduled_end_at,saved.scheduled_start_at),'courier_called_at',saved.checklist -> 'courier',
        'photo_required',saved.photo_required,'photo_sent_at',saved.checklist -> 'sent')
      else '{}'::jsonb end;
    insert into public.order_events (workspace_id,order_id,actor_id,command_id,type,occurred_at,payload)
      values (p_workspace,saved.id,actor,p_command_id,event_type,stamp,event_payload);
  end loop;
  insert into public.order_commands (workspace_id,command_id,actor_id,input_digest,order_id,result_version,created_at)
    values (p_workspace,p_command_id,actor,digest,saved.id,saved.version,stamp);
  return jsonb_build_object('order_id',saved.id,'version',saved.version);
end;
$$;

revoke all on function public.apply_order_command(uuid,uuid,uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function public.apply_order_command(uuid,uuid,uuid,integer,jsonb) to authenticated;
