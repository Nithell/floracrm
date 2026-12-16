import { describe, expect, it } from 'vitest'
import { aggregate, applyCommand, completion, dateKey, localInstant, parseMoney, taskDone, tasks, validateOrder, warnings, type Order, type OrderEvent } from '../src/domain'
import { groupAgenda, groupOrderDates, listOrder, priorityGroups } from '../src/order-priority'

const now = '2026-12-06T12:00:00.000Z'
const delivery: Order = { id: 'test', workspace_id: 'workspace', number: 100, version: 1, status: 'new', channel: 'vk', bouquet_description: 'Учебный букет', fulfillment_type: 'delivery', scheduled_start_at: now,
  scheduled_end_at: '2026-12-06T13:00:00.000Z', customer_name: 'Учебный клиент', customer_phone: '+12025550114', recipient_name: 'Учебный получатель', recipient_phone: '+12025550115', delivery_address: 'Учебная улица, 1',
  card_text: 'С праздником!', comments: '', photo_required: true, total_minor: 350000, prepayment_minor: 150000, additional_paid_minor: 0, created_at: now, updated_at: now, cancel_reason: '', checklist: {}, photo_key: null }

describe('Правила заказа', () => {
  it('показывает полный чек-лист завершённой учебной доставки без файла фотографии', () => {
    const sample: Order = { ...delivery, status: 'completed', card_text: '', photo_required: false,
      checklist: { assembled: now, demo_photo_uploaded_at: now, sent: now, courier: now, handed: now } }
    expect(tasks(sample)).toEqual(['assembled', 'uploaded', 'sent', 'courier', 'handed'])
    expect(tasks(sample).every(task => taskDone(sample, task))).toBe(true)
    expect(taskDone({ ...sample, status: 'assembling' }, 'uploaded')).toBe(false)
    expect(taskDone({ ...sample, checklist: {} }, 'uploaded')).toBe(false)
  })
  it('проверяет суммы, адрес и окно доставки', () => {
    expect(parseMoney('1 234,05')).toBe(123405)
    expect(parseMoney('3.141')).toBeNaN()
    expect(validateOrder(delivery)).toEqual({})
    expect(validateOrder({ ...delivery, additional_paid_minor: 300000, delivery_address: '', scheduled_end_at: now })).toMatchObject({ additional_paid_minor: expect.any(String), delivery_address: expect.any(String), scheduled_end_at: expect.any(String) })
  })
  it('применяет часовой пояс магазина и границы предупреждений', () => {
    expect(localInstant('2026-12-06', '15:00', 'Europe/Moscow')).toBe(now)
    expect(dateKey('2026-12-06T22:00:00Z', 'Europe/Moscow')).toBe('2026-12-07')
    expect(warnings(delivery, new Date('2026-12-06T10:59:59Z'))).toEqual([])
    expect(warnings(delivery, new Date('2026-12-06T11:00:00Z'))).toHaveLength(1)
    expect(warnings(delivery, new Date('2026-12-06T11:30:00Z'))).toHaveLength(2)
    expect(warnings(delivery, new Date('2026-12-06T13:00:01Z')).every(alert => alert.urgent)).toBe(true)
    expect(warnings({ ...delivery, status: 'completed' }, new Date('2026-12-06T13:01:00Z'))).toEqual([])
  })
  it('закрывает доставку только через применимые действия и подтверждение долга', () => {
    let order = applyCommand(delivery, { kind: 'status', status: 'assembling' }, now)
    expect(() => applyCommand(order, { kind: 'status', status: 'ready' }, now)).toThrow('Отметьте обязательные задачи')
    expect(() => applyCommand(order, { kind: 'task', task: 'sent', done: true }, now)).toThrow()
    order = applyCommand(order, { kind: 'photo', key: 'photo' }, now)
    for (const task of ['assembled', 'card', 'sent'] as const) order = applyCommand(order, { kind: 'task', task, done: true }, now)
    order = applyCommand(order, { kind: 'status', status: 'ready' }, now)
    expect(() => applyCommand(order, { kind: 'status', status: 'transit' }, now)).toThrow('вызов курьера')
    order = applyCommand(order, { kind: 'task', task: 'courier', done: true }, now)
    expect(applyCommand(order, { kind: 'task', task: 'courier', done: true }, now).version).toBe(order.version)
    order = applyCommand(order, { kind: 'status', status: 'transit' }, now)
    expect(taskDone(order, 'handed')).toBe(true)
    expect(() => applyCommand(order, { kind: 'status', status: 'completed' }, now)).toThrow('Подтвердите закрытие')
    order = applyCommand(order, { kind: 'status', status: 'completed', confirmDebt: true }, now)
    expect(completion(order).courier_called_at).toBe(now)
    expect(applyCommand(order, { kind: 'payment', prepayment: 150000, additional: 200000 }, now).additional_paid_minor).toBe(200000)
  })
  it('сбрасывает отметку курьера при переносе и отправку при замене фото', () => {
    const order: Order = { ...delivery, status: 'assembling', checklist: { courier: now, sent: now }, photo_key: 'old' }
    const changed = applyCommand(order, { kind: 'edit', input: { ...delivery, delivery_address: 'Учебная улица, 2' } }, now)
    expect(changed.checklist.courier).toBeUndefined()
    expect(applyCommand(changed, { kind: 'photo', key: 'new' }, now).checklist.sent).toBeUndefined()
  })
  it('считает метрики по заказам и исходным каналам, исключает отменённые из денег', () => {
    const order: Order = { ...delivery, status: 'completed', checklist: { courier: now } }
    const events: OrderEvent[] = [
      { order_id: order.id, occurred_at: now, type: 'order.created', payload: { channel: 'site' } },
      { order_id: order.id, occurred_at: now, type: 'order.completed', payload: completion(order) },
    ]
    const result = aggregate([order, { ...delivery, id: 'cancelled', status: 'cancelled', channel: 'max' }], events)
    expect(result).toMatchObject({ created: 2, eligible: 1, completed: 1, total: 350000, paid: 150000, balance: 200000, average: 350000,
      distribution: { site: 1, max: 1, vk: 0, other: 0 }, timely: 1, deliveries: 1 })
    expect(aggregate([], []).average).toBeNull()
  })
})

describe('Приоритеты заказов', () => {
  const zone = 'Europe/Moscow'
  const at = (time: string) => new Date(`2026-12-06T${time}Z`)

  it('расставляет приоритеты по динамическим порогам и сохраняет все причины', () => {
    expect(listOrder(delivery, at('10:59:59'), zone).priority).toBe('active')
    expect(listOrder(delivery, at('11:00:00'), zone).priority).toBe('attention')
    expect(listOrder(delivery, at('12:00:00'), zone).priority).toBe('attention')
    const overdue = listOrder(delivery, at('12:00:01'), zone)
    expect(overdue.priority).toBe('overdue')
    expect(overdue.alerts.map(alert => alert.text)).toEqual([
      'Вызов курьера просрочен',
      'Просрочено: собрать букет, подписать открытку, загрузить фото, отправить фото клиенту',
    ])
    expect(listOrder(delivery, at('13:00:01'), zone).alerts).toHaveLength(3)
  })

  it('не помечает выполненные и отменённые заказы просроченными', () => {
    expect(listOrder({ ...delivery, status: 'completed' }, at('15:00:00'), zone)).toMatchObject({ priority: 'completed', alerts: [] })
    expect(listOrder({ ...delivery, status: 'cancelled' }, at('15:00:00'), zone)).toMatchObject({ priority: 'cancelled', alerts: [] })
  })

  it('сначала показывает срочные группы, сортирует по сроку и отдельно хранит просрочку прошлых дней', () => {
    const day = '2026-12-06'
    const hours = (day: string, hour: string) => `${day}T${hour}:00Z`
    const item = (number: number, date: string, start: string, end: string, status: Order['status'] = 'new') => listOrder({
      ...delivery, number, status, scheduled_start_at: hours(date, start), scheduled_end_at: hours(date, end),
    }, at('12:00:00'), zone)
    const entries = [item(101, day, '08:00', '11:45'), item(102, day, '09:00', '11:00'), item(103, day, '12:30', '13:00'), item(104, day, '14:00', '15:00'),
      item(105, day, '08:30', '09:00', 'completed'), item(106, '2026-12-05', '08:00', '09:00'), item(107, '2026-12-05', '08:00', '09:00', 'cancelled')]
    const agenda = groupAgenda(entries, day, day)
    const numbers = (items: typeof entries) => items.map(entry => entry.order.number)
    expect(numbers(priorityGroups.flatMap(group => agenda.groups[group]))).toEqual([102, 101, 103, 104, 105])
    expect(numbers(agenda.previousOverdue)).toEqual([106])
    expect(numbers(groupAgenda(entries, '2026-12-05', day).previousOverdue)).toEqual([])
    expect(groupOrderDates(entries).map(([date, orders]) => [date, orders.length])).toEqual([['2026-12-05', 2], [day, 5]])
    expect(numbers(groupOrderDates(entries)[1][1])).toEqual([102, 101, 103, 104, 105])
  })
})
