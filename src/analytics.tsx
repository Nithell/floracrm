import { useState } from 'react'
import { Banknote, CheckCircle2, CircleDollarSign, ClipboardList, CreditCard, Receipt, Truck } from 'lucide-react'
import { aggregate, channels, dateKey, money, plusDays, type Workspace } from './domain'
import { experimentDeliveries } from './delivery-experiment'
import { ExperimentAnalytics } from './experiment-analytics'
import type { Snapshot } from './repository'
import { Explanation, FormField, PageHeader, Section } from './ui'

const percent = (top: number, bottom: number) => bottom ? `${(top / bottom * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%` : '—'

export function Analytics({ snapshot, workspace, now }: { snapshot: Snapshot; workspace: Workspace; now: Date }) {
  const deliveries = experimentDeliveries(snapshot.orders, snapshot.events)
  if (deliveries.length) return <ExperimentAnalytics deliveries={deliveries} timezone={workspace.timezone} />
  return <OrderAnalytics snapshot={snapshot} workspace={workspace} now={now} />
}

function OrderAnalytics({ snapshot, workspace, now }: { snapshot: Snapshot; workspace: Workspace; now: Date }) {
  const today = dateKey(now, workspace.timezone)
  const [from, setFrom] = useState(plusDays(today, -6))
  const [to, setTo] = useState(today)
  const valid = Boolean(from && to && from <= to)
  const orders = valid ? snapshot.orders.filter(o => {
    const date = dateKey(o.created_at, workspace.timezone)
    return date >= from && date <= to
  }) : []
  const report = aggregate(orders, snapshot.events)
  const amount = (value: number) => report.eligible ? money(value) : '—'
  const cards = [
    { name: 'Создано заказов', value: report.created, Icon: ClipboardList, formula: 'Количество сохранённых заказов с датой создания в периоде. Источник — заказы. Отменённые входят в счётчик.' },
    { name: 'Доля завершённых', value: percent(report.completed, report.eligible), Icon: CheckCircle2, formula: 'Выполненные ÷ неотменённые × 100%. Источник — текущие статусы заказов, созданных в периоде. При пустом знаменателе показано тире.' },
    { name: 'Стоимость заказов', value: amount(report.total), Icon: Banknote, formula: 'Сумма текущих стоимостей неотменённых заказов, созданных в периоде. Источник — заказы. Доставка включена, если она учтена в стоимости.' },
    { name: 'Получено оплат', value: amount(report.paid), Icon: CreditCard, formula: 'Сумма предоплат и доплат неотменённых заказов, созданных в периоде. Источник — сохранённые менеджером суммы. Отчёт группирует по созданию заказа, дата поступления денег не учитывается.' },
    { name: 'Остаток к оплате', value: amount(report.balance), Icon: CircleDollarSign, formula: 'Стоимость − предоплаты − доплаты по неотменённым заказам, созданным в периоде. Источник — заказы, включая завершённые с долгом.' },
    { name: 'Средний чек', value: report.average === null ? '—' : money(report.average), Icon: Receipt, formula: 'Стоимость ÷ число неотменённых заказов, созданных в периоде. Источник — заказы. Округление до копейки.' },
    { name: 'Курьер вызван до начала доставки', value: percent(report.timely, report.deliveries), Icon: Truck, formula: 'Количество вызовов не позже начала интервала ÷ число выполненных доставок с подходящим событием завершения × 100%. Источник — отметки курьера и сроки в сохранённых событиях. Записи без события исключаются.' },
  ]
  return <><PageHeader title="Аналитика" description="Показатели по заказам выбранного пространства" /><div className="panel report-period"><FormField label="Создано с"><input aria-label="Создано с" type="date" value={from} onChange={e => setFrom(e.target.value)} /></FormField><FormField label="По дату"><input aria-label="По дату" type="date" value={to} onChange={e => setTo(e.target.value)} /></FormField></div>
    {!valid ? <p className="muted" role="alert">Укажите период. Конечная дата должна быть не раньше начальной.</p> : <>
      {!report.created && <p className="muted">За выбранный период заказов нет.</p>}
      <div className="metric-grid">{cards.map(({ name, value, Icon, formula }) => <article className="panel metric" key={name}><div className="metric-icon"><Icon size={20} /></div><h2>{name}</h2><strong>{value}</strong><Explanation>{formula}</Explanation></article>)}</div>
      <Section title="Заказы по каналам"><div className="chart">{Object.entries(channels).map(([key, name]) => {
        const n = report.distribution[key as keyof typeof channels]
        return <div key={key} className="chart-row"><span>{name}</span><div className="chart-track"><span style={{ width: `${report.created ? n / report.created * 100 : 0}%` }} /></div><strong>{n}</strong></div>
      })}</div><Explanation>Количество заказов по исходному каналу ÷ все созданные заказы при построении полосы. Источник — событие создания, а при его отсутствии текущее поле канала заказа. Отменённые входят в расчёт.</Explanation></Section>
    </>}
  </>
}
