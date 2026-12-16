import { expect, it, vi } from 'vitest'
import { sendTelegram, type TelegramJob } from '../supabase/functions/telegram-notify/delivery'

const job: TelegramJob = {
  event_id: '42', order_id: 'test-order', order_number: 105, description: 'Учебный букет',
  start_at: '2026-12-16T12:00:00Z', end_at: '2026-12-16T13:00:00Z', timezone: 'Europe/Moscow',
}
const configuration = { token: 'test', chatId: '-123', appUrl: new URL('https://example.test/telegram/') }

it('отправляет только данные учебного букета и сохраняет подтверждённый message_id', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, result: { message_id: 105 } }))
  const withPrivateFields = { ...job, customer_phone: '+12025550114', delivery_address: 'Учебный адрес' }
  expect(await sendTelegram(withPrivateFields, configuration, request)).toEqual({ status: 'sent', result: 'telegram_ok', messageId: 105 })
  expect(request).toHaveBeenCalledTimes(1)
  const body = JSON.parse(String(request.mock.calls[0][1]?.body))
  expect(body.chat_id).toBe('-123')
  for (const fragment of ['№ 105', 'Учебный букет', '15:00', '16:00', 'вызовите курьера', 'https://example.test/telegram/#/orders/test-order']) {
    expect(body.text).toContain(fragment)
  }
  expect(body.text).not.toMatch(/Учебный адрес|12025550114/)
})

it.each([
  [403, { ok: false }, 'failed', 'telegram_403'],
  [429, { ok: false }, 'failed', 'telegram_429'],
  [502, { ok: false }, 'unknown', 'unconfirmed_response'],
  [200, { ok: true }, 'unknown', 'unconfirmed_response'],
])('классифицирует HTTP %i без повторной отправки', async (code, payload, status, result) => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload, { status: code }))
  expect(await sendTelegram(job, configuration, request)).toEqual({ status, result, messageId: null })
  expect(request).toHaveBeenCalledTimes(1)
})

it('не отправляет повторно после тайм-аута и не возвращает текст исключения', async () => {
  const request = vi.fn<typeof fetch>().mockRejectedValue(new Error('внутренние детали запроса'))
  expect(await sendTelegram(job, configuration, request)).toEqual({ status: 'unknown', result: 'network_or_timeout', messageId: null })
  expect(request).toHaveBeenCalledTimes(1)
})
