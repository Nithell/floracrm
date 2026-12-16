import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const pagesPaths: Record<string, string> = {
    pages: '/floracrm/', 'classroom-pages': '/floracrm/', 'demo-pages': '/floracrm/demo/', 'telegram-pages': '/floracrm/telegram/',
  }
  const base = pagesPaths[mode] ?? '/'
  return {
    base,
    plugins: [react(), mode !== 'telegram-pages' && VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png', 'icon-512.png', 'offline.html'],
      manifest: {
        name: 'FloraCRM', short_name: 'FloraCRM', lang: 'ru', start_url: base, scope: base,
        display: 'standalone', theme_color: '#F7F8F5', background_color: '#F7F8F5',
        icons: [
          { src: `${base}icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        navigateFallback: null,
        globIgnores: ['**/index.html'],
        runtimeCaching: [{
          urlPattern: ({ request, url }) => request.mode === 'navigate' &&
            (url.pathname.startsWith('/floracrm/demo/') ? self.registration.scope.endsWith('/demo/') : !url.pathname.startsWith('/floracrm/telegram/')),
          handler: 'NetworkOnly',
          options: { precacheFallback: { fallbackURL: `${base}offline.html` } },
        }],
      },
    })],
  }
})
