import { dateKey, due, warnings, type Order } from './domain'

export const priorityGroups = ['overdue', 'attention', 'active', 'cancelled', 'completed'] as const
export type OrderPriority = typeof priorityGroups[number]
export const priorityLabels: Record<OrderPriority, string> = {
  overdue: 'Просроченные', attention: 'Требуют внимания', active: 'Остальные активные', cancelled: 'Отменённые', completed: 'Выполненные',
}
export const priorityFilters = ['all', 'attention', 'overdue', 'completed'] as const
export type PriorityFilter = typeof priorityFilters[number]

export interface ListedOrder {
  order: Order
  day: string
  alerts: ReturnType<typeof warnings>
  priority: OrderPriority
}

export function listOrder(order: Order, now: Date, zone: string): ListedOrder {
  const alerts = warnings(order, now).sort((a, b) => Number(b.urgent) - Number(a.urgent))
  let priority: OrderPriority = 'active'
  if (order.status === 'cancelled' || order.status === 'completed') priority = order.status
  else if (alerts.some(alert => alert.urgent)) priority = 'overdue'
  else if (alerts.length) priority = 'attention'
  return { order, day: dateKey(order.scheduled_start_at, zone), priority, alerts }
}

function byDeadline(a: ListedOrder, b: ListedOrder) {
  return Date.parse(due(a.order)) - Date.parse(due(b.order)) || a.order.number - b.order.number
}

export function groupAgenda(entries: ListedOrder[], selected: string, today: string) {
  const groups: Record<OrderPriority, ListedOrder[]> = { overdue: [], attention: [], active: [], cancelled: [], completed: [] }
  const previousOverdue: ListedOrder[] = []
  for (const entry of entries) {
    if (entry.day === selected) groups[entry.priority].push(entry)
    else if (entry.priority === 'overdue' && entry.day < today) previousOverdue.push(entry)
  }
  for (const group of priorityGroups) groups[group].sort(byDeadline)
  return { groups, previousOverdue: previousOverdue.sort(byDeadline) }
}

export function groupOrderDates(entries: ListedOrder[]) {
  const dates = new Map<string, ListedOrder[]>()
  for (const entry of entries) {
    if (!dates.has(entry.day)) dates.set(entry.day, [])
    dates.get(entry.day)?.push(entry)
  }
  for (const group of dates.values()) {
    group.sort((a, b) => priorityGroups.indexOf(a.priority) - priorityGroups.indexOf(b.priority) || byDeadline(a, b))
  }
  return [...dates].sort(([a], [b]) => a.localeCompare(b))
}
