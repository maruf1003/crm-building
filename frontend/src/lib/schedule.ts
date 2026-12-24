import { addMonths } from './format'
import type { ScheduleRow } from '../api/types'

/** Число day в том же месяце (или через plusMonths); если такого дня нет — последний день месяца. */
export function onDay(iso: string, day: number, plusMonths = 0): string {
  const [y, m] = iso.split('-').map(Number)
  const last = new Date(y, m + plusMonths, 0).getDate()
  return new Date(y, m - 1 + plusMonths, Math.min(day, last)).toLocaleDateString('sv-SE')
}

/** Тот же алгоритм, что на сервере (services.build_schedule): поровну, остаток от округления — в последний месяц.
 * Первый платёж — firstDue, следующие — paymentDay каждого месяца. */
export function buildSchedule(amount: number, months: number, firstDue: string, paymentDay?: number | null): ScheduleRow[] {
  const cents = Math.round(amount * 100)
  if (!months || months < 1 || cents <= 0 || !firstDue) return []
  let base = Math.floor(cents / months / 100) * 100
  if (base === 0) base = Math.floor(cents / months)
  return Array.from({ length: months }, (_, i) => ({
    number: i + 1,
    due_date: i > 0 && paymentDay ? onDay(firstDue, paymentDay, i) : addMonths(firstDue, i),
    amount: (i === months - 1 ? cents - base * (months - 1) : base) / 100,
  }))
}

export const sumRows = (rows: { amount: number | string }[]) =>
  Math.round(rows.reduce((s, r) => s + Number(r.amount || 0) * 100, 0)) / 100
