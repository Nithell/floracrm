import { Link } from 'react-router-dom'
import { dateKey, formatDay, money, timeKey } from './domain'
import { experimentDelay, experimentGroups, experimentMetrics, experimentTypes, type ExperimentDelivery } from './delivery-experiment'
import { PageHeader, Section } from './ui'

const formatNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
const duration = (value: number | null) => value === null ? '—' : `${formatNumber.format(value)} мин`
const share = (numerator: number, denominator: number) => denominator
  ? `${formatNumber.format(numerator / denominator * 100)}% (${numerator}/${denominator})` : '—'

export function ExperimentAnalytics({ deliveries, timezone }: { deliveries: ExperimentDelivery[]; timezone: string }) {
  return <>
    <PageHeader title="Демо-эксперимент ДЗ №3" description="3–16 декабря 2026 года. Время операций и результаты по 20 учебным заказам заданы для демонстрации." />
    <div className="notice" role="note">Настройки Telegram показаны по сценарию каждой группы. Отметки о фото приведены без изображений. Сообщения по этим заказам не отправлялись.</div>
    <div className="experiment-groups">
      {experimentGroups.map(group => {
        const rows = deliveries.filter(row => row.assignment.group === group.id)
        const summary = experimentMetrics(rows)
        return <Section key={group.id} title={`Группа ${group.letter} · ${group.label}`}>
          <p className="muted">{group.dates} · {group.notifications}</p>
          <p><strong>{summary.delivered - summary.late} вовремя</strong> · опоздали {share(summary.late, summary.delivered)} · {summary.orders} заказов</p>
          <div className="experiment-delivery-bar" aria-hidden="true">
            <span style={{ flexGrow: summary.delivered - summary.late }} /><span style={{ flexGrow: summary.late }} />
          </div>
          <div className="experiment-metrics">
            {experimentTypes.map(type => {
              const metrics = experimentMetrics(rows.filter(row => row.assignment.delivery_type === type.id))
              return <article className="experiment-metric" key={type.id}>
                <h3>{type.label} · {metrics.orders}</h3>
                <dl>
                  {type.id === 'urgent' ? <div><dt>Сборка → вызов, медиана</dt><dd>{duration(metrics.urgentMedian)}</dd></div> : <>
                    <div><dt>Курьер вызван до слота</dt><dd>{share(metrics.beforeSlot, metrics.slotsWithCall)}</dd></div>
                    <div><dt>Запас до слота, медиана</dt><dd>{duration(metrics.marginMedian)}</dd></div>
                  </>}
                  <div><dt>Доставлены с опозданием</dt><dd>{share(metrics.late, metrics.delivered)}</dd></div>
                </dl>
              </article>
            })}
          </div>
        </Section>
      })}
    </div>
    <details className="panel section experiment-orders">
      <summary>Хронология заказов</summary>
      {experimentGroups.map(group => <section key={group.id}>
        <h3>Группа {group.letter} · {group.label}</h3>
        {deliveries.filter(row => row.assignment.group === group.id).map(row => <ExperimentOrder key={row.order.id} row={row} timezone={timezone} />)}
      </section>)}
    </details>
    <p className="experiment-notes muted">В учебном расчёте опоздание — доставка после конца слота или срока срочного заказа. Запас равен разнице между началом слота и вызовом курьера. Ноль означает вызов в начале слота, отрицательный запас — после его начала. Операции без нужных отметок исключаются из расчёта. Названия и суммы основаны на открытом каталоге. <a href="https://florans-cvety.ru/catalog/" target="_blank" rel="noreferrer">Каталог «Флоранс»</a></p>
  </>
}

function ExperimentOrder({ row, timezone }: { row: ExperimentDelivery; timezone: string }) {
  const { order, assignment } = row
  const planned = assignment.delivery_type === 'scheduled'
  const time = (instant?: string | null) => {
    if (!instant) return '—'
    const clock = timeKey(instant, timezone)
    const date = dateKey(instant, timezone)
    return date === dateKey(order.scheduled_start_at, timezone) ? clock
      : `${formatDay(date, { day: 'numeric', month: 'short' })} ${clock}`
  }
  const delay = experimentDelay(row)
  const timeline = [
    { name: 'Букет собран', at: row.assembled }, { name: 'Фото загружено', at: row.photo },
    { name: 'Фото отправлено', at: row.sent }, { name: 'Курьер вызван', at: row.courier },
    { name: 'Доставлено', at: row.delivered },
  ]
  return <article className="experiment-order">
    <Link to={`/orders/${order.id}?workspace=${order.workspace_id}`} state={{ back: `/analytics?workspace=${order.workspace_id}` }}>
      №{order.number} · {order.bouquet_description}
    </Link>
    <p className="muted">{formatDay(dateKey(order.scheduled_start_at, timezone), { day: 'numeric', month: 'long' })} · {planned ? 'Ко времени' : 'Срочный'} · {money(order.total_minor)}</p>
    <dl>
      <div><dt>{planned ? 'Слот доставки' : 'Срок доставки'}</dt><dd>{planned ? `${time(order.scheduled_start_at)}–${time(order.scheduled_end_at)}` : time(order.scheduled_end_at)}</dd></div>
      {planned && <div><dt>План напоминания</dt><dd>{time(assignment.reminder_planned_at)}{assignment.group === 'A' ? ' · отключено' : ''}</dd></div>}
      {timeline.map(item => <div key={item.name}><dt>{item.name}</dt><dd>{time(item.at)}</dd></div>)}
      <div><dt>Опоздание</dt><dd>{delay === null ? '—' : delay > 0 ? duration(delay) : 'Нет'}</dd></div>
    </dl>
  </article>
}
