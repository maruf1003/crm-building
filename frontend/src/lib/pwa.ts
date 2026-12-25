/**
 * Приложение на телефоне и компьютере (PWA) и push-напоминания (Web Push).
 * Service worker лежит в public/sw.js: кэширует оболочку приложения и показывает уведомления.
 */
import { useEffect, useState } from 'react'
import { api, DEMO } from '../api/client'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())

export function registerServiceWorker() {
  if (DEMO || !('serviceWorker' in navigator) || !window.isSecureContext) return
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferredPrompt = e as BeforeInstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    emit()
  })
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/** Можно ли предложить установку: Chrome/Edge/Android дают системный диалог, на iPhone — подсказка. */
export function useInstall() {
  const [, force] = useState(0)
  useEffect(() => {
    const fn = () => force((n) => n + 1)
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }, [])
  const installed = isStandalone()
  return {
    installed,
    canPrompt: !!deferredPrompt && !installed,
    iosHint: !installed && !deferredPrompt && isIos(),
    prompt: async () => {
      if (!deferredPrompt) return
      await deferredPrompt.prompt()
      await deferredPrompt.userChoice.catch(() => undefined)
      deferredPrompt = null
      emit()
    },
  }
}

// --- push ---------------------------------------------------------------------

export type PushState = 'unsupported' | 'server-off' | 'denied' | 'off' | 'on' | 'loading'

const pushSupported = () =>
  !DEMO && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext

function keyToBytes(base64url: string) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

async function serverKey(): Promise<string | null> {
  const { data } = await api.get<{ enabled: boolean; public_key: string | null }>('/push/key/')
  return data.enabled ? data.public_key : null
}

/** Подписка этого браузера, если она сделана с текущим ключом сервера. Подписку со старым ключом (после смены VAPID) снимаем. */
async function currentSubscription(reg: ServiceWorkerRegistration, key: string) {
  const sub = await reg.pushManager.getSubscription()
  if (!sub) return null
  const own = sub.options.applicationServerKey
  const want = keyToBytes(key)
  const same = !!own && own.byteLength === want.byteLength && new Uint8Array(own).every((b, i) => b === want[i])
  if (same) return sub
  await api.delete('/push/subscribe/', { data: { endpoint: sub.endpoint } }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
  return null
}

export function usePush(lang: string) {
  const [state, setState] = useState<PushState>('loading')

  useEffect(() => {
    let alive = true
    ;(async () => {
      if (!pushSupported()) return setState('unsupported')
      const key = await serverKey().catch(() => null)
      if (!alive) return
      if (!key) return setState('server-off')
      if (Notification.permission === 'denied') return setState('denied')
      const reg = await navigator.serviceWorker.ready
      const sub = await currentSubscription(reg, key)
      if (alive) setState(sub ? 'on' : 'off')
      // обновим язык подписки на сервере, если клиент переключил RU/UZ
      if (sub) api.post('/push/subscribe/', { ...sub.toJSON(), lang }).catch(() => undefined)
    })()
    return () => {
      alive = false
    }
  }, [lang])

  const enable = async () => {
    setState('loading')
    try {
      const key = await serverKey()
      if (!key) return setState('server-off')
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') return setState(perm === 'denied' ? 'denied' : 'off')
      const reg = await navigator.serviceWorker.ready
      const sub =
        (await currentSubscription(reg, key)) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) }))
      await api.post('/push/subscribe/', { ...sub.toJSON(), lang })
      setState('on')
    } catch {
      setState(Notification.permission === 'denied' ? 'denied' : 'off')
    }
  }

  const disable = async () => {
    setState('loading')
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (sub) {
      await api.delete('/push/subscribe/', { data: { endpoint: sub.endpoint } }).catch(() => undefined)
      await sub.unsubscribe().catch(() => undefined)
    }
    setState('off')
  }

  return { state, enable, disable }
}

type BadgeNavigator = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> }

/** Число непрочитанных на иконке приложения (iPhone и компьютер; на Android точку рисует сама система). */
export function setIconBadge(count: number) {
  const n = navigator as BadgeNavigator
  ;(count > 0 ? n.setAppBadge?.(count) : n.clearAppBadge?.())?.catch(() => undefined)
}

/** При выходе отписываем устройство, чтобы чужие напоминания не приходили на общий компьютер. */
export async function dropPushOnLogout() {
  setIconBadge(0)
  if (!pushSupported()) return
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await api.delete('/push/subscribe/', { data: { endpoint: sub.endpoint } }).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}
