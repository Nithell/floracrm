import type { ReactNode } from 'react'
import { AlertCircle, CalendarDays, Check, ChevronDown, ChevronRight, Clock3, Flower2, Package, Truck, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { channels, fulfillment, money, paymentLabels, paymentStatus, statuses, timeKey, warnings, type Order, type Workspace } from './domain'

export function Brand() { return <div className="brand"><div className="brand-icon"><Flower2 size={22} strokeWidth={1.8} /></div><div>Flora<span>CRM</span></div></div> }
export function PageHeader({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <header className="page-header"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>
}
export function Empty({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return <div className="empty panel"><CalendarDays size={28} /><h3>{title}</h3><p>{note}</p>{children}</div>
}
export function ErrorNote({ children }: { children: ReactNode }) { return <div className="notice notice-error" role="alert"><AlertCircle size={18} /><span>{children}</span></div> }
export function StatusPill({ order }: { order: Order }) { return <span className={`tag status-${order.status}`}>{statuses[order.status]}</span> }
export function PaymentPill({ order }: { order: Order }) { const status = paymentStatus(order); return <span className={`tag payment-${status}`}>{paymentLabels[status]}</span> }

export function OrderCard({ order, workspace, now, back }: { order: Order; workspace: Workspace; now: Date; back: string }) {
  const alerts = warnings(order, now)
  const Method = order.fulfillment_type === 'delivery' ? Truck : Package
  const severe = alerts.some(a => a.urgent)
  const top = alerts.find(a => a.urgent) ?? alerts[0]
  return <Link className={`order-card ${severe ? 'order-urgent' : alerts.length ? 'order-warning' : ''}`} to={`/orders/${order.id}`} state={{ back }}>
    <div className="order-time"><strong>{timeKey(order.scheduled_start_at, workspace.timezone)}</strong><span>{order.scheduled_end_at ? `до ${timeKey(order.scheduled_end_at, workspace.timezone)}` : 'Выдача'}</span></div>
    <div className="order-main">
      <div className="order-meta"><span>№ {order.number}</span><span className="dot" /><span>{channels[order.channel]}</span></div>
      <div className="order-name">{order.bouquet_description}</div>
      <div className="order-sub"><span>{order.customer_name}</span><span className="dot" /><span><Method size={14} />{fulfillment[order.fulfillment_type]}</span></div>
      <div className="order-mobile-tags"><StatusPill order={order} /><PaymentPill order={order} /></div>
      {top && <div className={`order-alert ${severe ? 'urgent' : ''}`}><TriangleAlert size={14} /><span>{top.text}{alerts.length > 1 ? ` · +${alerts.length - 1}` : ''}</span></div>}
    </div>
    <div className="order-totals"><strong>{money(order.total_minor)}</strong><StatusPill order={order} /><PaymentPill order={order} /></div>
    <ChevronRight className="order-arrow" size={19} />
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
