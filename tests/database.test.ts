import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Command, OrderInput } from '../src/domain'

const db = new PGlite()
const member = randomUUID(), other = randomUUID(), workspace = randomUUID(), adjacent = randomUUID()
const input: OrderInput = { channel: 'vk', bouquet_description: 'Учебный букет', fulfillment_type: 'delivery', scheduled_start_at: '2026-12-06T15:00:00Z', scheduled_end_at: '2026-12-06T16:00:00Z',
  customer_name: 'Учебный клиент', customer_phone: '+12025550114', recipient_name: 'Учебный получатель', recipient_phone: '+12025550115', delivery_address: 'Учебный адрес', card_text: 'С праздником!', comments: '',
  photo_required: true, total_minor: 350000, prepayment_minor: 150000, additional_paid_minor: 0 }
const migrationUrl = new URL('../supabase/migrations/20261206000000_flora.sql', import.meta.url)

beforeAll(async () => {
  // Supabase supplies these schemas and session roles. The application migration runs unchanged.
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth,storage to authenticated;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text references storage.buckets(id), name text, metadata jsonb, primary key (bucket_id,name));
    alter table storage.objects enable row level security;
    grant select,insert on storage.objects to authenticated;`)
  await db.exec(await readFile(migrationUrl, 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216000000_telegram.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216010000_florist_photos.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216020000_florist_calendar.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216030000_telegram_on_assembly.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216040000_order_reference_photo.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216050000_telegram_courier_reminders.sql', import.meta.url), 'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/20261216060000_checklist_event_results.sql', import.meta.url), 'utf8'))
  await db.query('insert into auth.users (id) values ($1),($2)', [member, other])
  await db.query("insert into public.workspaces (id,name,kind,pickup_address) values ($1,'Учебный','demo','—'),($2,'Другой','work','—')", [workspace, adjacent])
  await db.query("insert into public.workspace_members values ($1,$2,'manager'),($3,$4,'owner')", [workspace, member, adjacent, other])
}, 90_000)

afterAll(async () => { await db.close() })

const actor = async (id: string, role = 'authenticated') => {
  await db.exec(`reset role; set role ${role}`)
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
}
const execute = async (body: Command, order: string | null = null, version: number | null = null, commandId = randomUUID(), space = workspace) => {
  const { rows } = await db.query<{ result: { order_id: string; version: number } }>('select public.apply_order_command($1,$2,$3,$4,$5) as result', [space, commandId, order, version, JSON.stringify(body)])
  return rows[0].result
}

it('проводит доставку SQL-командами, проверяет фото, события и права', async () => {
  await actor(member)
  const commandId = randomUUID()
  const first = await execute({ kind: 'create', input }, null, null, commandId)
  expect(await execute({ kind: 'create', input }, null, null, commandId)).toEqual(first)
  await expect(execute({ kind: 'create', input: { ...input, channel: 'site' } }, null, null, commandId)).rejects.toMatchObject({ code: '22023' })
  expect((await db.query('select id from public.orders')).rows).toHaveLength(1)
  await expect(execute({ kind: 'edit', input }, first.order_id, 0)).rejects.toMatchObject({ code: 'FL409' })
  await expect(execute({ kind: 'create', input }, null, null, randomUUID(), adjacent)).rejects.toMatchObject({ code: '42501' })
  await expect(execute({ kind: 'create', input: { ...input, additional_paid_minor: 600000 } })).rejects.toMatchObject({ code: '23514' })
  await expect(db.query("update public.orders set status = 'completed' where id = $1", [first.order_id])).rejects.toMatchObject({ code: '42501' })
  const id = first.order_id
  let version = first.version
  const run = async (command: Command, key = randomUUID()) => { version = (await execute(command, id, version, key)).version }
  await run({ kind: 'status', status: 'assembling' })
  await expect(run({ kind: 'status', status: 'ready' })).rejects.toMatchObject({ code: '22023' })
  const photoId = randomUUID()
  const path = `${workspace}/${id}/${member}/${photoId}`
  await expect(run({ kind: 'photo', key: path }, photoId)).rejects.toMatchObject({ code: 'FL404' })
  await db.query("insert into storage.objects values ('bouquets',$1,'{\"size\":500,\"mimetype\":\"image/png\"}')", [path])
  expect((await db.query('select name from storage.objects')).rows).toHaveLength(0)
  await run({ kind: 'photo', key: path }, photoId)
  expect((await db.query('select name from storage.objects')).rows).toEqual([{ name: path }])
  for (const task of ['assembled','card','sent'] as const) await run({ kind: 'task', task, done: true })
  await run({ kind: 'status', status: 'ready' })
  await expect(run({ kind: 'status', status: 'transit' })).rejects.toMatchObject({ code: '22023' })
  await run({ kind: 'task', task: 'courier', done: true })
  const afterCourier = version
  await run({ kind: 'task', task: 'courier', done: true })
  expect(version).toBe(afterCourier)
  await run({ kind: 'status', status: 'transit' })
  await expect(run({ kind: 'status', status: 'completed' })).rejects.toMatchObject({ code: '22023' })
  await run({ kind: 'payment', prepayment: 150000, additional: 200000 })
  await run({ kind: 'status', status: 'completed' })
  const { rows } = await db.query<{ type: string; payload: Record<string, unknown> }>('select type,payload from public.order_events where order_id = $1', [id])
  expect(rows.filter(row => row.type === 'order.created')).toHaveLength(1)
  expect(rows.find(row => row.type === 'order.completed')?.payload).toMatchObject({ fulfillment_type: 'delivery', courier_called_at: expect.any(String) })
  expect(JSON.stringify(rows)).not.toContain(input.customer_phone)
  await actor(other)
  expect((await db.query('select id from public.orders')).rows).toHaveLength(0)
  expect((await db.query('select id from public.order_events')).rows).toHaveLength(0)
  expect((await db.query('select name from storage.objects')).rows).toHaveLength(0)
  await expect(execute({ kind: 'payment', prepayment: 150000, additional: 100 }, id, version)).rejects.toMatchObject({ code: '42501' })
  await actor('', 'anon')
  await expect(db.query('select id from public.orders')).rejects.toMatchObject({ code: '42501' })
})

it('откатывает заказ и квитанцию при сбое записи события, позволяет повторить', async () => {
  await db.exec(`reset role;
    create function public.test_fail_event() returns trigger language plpgsql as $$ begin raise exception 'test event failure'; end $$;
    create trigger test_fail_event before insert on public.order_events for each row execute function public.test_fail_event();`)
  const commandId = randomUUID()
  const body: Command = { kind: 'create', input: { ...input, bouquet_description: 'Проверка отката' } }
  try {
    await actor(member)
    await expect(execute(body, null, null, commandId)).rejects.toThrow('test event failure')
    expect((await db.query("select id from public.orders where bouquet_description = 'Проверка отката'")).rows).toHaveLength(0)
    await db.exec('reset role')
    expect((await db.query('select order_id from public.order_commands where command_id = $1', [commandId])).rows).toHaveLength(0)
  } finally { await db.exec('reset role; drop trigger test_fail_event on public.order_events; drop function public.test_fail_event()') }
  await actor(member)
  const result = await execute(body, null, null, commandId)
  expect(await execute(body, null, null, commandId)).toEqual(result)
})

it('планирует уведомление только для нужной доставки и сохраняет заказ при отказе Telegram', async () => {
  const setupInput = { ...input, photo_required: false, card_text: '' }
  async function prepare(orderInput = setupInput, courier = false, space = workspace) {
    const { order_id } = await execute({ kind: 'create', input: orderInput }, null, null, randomUUID(), space)
    let version = 1
    async function apply(command: Command) {
      version = (await execute(command, order_id, version, randomUUID(), space)).version
    }
    await apply({ kind: 'status', status: 'assembling' })
    if (courier) await apply({ kind: 'task', task: 'courier', done: true })
    const assembled: Command = { kind: 'task', task: 'assembled', done: true }
    const key = randomUUID()
    const saved = await execute(assembled, order_id, version, key, space)
    expect(await execute(assembled, order_id, version, key, space)).toEqual(saved)
    version = saved.version
    return { order_id, version }
  }
  const ready = (order: Awaited<ReturnType<typeof prepare>>, event = randomUUID()) =>
    execute({ kind: 'status', status: 'ready' }, order.order_id, order.version, event)
  const enable = (value: boolean, space = workspace) => db.query('select public.set_telegram_enabled($1,$2)', [space, value])

  await actor(member)
  await expect(enable(true)).rejects.toMatchObject({ code: '42501' })
  await expect(db.query('select public.claim_telegram_notification()')).rejects.toMatchObject({ code: '42501' })
  await ready(await prepare())
  expect((await db.query('select event_id from public.telegram_notifications')).rows).toHaveLength(0)
  await actor(other)
  await expect(enable(true, adjacent)).rejects.toMatchObject({ code: '42501' })
  await db.exec('reset role')
  await db.query("update public.workspace_members set role = 'owner' where workspace_id = $1", [workspace])
  await actor(member)
  await enable(true)
  await ready(await prepare({ ...setupInput, fulfillment_type: 'pickup', scheduled_end_at: null, delivery_address: '' }))
  await ready(await prepare(setupInput, true))
  const delivery = await prepare()
  expect((await db.query('select event_id from public.telegram_notifications where order_id = $1', [delivery.order_id])).rows).toHaveLength(1)
  const commandId = randomUUID()
  expect(await ready(delivery, commandId)).toEqual(await ready(delivery, commandId))
  const skip = await prepare()
  const skipReady = await ready(skip)
  await execute({ kind: 'task', task: 'courier', done: true }, skip.order_id, skipReady.version)
  expect((await db.query('select event_id from public.telegram_notifications')).rows).toHaveLength(2)
  await actor(other)
  expect((await db.query('select event_id from public.telegram_notifications')).rows).toHaveLength(0)
  await actor('', 'service_role')
  const claim = () => db.query<{ job: { event_id: string; order_id: string } | null }>('select public.claim_telegram_notification() as job')
  const { rows: [{ job }] } = await claim()
  expect(job?.order_id).toBe(delivery.order_id)
  expect(job).not.toHaveProperty('customer_phone')
  expect((await claim()).rows[0].job).toBeNull()
  const finish = (status: string, result: string, messageId: number | null, eventId = job!.event_id) =>
    db.query<{ saved: boolean }>('select public.finish_telegram_notification($1,$2,$3,$4) as saved', [eventId, status, result, messageId])
  expect((await finish('failed', 'telegram_403', null)).rows[0].saved).toBe(true)
  expect((await finish('sent', 'telegram_ok', 42)).rows[0].saved).toBe(false)
  expect((await claim()).rows[0].job).toBeNull()
  await actor(member)
  expect((await db.query('select status from public.orders where id = $1', [delivery.order_id])).rows).toEqual([{ status: 'ready' }])
  const successful = await prepare()
  await ready(successful)
  const interrupted = await prepare()
  await ready(interrupted)
  const disabled = await prepare()
  await ready(disabled)
  await actor('', 'service_role')
  const successJob = (await claim()).rows[0].job!
  expect((await finish('sent', 'telegram_ok', 42, successJob.event_id)).rows[0].saved).toBe(true)
  const interruptedJob = (await claim()).rows[0].job!
  await db.exec('reset role')
  await db.query("update public.telegram_notifications set attempted_at = now() - interval '3 minutes' where event_id = $1", [interruptedJob.event_id])
  await actor(member)
  await enable(false)
  await actor('', 'service_role')
  expect((await claim()).rows[0].job).toBeNull()
  await actor(member)
  expect((await db.query('select status,result,telegram_message_id::integer from public.telegram_notifications order by event_id')).rows).toEqual([
    { status: 'failed', result: 'telegram_403', telegram_message_id: null },
    { status: 'skipped', result: 'no_longer_needed', telegram_message_id: null },
    { status: 'sent', result: 'telegram_ok', telegram_message_id: 42 },
    { status: 'unknown', result: 'interrupted', telegram_message_id: null },
    { status: 'skipped', result: 'disabled', telegram_message_id: null },
  ])
})

it('позволяет флористу загрузить фото своего заказа и оставляет скачивание менеджеру после завершения', async () => {
  const florist = randomUUID()
  await db.exec('reset role')
  await db.query('insert into auth.users (id) values ($1)', [florist])
  await db.query("insert into public.workspace_members (workspace_id,user_id,role) values ($1,$2,'florist')", [workspace, florist])
  await actor(member)
  const body: Command = { kind: 'create', input: { ...input, fulfillment_type: 'pickup', scheduled_end_at: null,
    delivery_address: '', card_text: '', photo_required: false, bouquet_description: 'Фото для менеджера' } }
  const order = await execute(body)
  await actor(florist)
  const { rows } = await db.query<{ id: string; version: number }>("select * from public.florist_orders_for_day($1,'2026-12-06')", [workspace])
  expect(rows.find(row => row.id === order.order_id)).toMatchObject({ version: 1, assembled: false, fulfillment_type: 'pickup' })
  expect(JSON.stringify(rows)).not.toContain(input.customer_phone)
  expect((await db.query('select customer_phone from public.orders')).rows).toHaveLength(0)
  expect((await db.query('select event_id from public.telegram_notifications')).rows).toHaveLength(0)
  expect((await db.query('select id from public.order_events')).rows).toHaveLength(0)
  expect((await db.query("select id from public.florist_orders_for_day($1,'2026-12-06')", [adjacent])).rows).toHaveLength(0)
  await expect(execute(body)).rejects.toMatchObject({ code: '42501' })
  await expect(execute({ kind: 'status', status: 'ready' }, order.order_id, order.version)).rejects.toMatchObject({ code: '42501' })
  await expect(db.query('select flora_internal.apply_order_command($1,$2,null,null,$3)', [workspace, randomUUID(), JSON.stringify(body)])).rejects.toMatchObject({ code: '42501' })

  const commandId = randomUUID()
  const path = `${workspace}/${order.order_id}/${florist}/${commandId}`
  const insert = (name: string) => db.query("insert into storage.objects values ('bouquets',$1,'{\"size\":500,\"mimetype\":\"image/png\"}')", [name])
  await expect(insert(`${adjacent}/${order.order_id}/${florist}/${commandId}`)).rejects.toMatchObject({ code: '42501' })
  await expect(insert(`${workspace}/${order.order_id}/${other}/${commandId}`)).rejects.toMatchObject({ code: '42501' })
  await insert(path)
  const uploaded = await execute({ kind: 'photo', key: path }, order.order_id, order.version, commandId)
  expect(await execute({ kind: 'photo', key: path }, order.order_id, order.version, commandId)).toEqual(uploaded)
  const prepared = await db.query("select status,assembled from public.florist_orders_for_day($1,'2026-12-06') where id = $2", [workspace, order.order_id])
  expect(prepared.rows).toEqual([{ status: 'assembling', assembled: true }])

  await actor(member)
  expect((await db.query('select name from storage.objects where name = $1', [path])).rows).toEqual([{ name: path }])
  const events = await db.query('select type from public.order_events where command_id = $1 order by type', [commandId])
  expect(events.rows).toEqual([{ type: 'checklist.updated' }, { type: 'order.status_changed' }, { type: 'photo.attached' }])
  const ready = await execute({ kind: 'status', status: 'ready' }, order.order_id, uploaded.version)
  await execute({ kind: 'status', status: 'completed', confirmDebt: true }, order.order_id, ready.version)
  expect((await db.query('select name from storage.objects where name = $1', [path])).rows).toEqual([{ name: path }])
  await actor(florist)
  expect((await db.query('select name from storage.objects where name = $1', [path])).rows).toHaveLength(0)
  await actor(other)
  expect((await db.query('select name from storage.objects where name = $1', [path])).rows).toHaveLength(0)
})

it('показывает заказы выбранного дня по часовому поясу и разрешает флористу только подготовку', async () => {
  const florist = randomUUID()
  await db.exec('reset role')
  await db.query('insert into auth.users (id) values ($1)', [florist])
  await db.query("insert into public.workspace_members (workspace_id,user_id,role) values ($1,$2,'florist')", [workspace, florist])
  await actor(member)
  const { order_id } = await execute({ kind: 'create', input: { ...input, photo_required: false, card_text: '',
    scheduled_start_at: '2026-12-06T21:00:00Z', scheduled_end_at: '2026-12-06T22:00:00Z' } })
  await actor(florist)
  const day = (date: string) => db.query('select status,assembled from public.florist_orders_for_day($1,$2) where id = $3', [workspace, date, order_id])
  expect((await day('2026-12-06')).rows).toEqual([])
  expect((await day('2026-12-07')).rows).toEqual([{ status: 'new', assembled: false }])
  const key = randomUUID()
  const start = () => execute({ kind: 'status', status: 'assembling' }, order_id, 1, key)
  const started = await start()
  expect(await start()).toEqual(started)
  expect((await day('2026-12-07')).rows).toEqual([{ status: 'assembling', assembled: false }])
  const prepared = await execute({ kind: 'task', task: 'assembled', done: true }, order_id, started.version)
  expect((await day('2026-12-07')).rows).toEqual([{ status: 'assembling', assembled: true }])
  await expect(execute({ kind: 'task', task: 'assembled', done: false }, order_id, prepared.version)).rejects.toMatchObject({ code: '42501' })
  await expect(execute({ kind: 'payment', prepayment: 0, additional: 0 }, order_id, prepared.version)).rejects.toMatchObject({ code: '42501' })
  await expect(execute({ kind: 'status', status: 'ready' }, order_id, prepared.version)).rejects.toMatchObject({ code: '42501' })
  await actor(member)
  const ready = await execute({ kind: 'status', status: 'ready' }, order_id, prepared.version)
  await actor(florist)
  expect(await start()).toEqual(started)
  await expect(execute({ kind: 'status', status: 'assembling' }, order_id, ready.version)).rejects.toMatchObject({ code: '42501' })
  expect((await day('2026-12-07')).rows).toEqual([{ status: 'ready', assembled: true }])
})

it('выбирает ближайшую доставку и пропускает снятую отметку сборки', async () => {
  await actor(member)
  await db.query('select public.set_telegram_enabled($1,true)', [workspace])
  async function assemble(hour: string, end: string) {
    const order = await execute({ kind: 'create', input: { ...input, photo_required: false, card_text: '',
      scheduled_start_at: `2026-12-08T${hour}:00Z`, scheduled_end_at: `2026-12-08T${end}:00Z` } })
    return execute({ kind: 'task', task: 'assembled', done: true }, order.order_id, order.version)
  }
  const normal = await assemble('16:00', '17:00')
  const urgent = await assemble('12:00', '13:00')
  const reset = await assemble('11:00', '12:00')
  await execute({ kind: 'task', task: 'assembled', done: false }, reset.order_id, reset.version)
  const outcomes = await db.query("select payload -> 'results' -> 'assembled' as result from public.order_events where order_id=$1 and type='checklist.updated' order by id", [reset.order_id])
  expect(outcomes.rows).toEqual([
    { result: { done: true, checked_at: expect.any(String) } },
    { result: { done: false, checked_at: null } },
  ])
  await actor('', 'service_role')
  const { rows } = await db.query<{ job: { event_id: string; order_id: string } }>('select public.claim_telegram_notification() as job')
  expect(rows[0].job.order_id).toBe(urgent.order_id)
  await db.query("select public.finish_telegram_notification($1,'sent','telegram_ok',99)", [rows[0].job.event_id])
  await actor(member)
  const journal = await db.query('select order_id,status from public.telegram_notifications where order_id = any($1::uuid[])', [[normal.order_id, urgent.order_id, reset.order_id]])
  expect(journal.rows).toEqual(expect.arrayContaining([
    { order_id: normal.order_id, status: 'pending' },
    { order_id: urgent.order_id, status: 'sent' },
    { order_id: reset.order_id, status: 'skipped' },
  ]))
  await db.query('select public.set_telegram_enabled($1,false)', [workspace])
})

it('сохраняет референс вместе с заказом и даёт флористу прочитать только привязанный файл', async () => {
  const florist = randomUUID()
  await db.exec('reset role')
  await db.query('insert into auth.users (id) values ($1)', [florist])
  await db.query("insert into public.workspace_members (workspace_id,user_id,role) values ($1,$2,'florist')", [workspace, florist])
  const commandId = randomUUID()
  const key = `${workspace}/reference/${member}/${commandId}`
  const body = { kind: 'create' as const, input: { ...input, bouquet_description: 'Букет по референсу' }, reference_key: key }
  const insert = (path: string) => db.query("insert into storage.objects values ('bouquets',$1,'{\"size\":500,\"mimetype\":\"image/png\"}')", [path])
  await actor(florist)
  await expect(insert(`${workspace}/reference/${florist}/${randomUUID()}`)).rejects.toMatchObject({ code: '42501' })
  await expect(execute(body, null, null, commandId)).rejects.toMatchObject({ code: '42501' })
  await actor(member)
  await expect(execute(body, null, null, commandId)).rejects.toMatchObject({ code: 'FL404' })
  expect((await db.query("select id from public.orders where bouquet_description = 'Букет по референсу'")).rows).toHaveLength(0)
  await insert(key)
  expect((await db.query('select name from storage.objects where name = $1', [key])).rows).toHaveLength(0)
  const saved = await execute(body, null, null, commandId)
  expect(await execute(body, null, null, commandId)).toEqual(saved)
  expect((await db.query("select status, photo_key, reference_photo_key, checklist from public.orders where id = $1", [saved.order_id])).rows)
    .toEqual([{ status: 'new', photo_key: null, reference_photo_key: key, checklist: {} }])
  expect((await db.query('select type from public.order_events where command_id = $1 order by type', [commandId])).rows)
    .toEqual([{ type: 'order.created' }, { type: 'reference.attached' }])

  await actor(florist)
  expect((await db.query("select reference_photo_key from public.florist_orders_for_day($1,'2026-12-06') where id = $2", [workspace, saved.order_id])).rows)
    .toEqual([{ reference_photo_key: key }])
  expect((await db.query('select name from storage.objects where name = $1', [key])).rows).toEqual([{ name: key }])
  await actor(other)
  expect((await db.query('select name from storage.objects where name = $1', [key])).rows).toHaveLength(0)

  await actor(member)
  const editId = randomUUID()
  const nextKey = `${workspace}/reference/${member}/${editId}`
  await insert(nextKey)
  const edit = { ...body, kind: 'edit' as const, reference_key: nextKey }
  const edited = await execute(edit, saved.order_id, saved.version, editId)
  expect(edited.version).toBe(saved.version + 1)
  expect(await execute(edit, saved.order_id, saved.version, editId)).toEqual(edited)
  expect((await db.query('select name from storage.objects where name = $1', [key])).rows).toHaveLength(0)
  expect((await db.query('select name from storage.objects where name = $1', [nextKey])).rows).toEqual([{ name: nextKey }])
})

it('добавляет отдельное напоминание только в пределах 20 минут и не повторяет его для слота', async () => {
  await actor(member)
  await db.exec('begin')
  try {
    await db.query('select public.set_telegram_enabled($1,true)', [workspace])
    const time = (await db.query<{ instant: Date }>("select date_trunc('milliseconds',now()) as instant")).rows[0].instant.getTime()
    async function schedule(minutes: number, pickup = false) {
      return execute({ kind: 'create', input: { ...input, photo_required: false, card_text: '',
        fulfillment_type: pickup ? 'pickup' : 'delivery', delivery_address: pickup ? '' : input.delivery_address,
        scheduled_start_at: new Date(time + minutes * 60_000).toISOString(),
        scheduled_end_at: pickup ? null : new Date(time + (minutes + 45) * 60_000).toISOString(),
      } })
    }
    const due = await schedule(20)
    const early = await schedule(21)
    const past = await schedule(-1)
    const pickup = await schedule(15, true)
    const assigned = await schedule(10)
    await execute({ kind: 'task', task: 'courier', done: true }, assigned.order_id, assigned.version)
    const cancelled = await schedule(12)
    await execute({ kind: 'status', status: 'cancelled', reason: 'Учебная отмена' }, cancelled.order_id, cancelled.version)

    await actor('', 'service_role')
    const claim = () => db.query<{ job: { kind: string; event_id: string; order_id: string } | null }>('select public.claim_telegram_notification() as job')
    const job = (await claim()).rows[0].job
    expect(job).toMatchObject({ kind: 'courier', order_id: due.order_id })
    await db.query("select public.finish_telegram_notification($1,'sent','telegram_ok',99)", [job?.event_id])
    expect((await claim()).rows[0].job).toBeNull()

    await actor(member)
    const journal = await db.query('select order_id, status from public.telegram_notifications where order_id = any($1::uuid[])',
      [[due.order_id, early.order_id, past.order_id, pickup.order_id, assigned.order_id, cancelled.order_id]])
    expect(journal.rows).toEqual([{ order_id: due.order_id, status: 'sent' }])
    const event = await db.query('select type from public.order_events where id = $1', [job?.event_id])
    expect(event.rows).toEqual([{ type: 'delivery.courier_reminder_due' }])
  } finally { await db.exec('rollback') }
})
