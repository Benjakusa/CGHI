import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Keep local API calls same-origin in the browser; the backend owns CORS
      // policy for deployed origins while Vite proxies development requests.
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
        configure: (proxy) => {
          // The browser talks to Vite on the same origin. Do not forward that
          // browser Origin to the local API, where it would trigger CORS.
          proxy.on('proxyReq', (proxyReq) => proxyReq.removeHeader('origin'));
        },
      },
      // Backend serves uploaded images at /uploads/<file> on port 4000.
      // Without this proxy, <img src="/uploads/..."> resolves against the
      // Vite dev server (5173) and 404s. Works for existing DB rows too,
      // since they all store relative "/uploads/..." paths.
      '/uploads': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
})
