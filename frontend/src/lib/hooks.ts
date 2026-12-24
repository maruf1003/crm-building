import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, clean } from '../api/client'
import type { Paginated } from '../api/types'

/** Список с пагинацией; фильтры хранятся в URL, чтобы ссылкой можно было поделиться. */
export function useFilters<T extends Record<string, string>>(defaults: T) {
  const [sp, setSp] = useSearchParams()
  const filters = useMemo(() => {
    const out = { ...defaults } as Record<string, string>
    for (const k of Object.keys(defaults)) out[k] = sp.get(k) ?? defaults[k]
    return out as T
  }, [sp, defaults])
  const page = Number(sp.get('page') ?? 1)
  const set = useCallback(
    (patch: Partial<T> & { page?: number }) => {
      const next = new URLSearchParams(sp)
      for (const [k, v] of Object.entries(patch)) {
        if (v === '' || v === undefined || v === null || (k !== 'page' && v === defaults[k])) next.delete(k)
        else next.set(k, String(v))
      }
      if (!('page' in patch)) next.delete('page')
      setSp(next, { replace: true })
    },
    [sp, setSp, defaults],
  )
  const reset = useCallback(() => setSp(new URLSearchParams(), { replace: true }), [setSp])
  return { filters, page, set, reset }
}

export function useMedia(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', notify)
      return () => m.removeEventListener('change', notify)
    },
    () => window.matchMedia(query).matches,
  )
}

export function useList<T>(url: string, params: Record<string, unknown>, enabled = true) {
  return useQuery({
    queryKey: [url, params],
    queryFn: async () => (await api.get<Paginated<T>>(url, { params: clean(params) })).data,
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function useAll<T>(url: string, params: Record<string, unknown> = {}, enabled = true) {
  return useQuery({
    queryKey: [url, 'all', params],
    queryFn: async () => (await api.get<Paginated<T>>(url, { params: { page_size: 500, ...clean(params) } })).data.results,
    enabled,
  })
}

export function useOne<T>(url: string | null) {
  return useQuery({
    queryKey: [url],
    queryFn: async () => (await api.get<T>(url!)).data,
    enabled: !!url,
  })
}
