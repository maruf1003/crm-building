import { addMonths } from './format'
import type { ScheduleRow } from '../api/types'

/** Тот же алгоритм, что на сервере (services.build_schedule): поровну, остаток от округления — в последний месяц. */
export function buildSchedule(amount: number, months: number, firstDue: string): ScheduleRow[] {
  const cents = Math.round(amount * 100)
  if (!months || months < 1 || cents <= 0 || !firstDue) return []
  let base = Math.floor(cents / months / 100) * 100
  if (base === 0) base = Math.floor(cents / months)
  return Array.from({ length: months }, (_, i) => ({
    number: i + 1,
    due_date: addMonths(firstDue, i),
    amount: (i === months - 1 ? cents - base * (months - 1) : base) / 100,
  }))
}

export const sumRows = (rows: { amount: number | string }[]) =>
  Math.round(rows.reduce((s, r) => s + Number(r.amount || 0) * 100, 0)) / 100
