import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import type { Order } from './domain'
import { deleteDemoOrdersForDates, demoOrdersForDates, problem } from './repository'
import { ErrorNote, FormField, Section } from './ui'

export function DemoCleanup({ orders, reload }: { orders: Order[]; reload: () => void }) {
  const [params] = useSearchParams()
  const [from, setFrom] = useState(params.get('from') ?? '')
  const [to, setTo] = useState(params.get('to') ?? '')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string>()
  const [error, setError] = useState('')
  const targets = demoOrdersForDates(orders, from, to)

  async function remove() {
    if (busy || targets.length === 0 || !window.confirm(`Удалить заказы (${targets.length}) за выбранный период из этого браузера?`)) return
    setBusy(true)
    setResult(undefined)
    setError('')
    try {
      const count = await deleteDemoOrdersForDates(from, to, targets.map(order => order.id))
      reload()
      setResult(`Удалено заказов: ${count}.`)
    } catch (issue) { setError(problem(issue)) }
    finally { setBusy(false) }
  }

  return <Section title="Удаление демо-заказов">
    <p className="muted">Укажите период по дате выполнения. Удаление действует в этом браузере.</p>
    <div className="two-fields">
      <FormField label="С даты"><input type="date" value={from} disabled={busy} onChange={event => { setFrom(event.target.value); setResult(undefined) }} /></FormField>
      <FormField label="По дату включительно"><input type="date" value={to} min={from || undefined} disabled={busy} onChange={event => { setTo(event.target.value); setResult(undefined) }} /></FormField>
    </div>
    {result && <p role="status">{result}</p>}
    {error && <ErrorNote>{error}</ErrorNote>}
    <button className="button destructive" type="button" disabled={busy || targets.length === 0} onClick={() => void remove()}>
      <Trash2 size={17} aria-hidden="true" />{busy ? 'Удаляем…' : `Удалить заказы (${targets.length})`}
    </button>
  </Section>
}
