export interface TelegramJob {
  event_id: string
  order_id: string
  order_number: number
  description: string
  start_at: string
  end_at: string
  timezone: string
}

export type DeliveryResult =
  | { status: 'sent'; result: 'telegram_ok'; messageId: number }
  | { status: 'failed' | 'unknown'; result: string; messageId: null }

export async function sendTelegram(
  job: TelegramJob,
  configuration: { token: string; chatId: string; appUrl: URL },
  request = fetch,
): Promise<DeliveryResult> {
  const date = new Intl.DateTimeFormat('ru-RU', {
    timeZone: job.timezone, day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  })
  const interval = date.formatRange(new Date(job.start_at), new Date(job.end_at))
  const orderLink = new URL(configuration.appUrl)
  orderLink.hash = `/orders/${encodeURIComponent(job.order_id)}`
  const text = [
    `Учебный заказ № ${job.order_number} готов`, job.description,
    `Доставка: ${interval} (${job.timezone})`, 'Пожалуйста, вызовите курьера.', orderLink.href,
  ].join('\n')

  try {
    const response = await request(`https://api.telegram.org/bot${configuration.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: configuration.chatId, text, link_preview_options: { is_disabled: true } }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    const data = await response.json()
    const messageId = data?.result?.message_id
    if (response.ok && data?.ok === true && Number.isSafeInteger(messageId) && messageId > 0) {
      return { status: 'sent', result: 'telegram_ok', messageId }
    }
    if (response.status >= 400 && response.status < 500 && data?.ok === false) {
      return { status: 'failed', result: `telegram_${response.status}`, messageId: null }
    }
    return { status: 'unknown', result: 'unconfirmed_response', messageId: null }
  } catch {
    return { status: 'unknown', result: 'network_or_timeout', messageId: null }
  }
}
