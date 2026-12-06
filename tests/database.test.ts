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
