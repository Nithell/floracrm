import { useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ListFilter, Plus, Search, X } from 'lucide-react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { calendarStart, channels, dateKey, dateObject, displayedStatus, displayedStatuses, formatDay, fulfillment, paymentLabels, paymentStatus, plusDays, taskDone, type Order, type Workspace } from './domain'
import { groupAgenda, groupOrderDates, listOrder, priorityFilters, priorityGroups, priorityLabels, type ListedOrder, type OrderPriority, type PriorityFilter } from './order-priority'
import type { Repository } from './repository'
import { Empty, OrderCard, PageHeader } from './ui'

export type OrderView = { orders: Order[]; workspace: Workspace; now: Date; repository: Repository }
const weekDays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

function selectedPriority(params: URLSearchParams): PriorityFilter {
  return priorityFilters.find(filter => filter === params.get('priority')) ?? 'all'
}

function QuickFilters({ value, entries, onChange }: { value: PriorityFilter; entries: ListedOrder[]; onChange: (value: PriorityFilter) => void }) {
  const counts: Record<OrderPriority | 'all', number> = { all: entries.length, attention: 0, overdue: 0, active: 0, completed: 0, cancelled: 0 }
  for (const entry of entries) counts[entry.priority]++
  return <div className="quick-filters" role="group" aria-label="Срочность заказов">
    {priorityFilters.map(filter => <button key={filter} type="button" className={`quick-filter filter-${filter}`} aria-pressed={value === filter} onClick={() => onChange(filter)}>
      <span>{filter === 'all' ? 'Все' : priorityLabels[filter]}</span><span className="quick-count">{counts[filter]}</span>
    </button>)}
  </div>
}

export function DateBar({ selected, today, counts, choose }: { selected: string; today: string; counts?: Map<string, number>; choose: (day: string) => void }) {
  const picker = useRef<HTMLDialogElement>(null)
  const [month, setMonth] = useState(`${selected.slice(0, 7)}-01`)
  const start = calendarStart(month)
  const displayDate = formatDay(selected, { day: 'numeric', month: 'long', weekday: 'short' })

  function stepMonth(direction: number) {
    const date = dateObject(month)
    date.setUTCMonth(date.getUTCMonth() + direction)
    setMonth(date.toISOString().slice(0, 10))
  }

  function selectDay(day: string) {
    choose(day)
    picker.current?.close()
  }

  return <>
    <div className="date-bar" aria-label="Выбор даты">
      <button className="icon-button" type="button" aria-label="Предыдущий день" onClick={() => choose(plusDays(selected, -1))}><ChevronLeft size={18} /></button>
      <button className="date-trigger" type="button" aria-haspopup="dialog" aria-label={`Выбрать дату, ${displayDate}`} onClick={() => {
        setMonth(`${selected.slice(0, 7)}-01`)
        picker.current?.showModal()
      }}><CalendarDays size={16} /><span>{displayDate}</span><ChevronDown size={15} /></button>
      <button className="icon-button" type="button" aria-label="Следующий день" onClick={() => choose(plusDays(selected, 1))}><ChevronRight size={18} /></button>
    </div>
    <dialog ref={picker} className="date-dialog panel" aria-label="Выбор даты" onClick={event => { if (event.target === event.currentTarget) picker.current?.close() }}>
      <div className="date-dialog-body">
        <div className="date-dialog-heading"><h2>Выбор даты</h2><button className="icon-button" type="button" aria-label="Закрыть календарь" onClick={() => picker.current?.close()}><X size={19} /></button></div>
        <div className="calendar-toolbar">
          <button className="icon-button" type="button" aria-label="Предыдущий месяц" onClick={() => stepMonth(-1)}><ChevronLeft size={18} /></button>
          <strong>{formatDay(month, { month: 'long', year: 'numeric' }).replace(/ г\.$/, '')}</strong>
          <button className="icon-button" type="button" aria-label="Следующий месяц" onClick={() => stepMonth(1)}><ChevronRight size={18} /></button>
        </div>
        <div className="calendar-grid">
          {weekDays.map(day => <span className="weekday" key={day}>{day}</span>)}
          {Array.from({ length: 42 }, (_, index) => {
            const date = plusDays(start, index)
            const count = counts?.get(date) ?? 0
            const className = `calendar-day${date === selected ? ' selected' : ''}${date.slice(0, 7) !== month.slice(0, 7) ? ' out-month' : ''}`
            return <button key={date} type="button" className={className} aria-pressed={date === selected} aria-current={date === today ? 'date' : undefined} aria-label={`${formatDay(date, { day: 'numeric', month: 'long' })}${counts ? `, заказов ${count}` : ''}`} onClick={() => selectDay(date)}>
              <strong>{Number(date.slice(8))}</strong>{count > 0 && <span className="day-count">{count}</span>}
            </button>
          })}
        </div>
        <button className="button secondary date-dialog-today" type="button" onClick={() => selectDay(today)}>Перейти к сегодня</button>
      </div>
    </dialog>
  </>
}

export function Today({ orders, workspace, now, repository }: OrderView) {
  const [params, setParams] = useSearchParams()
  const [completedOpen, setCompletedOpen] = useState(true)
  const location = useLocation()
  const today = dateKey(now, workspace.timezone)
  const fromUrl = params.get('date') ?? ''
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(fromUrl) && Number.isFinite(dateObject(fromUrl).getTime()) ? fromUrl : today
  const activeFilter = selectedPriority(params)
  const counts = new Map<string, number>()
  const entries = orders.map(order => {
    const entry = listOrder(order, now, workspace.timezone)
    counts.set(entry.day, (counts.get(entry.day) ?? 0) + 1)
    return entry
  })
  const { groups, previousOverdue } = groupAgenda(entries, selected, today)
  const scoped = [...previousOverdue, ...priorityGroups.flatMap(group => groups[group])]
  const visible = (group: OrderPriority) => activeFilter === 'all' || activeFilter === group
  const hasOrders = scoped.some(entry => visible(entry.priority))
  const back = `${location.pathname}${location.search}`

  function choose(day: string) {
    const next = new URLSearchParams(params)
    next.set('date', day)
    setParams(next, { replace: true })
  }

  function filter(value: PriorityFilter) {
    const next = new URLSearchParams(params)
    if (value === 'all') next.delete('priority')
    else next.set('priority', value)
    if (value === 'completed') setCompletedOpen(true)
    setParams(next, { replace: true })
  }

  const cards = (items: ListedOrder[], showDate = false) => <div className="order-list">{items.map(entry => <OrderCard key={entry.order.id} entry={entry} workspace={workspace} repository={repository} showDate={showDate} back={back} />)}</div>

  return <div className="today-page">
    <PageHeader title="Сегодня"><Link to={`/orders/new?date=${selected}`} state={{ back }} className="button primary"><Plus size={19} />Новый заказ</Link></PageHeader>
    <DateBar selected={selected} today={today} counts={counts} choose={choose} />
    <QuickFilters value={activeFilter} entries={scoped} onChange={filter} />
    <div className="agenda" aria-label="Заказы дня">
      {visible('overdue') && previousOverdue.length > 0 && <section className="agenda-group"><h2>Просроченные за прошлые дни <span>{previousOverdue.length}</span></h2>{cards(previousOverdue, true)}</section>}
      {priorityGroups.map(group => {
        const items = groups[group]
        if (!items.length || !visible(group)) return null
        if (group === 'completed') return <details className="agenda-group agenda-completed" key={group} open={completedOpen} onToggle={event => setCompletedOpen(event.currentTarget.open)}>
          <summary><ChevronDown size={16} /><span>{priorityLabels[group]}</span><span className="group-count">{items.length}</span></summary>{cards(items)}
        </details>
        return <section className="agenda-group" key={group}><h2>{priorityLabels[group]} <span>{items.length}</span></h2>{cards(items)}</section>
      })}
      {!hasOrders && <Empty title={activeFilter === 'all' ? 'На эту дату заказов нет' : 'В этой категории заказов нет'} note={activeFilter === 'all' ? 'Выберите другой день или добавьте заказ.' : 'Выберите другой фильтр или дату.'} />}
    </div>
  </div>
}

export function Orders({ orders, workspace, now, repository, search, setSearch }: OrderView & { search: string; setSearch: (value: string) => void }) {
  const [params, setParams] = useSearchParams()
  const [filters, setFilters] = useState([...params.keys()].some(key => key !== 'priority'))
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
  const entries = orders.filter(o => {
    const date = dateKey(o.scheduled_start_at, workspace.timezone)
    return (!q || [String(o.number), o.customer_name, o.recipient_name, o.bouquet_description].some(v => v.toLocaleLowerCase('ru').includes(q)) || Boolean(digits && [o.customer_phone, o.recipient_phone].some(v => v.replace(/\D/g, '').includes(digits))))
      && (!field('channel') || o.channel === field('channel')) && (!field('status') || displayedStatus(o.status, taskDone(o, 'assembled')) === field('status'))
      && (!field('payment') || paymentStatus(o) === field('payment')) && (!field('method') || o.fulfillment_type === field('method'))
      && (!field('from') || date >= field('from')) && (!field('to') || date <= field('to'))
  }).map(order => listOrder(order, now, workspace.timezone))
  const activeFilter = selectedPriority(params)
  const visible = entries.filter(entry => activeFilter === 'all' || entry.priority === activeFilter)
  const dates = groupOrderDates(visible)
  const back = `${location.pathname}${location.search}`
  const isFiltered = params.size > 0 || search.trim() !== ''
  const options = (name: string, title: string, items: Record<string, string>) => <label className="field"><span>{title}</span><select value={field(name)} onChange={e => set(name, e.target.value)}><option value="">Все</option>{Object.entries(items).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
  return <div className="orders-page"><PageHeader title="Заказы"><Link to="/orders/new" state={{ back }} className="button primary"><Plus size={19} />Новый заказ</Link></PageHeader>
    <div className="panel search-panel"><div className="search-line"><label className="search-field"><Search size={19} /><input type="search" aria-label="Поиск заказов" placeholder="Поиск заказов" value={search} onChange={e => setSearch(e.target.value)} /></label><button className="button secondary" aria-expanded={filters} onClick={() => setFilters(!filters)}><ListFilter size={18} />Фильтры</button></div>
      {filters && <div className="filter-grid">{options('channel', 'Канал', channels)}{options('status', 'Статус', displayedStatuses)}{options('payment', 'Оплата', paymentLabels)}{options('method', 'Получение', fulfillment)}<label className="field"><span>С даты</span><input type="date" value={field('from')} onChange={e => set('from', e.target.value)} /></label><label className="field"><span>По дату</span><input type="date" value={field('to')} onChange={e => set('to', e.target.value)} /></label></div>}
    </div>
    <QuickFilters value={activeFilter} entries={entries} onChange={value => set('priority', value === 'all' ? '' : value)} />
    {isFiltered && <div className="result-line"><span>Найдено: {visible.length}</span><button className="text-button" onClick={() => { setSearch(''); setParams({}, { replace: true }) }}>Сбросить фильтры</button></div>}
    {dates.length ? <div className="order-dates">{dates.map(([date, items]) => <section key={date} className="order-date-group"><h2 className="result-date">{formatDay(date, { day: 'numeric', month: 'long', year: 'numeric' })}</h2><div className="order-list">{items.map(entry => <OrderCard key={entry.order.id} entry={entry} workspace={workspace} repository={repository} back={back} />)}</div></section>)}</div> : <Empty title="Заказы не найдены" note="Измените поисковый запрос или сбросьте фильтры." />}
  </div>
}
