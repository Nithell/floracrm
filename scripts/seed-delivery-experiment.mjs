import { createHash } from 'node:crypto'

// Generate SQL only. Review and apply it to the designated learning project.
const memberWorkspace = process.env.FLORA_REVIEW_WORKSPACE ?? process.argv[2]
if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(memberWorkspace ?? '')) {
  throw new Error('Provide the existing classroom workspace UUID through FLORA_REVIEW_WORKSPACE or the first argument.')
}

const workspace = 'f3ad2026-1203-4f16-8100-000000000003'
const names = [
  ['Розовая гортензия и кустовые розы', 2550], ['Белые розы, маттиола и хлопок', 3820],
  ['Голубая гортензия и оранжевые розы', 5090], ['Кустовые розы, эустома и хризантемы', 3410],
  ['Красные розы, эвкалипт и стифа', 3320], ['Композиция с лотосом и физалисом', 2550],
  ['Белые эквадорские розы', 5250], ['Ромашка с эвкалиптом', 2040],
  ['Хризантемы и диантусы в коробке', 2660], ['Розы и сухоцветы в деревянной композиции', 2600],
  ['Кустовые розы с альстромерией', 2790], ['Букет роз с эвкалиптом', 3470],
  ['Хризантемы с диантусами и кустовыми розами', 2180], ['Красные розы и белые хризантемы', 3240],
  ['Белые розы Мондиаль', 2670], ['Небольшая коробка с хлопком', 1800],
  ['Кустовые хризантемы розовых и белых оттенков', 3120], ['Малиновые розы с диантусами', 3140],
  ['Голубая гортензия с хризантемой и розами', 3160], ['Фиолетовые кустовые хризантемы', 1830],
]

// Date, start, duration, delivery type, response for urgent / slack for scheduled, lateness.
const samples = [
  [3,'12:10',45,'urgent',18,12], [4,'14:00',60,'scheduled',25,-23],
  [5,'17:00',60,'scheduled',-8,17], [6,'11:00',45,'scheduled',9,-11],
  [7,'12:25',45,'urgent',11,-12], [8,'16:00',60,'scheduled',0,-15],
  [9,'12:00',60,'scheduled',-13,22], [9,'18:00',60,'scheduled',20,-32],
  [10,'10:00',60,'scheduled',12,-28], [10,'16:30',90,'scheduled',31,-24],
  [11,'11:15',45,'urgent',5,-20], [11,'17:00',60,'scheduled',20,-16],
  [12,'13:00',45,'scheduled',17,-10], [13,'10:20',45,'urgent',7,-11],
  [13,'15:00',60,'scheduled',19,-24], [14,'18:00',75,'scheduled',32,-33],
  [15,'12:10',45,'urgent',4,-21], [15,'17:30',60,'scheduled',14,-28],
  [16,'11:30',60,'scheduled',21,-30], [16,'15:00',60,'scheduled',25,-17],
]
const channels = ['site','vk','max','site','other','max','vk']
const streets = ['Ромашковая', 'Сиреневая', 'Ирисовая', 'Васильковая', 'Пионовая']
const sql = value => value == null ? 'null' : "'" + String(value).replaceAll("'", "''") + "'"
const json = value => `${sql(JSON.stringify(value))}::jsonb`
const uuid = value => createHash('sha256').update('floracrm-demo-delivery-v1:'+value).digest('hex').slice(0,32)
const add = (instant, minutes) => new Date(Date.parse(instant) + minutes * 60_000).toISOString()

const statements = [
  'begin;',
  `do $guard$ begin
    if not exists (select 1 from public.workspaces w join public.workspace_members m on m.workspace_id = w.id
      where w.id = ${sql(memberWorkspace)} and w.kind = 'demo' and m.role = 'owner') then
      raise exception 'Source classroom workspace not found';
    end if;
  end $guard$;`,
  `insert into public.workspaces (id,name,kind,timezone,pickup_address,telegram_enabled)
   values (${sql(workspace)},'ДЗ №3 · Демо-эксперимент','demo','Europe/Moscow','Учебная мастерская',false)
   on conflict (id) do nothing;`,
  `insert into public.workspace_members (workspace_id,user_id,role)
   select ${sql(workspace)},user_id,role from public.workspace_members
   where workspace_id = ${sql(memberWorkspace)} and role in ('owner','manager')
   on conflict (workspace_id,user_id) do nothing;`,
]

for (const [index, [day, clock, duration, type, reaction, delay]] of samples.entries()) {
  const [bouquet, price] = names[index]
  const id = uuid(`order-${index}`)
  const group = index < 10 ? 'A' : 'B'
  const start = new Date(`2026-12-${String(day).padStart(2,'0')}T${clock}:00+03:00`).toISOString()
  const end = add(start, duration)
  const delivered = add(end, delay)
  const assembled = add(start, type === 'urgent' ? -21 - (index % 4) * 3 : -reaction - 15 - (index % 5) * 7)
  const photo = add(assembled, 1 + index % 2)
  const sent = add(photo, 1 + index % 2)
  const courier = type === 'urgent' ? add(assembled, reaction) : add(start, -reaction)
  const created = add(assembled, type === 'urgent' ? -44 - (index % 4) * 5 : -135 - (index % 5) * 53)
  const handed = new Date(Math.max(Date.parse(courier) + 60_000, Date.parse(delivered) - 25 * 60_000)).toISOString()
  const channel = channels[index % channels.length]
  const prepayment = index % 3 === 0 ? price * 100 : index % 3 === 1 ? price * 50 : 0
  const sampleNumber = String(index + 1).padStart(2,'0')
  const phone = '+120255501' + sampleNumber
  const pickup = `Учебный адрес · ул. ${streets[index % streets.length]}, ${9 + index * 2}`
  const assignment = { group, delivery_type: type, ...(type === 'scheduled' ? { reminder_planned_at: add(start,-20) } : {}) }

  statements.push(`insert into public.orders (id,workspace_id,channel,status,bouquet_description,fulfillment_type,scheduled_start_at,scheduled_end_at,
    customer_name,customer_phone,recipient_name,recipient_phone,delivery_address,comments,photo_required,total_minor,prepayment_minor,additional_paid_minor,checklist,created_at,updated_at)
    values (${sql(id)},${sql(workspace)},${sql(channel)},'completed',${sql(bouquet)},'delivery',${sql(start)},${sql(end)},
    ${sql(`Учебный заказчик ${sampleNumber}`)},${sql(phone)},${sql(`Учебный получатель ${sampleNumber}`)},${sql(phone)},${sql(pickup)},
    ${sql(`Синтетический заказ · группа ${group === 'A' ? 'А' : 'Б'} · ${type === 'urgent' ? 'срочный' : 'ко времени'}`)},
    false,${price * 100},${prepayment},${price * 100 - prepayment},${json({ assembled,sent,courier,handed })},${sql(created)},${sql(delivered)})
    on conflict (id) do nothing;`)
  const entries = [
    ['order.created', created, { channel }],
    ['demo.experiment_assigned', created, { experiment: assignment }],
    ['checklist.updated', assembled, { changed: ['assembled'] }],
    ['demo.photo_uploaded', photo, {}],
    ['checklist.updated', sent, { changed: ['sent'] }],
    ['checklist.updated', courier, { changed: ['courier'] }],
    ['order.status_changed', handed, { from:'ready',to:'transit' }],
    ['order.completed', delivered, { fulfillment_type:'delivery',scheduled_start_at:start,due_at:end,courier_called_at:courier,photo_required:false,photo_sent_at:sent }],
  ]
  statements.push(`insert into public.order_events (workspace_id,order_id,command_id,type,occurred_at,payload) values
    ${entries.map(([kind, at, payload], n) => `(${sql(workspace)},${sql(id)},${sql(uuid(`order-${index}-event-${n}`))},${sql(kind)},${sql(at)},${json(payload)})`).join(',\n    ')}
    on conflict (workspace_id,command_id,type) do nothing;`)
}
statements.push('commit;')
process.stdout.write(statements.join('\n') + '\n')
