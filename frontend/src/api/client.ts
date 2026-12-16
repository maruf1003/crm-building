import axios, { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import type { User } from './types'
import { demoAdapter } from '../demo/adapter'

export const DEMO = import.meta.env.VITE_DEMO === '1'
/** Адрес бэкенда (VITE_API_URL), например https://crm-api.example.uz; пусто — тот же домен (прокси Vite / nginx). */
export const API_URL = String(import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')
if (DEMO) axios.defaults.adapter = demoAdapter

/**
 * access-токен хранится только в памяти; refresh — в httpOnly cookie,
 * поэтому XSS не может украсть долгоживущую сессию.
 */
let accessToken: string | null = null
let refreshing: Promise<string | null> | null = null
let onLogout: (() => void) | null = null

export const api = axios.create({ baseURL: `${API_URL}/api`, withCredentials: true })

export function setAccessToken(token: string | null) {
  accessToken = token
}

export function setLogoutHandler(fn: () => void) {
  onLogout = fn
}

let pendingSession: Promise<{ access: string; user: User } | null> | null = null

/** Один общий запрос на обновление: refresh-токен одноразовый (ротация), параллельные вызовы его бы «сожгли». */
export function refreshSession(): Promise<{ access: string; user: User } | null> {
  pendingSession ??= doRefresh().finally(() => {
    pendingSession = null
  })
  return pendingSession
}

async function doRefresh(): Promise<{ access: string; user: User } | null> {
  try {
    const { data } = await axios.post(`${API_URL}/api/auth/refresh/`, null, { withCredentials: true })
    accessToken = data.access
    return data
  } catch {
    accessToken = null
    return null
  }
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`
  return config
})

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retry?: boolean }) | undefined
    if (error.response?.status === 401 && original && !original._retry && !original.url?.includes('/auth/')) {
      original._retry = true
      refreshing ??= refreshSession().then((d) => d?.access ?? null).finally(() => {
        refreshing = null
      })
      const token = await refreshing
      if (token) {
        original.headers.Authorization = `Bearer ${token}`
        return api(original)
      }
      onLogout?.()
    }
    return Promise.reject(error)
  },
)

/** Человекочитаемый текст ошибки из ответа DRF. */
export function errorText(err: unknown): string {
  const e = err as AxiosError<Record<string, unknown>>
  const data = e?.response?.data
  if (!data) return e?.message ?? 'Error'
  if (typeof data === 'string') return data
  if (typeof data.detail === 'string') return data.detail
  return Object.entries(data)
    .map(([k, v]) => `${k === 'non_field_errors' ? '' : k + ': '}${Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : v}`)
    .join('\n')
}

/** Скачать файл (xlsx) с авторизацией. */
export async function download(url: string, params: Record<string, unknown>, fallbackName: string) {
  const res = await api.get(url, { params, responseType: 'blob' })
  const cd = (res.headers['content-disposition'] as string | undefined) ?? ''
  const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? fallbackName
  const href = URL.createObjectURL(res.data as Blob)
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 2000)
}

/** Убирает пустые значения из параметров фильтра. */
export function clean(params: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null))
}
