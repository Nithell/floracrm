import { useEffect, useState } from 'react'
import { taskDone, terminal, type Order, type Workspace } from './domain'
import type { TelegramIntegration, TelegramReceipt } from './repository'
import { ErrorNote, Section } from './ui'

export function TelegramSettings({ integration, owner }: { integration: TelegramIntegration; owner: boolean }) {
  const [enabled, setEnabled] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    integration.enabled().then(value => {
      if (active) setEnabled(value)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [integration])

  async function toggle() {
    if (busy || enabled === undefined) return
    setBusy(true)
    setFailed(false)
    try { setEnabled(await integration.setEnabled(!enabled)) }
    catch { setFailed(true) }
    finally { setBusy(false) }
  }

  return <Section title="Telegram">
    <p className="muted">Бот сообщает, что букет собран. За 20 минут до начала доставки он отдельно напоминает вызвать курьера, если его ещё не вызвали.</p>
    {owner && enabled !== undefined
      ? <button className="button secondary" type="button" aria-pressed={enabled} disabled={busy} onClick={() => void toggle()}>
        {busy ? 'Сохраняем…' : enabled ? 'Telegram включён' : 'Telegram выключен'}
      </button>
      : enabled !== undefined && <p>{enabled ? 'Уведомления включены' : 'Уведомления выключены'}</p>}
    {failed && <ErrorNote>Не удалось загрузить или сохранить настройки Telegram.</ErrorNote>}
  </Section>
}

const receiptLabels: Record<TelegramReceipt['status'], string> = {
  pending: 'Ожидает отправки',
  sending: 'Отправляем…',
  sent: 'Уведомление отправлено',
  failed: 'Уведомление не отправлено',
  unknown: 'Результат отправки неизвестен',
  skipped: 'Отправка отменена',
}

export function TelegramOrderResult({ integration, order, timezone }: {
  integration: TelegramIntegration; order: Order; timezone: Workspace['timezone']
}) {
  const [receipts, setReceipts] = useState<Awaited<ReturnType<TelegramIntegration['receipts']>>>()
  const [failed, setFailed] = useState(false)
  const deliveryStart = Date.parse(order.scheduled_start_at)
  const canNeedCourier = order.fulfillment_type === 'delivery' && !terminal(order) && order.status !== 'transit' && !taskDone(order, 'courier')
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const latest = await integration.receipts(order.id)
        if (!active) return
        setFailed(false)
        setReceipts(latest)
        const processing = Object.values(latest).some(item => item?.status === 'pending' || item?.status === 'sending')
        const untilStart = deliveryStart - Date.now()
        if (processing) timer = setTimeout(() => void read(), 5000)
        else if (canNeedCourier && untilStart > 0) timer = setTimeout(() => void read(), Math.max(10000, Math.min(3_600_000, untilStart - 20 * 60_000)))
      } catch {
        if (active) setFailed(true)
      }
    }
    void read()
    return () => { active = false; clearTimeout(timer) }
  }, [integration, order.id, order.version, deliveryStart, canNeedCourier])

  if (!failed && !receipts?.assembled && !receipts?.courier) return null
  const formatter = new Intl.DateTimeFormat('ru-RU', {
    timeZone: timezone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  })
  const rows = [
    { title: 'Букет собран', receipt: receipts?.assembled },
    { title: 'Вызов курьера', receipt: receipts?.courier },
  ]

  return <Section title="Уведомления Telegram">
    {failed && <ErrorNote>Не удалось обновить результат отправки.</ErrorNote>}
    {rows.map(({ title, receipt }) => receipt && <p key={title} role="status"><strong>{title}</strong> · {receiptLabels[receipt.status]}
      {receipt.attempted_at && ` · ${formatter.format(new Date(receipt.attempted_at))}`}</p>)}
  </Section>
}
