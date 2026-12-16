import { createClient } from 'npm:@supabase/supabase-js@2.120.0'
import { timingSafeEqual } from 'node:crypto'
import { sendTelegram, type DeliveryResult, type TelegramJob } from './delivery.ts'

function authorized(request: Request) {
  const encode = new TextEncoder()
  const secret = encode.encode(Deno.env.get('TELEGRAM_WORKER_KEY') ?? '')
  const supplied = encode.encode(request.headers.get('x-telegram-worker-key') ?? '')
  return secret.length >= 32 && secret.length === supplied.length && timingSafeEqual(secret, supplied)
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  if (!authorized(request)) return new Response(null, { status: 401 })

  const projectUrl = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!projectUrl || !serviceKey) return new Response(null, { status: 503 })
  const client = createClient(projectUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const token = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? ''
  const chatId = Deno.env.get('TELEGRAM_CHAT_ID') ?? ''
  const url = Deno.env.get('FLORACRM_APP_URL') ?? ''
  const appUrl = URL.canParse(url) ? new URL(url) : null
  const config = appUrl?.protocol === 'https:' && !appUrl.username && !appUrl.password && !appUrl.search && !appUrl.hash &&
    /^\d+:[A-Za-z0-9_-]+$/.test(token) && /^-\d+$/.test(chatId)
    ? { token, chatId, appUrl: new URL(appUrl.href.endsWith('/') ? appUrl.href : `${appUrl.href}/`) } : null

  try {
    let processed = 0
    for (; processed < 5; processed++) {
      const { data, error } = await client.rpc('claim_telegram_notification')
      if (error) return new Response(null, { status: 503 })
      if (!data) break
      const job = data as TelegramJob
      const result: DeliveryResult = config
        ? await sendTelegram(job, config)
        : { status: 'failed', result: 'configuration', messageId: null }
      const saved = await client.rpc('finish_telegram_notification', {
        p_event: job.event_id, p_status: result.status, p_result: result.result, p_message_id: result.messageId,
      })
      if (saved.error || !saved.data) return new Response(null, { status: 503 })
    }
    return Response.json({ processed })
  } catch {
    return new Response(null, { status: 503 })
  }
})
