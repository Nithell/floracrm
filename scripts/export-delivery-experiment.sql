with sample as (
  select o.*, a.payload -> 'experiment' as assignment
  from public.orders o join public.order_events a
    on a.order_id = o.id and a.workspace_id = o.workspace_id and a.type = 'demo.experiment_assigned'
), timelines as (
  select s.id, s.number, s.assignment, s.fulfillment_type,
    to_char(s.scheduled_start_at at time zone 'Europe/Moscow','YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' as delivery_start_moscow,
    to_char(s.scheduled_end_at at time zone 'Europe/Moscow','YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' as delivery_end_moscow,
    to_char(max(e.occurred_at) filter(where e.type='order.completed') at time zone 'Europe/Moscow','YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' as delivered_at_moscow,
    max(e.occurred_at) filter(where e.type='order.completed') > s.scheduled_end_at as delivered_late,
    extract(epoch from (min(e.occurred_at) filter (where e.type='demo.photo_uploaded') -
      (s.checklist ->> 'assembled')::timestamptz)) / 60 as assembly_to_photo_minutes
  from sample s left join public.order_events e on e.order_id=s.id and e.workspace_id=s.workspace_id
  group by s.id,s.number,s.assignment,s.fulfillment_type,s.scheduled_start_at,s.scheduled_end_at,s.checklist
), activity as (
  select s.number as order_number,e.id as event_id,e.type,
    to_char(e.occurred_at at time zone 'Europe/Moscow','YYYY-MM-DD"T"HH24:MI:SS') || '+03:00' as occurred_at_moscow,
    jsonb_strip_nulls(jsonb_build_object('from',e.payload->'from','to',e.payload->'to',
      'changed_tasks',e.payload->'changed','checklist_results',
        case when e.type='checklist.updated' then coalesce(e.payload->'results',(
          select jsonb_object_agg(task.code,
            case when (s.checklist ->> task.code)::timestamptz = e.occurred_at
              then jsonb_build_object('done',true,'source','matched_saved_checklist_timestamp')
              else jsonb_build_object('done',null,'source','unknown') end)
          from jsonb_array_elements_text(e.payload->'changed') as task(code)
        )) end)) as details
  from sample s join public.order_events e on e.order_id=s.id and e.workspace_id=s.workspace_id
), telegram as (
  select s.number as order_number,n.event_id,
    case when e.type='delivery.courier_reminder_due' then 'courier_reminder' else 'bouquet_assembled' end as notification_type,
    n.status,n.result,n.attempted_at,n.finished_at,n.telegram_message_id,
    case when n.status='sent' and n.telegram_message_id is not null then n.finished_at end as telegram_confirmed_at
  from sample s join public.telegram_notifications n on n.order_id=s.id and n.workspace_id=s.workspace_id
  join public.order_events e on e.id=n.event_id
)
select jsonb_build_object(
  'timezone','Europe/Moscow',
  'dataset','Синтетические заказы ДЗ №3. Отметки времени заданы в учебной выборке.',
  'groups',jsonb_build_object(
    'A',jsonb_build_object('label','До интеграции','dates','3–10 декабря 2026','bouquet_assembled_enabled_in_scenario',false,'courier_reminder_enabled_in_scenario',false),
    'B',jsonb_build_object('label','После интеграции','dates','11–16 декабря 2026','bouquet_assembled_enabled_in_scenario',true,'courier_reminder_enabled_in_scenario',true)),
  'telegram_note','Плановое время и настройки группы не подтверждают отправку. Подтверждение берётся только из реального журнала Telegram.',
  'orders',(select jsonb_agg(to_jsonb(t)-'id' order by number) from timelines t),
  'events',(select jsonb_agg(a order by order_number,occurred_at_moscow,event_id) from activity a),
  'telegram_notifications',coalesce((select jsonb_agg(n order by order_number,event_id) from telegram n),'[]'::jsonb),
  'photo_intervals',(select jsonb_build_object(
    'orders_measured',count(assembly_to_photo_minutes),'minimum_minutes',min(assembly_to_photo_minutes),
    'maximum_minutes',max(assembly_to_photo_minutes),'within_20_to_30_minutes',count(*) filter(where assembly_to_photo_minutes between 20 and 30))
    from timelines)
) as export;
