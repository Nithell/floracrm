import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const phase = process.argv[2]
assert.ok(['before', 'after'].includes(phase), 'Use before or after')
const directory = new URL('../docs/iteration-01/', import.meta.url)
await mkdir(directory, { recursive: true })
const server = await createServer({
  envDir: false,
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
})
assert.ok(!process.env.VITE_SUPABASE_URL && !process.env.VITE_SUPABASE_PUBLISHABLE_KEY, 'The captures use the browser demo only')
const now = '2026-12-06T13:30:00Z'
const viewportSizes = [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 430, height: 932 }]
await server.listen()
let browser
const measurements = []
try {
  browser = await chromium.launch({ channel: 'chrome' })
  for (const viewport of viewportSizes) {
    const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 1, locale: 'ru-RU' })
    await page.clock.setFixedTime(new Date(now))
    await page.goto('http://127.0.0.1:5181/')
    await page.locator('.order-card').first().waitFor()
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('floracrm-demo-v1', 1)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => resolve(request.result)
      })
      try {
        await new Promise((resolve, reject) => {
          const transaction = db.transaction('state', 'readwrite')
          const store = transaction.objectStore('state')
          const request = store.get('demo')
          request.onsuccess = () => {
            const state = request.result
            const source = state.orders.find(order => order.number === 104)
            state.orders.push({ ...source, id: 'iteration-overdue', number: 107, customer_name: 'Учебный клиент', bouquet_description: 'Лизиантус и эвкалипт', scheduled_start_at: '2026-12-05T12:00:00Z', scheduled_end_at: '2026-12-05T13:00:00Z', card_text: 'С праздником!', photo_required: true })
            store.put(state, 'demo')
          }
          transaction.oncomplete = resolve
          transaction.onabort = () => reject(transaction.error)
        })
      } finally { db.close() }
    })
    for (const [screen, path] of [['today', '/'], ['orders', '/orders']]) {
      await page.goto(`http://127.0.0.1:5181${path}`)
      await page.locator('.order-card').first().waitFor()
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      const size = await page.evaluate(({ screen }) => {
        const nav = document.querySelector('.mobile-nav').getBoundingClientRect()
        const selector = screen === 'today' ? '.calendar, .date-bar' : '.search-panel'
        const panel = document.querySelector(selector)?.getBoundingClientRect()
        const cards = [...document.querySelectorAll('.order-card')]
        return {
          panelHeight: panel ? Math.round(panel.height) : null,
          panelWidth: panel ? Math.round(panel.width) : null,
          panelArea: panel ? Math.round(panel.height * panel.width) : null,
          fullyVisible: cards.filter(card => card.getBoundingClientRect().bottom <= nav.top).length,
          partlyVisible: cards.filter(card => card.getBoundingClientRect().top < nav.top).length,
          horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
          firstOrders: cards.slice(0, 4).map(card => card.querySelector('.order-meta').textContent.trim().match(/№\s*\d+/)?.[0]),
        }
      }, { screen })
      measurements.push({ screen, ...viewport, ...size })
      const file = `${phase}-${screen}-${viewport.width}.png`
      await writeFile(new URL(file, directory), await page.screenshot({ animations: 'disabled' }))
    }
    await page.close()
  }
  await writeFile(new URL(`${phase}.json`, directory), JSON.stringify({ now, measurements }, null, 2) + '\n')
  console.log(JSON.stringify(measurements))
} finally {
  await browser?.close()
  await server.close()
}
