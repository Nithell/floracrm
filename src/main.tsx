import { StrictMode, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, createHashRouter, Navigate, NavLink, Route, RouterProvider, Routes, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { BarChart3, CalendarDays, ClipboardList, Flower2, LogOut, RefreshCw, Settings as SettingsIcon, ShieldCheck, Smartphone, Store, WifiOff } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { Analytics } from './analytics'
import { Today, Orders } from './calendar'
import { DemoCleanup } from './demo-cleanup'
import { Florist } from './florist'
import type { Command, Order, Workspace } from './domain'
import { OrderDetail } from './order-detail'
import { OrderForm } from './order-form'
import { cloudConfigured, cloudRepository, demoRepository, listWorkspaces, localWorkspace, newId, problem, supabase, type Repository, type Request, type Snapshot } from './repository'
import { Brand, Empty, ErrorNote, FormField, Loading, PageHeader, Section, Toast } from './ui'
import { TelegramSettings } from './telegram'
import './styles.css'

const navigation = [
  { to: '/', label: 'Сегодня', Icon: CalendarDays }, { to: '/orders', label: 'Заказы', Icon: ClipboardList },
  { to: '/analytics', label: 'Аналитика', Icon: BarChart3 }, { to: '/settings', label: 'Настройки', Icon: SettingsIcon },
]

function AuthLayout({ children }: { children: React.ReactNode }) { return <main className="auth-layout"><Brand />{children}</main> }

function SignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase || busy) return
    setBusy(true); setFailure('')
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) setFailure(error.status === 400 ? 'Проверьте почту и пароль.' : problem(error))
    } catch (error) { setFailure(problem(error)) }
    finally { setBusy(false) }
  }
  return <AuthLayout><form className="panel auth-card" onSubmit={submit}><h1>Вход в FloraCRM</h1><p className="muted">Используйте учётную запись магазина.</p><div className="fields"><FormField label="Электронная почта"><input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></FormField><FormField label="Пароль"><input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></FormField>{failure && <ErrorNote>{failure}</ErrorNote>}<button className="button primary" disabled={busy}>{busy ? 'Входим…' : 'Войти'}</button></div></form></AuthLayout>
}

function SessionGate() {
  const [session, setSession] = useState<Session | null>()
  useEffect(() => {
    if (!supabase) return
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => subscription.unsubscribe()
  }, [])
  if (!cloudConfigured) return <WorkspaceApp workspace={localWorkspace} workspaces={[localWorkspace]} repository={demoRepository} local />
  if (!supabase) return <AuthLayout><ErrorNote>Укажите адрес и публичный ключ Supabase в параметрах запуска.</ErrorNote></AuthLayout>
  if (session === undefined) return <AuthLayout><Loading /></AuthLayout>
  if (!session) return <SignIn />
  return <Access key={session.user.id} userId={session.user.id} email={session.user.email} />
}

function Access({ userId, email }: { userId: string; email?: string }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>()
  const [choice, setChoice] = useState('')
  const [params, setParams] = useSearchParams()
  const requestedWorkspace = params.get('workspace')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const client = supabase!
  useEffect(() => {
    let active = true
    listWorkspaces(userId).then(value => { if (active) { setWorkspaces(value); setError('') } }).catch(failure => { if (active) setError(problem(failure)) })
    return () => { active = false }
  }, [userId, attempt])
  const requested = workspaces?.find(item => item.id === requestedWorkspace)
  const workspace = requested ?? workspaces?.find(item => item.id === choice) ?? workspaces?.[0]
  useEffect(() => {
    if (requested) setChoice(requested.id)
  }, [requested])
  function chooseWorkspace(id: string) {
    setChoice(id)
    if (requestedWorkspace) {
      const next = new URLSearchParams(params)
      next.delete('workspace')
      setParams(next, { replace: true })
    }
  }
  const repository = useMemo(() => workspace ? cloudRepository(workspace, userId) : undefined, [workspace, userId])
  async function signOut() { const { error: failure } = await client.auth.signOut({ scope: 'local' }); if (failure) throw failure }
  if (error || (workspaces && !workspace)) return <AuthLayout>{error ? <ErrorNote>{error}</ErrorNote> : <Empty title="Нет доступа к рабочему пространству" note="Попросите владельца магазина добавить вашу учётную запись." />}<button className="button secondary" onClick={() => { setError(''); setAttempt(n => n + 1) }}>Обновить доступ</button><button className="button secondary" onClick={() => void signOut().catch(failure => setError(problem(failure)))}>Выйти</button></AuthLayout>
  if (!workspace || !repository || !workspaces) return <AuthLayout><Loading /></AuthLayout>
  if (workspace.role === 'florist') return <main className="content florist-content"><Florist key={workspace.id} workspace={workspace} workspaces={workspaces} choose={chooseWorkspace} repository={repository} signOut={signOut} /></main>
  return <WorkspaceApp key={workspace.id} workspace={workspace} repository={repository} workspaces={workspaces} choose={chooseWorkspace} email={email} signOut={signOut} />
}

function WorkspaceApp({ workspace, workspaces, repository, local = false, choose, email, signOut }: { workspace: Workspace; workspaces: Workspace[]; repository: Repository; local?: boolean; choose?: (id: string) => void; email?: string; signOut?: () => Promise<void> }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [failure, setFailure] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(new Date())
  const [online, setOnline] = useState(navigator.onLine)
  const [search, setSearch] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const counter = useRef(0)
  const pending = useRef<{ fingerprint: string; request: Request; promise?: Promise<string> } | undefined>(undefined)
  const location = useLocation()
  const previousPath = useRef(location.pathname)
  const detailOrderId = /^\/orders\/([a-f0-9-]{36})$/i.exec(location.pathname)?.[1]
  const viewedOrder = snapshot?.orders.find(order => order.id === detailOrderId)
  const awaitingAssembly = Boolean(viewedOrder && (viewedOrder.status === 'new' || viewedOrder.status === 'assembling') && !viewedOrder.checklist.assembled)

  async function reload() {
    const revision = ++counter.current
    try {
      const value = await repository.read()
      if (revision === counter.current) { setFailure(''); setSnapshot(value); setNow(new Date()) }
    } catch (error) {
      if (revision === counter.current) setFailure(problem(error))
    }
  }

  useEffect(() => {
    const onTime = () => setNow(new Date())
    const onNetwork = () => { setOnline(navigator.onLine); if (navigator.onLine) void reload() }
    const onFocus = () => { if (document.visibilityState === 'visible') { onTime(); void reload() } }
    const timer = window.setInterval(onTime, 60_000)
    window.addEventListener('online', onNetwork); window.addEventListener('offline', onNetwork)
    document.addEventListener('visibilitychange', onFocus)
    void reload()
    return () => {
      counter.current++
      window.clearInterval(timer)
      window.removeEventListener('online', onNetwork); window.removeEventListener('offline', onNetwork)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [repository])
  useEffect(() => { if (!message) return; const timeout = window.setTimeout(() => setMessage(''), 3500); return () => window.clearTimeout(timeout) }, [message])
  useEffect(() => {
    const changed = previousPath.current !== location.pathname
    previousPath.current = location.pathname
    if (changed && !local && location.pathname !== '/orders/new' && /^\/orders\/[^/]+$/.test(location.pathname)) void reload()
  }, [location.pathname, local])
  useEffect(() => {
    if (!detailOrderId || !awaitingAssembly || !online || !repository.readOrder) return
    const readOrder = repository.readOrder
    let active = true
    let fetching = false
    const timer = window.setInterval(async () => {
      if (fetching || document.visibilityState !== 'visible') return
      fetching = true
      const revision = counter.current
      try {
        const fresh = await readOrder(detailOrderId)
        if (!active || !fresh || counter.current !== revision) return
        setSnapshot(current => {
          if (!current?.orders.some(order => order.id === fresh.id && order.version < fresh.version)) return current
          return { ...current, orders: current.orders.map(order => order.id === fresh.id ? fresh : order) }
        })
      } catch {
        // The card stays available and will retry on the next poll.
      } finally { fetching = false }
    }, 5000)
    return () => { active = false; window.clearInterval(timer) }
  }, [awaitingAssembly, detailOrderId, online, repository])
  useEffect(() => { window.scrollTo(0, 0) }, [location.pathname])

  async function save(command: Command, order?: Order, file?: File) {
    if (!online && !local) throw new Error('Нет подключения. Восстановите сеть и повторите сохранение.')
    const fingerprint = JSON.stringify([order?.id, order?.version, command])
    const current = pending.current
    if (current?.promise) {
      if (current.fingerprint === fingerprint) return current.promise
      throw new Error('Дождитесь сохранения предыдущего действия.')
    }
    const entry = current?.fingerprint === fingerprint ? current : { fingerprint, request: { id: newId(), command, orderId: order?.id ?? null, version: order?.version ?? null } }
    pending.current = entry
    entry.promise = (async () => {
      try {
        const id = await repository.write(entry.request, file)
        await reload()
        setMessage(command.kind === 'photo' ? 'Фото сохранено' : command.kind === 'create' ? 'Заказ создан' : 'Изменения сохранены')
        pending.current = undefined
        return id
      } finally { entry.promise = undefined }
    })()
    return entry.promise
  }

  async function leaveWorkspace() {
    if (!signOut || leaving) return
    setLeaving(true)
    setSignOutError('')
    try { await signOut() }
    catch { setSignOutError('Не удалось выйти из аккаунта. Повторите попытку.') }
    finally { setLeaving(false) }
  }

  const leave = signOut ? leaveWorkspace : undefined
  const view = { orders: snapshot?.orders ?? [], workspace, now, repository }
  const settings = <Settings workspace={workspace} workspaces={workspaces} choose={choose} local={local} email={email} leave={leave} leaving={leaving} reload={reload} telegram={repository.telegram} sampleOrders={snapshot?.orders} />
  const nav = navigation.map(({ to, label, Icon }) => <NavLink key={to} end={to === '/'} to={to} className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}><Icon size={21} strokeWidth={1.8} /><span>{label}</span></NavLink>)
  return <div className="app-shell"><aside className="sidebar"><Brand /><nav aria-label="Разделы">{nav}</nav><div className="sidebar-footer"><div className="store-icon"><Store size={18} /></div><div><strong>{workspace.name}</strong><small>{workspace.kind === 'demo' ? 'Учебное пространство' : 'Рабочее пространство'}</small></div></div></aside>
    <div className="main-shell"><header className="topbar"><div className="mobile-brand"><Brand /></div><div className="desktop-context"><Store size={17} />{workspace.name}</div>
      <div className="topbar-actions"><span className={`workspace-badge ${workspace.kind}`}><ShieldCheck size={15} />{workspace.kind === 'demo' ? 'Учебный режим' : 'Рабочий режим'}</span>
        {leave && <button className="button secondary topbar-sign-out" type="button" disabled={leaving} onClick={() => void leave()}><LogOut size={17} aria-hidden="true" />{leaving ? 'Выходим…' : 'Выйти'}</button>}
      </div>
    </header>
      <main className="content" id="main-content">
        {signOutError && <ErrorNote>{signOutError}</ErrorNote>}
        {!online && !local && <div className="notice notice-warn" role="status"><WifiOff size={18} /><span>Нет сети. Изменения можно сохранить после восстановления подключения.</span></div>}
        {failure && <div className="load-error"><ErrorNote>{failure}</ErrorNote><button className="button secondary" onClick={() => void reload()}><RefreshCw size={17} />Повторить загрузку</button></div>}
        {snapshot ? <Routes><Route index element={<Today {...view} />} /><Route path="orders" element={<Orders {...view} search={search} setSearch={setSearch} />} /><Route path="orders/new" element={<OrderForm workspace={workspace} repository={repository} save={save} reload={reload} />} /><Route path="orders/:id" element={<OrderDetail {...view} save={save} reload={reload} />} /><Route path="orders/:id/edit" element={<EditOrder orders={snapshot.orders} workspace={workspace} repository={repository} save={save} reload={reload} />} /><Route path="analytics" element={<Analytics snapshot={snapshot} workspace={workspace} now={now} />} /><Route path="settings" element={settings} /><Route path="*" element={<Navigate to="/" replace />} /></Routes> : failure ? settings : <Loading />}
      </main>
    </div><nav className="mobile-nav" aria-label="Основная навигация">{nav}</nav>{message && <Toast message={message} />}
  </div>
}

function EditOrder({ orders, ...props }: { orders: Order[] } & Omit<Parameters<typeof OrderForm>[0], 'order'>) {
  const { id } = useParams()
  const order = orders.find(item => item.id === id)
  if (!order) return <Empty title="Заказ не найден" note="Выберите заказ в списке." />
  if (order.status === 'cancelled' || order.status === 'completed') return <Navigate to={`/orders/${order.id}`} replace />
  return <OrderForm key={order.id} order={order} {...props} />
}

function Settings({ workspace, workspaces, choose, local, email, leave, leaving, reload, telegram, sampleOrders }: {
  workspace: Workspace; workspaces: Workspace[]; choose?: (id: string) => void; local: boolean; email?: string;
  leave?: () => Promise<void>; leaving: boolean; reload: () => void; telegram?: Repository['telegram']; sampleOrders?: Order[]
}) {
  const classroom = import.meta.env.MODE === 'demo-pages'
  return <><PageHeader title="Настройки" description="Пространство, доступ и установка приложения" />
    <div className="detail-layout"><Section title="Пространство"><div className="fields">{workspaces.length > 1 ? <FormField label="Активное пространство"><select value={workspace.id} onChange={e => choose?.(e.target.value)}>{workspaces.map(item => <option key={item.id} value={item.id}>{item.name}{item.kind === 'demo' ? ' · учебное' : ''}</option>)}</select></FormField> : <p className="setting-value"><Store size={18} />{workspace.name}</p>}<dl className="contact-list"><div><dt>Часовой пояс</dt><dd>{workspace.timezone}</dd></div><div><dt>Адрес самовывоза</dt><dd>{workspace.pickup_address}</dd></div></dl><button className="button secondary" onClick={reload}><RefreshCw size={17} />Обновить данные</button></div></Section>
    <Section title="Доступ"><p className="setting-value"><ShieldCheck size={19} />{local ? 'Локальная демонстрация' : workspace.role === 'owner' ? 'Владелец' : 'Менеджер'}</p>
      {email && <p>{email}</p>}
      {local && <p className="muted">Учебные данные хранятся в этом браузере. {classroom ? 'Для работы под своей ролью откройте учебный стенд с аккаунтами.' : 'Для рабочих заказов запустите приложение с Supabase и войдите в аккаунт магазина.'}</p>}
      {local && classroom && <a className="button secondary" href={`${import.meta.env.BASE_URL}../`}>Войти в учебный стенд</a>}
      {leave && <button className="button secondary" type="button" disabled={leaving} onClick={() => void leave()}><LogOut size={18} aria-hidden="true" />{leaving ? 'Выходим…' : 'Выйти'}</button>}
    </Section>
    {local && sampleOrders && <DemoCleanup orders={sampleOrders} reload={reload} />}
    {telegram && <TelegramSettings key={workspace.id} integration={telegram} owner={workspace.role === 'owner'} />}
    <Section title="На экране телефона"><p className="setting-value"><Smartphone size={19} />Открывайте FloraCRM с домашнего экрана</p><p className="muted">На Android выберите «Установить приложение» в меню Chrome. На iPhone откройте «Поделиться» в Safari и выберите «На экран Домой». Для установки откройте HTTPS-адрес.</p></Section>
    <Section title="О FloraCRM"><p className="setting-value"><Flower2 size={19} />FloraCRM · 0.1.0</p><p className="muted">Предупреждения обновляются, пока приложение открыто. Курьеров вызывают и фотографии клиентам отправляют вручную.</p></Section></div></>
}

const createRouter = ['pages', 'classroom-pages', 'demo-pages', 'telegram-pages'].includes(import.meta.env.MODE) ? createHashRouter : createBrowserRouter
const router = createRouter([{ path: '*', element: <SessionGate /> }])
createRoot(document.getElementById('root')!).render(<StrictMode><RouterProvider router={router} /></StrictMode>)
