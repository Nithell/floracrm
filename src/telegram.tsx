import { useEffect, useState } from 'react'
import type { Order, Workspace } from './domain'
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
    <p className="muted">Уведомление приходит после отметки «Собран» для учебной доставки, если курьер ещё не вызван. Если до начала доставки остался час или меньше, бот выделяет её как срочную.</p>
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
  const [receipt, setReceipt] = useState<TelegramReceipt | null>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const latest = await integration.latest(order.id)
        if (!active) return
        setFailed(false)
        setReceipt(latest)
        if (latest?.status === 'pending' || latest?.status === 'sending') timer = setTimeout(() => void read(), 5000)
      } catch {
        if (active) setFailed(true)
      }
    }
    void read()
    return () => { active = false; clearTimeout(timer) }
  }, [integration, order.id, order.version])

  if (!failed && !receipt && (receipt === undefined || order.status !== 'ready')) return null
  const time = receipt?.attempted_at && new Intl.DateTimeFormat('ru-RU', {
    timeZone: timezone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  }).format(new Date(receipt.attempted_at))

  return <Section title="Последнее уведомление Telegram">
    {failed ? <ErrorNote>Не удалось обновить результат отправки.</ErrorNote> :
      <p role="status">{receipt ? receiptLabels[receipt.status] : 'Уведомление не запланировано'}{time && ` · ${time}`}</p>}
  </Section>
}
