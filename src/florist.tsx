import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, LogOut, RefreshCw } from 'lucide-react'
import { DateBar } from './calendar'
import { dateKey, formatDay, fulfillment, statuses, timeKey, type Command, type Workspace } from './domain'
import { OrderPhoto } from './order-photo'
import { PhotoUpload } from './photo-upload'
import { conflict, listFloristOrders, newId, problem, type FloristOrder, type Repository, type Request } from './repository'
import { Empty, ErrorNote, FormField, Loading, PageHeader, Toast } from './ui'

export function Florist({ workspace, workspaces, choose, repository, signOut }: {
  workspace: Workspace; workspaces: Workspace[]; choose: (id: string) => void; repository: Repository; signOut: () => Promise<void>
}) {
  const today = dateKey(new Date(), workspace.timezone)
  const [day, setDay] = useState(today)
  const [snapshot, setSnapshot] = useState<{ day: string; orders: FloristOrder[] }>()
  const [open, setOpen] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const revision = useRef(0)
  const orders = snapshot?.day === day ? snapshot.orders : undefined

  const reload = useCallback(async () => {
    const request = ++revision.current
    try {
      const current = await listFloristOrders(workspace.id, day)
      if (request === revision.current) { setSnapshot({ day, orders: current }); setError('') }
    } catch (failure) {
      if (request === revision.current) setError(problem(failure))
    }
  }, [day, workspace.id])

  useEffect(() => {
    void reload()
    const onVisible = () => { if (document.visibilityState === 'visible') void reload() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { revision.current++; document.removeEventListener('visibilitychange', onVisible) }
  }, [reload])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3500)
    return () => window.clearTimeout(timer)
  }, [message])

  return <>
    <PageHeader title="Календарь заказов" description={workspace.name}>
      <button className="button secondary" onClick={() => void signOut().catch(failure => setError(problem(failure)))}><LogOut size={18} />Выйти</button>
    </PageHeader>
    {workspaces.length > 1 && <FormField label="Активное пространство"><select value={workspace.id} onChange={event => choose(event.target.value)}>
      {workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></FormField>}
    <DateBar selected={day} today={today} choose={next => {
      if (next !== day) { setDay(next); setOpen(''); setError('') }
    }} />
    <div className="florist-toolbar">
      <h2>{orders ? `Заказы · ${orders.length}` : 'Заказы'}</h2>
      <button className="icon-button" type="button" aria-label="Обновить список" onClick={() => void reload()}><RefreshCw size={17} /></button>
    </div>
    {error && <ErrorNote>{error}</ErrorNote>}
    {!orders && !error && <Loading />}
    {orders?.length === 0 && <Empty title="На эту дату заказов нет" note="Выберите день в календаре." />}
    <div className="order-list">
      {orders?.map(order => <FloristCard key={order.id} order={order} timezone={workspace.timezone} repository={repository}
        open={open === order.id} toggle={() => setOpen(open === order.id ? '' : order.id)} reload={reload} notify={setMessage} />)}
    </div>
    {message && <Toast message={message} />}
  </>
}

function FloristCard({ order, timezone, repository, open, toggle, reload, notify }: {
  order: FloristOrder; timezone: string; repository: Repository; open: boolean; toggle: () => void;
  reload: () => Promise<void>; notify: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<{ fingerprint: string; request: Request } | undefined>(undefined)
  const saving = useRef(false)
  const deadline = timeKey(order.scheduled_start_at, timezone)
  const preparing = order.status === 'new' || order.status === 'assembling'
  const preparationLabel = order.status === 'assembling' && !order.assembled ? 'Взят в работу' : statuses[order.status]
  const end = order.scheduled_end_at
  const endDate = end && dateKey(end, timezone)
  const endDay = endDate && endDate !== dateKey(order.scheduled_start_at, timezone)
    ? formatDay(endDate, { day: 'numeric', month: 'long' }) : ''

  async function save(command: Command, message: string, file?: File, key?: string) {
    if (saving.current) throw new Error('Дождитесь сохранения предыдущего действия.')
    saving.current = true
    setBusy(true)
    setError('')
    const fingerprint = JSON.stringify([order.version, command])
    const request = pending.current?.fingerprint === fingerprint ? pending.current.request
      : { id: key ?? newId(), orderId: order.id, version: order.version, command }
    pending.current = { fingerprint, request }
    try {
      await repository.write(request, file)
      pending.current = undefined
      await reload()
      notify(message)
    } finally { saving.current = false; setBusy(false) }
  }

  function apply(command: Command, message: string) {
    void save(command, message).catch(failure => setError(problem(failure)))
  }

  return <article className="panel florist-order">
    <button className="florist-order-summary" type="button" aria-expanded={open} aria-controls={`florist-${order.id}`} onClick={toggle}>
      <span className="muted small">Заказ № {order.number}</span>
      <ChevronDown size={18} aria-hidden="true" />
      <strong className="florist-order-name">{order.bouquet_description}</strong>
      <span className="florist-order-time">{preparing ? 'Подготовить к' : fulfillment[order.fulfillment_type]} <strong>{deadline}</strong></span>
      <span className="florist-order-status">
        <span className={`tag status-${order.status}`}>{preparationLabel}</span>
        {order.assembled && <span className="tag status-ready">Собран</span>}
      </span>
    </button>
    <div id={`florist-${order.id}`} hidden={!open}>
      {open && <div className="florist-order-detail">
        <p>{fulfillment[order.fulfillment_type]} · {deadline}{end && ` – ${endDay ? `${endDay} ` : ''}${timeKey(end, timezone)}`}</p>
        {order.card_text && <p className="florist-card-text"><strong>Открытка</strong><br />{order.card_text}</p>}
        {order.reference_photo_key && <><p><strong>Фото-референс от менеджера</strong></p>
          <OrderPhoto objectKey={order.reference_photo_key} repository={repository} alt="Фото-референс букета" /></>}
        {preparing && !order.assembled && <div className="workflow">
          {order.status === 'new' && <button className="button primary" disabled={busy}
            onClick={() => apply({ kind: 'status', status: 'assembling' }, 'Заказ взят в работу')}>Взять в работу</button>}
          {order.status === 'assembling' && !order.assembled && <button className="button secondary" disabled={busy}
            onClick={() => apply({ kind: 'task', task: 'assembled', done: true }, 'Букет отмечен собранным')}>Отметить «Собран»</button>}
        </div>}
        {(order.photo_key || preparing) && <p><strong>Фото готового букета</strong></p>}
        {order.photo_key && <OrderPhoto objectKey={order.photo_key} repository={repository} />}
        {preparing && <PhotoUpload key={order.version} hasPhoto={Boolean(order.photo_key)} disabled={busy} reload={() => void reload()}
          upload={(file, key) => save({ kind: 'photo', key }, 'Фото сохранено. Букет собран', file, key)} />}
        {error && <ErrorNote>{error}</ErrorNote>}
        {error === conflict && <button className="button secondary" onClick={() => { setError(''); void reload() }}>Обновить заказ</button>}
      </div>}
    </div>
  </article>
}
