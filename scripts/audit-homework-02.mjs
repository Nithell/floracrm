import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { periods, recalculate } from './recalculate-homework-02.mjs'

const url = process.env.VITE_SUPABASE_URL
const publicKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
const adminKey = process.env.SUPABASE_SERVICE_ROLE_KEY
assert.ok(url && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname), 'Use the local Supabase URL')
assert.ok(publicKey && adminKey, 'Set the local public and server-only credentials')
const labelRecheck = process.argv.includes('--metric-label-recheck')
const evidence = new URL(labelRecheck ? '../docs/homework-02-evidence/metric-label-recheck/' : '../docs/homework-02-evidence/', import.meta.url)
await mkdir(evidence, { recursive: true })
const save = async (name, data) => {
  if (!labelRecheck || name === 'dashboard-observed.json' || name === 'audit-checks.json') {
    await writeFile(new URL(name, evidence), JSON.stringify(data, null, 2) + '\n')
  }
}
const opts = { auth: { autoRefreshToken: false, persistSession: false } }
const admin = createClient(url, adminKey, opts)
const manager = createClient(url, publicKey, opts)
const other = createClient(url, publicKey, opts)
const guest = createClient(url, publicKey, opts)
const password = `Flora-${randomUUID()}!`
const auditWorkspace = randomUUID()
const separateWorkspace = randomUUID()
const now = Date.now()
const runId = randomUUID().slice(0, 8)
const email = `flora-audit-${runId}@example.test`
const otherEmail = `flora-audit-other-${runId}@example.test`
const checks = {}

function value(result) {
  if (result.error) throw new Error(`${result.error.code ?? result.error.statusCode ?? ''} ${result.error.message}`)
  return result.data
}

const schema = spawnSync('docker', ['exec', '-i', 'supabase_db_floracrm', 'psql', '-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], {
  input: await readFile(new URL('./audit-homework-02-schema.sql', import.meta.url), 'utf8'), encoding: 'utf8',
})
assert.equal(schema.status, 0, schema.stderr)
const catalog = JSON.parse(schema.stdout)
assert.equal(catalog.tables.length, 6)
assert.ok(catalog.tables.every(table => table.rls && !table.authenticated_insert && !table.authenticated_update && !table.authenticated_delete))
assert.equal(catalog.bucket.public, false)
assert.equal(catalog.rpc.anon_execute, false)
assert.equal(catalog.rpc.authenticated_execute, true)
await save('postgres-schema.json', catalog)
checks.catalog = { tables: catalog.tables.length, allRls: true, directWrites: false, bucketPublic: false }

const actor = value(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user.id
const outsider = value(await admin.auth.admin.createUser({ email: otherEmail, password, email_confirm: true })).user.id
value(await admin.from('workspaces').insert([
  { id: auditWorkspace, name: 'Учебный аудит ДЗ №2', kind: 'demo', timezone: 'Europe/Moscow', pickup_address: 'Учебная улица, 1' },
  { id: separateWorkspace, name: 'Изолированный тестовый рабочий контур', kind: 'work', timezone: 'Europe/Moscow', pickup_address: 'Учебная улица, 2' },
]))
value(await admin.from('workspace_members').insert([
  { workspace_id: auditWorkspace, user_id: actor, role: 'manager' }, { workspace_id: separateWorkspace, user_id: outsider, role: 'owner' },
]))
value(await manager.auth.signInWithPassword({ email, password }))
value(await other.auth.signInWithPassword({ email: otherEmail, password }))

const at = (hours) => new Date(now + hours * 3_600_000).toISOString()
function orderInput(label, channel, total, prepayment, start, delivery = true) {
  return {
    channel, total_minor: total, prepayment_minor: prepayment, additional_paid_minor: 0,
    fulfillment_type: delivery ? 'delivery' : 'pickup', scheduled_start_at: at(start), scheduled_end_at: delivery ? at(start + 1) : null,
    bouquet_description: `Учебный букет ${label}`, customer_name: 'Учебный клиент', customer_phone: '+12025550114',
    recipient_name: delivery ? 'Учебный получатель' : '', recipient_phone: delivery ? '+12025550115' : '',
    delivery_address: delivery ? 'Учебная улица, 3' : '', card_text: '', comments: '', photo_required: false,
  }
}
const args = (body, ref = {}, commandId = randomUUID(), workspace = auditWorkspace) => ({
  p_workspace: workspace, p_command_id: commandId, p_order: ref.order_id ?? null, p_version: ref.version ?? null, p_body: body,
})
const rpc = (params, client = manager) => client.rpc('apply_order_command', params)

const fixture = [
  ['A', orderInput('A', 'vk', 350_000, 150_000, 2), '2026-12-05T21:00:00.000Z'],
  ['B', orderInput('B', 'max', 500_000, 100_000, -2), '2026-12-06T08:00:00.000Z'],
  ['C', orderInput('C', 'site', 300_000, 0, 3, false), '2026-12-06T09:00:00.000Z'],
  ['D', orderInput('D', 'other', 400_000, 100_000, 4), '2026-12-06T10:00:00.000Z'],
  ['E', orderInput('E', 'site', 220_000, 20_000, -3), '2026-12-06T20:59:59.999Z'],
  ['F', orderInput('F', 'site', 990_000, 0, 5), '2026-12-06T21:00:00.000Z'],
  ['G', orderInput('G', 'other', 777_000, 0, 6), '2026-12-05T20:59:59.999Z'],
]
const refs = new Map()
for (const [label, input] of fixture) {
  const command = args({ kind: 'create', input })
  if (label === 'A') {
    const [first, repeated] = await Promise.all([rpc(command), rpc(command)])
    assert.deepEqual(value(first), value(repeated))
    const rejected = await rpc({ ...command, p_body: { kind: 'create', input: { ...input, channel: 'max' } } })
    assert.equal(rejected.error?.code, '22023')
    checks.replay = { sameReceipt: true, changedPayloadRejected: rejected.error.code }
    refs.set(label, value(first))
  } else refs.set(label, value(await rpc(command)))
}
const apply = async (label, body) => refs.set(label, value(await rpc(args(body, refs.get(label)))))

const rejected = await rpc(args({ kind: 'create', input: { ...fixture[0][1], total_minor: 0 } }))
assert.ok(rejected.error)
assert.equal(value(await manager.from('orders').select('id')).length, 7)
assert.equal(value(await manager.from('order_events').select('id')).length, 7)
checks.invalidWrite = { rejected: rejected.error.code, ordersAfter: 7, eventsAfter: 7 }
const stale = await rpc(args({ kind: 'task', task: 'assembled', done: true }, { ...refs.get('A'), version: 0 }))
assert.equal(stale.error?.code, 'FL409')
checks.staleVersion = stale.error.code

const foreign = value(await rpc(args({ kind: 'create', input: orderInput('Вне пространства', 'site', 990_000, 0, 2) }, {}, randomUUID(), separateWorkspace), other))
assert.deepEqual(value(await manager.from('orders').select('id').eq('id', foreign.order_id)), [])
assert.deepEqual(value(await other.from('orders').select('id').eq('id', refs.get('A').order_id)), [])
assert.deepEqual(value(await other.from('order_events').select('id').eq('order_id', refs.get('A').order_id)), [])
assert.equal((await rpc(args({ kind: 'task', task: 'assembled', done: true }, refs.get('A')), other)).error?.code, '42501')
const guestRead = await guest.from('orders').select('id')
assert.ok(guestRead.error || guestRead.data.length === 0)
const directInsert = await manager.from('order_events').insert({})
assert.equal(directInsert.error?.code, '42501')
checks.isolation = { foreignOrders: 0, foreignEvents: 0, guestVisible: 0, directEventsRejected: directInsert.error.code }

await apply('A', { kind: 'status', status: 'assembling' })
const photoCommandId = randomUUID()
const photoKey = `${auditWorkspace}/${refs.get('A').order_id}/${actor}/${photoCommandId}`
const photo = args({ kind: 'photo', key: photoKey }, refs.get('A'), photoCommandId)
assert.equal((await rpc(photo)).error?.code, 'FL404')
const bytes = await readFile(new URL('../public/icon-192.png', import.meta.url))
value(await manager.storage.from('bouquets').upload(photoKey, bytes, { contentType: 'image/png' }))
assert.ok((await manager.storage.from('bouquets').download(photoKey)).error)
refs.set('A', value(await rpc(photo)))
assert.equal((await value(await manager.storage.from('bouquets').download(photoKey)).arrayBuffer()).byteLength, bytes.length)
assert.ok((await other.storage.from('bouquets').download(photoKey)).error)
checks.photo = { beforeAttachmentReadable: false, attachedReadable: true, foreignReadable: false }

for (const [label, additional, delivery] of [['A', 200_000, true], ['B', 150_000, true], ['C', 300_000, false]]) {
  if (label !== 'A') await apply(label, { kind: 'status', status: 'assembling' })
  await apply(label, { kind: 'task', task: 'assembled', done: true })
  await apply(label, { kind: 'status', status: 'ready' })
  if (delivery) {
    await apply(label, { kind: 'task', task: 'courier', done: true })
    await apply(label, { kind: 'status', status: 'transit' })
  }
  await apply(label, { kind: 'payment', prepayment: fixture.find(row => row[0] === label)[1].prepayment_minor, additional })
  if (label === 'B') assert.ok((await rpc(args({ kind: 'status', status: 'completed' }, refs.get(label)))).error)
  await apply(label, { kind: 'status', status: 'completed', confirmDebt: label === 'B' })
}
await apply('D', { kind: 'status', status: 'cancelled', reason: 'Учебная проверка' })
await apply('E', { kind: 'edit', input: { ...fixture[4][1], channel: 'other' } })

// Set cohort boundaries on synthetic rows only. Workflow events above came from the RPC.
for (const [label, , created_at] of fixture) {
  const id = refs.get(label).order_id
  value(await admin.from('orders').update({ created_at }).eq('workspace_id', auditWorkspace).eq('id', id))
  value(await admin.from('order_events').update({ occurred_at: created_at }).eq('workspace_id', auditWorkspace).eq('order_id', id).eq('type', 'order.created'))
}

const orders = value(await manager.from('orders').select('id,created_at,status,channel,total_minor,prepayment_minor,additional_paid_minor,scheduled_start_at,scheduled_end_at,fulfillment_type,checklist,photo_required,photo_key'))
const rawEvents = value(await admin.from('order_events').select('*').eq('workspace_id', auditWorkspace).order('id'))
const firstEvent = rawEvents[0]
const { id: _id, ...repeatEvent } = firstEvent
const duplicate = await admin.from('order_events').insert(repeatEvent)
assert.equal(duplicate.error?.code, '23505')
assert.equal(value(await manager.from('order_events').select('id')).length, rawEvents.length)
checks.duplicate = { conflictingRow: duplicate.error.code, eventCount: rawEvents.length }
const orderAlias = new Map(Array.from(refs.entries(), ([label, ref]) => [ref.order_id, label]))
const allowed = ['channel', 'fulfillment_type', 'scheduled_start_at', 'due_at', 'courier_called_at', 'photo_required', 'photo_sent_at']
const dataset = { timezone: 'Europe/Moscow', scope: 'Изолированное учебное пространство. Границы дат создания заданы при подготовке контрольных записей.',
  orders: orders.map(({ id, photo_key, ...fields }) => ({ order_id: orderAlias.get(id), ...fields, has_photo: !!photo_key })).sort((a, b) => a.order_id.localeCompare(b.order_id)),
  events: rawEvents.map((event, index) => ({ event_id: index + 1, order_id: orderAlias.get(event.order_id), type: event.type, occurred_at: event.occurred_at,
    payload: Object.fromEntries(allowed.filter(key => key in event.payload).map(key => [key, event.payload[key]])) })),
}
await save('orders-events.json', dataset)
const independent = Object.fromEntries(Object.entries(periods).map(([name, period]) => [name, recalculate(dataset, period)]))
assert.deepEqual(independent.main, { created: 5, eligible: 4, completed: 3, total: 1_370_000, paid: 920_000, balance: 450_000, average: 342_500,
  distribution: { site: 2, vk: 1, max: 1, other: 1 }, timely: 1, deliveries: 2 })
assert.deepEqual(recalculate({ ...dataset, events: [...dataset.events, ...dataset.events] }, periods.main), independent.main)
await save('independent-totals.json', independent)

const labels = ['Создано заказов','Доля завершённых','Стоимость заказов','Получено оплат','Остаток к оплате','Средний чек','Курьер вызван до начала доставки']
const normalize = (text) => text.replace(/\s/g, '')
const amount = (minor) => `${(minor / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}₽`
const percentage = (n, d) => d ? `${(n * 100 / d).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : '—'
const expected = tx => [String(tx.created), percentage(tx.completed, tx.eligible), ...[tx.total, tx.paid, tx.balance, tx.average].map(n => tx.eligible ? amount(n) : '—'), percentage(tx.timely, tx.deliveries)].map(normalize)
const ui = {}
let browser
const server = await createServer({ envDir: false, server: { host: '127.0.0.1', port: 5182, strictPort: true } })
await server.listen()
try {
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage(labelRecheck
    ? { viewport: { width: 1120, height: 900 } }
    : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await page.goto('http://127.0.0.1:5182/')
  await page.getByLabel('Электронная почта').fill(email)
  await page.getByLabel('Пароль').fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await page.getByRole('heading', { name: 'Сегодня' }).waitFor()
  await page.goto(`http://127.0.0.1:5182/orders/${refs.get('A').order_id}`)
  await page.getByText('Выполнен', { exact: true }).waitFor()
  await page.getByAltText('Фотография букета из заказа').waitFor()
  await page.getByText('Оплачен', { exact: true }).waitFor()
  if (!labelRecheck) await writeFile(new URL('completed-order.png', evidence), await page.screenshot({ fullPage: true }))
  await page.getByRole('link', { name: 'Аналитика' }).click()
  await page.getByRole('heading', { name: 'Аналитика' }).waitFor()
  const from = page.getByLabel('Создано с', { exact: true })
  const to = page.getByLabel('По дату', { exact: true })
  const readDashboard = async () => ({
    metrics: (await page.locator('.metric > strong').allTextContents()).map(normalize),
    channels: (await page.locator('.chart-row > strong').allTextContents()).map(Number),
    shares: await page.locator('.chart-track > span').evaluateAll(bars => bars.map(bar => parseFloat(bar.style.width))),
  })
  const choose = async ([start, end]) => { await from.fill(start); await to.fill(end) }
  for (const [name, period] of Object.entries(periods)) {
    await choose(period)
    const current = await readDashboard()
    assert.deepEqual(await page.locator('.metric h2').allTextContents(), labels, `Dashboard labels for ${name}`)
    assert.deepEqual(current.metrics, expected(independent[name]), `Dashboard metrics for ${name}`)
    assert.deepEqual(current.channels, Object.values(independent[name].distribution), `Dashboard channels for ${name}`)
    current.shares.forEach((share, index) => {
      const expectedShare = independent[name].created ? current.channels[index] / independent[name].created * 100 : 0
      assert.ok(Math.abs(share - expectedShare) < 0.001, `Dashboard bar width for ${name}`)
    })
    ui[name] = { period, ...current }
    if (name === 'main' || (!labelRecheck && name === 'empty')) {
      await to.blur()
      await writeFile(new URL(`analytics-${name}.png`, evidence), await page.screenshot({ fullPage: true }))
    }
  }
  await choose(['2026-12-07', '2026-12-06'])
  await page.getByRole('alert').getByText(/Конечная дата/).waitFor()
  assert.equal(await page.locator('.metric').count(), 0)
  ui.invalid = { cards: 0, warning: true }
  let repeatedBatches = 0
  await page.route(/\/rest\/v1\/order_events\?/, async route => {
    const response = await route.fetch()
    const events = await response.json()
    if (events.length) repeatedBatches++
    await route.fulfill({ response, json: [...events, ...events] })
  })
  await page.reload()
  await page.getByRole('heading', { name: 'Аналитика' }).waitFor()
  await choose(periods.main)
  ui.repeated = await readDashboard()
  assert.deepEqual(ui.repeated.metrics, ui.main.metrics)
  assert.deepEqual(ui.repeated.channels, ui.main.channels)
  assert.ok(repeatedBatches > 0)
  checks.dashboard = { periods: 5, barWidthsVerified: true, invalidRangeRejected: true, repeatedBatches, repeatedEventsUnchanged: true }
} finally {
  await browser?.close()
  await server.close()
}
await save('dashboard-observed.json', { labels, chartLabels: ['Сайт','ВКонтакте','MAX','Другое'], results: ui })
await save('audit-checks.json', checks)
console.log(JSON.stringify(checks, null, 2))
