import { expect, it } from 'vitest'
import { experimentDeliveries, experimentMetrics } from '../src/delivery-experiment'
import type { Order, OrderEvent } from '../src/domain'

const date = '2026-12-16T'
function demoOrder(id: string, courier: string | undefined, delivered: string | undefined, type: 'scheduled' | 'urgent') {
  const order = {
    id, fulfillment_type: 'delivery', status: 'completed', scheduled_start_at: `${date}12:00Z`,
    scheduled_end_at: `${date}13:00Z`, checklist: { assembled: `${date}11:30Z`, courier: courier && date + courier + 'Z' },
  } as Order
  const events: OrderEvent[] = [{
    order_id: id, type: 'demo.experiment_assigned', occurred_at: `${date}10:00Z`,
    payload: { experiment: { group: 'A', delivery_type: type } },
  }]
  if (delivered) events.push({ order_id: id, type: 'order.completed', occurred_at: date + delivered + 'Z', payload: {} })
  return { order, events }
}

it('считает запас со знаком и исключает звонок ровно в начале слота из доли ранних', () => {
  const examples = [
    demoOrder('earlier', '11:45', '13:00', 'scheduled'),
    demoOrder('boundary', '12:00', '13:02', 'scheduled'),
    demoOrder('later', '12:05', '12:59', 'scheduled'),
    demoOrder('missing', undefined, undefined, 'scheduled'),
  ]
  const rows = experimentDeliveries(examples.map(row => row.order), examples.flatMap(row => row.events))
  expect(experimentMetrics(rows)).toMatchObject({ orders: 4, marginMedian: 0, beforeSlot: 1, slotsWithCall: 3, late: 1, delivered: 3, urgentMedian: null })
})

it('считает медиану по срочным и оставляет метрики слотов пустыми', () => {
  const examples = [
    demoOrder('one', '11:43', '13:01', 'urgent'),
    demoOrder('two', '11:50', '12:59', 'urgent'),
    demoOrder('invalid', '11:25', undefined, 'urgent'),
  ]
  const rows = experimentDeliveries(examples.map(row => row.order), examples.flatMap(row => row.events))
  expect(experimentMetrics(rows)).toMatchObject({ orders: 3, urgentMedian: 16.5, urgentCount: 2, slotsWithCall: 0, marginMedian: null, late: 1, delivered: 2 })
})
