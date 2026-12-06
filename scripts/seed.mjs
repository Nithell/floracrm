import { createClient } from '@supabase/supabase-js'

const url = process.env.VITE_SUPABASE_URL
const publicKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
const adminKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const password = process.env.FLORA_DEMO_PASSWORD
const hosts = ['localhost', '127.0.0.1', '[::1]']
if (!url || !hosts.includes(new URL(url).hostname) || !publicKey || !adminKey || !password || password.length < 12) {
  throw new Error('В .env.local задайте локальный URL Supabase, публичный ключ, SUPABASE_SERVICE_ROLE_KEY и FLORA_DEMO_PASSWORD от 12 символов.')
}
const auth = { persistSession: false, autoRefreshToken: false }
const admin = createClient(url, adminKey, { auth })
const client = createClient(url, publicKey, { auth })
const demo = '70aa7329-ad63-4ecf-858b-ed86ad69937f'
const work = '70aa7329-ad63-4ecf-858b-ed86ad699380'
const manager = 'flora-demo@example.test'
const owner = 'flora-work@example.test'
const outsider = 'flora-no-access@example.test'

function value({ data, error }) { if (error) throw new Error(error.message); return data }

async function ensureUser(email) {
  for (let page = 1; ; page++) {
    const { users } = value(await admin.auth.admin.listUsers({ page, perPage: 100 }))
    const existing = users.find(user => user.email === email)
    if (existing) return value(await admin.auth.admin.updateUserById(existing.id, { password })).user.id
    if (users.length < 100) break
  }
  return value(await admin.auth.admin.createUser({ email, password, email_confirm: true })).user.id
}

value(await admin.from('workspaces').upsert([
  { id: demo, name: 'Учебная мастерская', kind: 'demo', pickup_address: 'Учебная улица, 1' },
  { id: work, name: 'Тестовый рабочий контур', kind: 'work', pickup_address: 'Учебная улица, 2' },
]))
const demoUser = await ensureUser(manager)
const workUser = await ensureUser(owner)
await ensureUser(outsider)
value(await admin.from('workspace_members').upsert([
  { workspace_id: demo, user_id: demoUser, role: 'manager' },
  { workspace_id: work, user_id: workUser, role: 'owner' },
]))

async function addOrders(email, workspace, samples) {
  value(await client.auth.signInWithPassword({ email, password }))
  for (const [index, [description, channel]] of samples.entries()) {
    const commandId = `644bfec2-692c-49a7-b87a-${(index + (workspace === work ? 100 : 0)).toString().padStart(12, '0')}`
    const existing = value(await admin.from('order_commands').select('command_id').eq('workspace_id', workspace).eq('command_id', commandId).maybeSingle())
    if (existing) continue
    const start = new Date(Date.now() + (30 + index * 75) * 60_000)
    const end = new Date(start.getTime() + 60 * 60_000)
    value(await client.rpc('apply_order_command', {
      p_workspace: workspace, p_command_id: commandId, p_order: null, p_version: null,
      p_body: { kind: 'create', input: { channel, bouquet_description: description, fulfillment_type: 'delivery', scheduled_start_at: start.toISOString(), scheduled_end_at: end.toISOString(), customer_name: `Учебный клиент ${index + 1}`, customer_phone: '+12025550114', recipient_name: `Учебный получатель ${index + 1}`, recipient_phone: '+12025550115', delivery_address: 'Учебная улица, 5', card_text: index === 0 ? 'С тёплыми пожеланиями!' : '', comments: 'Синтетические данные', photo_required: index === 0, total_minor: 350_000 + 25_000 * index, prepayment_minor: 150_000, additional_paid_minor: 0 } },
    }))
  }
  value(await client.auth.signOut({ scope: 'local' }))
}

await addOrders(manager, demo, [['Пионы и эвкалипт', 'vk'], ['Гортензии и розы', 'site'], ['Полевой букет', 'max']])
await addOrders(owner, work, [['Синтетический заказ рабочего контура', 'other']])
console.log(`Учебные аккаунты готовы: ${manager}, ${owner}, ${outsider}. Пароль задан переменной FLORA_DEMO_PASSWORD.`)
