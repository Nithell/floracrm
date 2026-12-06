import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
const password = process.env.FLORA_DEMO_PASSWORD
if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || !key || !password) throw new Error('Проверка рассчитана на локальный Supabase после npm run seed.')
const client = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
const png = await readFile(new URL('../public/icon-192.png', import.meta.url))
function value({ data, error }) { if (error) throw new Error(`${error.code ?? error.statusCode ?? ''} ${error.message}`); return data }

const manager = client()
const owner = client()
const outsider = client()
const session = value(await manager.auth.signInWithPassword({ email: 'flora-demo@example.test', password }))
const memberships = value(await manager.from('workspace_members').select('workspace_id,role'))
assert.equal(memberships.length, 1)
assert.equal(memberships[0].role, 'manager')
const workspace = memberships[0].workspace_id
const start = new Date(Date.now() + 120 * 60_000)
const end = new Date(start.getTime() + 60 * 60_000)
const create = { p_workspace: workspace, p_command_id: randomUUID(), p_order: null, p_version: null, p_body: { kind: 'create', input: {
  channel: 'vk', bouquet_description: 'Локальная проверка Supabase', fulfillment_type: 'delivery', scheduled_start_at: start.toISOString(), scheduled_end_at: end.toISOString(),
  customer_name: 'Учебный клиент', customer_phone: '+12025550114', recipient_name: 'Учебный получатель', recipient_phone: '+12025550115', delivery_address: 'Учебная улица, 9',
  card_text: 'С праздником!', comments: 'Проверка HTTP', photo_required: true, total_minor: 350000, prepayment_minor: 150000, additional_paid_minor: 0,
} } }
const responses = await Promise.all([manager.rpc('apply_order_command', create), manager.rpc('apply_order_command', create)])
const order = value(responses[0])
assert.deepEqual(value(responses[1]), order)
assert.equal((await manager.rpc('apply_order_command', { ...create, p_body: { ...create.p_body, input: { ...create.p_body.input, total_minor: 0 } } })).error.code, '22023')
let version = order.version
const commandArgs = (body, commandId) => ({ p_workspace: workspace, p_command_id: commandId ?? randomUUID(), p_order: order.order_id, p_version: version, p_body: body })
const run = async body => { version = value(await manager.rpc('apply_order_command', commandArgs(body))).version }
assert.equal((await manager.rpc('apply_order_command', { ...commandArgs({ kind: 'task', task: 'assembled', done: true }), p_version: 0 })).error.code, 'FL409')
await run({ kind: 'status', status: 'assembling' })
const photoCommandId = randomUUID()
const path = `${workspace}/${order.order_id}/${session.user.id}/${photoCommandId}`
const photo = commandArgs({ kind: 'photo', key: path }, photoCommandId)
assert.equal((await manager.rpc('apply_order_command', photo)).error.code, 'FL404')
value(await manager.storage.from('bouquets').upload(path, png, { contentType: 'image/png' }))
assert.ok((await manager.storage.from('bouquets').download(path)).error)
const attached = value(await manager.rpc('apply_order_command', photo))
assert.deepEqual(value(await manager.rpc('apply_order_command', photo)), attached)
version = attached.version
assert.equal((await value(await manager.storage.from('bouquets').download(path)).arrayBuffer()).byteLength, png.length)
for (const task of ['assembled', 'card', 'sent']) await run({ kind: 'task', task, done: true })
await run({ kind: 'status', status: 'ready' })
await run({ kind: 'task', task: 'courier', done: true })
await run({ kind: 'status', status: 'transit' })
await run({ kind: 'payment', prepayment: 150000, additional: 200000 })
await run({ kind: 'status', status: 'completed' })
const saved = value(await manager.from('orders').select('status, checklist, additional_paid_minor').eq('id', order.order_id).single())
assert.equal(saved.status, 'completed')
assert.equal(saved.additional_paid_minor, 200000)
assert.ok(saved.checklist.handed)
const events = value(await manager.from('order_events').select('type,payload').eq('order_id', order.order_id))
assert.equal(events.filter(event => event.type === 'order.created').length, 1)
assert.ok(events.find(event => event.type === 'order.completed')?.payload.courier_called_at)
assert.ok(!JSON.stringify(events).includes(create.p_body.input.customer_phone))
const secondDevice = client()
value(await secondDevice.auth.signInWithPassword({ email: 'flora-demo@example.test', password }))
assert.equal(value(await secondDevice.from('orders').select('status').eq('id', order.order_id).single()).status, 'completed')
assert.equal((await value(await secondDevice.storage.from('bouquets').download(path)).arrayBuffer()).byteLength, png.length)

value(await owner.auth.signInWithPassword({ email: 'flora-work@example.test', password }))
value(await outsider.auth.signInWithPassword({ email: 'flora-no-access@example.test', password }))
for (const account of [owner, outsider]) {
  assert.deepEqual(value(await account.from('orders').select('id').eq('id', order.order_id)), [])
  assert.deepEqual(value(await account.from('order_events').select('type').eq('order_id', order.order_id)), [])
  assert.ok((await account.storage.from('bouquets').download(path)).error)
  assert.equal((await account.rpc('apply_order_command', commandArgs({ kind: 'payment', prepayment: 150000, additional: 200000 }))).error.code, '42501')
}
const visitor = client()
const guest = await visitor.from('orders').select('id').eq('id', order.order_id)
assert.ok(guest.error || !guest.data.length)
console.log('Supabase HTTP: вход, изоляция, повтор, конфликт, приватное фото, оплата, события и завершение заказа проверены.')
