import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [react(), VitePWA({
    registerType: 'autoUpdate',
    includeAssets: ['icon-192.png', 'icon-512.png', 'offline.html'],
    manifest: {
      name: 'FloraCRM', short_name: 'FloraCRM', lang: 'ru', start_url: '/', scope: '/',
      display: 'standalone', theme_color: '#F7F8F5', background_color: '#F7F8F5',
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
      ],
    },
    workbox: {
      cleanupOutdatedCaches: true,
      navigateFallback: null,
      globIgnores: ['**/index.html'],
      runtimeCaching: [{
        urlPattern: ({ request }) => request.mode === 'navigate',
        handler: 'NetworkOnly',
        options: { precacheFallback: { fallbackURL: '/offline.html' } },
      }],
    },
  })],
})
