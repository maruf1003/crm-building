import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // frontend/.env: VITE_API_URL — адрес API в браузере; VITE_BACKEND — куда проксировать /api в dev;
  // VITE_ALLOWED_HOSTS — домены, с которых открывают dev-сервер (туннель), через запятую
  const env = loadEnv(mode, process.cwd(), '')
  const backend = env.VITE_BACKEND || 'http://127.0.0.1:8012'
  const allowedHosts = (env.VITE_ALLOWED_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean)

  return {
    plugins: [react()],
    server: {
      host: true,
      allowedHosts,
      proxy: {
        '/api': { target: backend },
        '/admin': { target: backend },
        '/static': { target: backend },
      },
    },
    build: {
      chunkSizeWarningLimit: 1500,
    },
  }
})
