import { useEffect, useRef, useState } from 'react'
import { LogOut, RefreshCw } from 'lucide-react'
import { dateKey, formatDay, timeKey, type Workspace } from './domain'
import { OrderPhoto } from './order-photo'
import { PhotoUpload } from './photo-upload'
import { listPhotoOrders, problem, type PhotoOrder, type Repository } from './repository'
import { Empty, ErrorNote, FormField, Loading, PageHeader, Section, Toast } from './ui'

export function FloristPhotos({ workspace, workspaces, choose, repository, signOut }: {
  workspace: Workspace; workspaces: Workspace[]; choose: (id: string) => void; repository: Repository; signOut: () => Promise<void>
}) {
  const [orders, setOrders] = useState<PhotoOrder[]>()
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const revision = useRef(0)
  const order = orders?.find(item => item.id === selected)

  async function reload() {
    const request = ++revision.current
    try {
      const current = await listPhotoOrders(workspace.id)
      if (request === revision.current) { setOrders(current); setError('') }
    } catch (failure) {
      if (request === revision.current) setError(problem(failure))
    }
  }

  useEffect(() => {
    void reload()
    return () => { revision.current++ }
  }, [workspace.id])

  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(false), 3500)
    return () => window.clearTimeout(timer)
  }, [saved])

  return <>
    <PageHeader title="Фото заказов" description={workspace.name}>
      <button className="button secondary" onClick={() => void signOut().catch(failure => setError(problem(failure)))}><LogOut size={18} />Выйти</button>
    </PageHeader>
    <Section title="Заказы">
      <div className="fields">
        {workspaces.length > 1 && <FormField label="Активное пространство"><select value={workspace.id} onChange={event => choose(event.target.value)}>
          {workspaces.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></FormField>}
        {!orders && !error && <Loading />}
        {orders?.length === 0 && <Empty title="Нет заказов для подготовки" note="Новые заказы появятся после обновления списка." />}
        {!!orders?.length && <FormField label="Выберите заказ"><select value={order?.id ?? ''} onChange={event => setSelected(event.target.value)}>
          <option value="">Выберите заказ</option>
          {orders.map(item => <option key={item.id} value={item.id}>№{item.number} · {item.bouquet_description}</option>)}
        </select></FormField>}
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="button secondary" onClick={() => void reload()}><RefreshCw size={17} />Обновить список</button>
      </div>
    </Section>
    {order && <Section title={`Заказ № ${order.number}`}>
      <p>{order.bouquet_description}</p>
      <p className="muted">{formatDay(dateKey(order.scheduled_start_at, workspace.timezone), { day: 'numeric', month: 'long' })} · {timeKey(order.scheduled_start_at, workspace.timezone)}</p>
      {order.photo_key && <OrderPhoto objectKey={order.photo_key} repository={repository} />}
      {order.status === 'ready' ? <p className="muted">Заказ готов. Фото можно изменить во время подготовки.</p> :
        <PhotoUpload key={`${order.id}:${order.version}`} hasPhoto={Boolean(order.photo_key)} reload={() => void reload()} upload={async (file, key) => {
          await repository.write({ id: key, orderId: order.id, version: order.version, command: { kind: 'photo', key } }, file)
          setSaved(true)
          await reload()
        }} />}
    </Section>}
    {saved && <Toast message="Фото сохранено" />}
  </>
}
