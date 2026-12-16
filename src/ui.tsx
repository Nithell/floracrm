import type { ReactNode } from 'react'
import { AlertCircle, CalendarDays, Check, ChevronDown, Clock3, Flower2, Package, Truck, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { channels, dateKey, displayedStatus, displayedStatuses, formatDay, fulfillment, money, paymentLabels, paymentStatus, taskDone, tasks, timeKey, type Order, type Status, type Workspace } from './domain'
import { OrderPhoto } from './order-photo'
import type { ListedOrder } from './order-priority'
import type { Repository } from './repository'

export function Brand() { return <div className="brand"><div className="brand-icon"><Flower2 size={22} strokeWidth={1.8} /></div><div>Flora<span>CRM</span></div></div> }
export function PageHeader({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="page-header"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>
}
export function Empty({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return <div className="empty panel"><CalendarDays size={28} /><h3>{title}</h3><p>{note}</p>{children}</div>
}
export function ErrorNote({ children }: { children: ReactNode }) { return <div className="notice notice-error" role="alert"><AlertCircle size={18} /><span>{children}</span></div> }
export function StatusPill({ status, assembled, assemblingLabel }: { status: Status; assembled: boolean; assemblingLabel?: string }) {
  const key = displayedStatus(status, assembled)
  return <span className={`tag status-${key}`}>{key === 'assembling' && assemblingLabel ? assemblingLabel : displayedStatuses[key]}</span>
}
export function PaymentPill({ order }: { order: Order }) { const status = paymentStatus(order); return <span className={`tag payment-${status}`}>{paymentLabels[status]}</span> }

export function OrderCard({ entry, workspace, repository, back, showDate = false }: { entry: ListedOrder; workspace: Workspace; repository: Repository; back: string; showDate?: boolean }) {
  const { order, day, alerts, priority } = entry
  const Method = order.fulfillment_type === 'delivery' ? Truck : Package
  const applicable = tasks(order)
  const done = applicable.filter(task => taskDone(order, task)).length
  const zone = workspace.timezone
  const endDay = order.scheduled_end_at ? dateKey(order.scheduled_end_at, zone) : day
  const formattedDate = (date: string) => formatDay(date, { day: 'numeric', month: 'short' })
  return <Link className={`order-card order-${priority}`} to={`/orders/${order.id}`} state={{ back }}>
    <OrderPhoto objectKey={order.photo_key} repository={repository} compact />
    <div className="order-main">
      <div className="order-meta"><span>№ {order.number}</span><span className="dot" /><span>{channels[order.channel]}</span></div>
      <div className="order-name">{order.bouquet_description}</div>
      <div className="order-client">{order.customer_name}</div>
    </div>
    <div className="order-totals"><strong>{money(order.total_minor)}</strong><PaymentPill order={order} /></div>
    <div className="order-overview">
      <span className="order-time"><Method size={14} aria-hidden="true" /><span>{fulfillment[order.fulfillment_type]} · <strong>{showDate && `${formattedDate(day)}, `}{timeKey(order.scheduled_start_at, zone)}{order.scheduled_end_at && `–${endDay !== day ? `${formattedDate(endDay)}, ` : ''}${timeKey(order.scheduled_end_at, zone)}`}</strong></span></span>
      <StatusPill status={order.status} assembled={taskDone(order, 'assembled')} />
      <span className="order-progress"><progress aria-label="Выполнено пунктов чек-листа" value={done} max={applicable.length} /><span>{done}/{applicable.length}</span></span>
    </div>
    {!!alerts.length && <ul className="order-alerts" aria-label="Предупреждения по заказу">{alerts.map(alert => <li key={alert.text} className={alert.urgent ? 'urgent' : undefined}><TriangleAlert size={13} aria-hidden="true" /><span>{alert.text}</span></li>)}</ul>}
  </Link>
}

export function FormField({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return <label className={`field ${error ? 'field-error' : ''}`}><span>{label}</span>{children}{error && <small>{error}</small>}</label>
}
export function Section({ title, children }: { title: string; children: ReactNode }) { return <section className="panel section"><h2>{title}</h2>{children}</section> }
export function Explanation({ children }: { children: ReactNode }) { return <details className="explanation"><summary>Как считается <ChevronDown size={16} /></summary><p>{children}</p></details> }
export function AlertLine({ urgent, children }: { urgent: boolean; children: ReactNode }) { return <div className={`notice ${urgent ? 'notice-error' : 'notice-warn'}`}><TriangleAlert size={18} /><span>{children}</span></div> }
export function Toast({ message }: { message: string }) { return <div className="toast" role="status"><Check size={18} />{message}</div> }
export function Loading() { return <div className="empty panel" role="status"><Clock3 size={22} /><p>Загружаем данные…</p></div> }
