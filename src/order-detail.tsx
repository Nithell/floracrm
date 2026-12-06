import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Camera, Check, Circle, Clock3, Image, MapPin, Pencil, Phone, Upload } from 'lucide-react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { actions, balance, channels, dateKey, formatDay, fulfillment, money, nextStatus, paid, parseMoney, taskDone, taskLabels, tasks, terminal, timeKey, warnings, type Command, type ManualTask, type Order, type Workspace } from './domain'
import { conflict, photoError, problem, type Repository } from './repository'
import { AlertLine, Empty, ErrorNote, FormField, PageHeader, PaymentPill, Section, StatusPill } from './ui'
import type { SaveOrder } from './order-form'

export function Photo({ objectKey, repository }: { objectKey: string; repository: Repository }) {
  const [photo, setPhoto] = useState<{ key: string; url: string }>()
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let active = true
    let objectUrl: string | undefined
    repository.photo(objectKey).then(blob => {
      if (!active) return
      objectUrl = URL.createObjectURL(blob)
      setPhoto({ key: objectKey, url: objectUrl })
    }).catch(() => { if (active) setFailed(objectKey) })
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [objectKey, repository])
  if (photo?.key === objectKey) return <img className="bouquet-photo" src={photo.url} alt="Фотография букета из заказа" />
  return <div className="photo-placeholder"><Image size={24} />{failed === objectKey ? 'Фотография недоступна' : 'Загружаем фотографию…'}</div>
}

type DetailProps = { orders: Order[]; workspace: Workspace; now: Date; repository: Repository; save: SaveOrder; reload: () => void }
export function OrderDetail({ orders, ...props }: DetailProps) {
  const { id } = useParams()
  const order = orders.find(item => item.id === id)
  if (!order) return <Empty title="Заказ не найден" note="Проверьте выбранное пространство или вернитесь к списку."><Link to="/orders" className="button secondary">К заказам</Link></Empty>
  return <Detail key={order.id} order={order} {...props} />
}

function Detail({ order, workspace, now, repository, save, reload }: Omit<DetailProps, 'orders'> & { order: Order }) {
  const location = useLocation()
  const back = (location.state?.back as string | undefined) ?? '/orders'
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [dialog, setDialog] = useState<'debt' | 'cancel' | 'payment' | null>(null)
  const [reason, setReason] = useState('')
  const [prepay, setPrepay] = useState('')
  const [additional, setAdditional] = useState('')
  const [photoFile, setPhotoFile] = useState<{ file: File; key: string }>()
  const next = nextStatus(order)
  const canUpload = order.status === 'new' || order.status === 'assembling'
  const method = order.fulfillment_type === 'delivery'

  async function run(command: Command, file?: File) {
    if (saving) return
    setSaving(true); setError('')
    try { await save(command, order, file); setDialog(null); if (file) setPhotoFile(undefined) }
    catch (failure) { setError(problem(failure)) }
    finally { setSaving(false) }
  }

  function advance() {
    if (!next) return
    if (next === 'completed' && balance(order) > 0) setDialog('debt')
    else void run({ kind: 'status', status: next })
  }

  function startPayment() {
    setPrepay(String(order.prepayment_minor / 100)); setAdditional(String(order.additional_paid_minor / 100)); setDialog('payment'); setError('')
  }

  const contact = (title: string, name: string, phone: string) => <div><dt>{title}</dt><dd>{name || '—'}</dd>{phone && <dd><a className="contact-link" href={`tel:${phone}`}><Phone size={15} />{phone}</a></dd>}</div>
  return <>
    <Link className="back-link" to={back}><ArrowLeft size={18} />К списку</Link>
    <PageHeader title={`Заказ № ${order.number}`} description={channels[order.channel]}>{!terminal(order) && <Link className="button secondary" to={`/orders/${order.id}/edit`} state={{ back }}><Pencil size={17} />Изменить</Link>}</PageHeader>
    <div className="detail-layout">
      <Section title={order.bouquet_description}><div className="detail-tags"><StatusPill order={order} /><PaymentPill order={order} /></div>
        <div className="detail-info"><p><Clock3 size={18} /><span>{formatDay(dateKey(order.scheduled_start_at, workspace.timezone), { day: 'numeric', month: 'long', weekday: 'long' })} · {timeKey(order.scheduled_start_at, workspace.timezone)}{order.scheduled_end_at && ` – ${dateKey(order.scheduled_end_at, workspace.timezone) !== dateKey(order.scheduled_start_at, workspace.timezone) ? `${formatDay(dateKey(order.scheduled_end_at, workspace.timezone), { day: 'numeric', month: 'long' })} ` : ''}${timeKey(order.scheduled_end_at, workspace.timezone)}`}</span></p><p><MapPin size={18} /><span>{fulfillment[order.fulfillment_type]} · {method ? order.delivery_address : workspace.pickup_address}</span></p></div>
        {warnings(order, now).map(alert => <AlertLine key={alert.text} urgent={alert.urgent}>{alert.text}</AlertLine>)}
        {order.cancel_reason && <p className="muted">Причина отмены: {order.cancel_reason}</p>}
      </Section>
      <Section title="Подготовка заказа"><div className="checklist">{tasks(order).map(task => {
        const done = taskDone(order, task)
        const automatic = task === 'uploaded' || task === 'handed'
        const locked = automatic || terminal(order) || order.status === 'transit' || (order.status === 'ready' && task !== 'courier')
        const Mark = done ? Check : Circle
        return locked ? <div className={`check-item ${done ? 'done' : ''}`} key={task}><Mark size={19} /><span>{taskLabels[task]}</span>{automatic && <small>{done ? 'Готово' : 'Автоматически'}</small>}</div> : <button className={`check-item ${done ? 'done' : ''}`} type="button" aria-pressed={done} disabled={saving} key={task} onClick={() => void run({ kind: 'task', task: task as ManualTask, done: !done })}><Mark size={19} /><span>{taskLabels[task]}</span></button>
      })}</div>{order.photo_required && <p className="muted small">Отметьте отправку после того, как отправите фото клиенту в его канале связи.</p>}
      <div className="workflow">{next && <button className="button primary" disabled={saving} onClick={advance}>{actions[next]}<ArrowRight size={17} /></button>}{order.status === 'ready' && <button className="button secondary" disabled={saving} onClick={() => void run({ kind: 'status', status: 'assembling' })}>Вернуть в сборку</button>}</div></Section>
      <Section title="Оплата"><dl className="money-details"><div><dt>Стоимость</dt><dd>{money(order.total_minor)}</dd></div><div><dt>Предоплата</dt><dd>{money(order.prepayment_minor)}</dd></div><div><dt>Доплаты</dt><dd>{money(order.additional_paid_minor)}</dd></div><div><dt>Получено</dt><dd>{money(paid(order))}</dd></div><div className="money-balance"><dt>Остаток к оплате</dt><dd>{money(balance(order))}</dd></div></dl>{order.status !== 'cancelled' && (order.status !== 'completed' || balance(order) > 0) && <button className="button secondary" disabled={saving} onClick={startPayment}>Учесть оплату</button>}</Section>
      <Section title="Контакты"><dl className="contact-list">{contact('Заказчик', order.customer_name, order.customer_phone)}{contact('Получатель', order.recipient_name, order.recipient_phone)}</dl></Section>
      <Section title="Фото букета">{order.photo_key ? <Photo objectKey={order.photo_key} repository={repository} /> : <div className="photo-placeholder"><Camera size={24} />Фото ещё нет</div>}
        {canUpload && <div className="upload-controls"><label className="button secondary upload-pick"><Upload size={17} />{order.photo_key ? 'Выбрать новое фото' : 'Выбрать фото'}<input type="file" aria-label="Выбрать фотографию" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={event => {
          const file = event.target.files?.[0]
          if (!file) return
          const issue = photoError(file)
          setError(issue ?? '')
          setPhotoFile(issue ? undefined : { file, key: crypto.randomUUID() })
          event.target.value = ''
        }} /></label>{photoFile && <><span className="small muted">{photoFile.file.name}</span><button className="button primary" disabled={saving} onClick={() => void run({ kind: 'photo', key: photoFile.key }, photoFile.file)}>Загрузить фото</button></>}</div>}
      </Section>
      <Section title="Открытка и комментарий"><dl className="contact-list"><div><dt>Текст открытки</dt><dd>{order.card_text || 'Открытка не нужна'}</dd></div><div><dt>Комментарий</dt><dd>{order.comments || '—'}</dd></div></dl></Section>
    </div>
    {error && <div className="detail-error"><ErrorNote>{error}</ErrorNote>{error === conflict && <button className="button secondary" onClick={() => { reload(); setError('') }}>Обновить карточку</button>}</div>}
    {!terminal(order) && <button className="text-button danger cancel-order" disabled={saving} onClick={() => { setDialog('cancel'); setError('') }}>Отменить заказ</button>}
    {dialog && <div className="modal-backdrop" onClick={() => { if (!saving) setDialog(null) }}><form role="dialog" aria-modal="true" aria-labelledby="dialog-title" className="panel dialog" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape' && !saving) setDialog(null) }} onSubmit={e => {
      e.preventDefault()
      if (dialog === 'debt') void run({ kind: 'status', status: 'completed', confirmDebt: true })
      if (dialog === 'cancel') void run({ kind: 'status', status: 'cancelled', reason })
      if (dialog === 'payment') {
        const first = parseMoney(prepay), second = parseMoney(additional)
        if (!Number.isFinite(first + second) || first + second > order.total_minor) { setError('Укажите суммы с точностью до копейки. Оплата не может превышать стоимость.'); return }
        void run({ kind: 'payment', prepayment: first, additional: second })
      }
    }}>
      <h2 id="dialog-title">{dialog === 'debt' ? 'Завершить с остатком?' : dialog === 'cancel' ? 'Отменить заказ?' : 'Учесть оплату'}</h2>
      {dialog === 'debt' && <p>Останется к оплате {money(balance(order))}. Доплату можно внести после завершения.</p>}
      {dialog === 'cancel' && <FormField label="Причина отмены"><textarea autoFocus maxLength={500} required value={reason} onChange={e => setReason(e.target.value)} /></FormField>}
      {dialog === 'payment' && <div className="fields"><FormField label="Предоплата, ₽"><input inputMode="decimal" disabled={order.status === 'completed'} value={prepay} onChange={e => setPrepay(e.target.value)} /></FormField><FormField label="Всего доплат, ₽"><input autoFocus inputMode="decimal" value={additional} onChange={e => setAdditional(e.target.value)} /></FormField></div>}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="form-actions"><button className="button secondary" type="button" disabled={saving} onClick={() => { setDialog(null); setError('') }}>Назад</button><button className={`button ${dialog === 'cancel' ? 'destructive' : 'primary'}`} disabled={saving}>{saving ? 'Сохраняем…' : 'Подтвердить'}</button></div>
    </form></div>}
  </>
}
