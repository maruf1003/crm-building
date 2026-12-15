const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const usd2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Квартиры договора: «4-11» или «4-11, 12» (несколько квартир одного блока). */
export function aptsShort(s: { apartment: { block_name: string; number: number }; extra_apartments?: { block_name: string; number: number }[] }) {
  const all = [s.apartment, ...(s.extra_apartments ?? [])]
  const sameBlock = all.every((a) => a.block_name === all[0].block_name)
  return sameBlock
    ? `${all[0].block_name}-${all.map((a) => a.number).join(', ')}`
    : all.map((a) => `${a.block_name}-${a.number}`).join('; ')
}

/** $12,345 для целых сумм и $12,345.60 для дробных. */
export const money = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0)
  return Number.isInteger(Math.round(n * 100) / 100) ? usd0.format(n) : usd2.format(n)
}

export const moneyShort = (v: number) => {
  const n = Number(v)
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`
  if (Math.abs(n) >= 10_000) return `$${(n / 1000).toFixed(0)}k`
  return money(n)
}

export const date = (v: string | null | undefined) => {
  if (!v) return '—'
  const [y, m, d] = v.slice(0, 10).split('-')
  return `${d}.${m}.${y}`
}

export const today = () => new Date().toLocaleDateString('sv-SE')

export const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number)
  const target = new Date(y, m - 1 + n, 1)
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(d, last))
  return target.toLocaleDateString('sv-SE')
}

export const fileSize = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`)
