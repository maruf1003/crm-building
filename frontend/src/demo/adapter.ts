import axios, { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'

/**
 * Демо-режим (VITE_DEMO=1): ответы API берутся из снимка demo-data.json, сервер не нужен.
 * Списки фильтруются, сортируются и листаются прямо в браузере. Изменения не сохраняются.
 */
type Row = Record<string, unknown>
type Snapshot = Record<string, unknown>

let snapshot: Promise<Snapshot> | null = null
/** Файлы (3D-модели) лежат в снимке как base64 и отдаются через blob:-ссылки. */
async function loadSnapshot(): Promise<Snapshot> {
  let text = await (await fetch('./demo-data.json')).text()
  const files = (JSON.parse(text) as Snapshot)['files'] as Record<string, { type: string; b64: string }> | undefined
  for (const [name, f] of Object.entries(files ?? {})) {
    const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))
    text = text.split(JSON.stringify(name)).join(JSON.stringify(URL.createObjectURL(new Blob([bytes], { type: f.type }))))
  }
  return JSON.parse(text) as Snapshot
}
const load = () => (snapshot ??= loadSnapshot())

const READONLY_MSG = 'Демо-версия: изменения не сохраняются / Demo: o‘zgarishlar saqlanmaydi'
const PAGE_SIZE = 25
const SKIP = new Set(['page', 'page_size', 'ordering', 'search', 'lang'])
const DATE_FIELD: Record<string, string> = {
  sales: 'contract_date',
  installments: 'due_date',
  payments: 'paid_at',
  clients: 'created_at',
}

function respond(config: InternalAxiosRequestConfig, status: number, data: unknown): AxiosResponse {
  const response: AxiosResponse = { data, status, statusText: String(status), headers: {}, config, request: {} }
  if (status >= 400) throw new AxiosError(READONLY_MSG, AxiosError.ERR_BAD_REQUEST, config, {}, response)
  return response
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Значение поля: в самой строке, во вложенных apartment/client/seller или в связанной продаже. */
function field(row: Row, key: string, sales: Map<number, Row>): unknown {
  if (key in row) {
    const v = row[key]
    return v && typeof v === 'object' && 'id' in (v as Row) ? (v as Row).id : v
  }
  for (const nested of ['apartment', 'client', 'seller']) {
    const n = row[nested]
    if (n && typeof n === 'object' && key in (n as Row)) return (n as Row)[key]
  }
  const saleId = (row.sale_id ?? row.sale) as number | undefined
  const sale = saleId != null ? sales.get(Number(saleId)) : undefined
  if (sale && sale !== row) return field(sale, key, new Map())
  return undefined
}

function installmentStatus(r: Row): string[] {
  const unpaid = Number(r.paid_amount) < Number(r.amount)
  const t = today()
  const due = String(r.due_date)
  const out: string[] = []
  if (!unpaid) out.push('paid')
  else {
    out.push('unpaid')
    if (due < t) out.push('overdue')
    else if (Number(r.paid_amount) > 0) out.push('partial')
    else out.push('upcoming')
  }
  return out
}

function filterList(resource: string, rows: Row[], params: URLSearchParams, sales: Map<number, Row>): Row[] {
  let out = rows
  params.forEach((raw, key) => {
    if (SKIP.has(key) || raw === '') return
    const values = raw.split(',')
    const num = Number(raw)
    if (key === 'date_from' || key === 'created_from') {
      out = out.filter((r) => String(r[DATE_FIELD[resource]] ?? '').slice(0, 10) >= raw)
    } else if (key === 'date_to' || key === 'created_to') {
      out = out.filter((r) => String(r[DATE_FIELD[resource]] ?? '').slice(0, 10) <= raw)
    } else if (key.endsWith('_min') || key.endsWith('_max')) {
      const f = key.slice(0, -4)
      if (f === 'overdue_days') {
        const d = new Date()
        d.setDate(d.getDate() - num)
        const limit = d.toISOString().slice(0, 10)
        out = out.filter((r) => r.oldest_overdue != null && String(r.oldest_overdue) <= limit)
      } else {
        const ge = key.endsWith('_min')
        out = out.filter((r) => {
          const v = Number(field(r, f, sales))
          return ge ? v >= num : v <= num
        })
      }
    } else if (key === 'has_overdue') {
      out = out.filter((r) => (Number(r.overdue_total) > 0) === (raw === 'true'))
    } else if (key === 'has_debt') {
      out = out.filter((r) => (Number(r.debt_total) > 0) === (raw === 'true'))
    } else if (resource === 'installments' && key === 'status') {
      out = out.filter((r) => installmentStatus(r).some((s) => values.includes(s)))
    } else {
      out = out.filter((r) => {
        const v = field(r, key, sales)
        return v === undefined || values.includes(String(v))
      })
    }
  })
  const search = params.get('search')?.toLowerCase()
  if (search) out = out.filter((r) => JSON.stringify(r).toLowerCase().includes(search))
  const ordering = params.get('ordering')
  if (ordering) {
    const keys = ordering.split(',')
    out = [...out].sort((a, b) => {
      for (const k of keys) {
        const desc = k.startsWith('-')
        const f = desc ? k.slice(1) : k
        const va = field(a, f, sales)
        const vb = field(b, f, sales)
        const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va ?? '').localeCompare(String(vb ?? ''), 'ru', { numeric: true })
        if (c) return desc ? -c : c
      }
      return 0
    })
  }
  return out
}

function paginate(rows: Row[], params: URLSearchParams) {
  const size = Number(params.get('page_size')) || PAGE_SIZE
  const page = Number(params.get('page')) || 1
  const start = (page - 1) * size
  return {
    count: rows.length,
    next: start + size < rows.length ? `?page=${page + 1}` : null,
    previous: page > 1 ? `?page=${page - 1}` : null,
    results: rows.slice(start, start + size),
  }
}

export const demoAdapter: AxiosAdapter = async (config) => {
  const data = await load()
  const method = (config.method ?? 'get').toLowerCase()
  const u = new URL(axios.getUri(config), 'http://demo')
  const path = u.pathname
  const params = u.searchParams
  if (method !== 'get') {
    if (path === '/api/auth/login/' || path === '/api/auth/refresh/') return respond(config, 200, data['session'])
    if (path === '/api/auth/logout/') return respond(config, 200, {})
    return respond(config, 403, { detail: READONLY_MSG })
  }
  if (config.responseType === 'blob') return respond(config, 403, { detail: READONLY_MSG })

  if (path === '/api/dashboard/') {
    const q = ['block', 'project', 'seller']
      .filter((k) => params.get(k))
      .sort()
      .map((k) => `${k}=${params.get(k)}`)
      .join('&')
    const hit = data['dash:' + q] ?? data['dash:' + q.split('&').filter((p) => !p.startsWith('seller')).join('&')] ?? data['dash:']
    return respond(config, 200, hit)
  }

  const exact = path + u.search
  if (exact in data) return respond(config, 200, data[exact])

  const all = data['all:' + path] as Row[] | undefined
  if (all) {
    const sales = new Map(((data['all:/api/sales/'] as Row[]) ?? []).map((s) => [Number(s.id), s]))
    const resource = path.split('/')[2]
    return respond(config, 200, paginate(filterList(resource, all, params, sales), params))
  }
  if (path in data) return respond(config, 200, data[path])
  const prefix = Object.keys(data).find((k) => k.startsWith(path + '?'))
  if (prefix) return respond(config, 200, data[prefix])
  return respond(config, 404, { detail: 'Not found' })
}
