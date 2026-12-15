import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const backend = process.env.VITE_BACKEND ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    proxy: {
      '/api': { target: backend },
      '/admin': { target: backend },
      '/static': { target: backend },
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
  },
})
