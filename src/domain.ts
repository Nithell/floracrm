export const channels = { site: 'Сайт', vk: 'ВКонтакте', max: 'MAX', other: 'Другое' } as const
export const statuses = { new: 'Новый', assembling: 'В сборке', ready: 'Готов', transit: 'В доставке', completed: 'Выполнен', cancelled: 'Отменён' } as const
export const displayedStatuses = {
  new: statuses.new, assembling: statuses.assembling, assembled: 'Собран',
  ready: statuses.ready, transit: statuses.transit, completed: statuses.completed, cancelled: statuses.cancelled,
} as const
export const fulfillment = { delivery: 'Доставка', pickup: 'Самовывоз' } as const
export const paymentLabels = { unpaid: 'Не оплачен', partial: 'Предоплата', paid: 'Оплачен' } as const
export const taskLabels = { assembled: 'Букет собран', card: 'Открытка подписана', uploaded: 'Фото загружено', sent: 'Фото отправлено клиенту', courier: 'Курьер вызван', handed: 'Заказ передан курьеру или покупателю' } as const

export type Channel = keyof typeof channels
export type Status = keyof typeof statuses
export function displayedStatus(status: Status, assembled: boolean): keyof typeof displayedStatuses {
  return status === 'assembling' && assembled ? 'assembled' : status
}
export type Task = keyof typeof taskLabels
export type ManualTask = Exclude<Task, 'uploaded' | 'handed'>
export interface Workspace { id: string; name: string; kind: 'demo' | 'work'; timezone: string; pickup_address: string; role: 'owner' | 'manager' | 'florist' }
export interface OrderInput {
  channel: Channel; bouquet_description: string; fulfillment_type: keyof typeof fulfillment;
  scheduled_start_at: string; scheduled_end_at: string | null;
  customer_name: string; customer_phone: string; recipient_name: string; recipient_phone: string;
  delivery_address: string; card_text: string; comments: string; photo_required: boolean;
  total_minor: number; prepayment_minor: number; additional_paid_minor: number;
}
export interface Order extends OrderInput {
  id: string; workspace_id: string; number: number; status: Status; created_at: string; updated_at: string;
  version: number; cancel_reason: string; checklist: Partial<Record<ManualTask | 'handed' | 'demo_photo_uploaded_at', string>>; photo_key: string | null;
  reference_photo_key?: string | null;
}
export interface Completion { fulfillment_type: OrderInput['fulfillment_type']; courier_called_at: string | null; scheduled_start_at: string; due_at: string; photo_required: boolean; photo_sent_at: string | null }
export interface OrderEvent { order_id: string; type: string; occurred_at: string; payload: Partial<Completion> & { channel?: Channel } }
export type Command = { kind: 'create' | 'edit'; input: OrderInput; reference?: string }
  | { kind: 'status'; status: Status; reason?: string; confirmDebt?: boolean }
  | { kind: 'payment'; prepayment: number; additional: number }
  | { kind: 'task'; task: ManualTask; done: boolean }
  | { kind: 'photo'; key: string }

export const maxMoney = 100_000_000_00
export const money = (minor: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100)
export const paid = (o: OrderInput) => o.prepayment_minor + o.additional_paid_minor
export const balance = (o: OrderInput) => o.total_minor - paid(o)
export const paymentStatus = (o: OrderInput) => balance(o) === 0 ? 'paid' : paid(o) ? 'partial' : 'unpaid'
export const terminal = (o: Order) => o.status === 'completed' || o.status === 'cancelled'
export const due = (o: OrderInput) => o.scheduled_end_at || o.scheduled_start_at

export function parseMoney(value: string) {
  const cleaned = value.trim().replaceAll(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN
  const [whole, fraction = ''] = cleaned.split('.')
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return minor <= maxMoney ? minor : NaN
}

export function dateKey(instant: Date | string, zone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant))
}
export function timeKey(instant: Date | string, zone: string) {
  return new Intl.DateTimeFormat('ru-RU', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(instant))
}
export function localInstant(date: string, time: string, zone: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return ''
  const target = Date.parse(`${date}T${time}:00Z`)
  if (!Number.isFinite(target)) return ''
  let guess = target
  for (let i = 0; i < 3; i++) {
    const displayed = Date.parse(`${dateKey(new Date(guess), zone)}T${timeKey(new Date(guess), zone)}:00Z`)
    if (displayed === target) return new Date(guess).toISOString()
    guess += target - displayed
  }
  return ''
}
export const dateObject = (date: string) => new Date(`${date}T12:00:00Z`)
export function plusDays(date: string, days: number) {
  const value = dateObject(date)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}
export function calendarStart(date: string) { return plusDays(date, -((dateObject(date).getUTCDay() + 6) % 7)) }
export function formatDay(date: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('ru-RU', { ...options, timeZone: 'UTC' }).format(dateObject(date))
}

export const normalizePhone = (value: string) => {
  if (!/^\+?[\d\s().-]*$/.test(value.trim())) return ''
  let digits = value.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('8') && !value.trim().startsWith('+')) digits = `7${digits.slice(1)}`
  return digits ? `+${digits}` : ''
}

export function validateOrder(o: OrderInput): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!(o.channel in channels)) errors.channel = 'Выберите канал'
  if (!(o.fulfillment_type in fulfillment)) errors.fulfillment_type = 'Выберите способ получения'
  if (!o.bouquet_description.trim()) errors.bouquet_description = 'Опишите букет'
  if (!o.customer_name.trim()) errors.customer_name = 'Укажите имя заказчика'
  if (!/^\+[1-9]\d{9,14}$/.test(o.customer_phone)) errors.customer_phone = 'Укажите телефон с кодом страны'
  if (!Number.isFinite(Date.parse(o.scheduled_start_at))) errors.scheduled_start_at = 'Укажите дату и время'
  if (o.fulfillment_type === 'delivery') {
    if (!o.recipient_name.trim()) errors.recipient_name = 'Укажите имя получателя'
    if (!o.delivery_address.trim()) errors.delivery_address = 'Укажите адрес доставки'
    if (!o.recipient_phone) errors.recipient_phone = 'Укажите телефон получателя'
    if (!o.scheduled_end_at || !Number.isFinite(Date.parse(o.scheduled_end_at)) || Date.parse(o.scheduled_end_at) <= Date.parse(o.scheduled_start_at)) errors.scheduled_end_at = 'Окончание должно быть позже начала'
  }
  if (o.recipient_phone && !/^\+[1-9]\d{9,14}$/.test(o.recipient_phone)) errors.recipient_phone = 'Укажите телефон с кодом страны'
  const lengths = { bouquet_description: 500, customer_name: 100, recipient_name: 100, delivery_address: 300, card_text: 500, comments: 1000 } as const
  for (const [field, limit] of Object.entries(lengths)) {
    if (o[field as keyof typeof lengths].length > limit) errors[field] = `Не более ${limit} символов`
  }
  if (!Number.isInteger(o.total_minor) || o.total_minor <= 0 || o.total_minor > maxMoney) errors.total_minor = 'Укажите стоимость больше нуля с точностью до копейки'
  if (!Number.isInteger(o.prepayment_minor) || o.prepayment_minor < 0 || o.prepayment_minor > maxMoney) errors.prepayment_minor = 'Укажите неотрицательную сумму с точностью до копейки'
  if (!Number.isInteger(o.additional_paid_minor) || o.additional_paid_minor < 0 || o.additional_paid_minor > maxMoney) errors.additional_paid_minor = 'Укажите неотрицательную сумму с точностью до копейки'
  if (paid(o) > o.total_minor) errors.additional_paid_minor = 'Оплата превышает стоимость заказа'
  return errors
}

const demoPhotoRecorded = (o: Order) => o.status === 'completed' && Boolean(o.checklist.demo_photo_uploaded_at)

export function tasks(o: Order): Task[] {
  const demoPhoto = demoPhotoRecorded(o)
  return ['assembled', ...(o.card_text ? ['card' as const] : []), ...(o.photo_required || o.photo_key || demoPhoto ? ['uploaded' as const] : []),
    ...(o.photo_required || demoPhoto ? ['sent' as const] : []), ...(o.fulfillment_type === 'delivery' ? ['courier' as const] : []), 'handed']
}
export const taskDone = (o: Order, t: Task) => t === 'uploaded' ? Boolean(o.photo_key) || demoPhotoRecorded(o) : Boolean(o.checklist[t])
export const preparation = (o: Order) => tasks(o).filter(t => t !== 'courier' && t !== 'handed')

export function warnings(o: Order, now: Date) {
  if (terminal(o)) return []
  const start = Date.parse(o.scheduled_start_at)
  const end = Date.parse(due(o))
  const remaining = start - now.getTime()
  const alerts: { text: string; urgent: boolean }[] = []
  if (now.getTime() > end) alerts.push({ text: 'Срок выполнения прошёл', urgent: true })
  if (o.fulfillment_type === 'delivery' && o.status !== 'transit' && remaining <= 3_600_000 && !taskDone(o, 'courier')) {
    alerts.push({ text: remaining < 0 ? 'Вызов курьера просрочен' : 'Нужно вызвать курьера', urgent: remaining < 0 })
  }
  if (remaining <= 1_800_000) {
    const actions: Record<string, string> = { assembled: 'собрать букет', card: 'подписать открытку', uploaded: 'загрузить фото', sent: 'отправить фото клиенту' }
    const pending = preparation(o).filter(t => !taskDone(o, t)).map(t => actions[t])
    if (pending.length) alerts.push({ text: `${remaining < 0 ? 'Просрочено' : 'Нужно'}: ${pending.join(', ')}`, urgent: remaining < 0 })
    if (!taskDone(o, 'handed') && o.status === 'ready') {
      alerts.push({ text: now.getTime() > end ? 'Передача заказа просрочена' : 'Нужно передать заказ', urgent: now.getTime() > end })
    }
  }
  return alerts
}

export const actions: Partial<Record<Status, string>> = { assembling: 'Начать сборку', ready: 'Букет готов', transit: 'Передать курьеру', completed: 'Завершить заказ' }
export function nextStatus(o: Order): Status | undefined {
  if (o.status === 'new') return 'assembling'
  if (o.status === 'assembling') return 'ready'
  if (o.status === 'ready') return o.fulfillment_type === 'delivery' ? 'transit' : 'completed'
  if (o.status === 'transit') return 'completed'
}

export function applyCommand(current: Order, command: Command, now: string): Order {
  const o = { ...current, checklist: { ...current.checklist } }
  switch (command.kind) {
    case 'create':
    case 'edit': {
      const input = command.input
      if (terminal(o)) throw new Error('Редактирование закрытого заказа недоступно')
      const error = Object.values(validateOrder(input))[0]
      if (error) throw new Error(error)
      const methodChanged = input.fulfillment_type !== o.fulfillment_type
      const scheduleChanged = Date.parse(input.scheduled_start_at) !== Date.parse(o.scheduled_start_at) || (input.scheduled_end_at ? Date.parse(input.scheduled_end_at) : null) !== (o.scheduled_end_at ? Date.parse(o.scheduled_end_at) : null) || input.delivery_address !== o.delivery_address
      const prepChanged = input.card_text !== o.card_text || input.photo_required !== o.photo_required || input.bouquet_description !== o.bouquet_description
      if (o.status === 'transit' && (scheduleChanged || methodChanged || prepChanged)) throw new Error('Подготовка и расписание зафиксированы после передачи')
      if (o.status === 'ready' && (prepChanged || methodChanged)) throw new Error('Сначала верните заказ в сборку')
      if (methodChanged || scheduleChanged) delete o.checklist.courier
      if (input.card_text !== o.card_text) delete o.checklist.card
      if (input.bouquet_description !== o.bouquet_description) delete o.checklist.assembled
      if (!input.photo_required) delete o.checklist.sent
      Object.assign(o, input)
      break
    }
    case 'payment':
      if (o.status === 'cancelled') throw new Error('Заказ отменён')
      if (o.status === 'completed' && (command.prepayment !== o.prepayment_minor || command.additional < o.additional_paid_minor)) throw new Error('После закрытия можно только увеличить доплату')
      o.prepayment_minor = command.prepayment
      o.additional_paid_minor = command.additional
      if (Object.keys(validateOrder(o)).length) throw new Error('Проверьте суммы оплаты')
      break
    case 'task':
      if (terminal(o) || o.status === 'transit' || (o.status === 'ready' && command.task !== 'courier')) throw new Error('Эту задачу сейчас нельзя изменить')
      if (!tasks(o).includes(command.task) || (command.task === 'sent' && command.done && !o.photo_key)) throw new Error('Сначала загрузите фотографию или проверьте применимость задачи')
      if (command.done) o.checklist[command.task] ??= now
      else delete o.checklist[command.task]
      break
    case 'photo':
      if (o.status !== 'new' && o.status !== 'assembling') throw new Error('Фото можно изменить во время подготовки заказа')
      if (o.photo_key !== command.key) {
        delete o.checklist.sent
        o.checklist.assembled ??= now
      }
      o.photo_key = command.key
      break
    case 'status':
      if (o.status === command.status) break
      if (terminal(o)) throw new Error('Заказ уже закрыт')
      if (command.status === 'cancelled') {
        if (!command.reason?.trim() || command.reason.trim().length > 500) throw new Error('Укажите причину отмены до 500 символов')
        o.cancel_reason = command.reason.trim()
      } else if (command.status !== nextStatus(o) && !(o.status === 'ready' && command.status === 'assembling')) {
        throw new Error('Этот переход статуса недоступен')
      }
      if (command.status === 'ready' && preparation(o).some(t => !taskDone(o, t))) throw new Error('Отметьте обязательные задачи подготовки')
      if (command.status === 'transit' && !o.checklist.courier) throw new Error('Сначала отметьте вызов курьера')
      if (command.status === 'completed' && balance(o) > 0 && !command.confirmDebt) throw new Error('Подтвердите закрытие с остатком к оплате')
      if (command.status === 'transit' || (command.status === 'completed' && o.fulfillment_type === 'pickup')) o.checklist.handed = now
      o.status = command.status
      break
  }
  if (o.status === 'new' && o.checklist.assembled && (!current.checklist.assembled || o.photo_key !== current.photo_key)) o.status = 'assembling'
  if (command.kind === 'create' || JSON.stringify(o) !== JSON.stringify(current)) {
    o.version++
    o.updated_at = now
  }
  return o
}

export function completion(o: Order): Completion {
  return { fulfillment_type: o.fulfillment_type, courier_called_at: o.checklist.courier ?? null, scheduled_start_at: o.scheduled_start_at,
    due_at: due(o), photo_required: o.photo_required, photo_sent_at: o.checklist.sent ?? null }
}

export function aggregate(orders: Order[], events: OrderEvent[]) {
  const created = new Map(events.filter(e => e.type === 'order.created').map(e => [e.order_id, e.payload.channel]))
  const completed = new Map(events.filter(e => e.type === 'order.completed').map(e => [e.order_id, e.payload]))
  const active = orders.filter(o => o.status !== 'cancelled')
  const distribution = { site: 0, vk: 0, max: 0, other: 0 }
  for (const o of orders) distribution[created.get(o.id) ?? o.channel]++
  const deliveryEvents = active.flatMap(o => {
    const e = completed.get(o.id)
    return e?.fulfillment_type === 'delivery' && e.scheduled_start_at ? [e] : []
  })
  const timely = deliveryEvents.filter(e => e.courier_called_at && Date.parse(e.courier_called_at) <= Date.parse(e.scheduled_start_at!)).length
  const total = active.reduce((sum, o) => sum + o.total_minor, 0)
  return { created: orders.length, completed: active.filter(o => o.status === 'completed').length, eligible: active.length,
    total, paid: active.reduce((sum, o) => sum + paid(o), 0), balance: active.reduce((sum, o) => sum + balance(o), 0),
    average: active.length ? Math.round(total / active.length) : null, distribution, timely, deliveries: deliveryEvents.length }
}
