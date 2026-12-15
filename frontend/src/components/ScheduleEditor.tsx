import { Plus, Trash2 } from 'lucide-react'
import type { ScheduleRow } from '../api/types'
import { useI18n } from '../i18n'
import { addMonths, money } from '../lib/format'
import { sumRows } from '../lib/schedule'

/** Редактируемая таблица графика: даты и суммы каждого месяца, контроль итоговой суммы. */
export default function ScheduleEditor({ rows, onChange, target }: { rows: ScheduleRow[]; onChange: (r: ScheduleRow[]) => void; target: number }) {
  const { t } = useI18n()
  const total = sumRows(rows)
  const diff = Math.round((target - total) * 100) / 100
  const update = (i: number, patch: Partial<ScheduleRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
        <table>
          <thead><tr><th>{t.month}</th><th>{t.dueDate}</th><th className="num">{t.amount}, $</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="muted">{i + 1}</td>
                <td><input type="date" value={r.due_date} onChange={(e) => update(i, { due_date: e.target.value })} style={{ maxWidth: 170 }} /></td>
                <td className="num"><input type="number" step="0.01" min={0} value={r.amount} onChange={(e) => update(i, { amount: e.target.value as unknown as number })} style={{ maxWidth: 140, textAlign: 'right' }} /></td>
                <td><button className="btn ghost icon" onClick={() => onChange(rows.filter((_, j) => j !== i))} disabled={rows.length <= 1}><Trash2 size={15} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button className="btn sm" onClick={() => onChange([...rows, { due_date: rows.length ? addMonths(rows[rows.length - 1].due_date, 1) : new Date().toLocaleDateString('sv-SE'), amount: Math.max(0, diff) }])}>
          <Plus size={14} /> {t.addMonth}
        </button>
        <div className="spacer" />
        <span>{t.scheduleSum}: <b>{money(total)}</b> · {t.mustEqual} <b>{money(target)}</b></span>
        {diff !== 0 && <span className="badge coral">{t.difference}: {money(diff)}</span>}
      </div>
    </div>
  )
}
