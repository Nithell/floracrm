import { describe, expect, it } from 'vitest'
import { aggregate, applyCommand, completion, dateKey, localInstant, parseMoney, taskDone, validateOrder, warnings, type Order, type OrderEvent } from '../src/domain'

const now = '2026-12-06T12:00:00.000Z'
const delivery: Order = { id: 'test', workspace_id: 'workspace', number: 100, version: 1, status: 'new', channel: 'vk', bouquet_description: 'Учебный букет', fulfillment_type: 'delivery', scheduled_start_at: now,
  scheduled_end_at: '2026-12-06T13:00:00.000Z', customer_name: 'Учебный клиент', customer_phone: '+12025550114', recipient_name: 'Учебный получатель', recipient_phone: '+12025550115', delivery_address: 'Учебная улица, 1',
  card_text: 'С праздником!', comments: '', photo_required: true, total_minor: 350000, prepayment_minor: 150000, additional_paid_minor: 0, created_at: now, updated_at: now, cancel_reason: '', checklist: {}, photo_key: null }

describe('Правила заказа', () => {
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
