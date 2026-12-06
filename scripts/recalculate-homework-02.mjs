import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const periods = {
  main: ['2026-12-06', '2026-12-06'],
  before: ['2026-12-05', '2026-12-05'],
  after: ['2026-12-07', '2026-12-07'],
  empty: ['2026-12-08', '2026-12-08'],
  range: ['2026-12-05', '2026-12-07'],
}

// For these fixed audit dates, Moscow is UTC+03:00.
export function recalculate(data, [from, to]) {
  const start = Date.parse(`${from}T00:00:00+03:00`)
  const end = Date.parse(`${to}T00:00:00+03:00`) + 86_400_000
  const cohort = data.orders.filter(({ created_at }) => Date.parse(created_at) >= start && Date.parse(created_at) < end)
  const values = { created: cohort.length, eligible: 0, completed: 0, total: 0, paid: 0, balance: 0, average: null,
    distribution: { site: 0, vk: 0, max: 0, other: 0 }, timely: 0, deliveries: 0 }
  const events = [...new Map(data.events.map(event => [event.event_id, event])).values()]
  for (const order of cohort) {
    const history = events.filter(event => event.order_id === order.order_id)
    const origin = history.find(event => event.type === 'order.created')?.payload.channel ?? order.channel
    values.distribution[origin]++
    if (order.status === 'cancelled') continue
    values.eligible++
    values.total += order.total_minor
    values.paid += order.prepayment_minor + order.additional_paid_minor
    values.completed += Number(order.status === 'completed')
    const completion = history.find(event => event.type === 'order.completed')?.payload
    if (completion?.fulfillment_type !== 'delivery' || !completion.scheduled_start_at) continue
    values.deliveries++
    if (completion.courier_called_at && Date.parse(completion.courier_called_at) <= Date.parse(completion.scheduled_start_at)) values.timely++
  }
  values.balance = values.total - values.paid
  if (values.eligible) values.average = Math.floor(values.total / values.eligible + 0.5)
  return values
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = JSON.parse(await readFile(new URL('../docs/homework-02-evidence/orders-events.json', import.meta.url), 'utf8'))
  const report = Object.fromEntries(Object.entries(periods).map(([name, period]) => [name, recalculate(data, period)]))
  console.log(JSON.stringify(report, null, 2))
}
