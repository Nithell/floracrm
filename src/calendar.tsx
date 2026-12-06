import { useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, ListFilter, Plus, Search, TriangleAlert } from 'lucide-react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { calendarStart, channels, dateKey, dateObject, formatDay, fulfillment, paymentLabels, paymentStatus, plusDays, statuses, terminal, warnings, type Order, type Workspace } from './domain'
import { Empty, OrderCard, PageHeader } from './ui'

export type OrderView = { orders: Order[]; workspace: Workspace; now: Date }
const weekDays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const sortTime = (a: Order, b: Order) => Date.parse(a.scheduled_start_at) - Date.parse(b.scheduled_start_at) || a.number - b.number

export function Calendar({ orders, workspace, now }: OrderView) {
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const today = dateKey(now, workspace.timezone)
  const fromUrl = params.get('date') ?? ''
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(fromUrl) && Number.isFinite(dateObject(fromUrl).getTime()) ? fromUrl : today
  const monthly = params.get('view') === 'month'
  function choose(date: string, month = monthly) { setParams({ date, ...(month ? { view: 'month' } : {}) }, { replace: true }) }
  const first = `${selected.slice(0, 7)}-01`
  const start = calendarStart(monthly ? first : selected)
  function step(direction: number) {
    if (!monthly) { choose(plusDays(selected, direction * 7)); return }
    const date = dateObject(first)
    date.setUTCMonth(date.getUTCMonth() + direction)
    choose(date.toISOString().slice(0, 10))
  }
  const counts = new Map<string, number>()
  for (const order of orders) {
    const day = dateKey(order.scheduled_start_at, workspace.timezone)
    counts.set(day, (counts.get(day) ?? 0) + 1)
  }
  const visible = orders.filter(o => dateKey(o.scheduled_start_at, workspace.timezone) === selected).sort(sortTime)
  const critical = visible.filter(o => warnings(o, now).length > 0)
  const urgent = critical.filter(o => warnings(o, now).some(a => a.urgent)).length
  const open = visible.filter(o => !terminal(o)).length
  const back = `${location.pathname}${location.search}`
  return <>
    <PageHeader title="Календарь заказов" description="Расписание, подготовка и доставка заказов">
      <Link to={`/orders/new?date=${selected}`} state={{ back }} className="button primary create-button"><Plus size={20} /><span>Новый заказ</span></Link>
    </PageHeader>
    <section className="panel calendar" aria-label="Выбор даты">
      <div className="calendar-toolbar"><div className="month-label"><CalendarDays size={20} /><h2>{formatDay(selected, { month: 'long', year: 'numeric' }).replace(/ г\.$/, '')}</h2></div>
        <div className="calendar-controls"><button className="button soft today" onClick={() => choose(today)}>Сегодня</button><div className="segmented" aria-label="Вид календаря"><button aria-pressed={!monthly} onClick={() => choose(selected, false)}>Неделя</button><button aria-pressed={monthly} onClick={() => choose(selected, true)}>Месяц</button></div><div className="arrows"><button className="icon-button" aria-label="Предыдущий период" onClick={() => step(-1)}><ChevronLeft size={18} /></button><button className="icon-button" aria-label="Следующий период" onClick={() => step(1)}><ChevronRight size={18} /></button></div></div>
      </div>
      <div className={`calendar-grid ${monthly ? 'month-grid' : ''}`}>
        {weekDays.map(day => <span className="weekday" key={day}>{day}</span>)}
        {Array.from({ length: monthly ? 42 : 7 }, (_, index) => {
          const date = plusDays(start, index)
          const count = counts.get(date) ?? 0
          return <button key={date} title={formatDay(date, { day: 'numeric', month: 'long' })} className={`calendar-day ${date === selected ? 'selected' : ''} ${monthly && date.slice(0, 7) !== first.slice(0, 7) ? 'out-month' : ''}`} aria-pressed={date === selected} aria-label={`${formatDay(date, { day: 'numeric', month: 'long' })}, заказов ${count}`} onClick={() => choose(date)}><strong>{Number(date.slice(8))}</strong><span className={count ? 'day-count' : 'day-empty'}>{count || '·'}</span></button>
        })}
      </div>
    </section>
    <section className="agenda" aria-label="Заказы дня">
      <div className="agenda-header"><div><h2>{formatDay(selected, { day: 'numeric', month: 'long', weekday: 'long' })}</h2><p>{open ? `В работе ${open} из ${visible.length}` : `Заказов на дату: ${visible.length}`}</p></div><span className="count-badge">{visible.length} {visible.length % 100 >= 11 && visible.length % 100 <= 14 ? 'заказов' : visible.length % 10 === 1 ? 'заказ' : [2, 3, 4].includes(visible.length % 10) ? 'заказа' : 'заказов'}</span></div>
      {critical.length > 0 && <div className={`notice ${urgent ? 'notice-error' : 'notice-warn'}`}><TriangleAlert size={18} /><span><strong>Требуют внимания: {critical.length}</strong>{urgent ? ` · Просрочено: ${urgent}` : ' · Проверьте подготовку и вызов курьера'}</span></div>}
      <div className="order-list">{visible.map(order => <OrderCard key={order.id} order={order} workspace={workspace} now={now} back={back} />)}</div>
      {!visible.length && <Empty title="На эту дату заказов нет" note="Выберите другой день или добавьте заказ."><Link to={`/orders/new?date=${selected}`} state={{ back }} className="button secondary"><Plus size={18} />Новый заказ</Link></Empty>}
    </section>
  </>
}

export function Orders({ orders, workspace, now, search, setSearch }: OrderView & { search: string; setSearch: (value: string) => void }) {
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState(Boolean([...params.keys()].some(key => key !== 'q')))
  const location = useLocation()
  const field = (name: string) => params.get(name) ?? ''
  function set(name: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(name, value)
    else next.delete(name)
    setParams(next, { replace: true })
  }
  const q = search.trim().toLocaleLowerCase('ru').replace(/^№\s*/, '')
  const digits = /^[+\d\s()\-]+$/.test(q) ? q.replace(/\D/g, '') : ''
  const visible = orders.filter(o => {
    const date = dateKey(o.scheduled_start_at, workspace.timezone)
    return (!q || [String(o.number), o.customer_name, o.recipient_name, o.bouquet_description].some(v => v.toLocaleLowerCase('ru').includes(q)) || Boolean(digits && [o.customer_phone, o.recipient_phone].some(v => v.replace(/\D/g, '').includes(digits))))
      && (!field('channel') || o.channel === field('channel')) && (!field('status') || o.status === field('status'))
      && (!field('payment') || paymentStatus(o) === field('payment')) && (!field('method') || o.fulfillment_type === field('method'))
      && (!field('from') || date >= field('from')) && (!field('to') || date <= field('to'))
  }).sort(sortTime)
  const back = `${location.pathname}${location.search}`
  const options = (name: string, title: string, items: Record<string, string>) => <label className="field"><span>{title}</span><select value={field(name)} onChange={e => set(name, e.target.value)}><option value="">Все</option>{Object.entries(items).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
  return <><PageHeader title="Заказы" description="Поиск по номеру, имени, телефону или букету"><Link to="/orders/new" state={{ back }} className="button primary"><Plus size={20} />Новый заказ</Link></PageHeader>
    <div className="panel search-panel"><div className="search-line"><label className="search-field"><Search size={19} /><input type="search" aria-label="Поиск заказов" placeholder="Номер, имя или телефон" value={search} onChange={e => setSearch(e.target.value)} /></label><button className="button secondary" aria-expanded={filters} onClick={() => setFilters(!filters)}><ListFilter size={18} />Фильтры</button></div>
      {filters && <div className="filter-grid">{options('channel', 'Канал', channels)}{options('status', 'Статус', statuses)}{options('payment', 'Оплата', paymentLabels)}{options('method', 'Получение', fulfillment)}<label className="field"><span>С даты</span><input type="date" value={field('from')} onChange={e => set('from', e.target.value)} /></label><label className="field"><span>По дату</span><input type="date" value={field('to')} onChange={e => set('to', e.target.value)} /></label></div>}
    </div><div className="result-line"><span>Найдено: {visible.length}</span>{(params.size > 0 || search) && <button className="text-button" onClick={() => { setSearch(''); setParams({}, { replace: true }) }}>Сбросить фильтры</button>}</div>
    {visible.length ? <div className="order-list">{visible.map(order => <div key={order.id}><div className="result-date">{formatDay(dateKey(order.scheduled_start_at, workspace.timezone), { day: 'numeric', month: 'long' })}</div><OrderCard order={order} workspace={workspace} now={now} back={back} /></div>)}</div> : <Empty title="Заказы не найдены" note="Измените поисковый запрос или сбросьте фильтры." />}</>
}
