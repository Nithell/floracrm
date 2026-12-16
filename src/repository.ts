import { createClient } from '@supabase/supabase-js'
import { applyCommand, completion, dateKey, localInstant, plusDays, type Command, type Order, type OrderEvent, type OrderInput, type Workspace } from './domain'

const localPages = ['pages', 'demo-pages'].includes(import.meta.env.MODE)
const url = localPages ? undefined : import.meta.env.VITE_SUPABASE_URL?.trim()
const key = localPages ? undefined : import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const cloudConfigured = Boolean(url || key || ['classroom-pages', 'telegram-pages'].includes(import.meta.env.MODE))
function configuredClient() {
  if (!url || !key) return null
  try { return createClient(url, key) } catch { return null }
}
export const supabase = configuredClient()
export const localWorkspace: Workspace = { id: 'floracrm-demo-v1', name: 'Цветочная мастерская', kind: 'demo', timezone: 'Europe/Moscow', pickup_address: 'Учебная улица, 1', role: 'owner' }
export const conflict = 'Заказ уже изменён. Откройте актуальную версию и проверьте свои правки.'
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
const fileTypes = ['image/jpeg', 'image/png', 'image/webp']
const bucket = 'bouquets'

export interface Snapshot { orders: Order[]; events: OrderEvent[] }
export type FloristOrder = Pick<Order, 'id' | 'number' | 'bouquet_description' | 'scheduled_start_at' | 'scheduled_end_at' |
  'fulfillment_type' | 'card_text' | 'status' | 'photo_key' | 'reference_photo_key' | 'version'> & { assembled: boolean }
export interface Request { id: string; version: number | null; orderId: string | null; command: Command }
export interface TelegramReceipt {
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'skipped'
  attempted_at: string | null
}
export interface TelegramIntegration {
  enabled(): Promise<boolean>
  setEnabled(enabled: boolean): Promise<boolean>
  receipts(orderId: string): Promise<{ assembled: TelegramReceipt | null; courier: TelegramReceipt | null }>
}
export interface Repository {
  read(): Promise<Snapshot>
  readOrder?(orderId: string): Promise<Order | null>
  write(request: Request, file?: File): Promise<string>
  photo(key: string): Promise<Blob>
  telegram?: TelegramIntegration
}

export function photoError(file: File) {
  if (!fileTypes.includes(file.type)) return 'Выберите изображение JPEG, PNG или WebP.'
  if (!file.size || file.size > 5 * 1024 * 1024) return 'Размер фотографии должен быть от 1 байта до 5 МБ.'
}

export function problem(error: unknown) {
  const item = error as { message?: string; code?: string } | undefined
  if (item?.code === 'FL409') return conflict
  if (item?.code === '42501' || item?.code === 'PGRST301') return 'Нет доступа. Проверьте учётную запись и пространство.'
  if (item?.code === '23514' || item?.code === '23502' || item?.code === '22P02') return 'Проверьте обязательные поля, расписание и суммы заказа.'
  const message = item?.message
  if (message && /[А-Яа-яЁё]/.test(message)) return message
  return 'Не удалось сохранить или загрузить данные. Проверьте подключение и повторите.'
}

export async function listWorkspaces(userId: string): Promise<Workspace[]> {
  if (!supabase) return []
  const { data, error } = await supabase.from('workspace_members').select('role, workspaces!inner(id,name,kind,timezone,pickup_address,created_at)').eq('user_id', userId)
  if (error) throw error
  const memberships = data as unknown as { role: Workspace['role']; workspaces: Omit<Workspace, 'role'> & { created_at: string } }[]
  return memberships.sort((a, b) => Date.parse(a.workspaces.created_at) - Date.parse(b.workspaces.created_at))
    .map(({ role, workspaces: { created_at: _createdAt, ...workspace } }) => ({ ...workspace, role }))
}

export async function listFloristOrders(workspaceId: string, day: string): Promise<FloristOrder[]> {
  if (!supabase) throw new Error('Проверьте параметры Supabase в настройках запуска.')
  const { data, error } = await supabase.rpc('florist_orders_for_day', { p_workspace: workspaceId, p_day: day })
  if (error) throw error
  return data as FloristOrder[]
}

export function cloudRepository(workspace: Workspace, userId: string): Repository {
  if (!supabase) throw new Error('Проверьте параметры Supabase в настройках запуска.')
  const client = supabase
  async function rows<T>(table: string, columns: string) {
    const records: T[] = []
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client.from(table).select(columns).eq('workspace_id', workspace.id).order('id').range(offset, offset + 499)
      if (error) throw error
      records.push(...data as unknown as T[])
      if (data.length < 500) return records
    }
  }
  return {
    telegram: workspace.kind === 'demo' ? {
      async enabled() {
        const { data, error } = await client.from('workspaces').select('telegram_enabled').eq('id', workspace.id).single()
        if (error) throw error
        return data.telegram_enabled
      },
      async setEnabled(enabled) {
        const { data, error } = await client.rpc('set_telegram_enabled', { p_workspace: workspace.id, p_enabled: enabled })
        if (error) throw error
        return data
      },
      async receipts(orderId) {
        const base = () => client.from('telegram_notifications').select('status,attempted_at,order_events!inner(type)')
          .eq('workspace_id', workspace.id).eq('order_id', orderId).order('event_id', { ascending: false }).limit(1)
        const [assembled, courier] = await Promise.all([
          base().neq('order_events.type', 'delivery.courier_reminder_due').maybeSingle(),
          base().eq('order_events.type', 'delivery.courier_reminder_due').maybeSingle(),
        ])
        if (assembled.error || courier.error) throw assembled.error ?? courier.error
        return { assembled: assembled.data as TelegramReceipt | null, courier: courier.data as TelegramReceipt | null }
      },
    } : undefined,
    async read() {
      const [orders, events] = await Promise.all([rows<Order>('orders', '*'), rows<OrderEvent>('order_events', 'order_id,type,occurred_at,payload')])
      return { orders, events }
    },
    async readOrder(orderId) {
      const { data, error } = await client.from('orders').select('*').eq('workspace_id', workspace.id).eq('id', orderId).maybeSingle()
      if (error) throw error
      return data as Order | null
    },
    async write(request, file) {
      const command = request.command
      const hasReference = (command.kind === 'create' || command.kind === 'edit') && Boolean(command.reference)
      const objectKey = `${workspace.id}/${hasReference ? 'reference' : request.orderId}/${userId}/${request.id}`
      const body = command.kind === 'photo' ? { ...command, key: objectKey }
        : hasReference ? { kind: command.kind, input: command.input, reference_key: objectKey } : command
      const commit = () => client.rpc('apply_order_command', {
        p_workspace: workspace.id, p_command_id: request.id, p_order: request.orderId,
        p_version: request.version, p_body: body,
      })
      if (hasReference || (command.kind === 'photo' && file)) {
        if (!file) throw new Error('Выберите фото-референс.')
        const validation = photoError(file)
        if (validation) throw new Error(validation)
        const probe = await commit()
        if (!probe.error) return (probe.data as { order_id: string }).order_id
        if (probe.error.code !== 'FL404') throw probe.error
        const { error } = await client.storage.from(bucket).upload(objectKey, file, { upsert: false, contentType: file.type })
        if (error && !/already exists|duplicate/i.test(error.message) && !('statusCode' in error && String(error.statusCode) === '409')) throw error
      }
      const { data, error } = await commit()
      if (error) throw error
      return (data as { order_id: string }).order_id
    },
    async photo(path) {
      const { data, error } = await client.storage.from(bucket).download(path)
      if (error) throw error
      return data
    },
  }
}

interface LocalState extends Snapshot {
  photos: Record<string, Blob>
  receipts: Record<string, { fingerprint: string; orderId: string }>
}

export function demoOrders(instant: Date, zone = localWorkspace.timezone): Order[] {
  const today = dateKey(instant, zone)
  const make = (number: number, when: string, changes: Partial<Order>): Order => {
    const end = new Date(Date.parse(when) + 60 * 60_000).toISOString()
    return { id: `demo-${number}`, number, workspace_id: localWorkspace.id, version: 1,
      created_at: new Date(instant.getTime() - 3_600_000).toISOString(), updated_at: instant.toISOString(),
      channel: 'site', fulfillment_type: 'delivery', scheduled_start_at: when, scheduled_end_at: end,
      customer_name: 'Учебный клиент', customer_phone: '+12025550114', recipient_name: 'Учебный получатель', recipient_phone: '+12025550115',
      delivery_address: 'Учебная улица, 5', bouquet_description: '', card_text: '', comments: '', photo_required: false,
      total_minor: 350_000, prepayment_minor: 150_000, additional_paid_minor: 0, status: 'new', checklist: {}, cancel_reason: '', photo_key: null,
      ...changes }
  }
  const at = (hours: number, offset = 0) => localInstant(plusDays(today, offset), `${String(hours).padStart(2, '0')}:00`, zone)
  const soon = new Date(instant.getTime() + 25 * 60_000)
  const urgent = dateKey(soon, zone) === today ? soon.toISOString() : instant.toISOString()
  return [
    make(101, at(10), { channel: 'site', customer_name: 'Анна Орлова', bouquet_description: 'Букет из белых пионов', status: 'completed', prepayment_minor: 350_000, checklist: { assembled: at(8), courier: at(9), handed: at(10) }, updated_at: at(11) }),
    make(102, at(12), { channel: 'max', customer_name: 'Мария Волкова', bouquet_description: 'Розы и эвкалипт', fulfillment_type: 'pickup', scheduled_end_at: null, delivery_address: '', status: 'ready', checklist: { assembled: at(9) }, total_minor: 290_000, prepayment_minor: 290_000 }),
    make(103, urgent, { channel: 'vk', customer_name: 'Елена Соколова', bouquet_description: 'Авторский букет «Утро в саду»', card_text: 'С тёплыми пожеланиями!', photo_required: true, status: 'assembling', total_minor: 490_000, prepayment_minor: 200_000 }),
    make(104, at(17), { channel: 'site', customer_name: 'Ольга Миронова', bouquet_description: 'Нежный букет с гортензиями', total_minor: 420_000, prepayment_minor: 0 }),
    make(105, at(14, 1), { channel: 'other', customer_name: 'Ирина Белова', bouquet_description: 'Полевой букет', total_minor: 310_000, prepayment_minor: 0 }),
    make(106, at(13, 3), { channel: 'vk', customer_name: 'Павел Серов', bouquet_description: 'Кремовые розы', total_minor: 560_000, prepayment_minor: 280_000 }),
  ]
}

const database = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('floracrm-demo-v1', 1)
  request.onupgradeneeded = () => request.result.createObjectStore('state')
  request.onerror = () => reject(request.error)
  request.onsuccess = () => resolve(request.result)
})

const newState = (): LocalState => {
  const orders = demoOrders(new Date())
  const events: OrderEvent[] = orders.flatMap(o => [{ order_id: o.id, occurred_at: o.created_at, type: 'order.created', payload: { channel: o.channel } },
    ...(o.status === 'completed' ? [{ order_id: o.id, occurred_at: o.updated_at, type: 'order.completed', payload: completion(o) }] : [])])
  return { orders, events, photos: {}, receipts: {} }
}

async function localTransaction<T>(change: (state: LocalState) => T, write = true): Promise<T> {
  const db = await database()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('state', write ? 'readwrite' : 'readonly')
      const store = tx.objectStore('state')
      const request = store.get('demo')
      let result: T
      let failure: unknown
      request.onsuccess = () => {
        try {
          const state = (request.result as LocalState | undefined) ?? newState()
          result = change(state)
          if (write) store.put(state, 'demo')
        } catch (error) {
          failure = error
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Локальное сохранение прервано.'))
      tx.onerror = () => reject(failure ?? tx.error ?? new Error('Не удалось записать данные в этом браузере.'))
    })
  } finally { db.close() }
}

export const demoRepository: Repository = {
  read: () => localTransaction(({ orders, events }) => ({ orders, events })),
  photo: key => localTransaction(state => {
    if (!state.orders.some(o => o.photo_key === key || o.reference_photo_key === key) || !state.photos[key]) throw new Error('Фотография недоступна.')
    return state.photos[key]
  }, false),
  write: (request, file) => localTransaction(state => {
    const { id, version, orderId, command } = request
    const fingerprint = JSON.stringify([version, orderId, command])
    const receipt = state.receipts[id]
    if (receipt) {
      if (receipt.fingerprint !== fingerprint) throw new Error('Повторите сохранение исходного действия.')
      return receipt.orderId
    }
    const now = new Date().toISOString()
    let order = state.orders.find(o => o.id === orderId)
    if (command.kind === 'create') {
      order = { ...command.input, id, workspace_id: localWorkspace.id, number: Math.max(100, ...state.orders.map(o => o.number)) + 1,
        created_at: now, updated_at: now, status: 'new', version: 0, checklist: {}, cancel_reason: '', photo_key: null }
    } else if (!order || order.version !== version) throw new Error(conflict)
    if (!order) throw new Error('Заказ не найден.')
    const updated = applyCommand(order, command, now)
    const changed = updated.version !== order.version
    const withReference = (command.kind === 'create' || command.kind === 'edit') && Boolean(command.reference)
    if (withReference) {
      if (order.status !== 'new' && order.status !== 'assembling') throw new Error('Референс можно изменить во время подготовки заказа')
      if (!file) throw new Error('Выберите фото-референс.')
      const error = photoError(file)
      if (error) throw new Error(error)
      if (order.reference_photo_key) delete state.photos[order.reference_photo_key]
      const key = `reference/${id}`
      state.photos[key] = file
      updated.reference_photo_key = key
      if (!changed) { updated.version++; updated.updated_at = now }
    }
    if (command.kind === 'photo' && order.photo_key !== updated.photo_key) {
      if (!file) throw new Error('Выберите фотографию.')
      const error = photoError(file)
      if (error) throw new Error(error)
      if (order.photo_key) delete state.photos[order.photo_key]
      state.photos[command.key] = file
    }
    const append = (type: string, payload: OrderEvent['payload'] = {}) => state.events.push({ order_id: updated.id, type, occurred_at: now, payload })
    if (updated.version !== order.version) {
      if (command.kind === 'create') append('order.created', { channel: updated.channel })
      if (command.kind === 'edit' && changed) append('order.updated')
      if (command.kind === 'photo') append('photo.attached')
      if (withReference) append('reference.attached')
      if (command.kind !== 'create' && (updated.prepayment_minor !== order.prepayment_minor || updated.additional_paid_minor !== order.additional_paid_minor)) append('payment.updated')
      if (JSON.stringify(updated.checklist) !== JSON.stringify(order.checklist)) append('checklist.updated')
      if (updated.status !== order.status) {
        append('order.status_changed')
        if (updated.status === 'cancelled') append('order.cancelled')
        if (updated.status === 'completed') append('order.completed', completion(updated))
      }
      state.orders = state.orders.filter(o => o.id !== updated.id).concat(updated)
    }
    state.receipts[id] = { fingerprint, orderId: updated.id }
    return updated.id
  }),
}

export function demoOrdersForDates(orders: Order[], from: string, to: string) {
  const isDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const parsed = new Date(`${value}T00:00:00Z`)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }
  if (!isDate(from) || !isDate(to) || from > to) return []
  return orders.filter(order => {
    const scheduled = dateKey(order.scheduled_start_at, localWorkspace.timezone)
    return scheduled >= from && scheduled <= to
  })
}

export async function deleteDemoOrdersForDates(from: string, to: string, confirmedIds: string[]) {
  const confirmed = new Set(confirmedIds)
  return localTransaction(state => {
    const removed = demoOrdersForDates(state.orders, from, to).filter(order => confirmed.has(order.id))
    const ids = new Set(removed.map(order => order.id))
    state.orders = state.orders.filter(order => !ids.has(order.id))
    state.events = state.events.filter(event => !ids.has(event.order_id))
    for (const order of removed) {
      if (order.photo_key) delete state.photos[order.photo_key]
      if (order.reference_photo_key) delete state.photos[order.reference_photo_key]
    }
    for (const [command, receipt] of Object.entries(state.receipts)) {
      if (ids.has(receipt.orderId)) delete state.receipts[command]
    }
    return removed.length
  })
}

export function inputOf(order: Order): OrderInput {
  return { channel: order.channel, bouquet_description: order.bouquet_description, fulfillment_type: order.fulfillment_type,
    scheduled_start_at: order.scheduled_start_at, scheduled_end_at: order.scheduled_end_at, customer_name: order.customer_name,
    customer_phone: order.customer_phone, recipient_name: order.recipient_name, recipient_phone: order.recipient_phone,
    delivery_address: order.delivery_address, card_text: order.card_text, comments: order.comments, photo_required: order.photo_required,
    total_minor: order.total_minor, prepayment_minor: order.prepayment_minor, additional_paid_minor: order.additional_paid_minor }
}
