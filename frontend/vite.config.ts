import react from '@vitejs/plugin-react'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const BRAND = 'Sultan Saray'

/**
 * VITE_BRAND — другое название для отдельного стенда (Vercel). Заменяет «Sultan Saray» в готовой сборке:
 * тексты, заголовок страницы, манифест приложения, service worker. Без переменной сборка не меняется.
 */
function brand(name: string): Plugin {
  let out = 'dist'
  return {
    name: 'brand',
    apply: 'build',
    configResolved: (c) => { out = c.build.outDir },
    closeBundle() {
      for (const f of readdirSync(out, { recursive: true, encoding: 'utf8' })) {
        if (!/\.(html|js|css|webmanifest)$/.test(f)) continue
        const path = join(out, f)
        const text = readFileSync(path, 'utf8')
        if (text.includes(BRAND)) writeFileSync(path, text.replaceAll(BRAND, name))
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  // frontend/.env: VITE_API_URL — адрес API в браузере; VITE_BACKEND — куда проксировать /api в dev;
  // VITE_ALLOWED_HOSTS — домены, с которых открывают dev-сервер (туннель), через запятую
  const env = loadEnv(mode, process.cwd(), '')
  const backend = env.VITE_BACKEND || 'http://127.0.0.1:8012'
  const allowedHosts = (env.VITE_ALLOWED_HOSTS || '').split(',').map((h) => h.trim()).filter(Boolean)

  const brandName = (env.VITE_BRAND || '').trim()

  return {
    plugins: [react(), ...(brandName && brandName !== BRAND ? [brand(brandName)] : [])],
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
