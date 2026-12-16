import { useEffect, useState } from 'react'
import type { TelegramIntegration } from './repository'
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
