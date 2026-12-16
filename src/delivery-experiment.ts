import type { Order, OrderEvent } from './domain'

export type ExperimentAssignment = {
  group: 'A' | 'B'
  delivery_type: 'urgent' | 'scheduled'
  reminder_planned_at?: string
}

export const experimentGroups = [
  { id: 'A', letter: 'А', label: 'До интеграции', dates: '3–10 декабря', notifications: 'Уведомления отключены' },
  { id: 'B', letter: 'Б', label: 'После интеграции', dates: '11–16 декабря', notifications: 'Сборка и напоминание за 20 минут включены по сценарию' },
] as const
export const experimentTypes = [{ id: 'urgent', label: 'Срочные' }, { id: 'scheduled', label: 'Ко времени' }] as const

export function experimentDeliveries(orders: Order[], events: OrderEvent[]) {
  const assignments = new Map<string, ExperimentAssignment>()
  const timeline = new Map<string, { photo?: string; delivered?: string }>()
  for (const event of events) {
    if (event.type === 'demo.experiment_assigned' && event.payload.experiment) {
      assignments.set(event.order_id, event.payload.experiment)
    } else if (event.type === 'photo.attached' || event.type === 'demo.photo_uploaded' || event.type === 'order.completed') {
      const current = timeline.get(event.order_id) ?? {}
      const field = event.type === 'order.completed' ? 'delivered' : 'photo'
      if (!current[field] || Date.parse(event.occurred_at) > Date.parse(current[field])) current[field] = event.occurred_at
      timeline.set(event.order_id, current)
    }
  }
  return orders.flatMap(order => {
    const assignment = assignments.get(order.id)
    if (!assignment || order.fulfillment_type !== 'delivery' || order.status === 'cancelled') return []
    return [{
      order, assignment, assembled: order.checklist.assembled, sent: order.checklist.sent,
      courier: order.checklist.courier, ...timeline.get(order.id),
    }]
  }).sort((a, b) => Date.parse(a.order.scheduled_start_at) - Date.parse(b.order.scheduled_start_at))
}

export type ExperimentDelivery = ReturnType<typeof experimentDeliveries>[number]

function minutes(later?: string | null, earlier?: string | null) {
  const diff = (Date.parse(later ?? '') - Date.parse(earlier ?? '')) / 60_000
  return Number.isFinite(diff) ? diff : null
}

function median(values: number[]) {
  if (!values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function experimentMetrics(deliveries: ExperimentDelivery[]) {
  const urgent = deliveries.flatMap(row => {
    const elapsed = minutes(row.courier, row.assembled)
    return row.assignment.delivery_type === 'urgent' && elapsed !== null && elapsed >= 0 ? [elapsed] : []
  })
  const margins = deliveries.flatMap(row => {
    const margin = minutes(row.order.scheduled_start_at, row.courier)
    return row.assignment.delivery_type === 'scheduled' && margin !== null ? [margin] : []
  })
  const actual = deliveries.flatMap(row => {
    if (row.order.status !== 'completed') return []
    const delay = minutes(row.delivered, row.order.scheduled_end_at)
    return delay === null ? [] : [delay]
  })
  return {
    orders: deliveries.length, urgentMedian: median(urgent), urgentCount: urgent.length,
    marginMedian: median(margins), beforeSlot: margins.filter(value => value > 0).length, slotsWithCall: margins.length,
    delivered: actual.length, late: actual.filter(value => value > 0).length,
  }
}

export function experimentDelay(row: ExperimentDelivery) {
  return row.order.status === 'completed' ? minutes(row.delivered, row.order.scheduled_end_at) : null
}
