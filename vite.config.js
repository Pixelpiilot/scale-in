import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Public exchange APIs (Bybit, Delta) don't send CORS headers, so the browser
// can't call them directly. Route them through the dev/preview server instead.
const marketProxy = {
  '/proxy/bybit': {
    target: 'https://api.bybit.com',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/proxy\/bybit/, ''),
  },
  '/proxy/delta': {
    target: 'https://api.india.delta.exchange',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/proxy\/delta/, ''),
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: marketProxy },
  preview: { proxy: marketProxy },
})
