import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Save } from 'lucide-react'
import { Link, useBlocker, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { channels, dateKey, dateObject, fulfillment, localInstant, money, normalizePhone, parseMoney, timeKey, validateOrder, type Command, type Order, type OrderInput, type Workspace } from './domain'
import { conflict, inputOf, newId, photoError, problem, type Repository } from './repository'
import { OrderPhoto } from './order-photo'
import { AlertLine, ErrorNote, FormField, PageHeader, Section } from './ui'

export type SaveOrder = (command: Command, order?: Order, file?: File) => Promise<string>

export function OrderForm({ workspace, order, repository, save, reload }: {
  workspace: Workspace; order?: Order; repository: Repository; save: SaveOrder; reload: () => void
}) {
  const [params] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const candidate = params.get('date') ?? ''
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(candidate) && Number.isFinite(dateObject(candidate).getTime()) ? candidate : dateKey(new Date(), workspace.timezone)
  const [input, setInput] = useState<OrderInput>(() => order ? inputOf(order) : {
    channel: 'site', fulfillment_type: 'delivery', bouquet_description: '', scheduled_start_at: '', scheduled_end_at: null,
    customer_name: '', customer_phone: '', recipient_name: '', recipient_phone: '', delivery_address: '', card_text: '', comments: '',
    photo_required: false, total_minor: 0, prepayment_minor: 0, additional_paid_minor: 0,
  })
  const [startDate, setStartDate] = useState(order ? dateKey(order.scheduled_start_at, workspace.timezone) : initialDate)
  const [endDate, setEndDate] = useState(order?.scheduled_end_at ? dateKey(order.scheduled_end_at, workspace.timezone) : initialDate)
  const [startTime, setStartTime] = useState(order ? timeKey(order.scheduled_start_at, workspace.timezone) : '')
  const [endTime, setEndTime] = useState(order?.scheduled_end_at ? timeKey(order.scheduled_end_at, workspace.timezone) : '')
  const [cost, setCost] = useState(order ? String(order.total_minor / 100) : '')
  const [prepay, setPrepay] = useState(order ? String(order.prepayment_minor / 100) : '0')
  const [additional, setAdditional] = useState(order ? String(order.additional_paid_minor / 100) : '0')
  const [sameContact, setSameContact] = useState(Boolean(order?.recipient_name && order.recipient_name === order.customer_name && order.recipient_phone === order.customer_phone))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [failure, setFailure] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [acceptedVersion, setAcceptedVersion] = useState(order?.version)
  const [reference, setReference] = useState<{ file: File; id: string }>()
  const [referencePreview, setReferencePreview] = useState('')
  const [referenceError, setReferenceError] = useState('')
  const mayLeave = useRef(false)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !mayLeave.current && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm('Выйти без сохранения изменений?')) blocker.proceed()
    else blocker.reset()
  }, [blocker])
  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (event: BeforeUnloadEvent) => { if (!mayLeave.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty])
  useEffect(() => {
    if (!reference) { setReferencePreview(''); return }
    const url = URL.createObjectURL(reference.file)
    setReferencePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [reference])
  const back = order ? `/orders/${order.id}` : (location.state?.back as string | undefined) ?? '/orders'
  const backState = order ? { back: location.state?.back } : undefined
  const delivery = input.fulfillment_type === 'delivery'
  const fixed = order?.status === 'transit'
  const prepFixed = fixed || order?.status === 'ready'
  const calculated = parseMoney(cost) - parseMoney(prepay || '0') - parseMoney(additional || '0')
  const edit = <K extends keyof OrderInput>(key: K, value: OrderInput[K]) => { setInput(prev => ({ ...prev, [key]: value })); setDirty(true) }
  const phone = (name: 'customer_phone' | 'recipient_phone', label: string) => <FormField label={label} error={errors[name]}><input name={name} type="tel" autoComplete="off" placeholder="+7 900 000-00-00" value={input[name]} onChange={e => edit(name, e.target.value)} aria-invalid={Boolean(errors[name])} /></FormField>
  const text = (name: 'customer_name' | 'recipient_name' | 'delivery_address', label: string, locked = false) => <FormField label={label} error={errors[name]}><input name={name} autoComplete="off" disabled={locked} value={input[name]} onChange={e => edit(name, e.target.value)} aria-invalid={Boolean(errors[name])} /></FormField>

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const form = event.currentTarget
    const data: OrderInput = {
      ...input, bouquet_description: input.bouquet_description.trim(), customer_name: input.customer_name.trim(),
      customer_phone: normalizePhone(input.customer_phone), recipient_name: (sameContact ? input.customer_name : input.recipient_name).trim(),
      recipient_phone: normalizePhone(sameContact ? input.customer_phone : input.recipient_phone),
      delivery_address: delivery ? input.delivery_address.trim() : '', card_text: input.card_text.trim(), comments: input.comments.trim(),
      scheduled_start_at: fixed && order ? order.scheduled_start_at : localInstant(startDate, startTime, workspace.timezone),
      scheduled_end_at: fixed && order ? order.scheduled_end_at : delivery ? localInstant(endDate, endTime, workspace.timezone) : null,
      total_minor: parseMoney(cost), prepayment_minor: parseMoney(prepay || '0'), additional_paid_minor: parseMoney(additional || '0'),
    }
    const invalid = validateOrder(data)
    if (!prepFixed && referenceError) invalid.reference = referenceError
    if (sameContact) { delete invalid.recipient_name; delete invalid.recipient_phone }
    else if (input.recipient_phone.trim() && !data.recipient_phone) invalid.recipient_phone = 'Укажите телефон с кодом страны'
    setErrors(invalid)
    if (Object.keys(invalid).length) {
      form.querySelector<HTMLElement>(`[name="${Object.keys(invalid)[0]}"]`)?.focus()
      return
    }
    setSaving(true); setFailure('')
    try {
      const attachment = prepFixed ? undefined : reference
      const command: Command = { kind: order ? 'edit' : 'create', input: data, ...(attachment ? { reference: attachment.id } : {}) }
      const id = await save(command, order && { ...order, version: acceptedVersion ?? order.version }, attachment?.file)
      mayLeave.current = true
      navigate(`/orders/${id}`, { replace: true, state: { back: order ? location.state?.back : back } })
    } catch (error) { setFailure(problem(error)) }
    finally { setSaving(false) }
  }

  return <>
    <Link className="back-link" to={back} state={backState}><ArrowLeft size={18} />Назад</Link>
    <PageHeader title={order ? `Изменить заказ № ${order.number}` : 'Новый заказ'} description={`Время указано для магазина · ${workspace.timezone}`} />
    <form className="form-layout" noValidate onChange={() => setDirty(true)} onSubmit={submit}>
      <Section title="Заказ"><div className="fields">
        <FormField label="Канал поступления" error={errors.channel}><select name="channel" value={input.channel} onChange={e => edit('channel', e.target.value as OrderInput['channel'])}>{Object.entries(channels).map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></FormField>
        <FormField label="Описание букета *" error={errors.bouquet_description}><textarea name="bouquet_description" rows={2} placeholder="Состав, цвет или пожелания" value={input.bouquet_description} disabled={prepFixed} onChange={e => edit('bouquet_description', e.target.value)} aria-invalid={Boolean(errors.bouquet_description)} /></FormField>
        {!prepFixed && <FormField label="Фото-референс для флориста" error={referenceError}>
          <input name="reference" type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} aria-invalid={Boolean(referenceError)} onChange={event => {
            const file = event.target.files?.[0]
            if (!file) return
            const issue = photoError(file)
            setReferenceError(issue ?? '')
            setReference(issue ? undefined : { file, id: newId() })
            event.target.value = ''
          }} />
        </FormField>}
        {reference && referencePreview && <img className="bouquet-photo" src={referencePreview} alt="Предпросмотр фото-референса" />}
        {!reference && order?.reference_photo_key && <OrderPhoto objectKey={order.reference_photo_key} repository={repository} alt="Текущий фото-референс букета" />}
        {(reference || referenceError) && !prepFixed && <button className="button secondary" type="button" disabled={saving} onClick={() => {
          setReference(undefined)
          setReferenceError('')
        }}>Снять выбор файла</button>}
        <FormField label="Комментарий" error={errors.comments}><textarea name="comments" rows={2} placeholder="Заметка для команды" value={input.comments} onChange={e => edit('comments', e.target.value)} aria-invalid={Boolean(errors.comments)} /></FormField>
      </div></Section>
      <Section title="Получение"><div className="fields">
        <FormField label="Способ получения" error={errors.fulfillment_type}><select value={input.fulfillment_type} disabled={prepFixed} name="fulfillment_type" onChange={e => edit('fulfillment_type', e.target.value as OrderInput['fulfillment_type'])}>{Object.entries(fulfillment).map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></FormField>
        <div className="two-fields"><FormField label="Дата *" error={errors.scheduled_start_at && !startDate ? errors.scheduled_start_at : undefined}><input type="date" aria-label="Дата заказа" name={!startDate ? 'scheduled_start_at' : 'start_date'} value={startDate} disabled={fixed} onChange={e => { if (endDate === startDate) setEndDate(e.target.value); setStartDate(e.target.value) }} /></FormField><FormField label={delivery ? 'Время начала *' : 'Время выдачи *'} error={errors.scheduled_start_at && startDate ? errors.scheduled_start_at : undefined}><input name="scheduled_start_at" type="time" value={startTime} disabled={fixed} onChange={e => setStartTime(e.target.value)} /></FormField></div>
        {delivery ? <><div className="two-fields"><FormField label="Дата окончания *"><input type="date" value={endDate} disabled={fixed} onChange={e => setEndDate(e.target.value)} /></FormField><FormField label="Время окончания *" error={errors.scheduled_end_at}><input name="scheduled_end_at" type="time" value={endTime} disabled={fixed} onChange={e => setEndTime(e.target.value)} /></FormField></div>{text('delivery_address', 'Адрес доставки *', fixed)}</> : <p className="muted">Адрес самовывоза · {workspace.pickup_address}</p>}
        {startDate && startTime && Date.parse(localInstant(startDate, startTime, workspace.timezone)) < Date.now() && <AlertLine urgent={false}>Указанное время уже наступило</AlertLine>}
      </div></Section>
      <Section title="Контакты"><div className="fields"><div className="two-fields">{text('customer_name', 'Имя заказчика *')}{phone('customer_phone', 'Телефон заказчика *')}</div><label className="checkbox-row"><input type="checkbox" checked={sameContact} onChange={e => setSameContact(e.target.checked)} />Получатель — заказчик</label>{!sameContact && <div className="two-fields">{text('recipient_name', `Имя получателя${delivery ? ' *' : ''}`)}{phone('recipient_phone', `Телефон получателя${delivery ? ' *' : ''}`)}</div>}</div></Section>
      <Section title="Оплата"><div className="fields"><div className="three-fields"><FormField label="Стоимость, ₽ *" error={errors.total_minor}><input name="total_minor" inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} aria-invalid={Boolean(errors.total_minor)} /></FormField><FormField label="Предоплата, ₽" error={errors.prepayment_minor}><input name="prepayment_minor" inputMode="decimal" value={prepay} onChange={e => setPrepay(e.target.value)} aria-invalid={Boolean(errors.prepayment_minor)} /></FormField><FormField label="Доплаты, ₽" error={errors.additional_paid_minor}><input name="additional_paid_minor" inputMode="decimal" value={additional} onChange={e => setAdditional(e.target.value)} aria-invalid={Boolean(errors.additional_paid_minor)} /></FormField></div><p className="remaining">Остаток к оплате <strong>{Number.isFinite(calculated) && calculated >= 0 ? money(calculated) : '—'}</strong></p></div></Section>
      <Section title="Подготовка"><div className="fields"><FormField label="Текст открытки" error={errors.card_text}><textarea name="card_text" rows={2} value={input.card_text} disabled={prepFixed} onChange={e => edit('card_text', e.target.value)} /></FormField><label className="checkbox-row"><input type="checkbox" checked={input.photo_required} disabled={prepFixed} onChange={e => edit('photo_required', e.target.checked)} />Нужно отправить фотографию клиенту</label></div></Section>
      {failure && <ErrorNote>{failure}</ErrorNote>}
      {failure === conflict && <div className="notice notice-warn"><span>Загрузите карточку и сверьте свои правки перед повтором.</span><button type="button" className="button secondary" onClick={reload}>Обновить карточку</button></div>}
      {order && order.version !== acceptedVersion && <label className="checkbox-row"><input type="checkbox" onChange={e => setAcceptedVersion(e.target.checked ? order.version : undefined)} />Я сверил правки с актуальной версией заказа</label>}
      <div className="form-actions"><Link className="button secondary" to={back} state={backState}>Отмена</Link><button className="button primary" disabled={saving || Boolean(order && acceptedVersion !== order.version)}><Save size={18} />{saving ? 'Сохраняем…' : 'Сохранить заказ'}</button></div>
    </form>
  </>
}
