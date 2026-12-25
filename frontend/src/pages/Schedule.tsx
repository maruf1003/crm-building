import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import { download } from '../api/client'
import type { Installment } from '../api/types'
import { useI18n } from '../i18n'
import { useFilters, useList } from '../lib/hooks'
import { date, money } from '../lib/format'
import { Empty, Field, InstBadge, ReminderMark, Pager, SearchInput, Spinner, useToast } from '../components/ui'
import { ObjectSellerPeriod } from '../components/SharedFilters'

type Row = Installment & { sale_id: number; contract_number: string; client_name: string; client_phone: string; apartment_label: string }

const DEFAULTS = { search: '', project: '', block: '', seller: '', date_from: '', date_to: '', status: '', ordering: 'due_date' }

/** Все строки графиков всех клиентов: кто, когда и сколько должен заплатить. */
export default function Schedule() {
  const { t, lang } = useI18n()
  const toast = useToast()
  const nav = useNavigate()
  const { filters: f, page, set, reset } = useFilters(DEFAULTS)
  const { data, isLoading } = useList<Row>('/installments/', { ...f, page })
  const exportXlsx = () => download('/reports/schedule.xlsx', { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), lang }, 'schedule.xlsx').catch(() => toast('Error', true))
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.navSchedule}</h1>
        <button className="btn dark" onClick={exportXlsx}><Download size={16} /> {t.downloadXlsx}</button>
      </div>
      <div className="card">
        <div className="filters">
          <Field label={t.search}><SearchInput value={f.search} onChange={(v) => set({ search: v })} placeholder={`${t.fullName}, ${t.phone}, ${t.contract}`} /></Field>
          <ObjectSellerPeriod f={f} set={set} periodLabel={t.dueDate} />
          <Field label={t.status}>
            <select value={f.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="">{t.all}</option>
              <option value="overdue">{t.is_overdue}</option>
              <option value="unpaid">{t.is_unpaid}</option>
              <option value="upcoming">{t.is_upcoming}</option>
              <option value="partial">{t.is_partial}</option>
              <option value="paid">{t.is_paid}</option>
            </select>
          </Field>
          <button className="btn" onClick={reset}>{t.reset}</button>
        </div>
      </div>
      <div className="card">
        {isLoading ? <Spinner /> : !data?.results.length ? <Empty /> : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th style={{ cursor: 'pointer' }} onClick={() => set({ ordering: f.ordering === 'due_date' ? '-due_date' : 'due_date' })}>{t.dueDate}{f.ordering === 'due_date' ? ' ↑' : f.ordering === '-due_date' ? ' ↓' : ''}</th>
                    <th>{t.client}</th><th>{t.contract}</th><th className="hide-sm">{t.apartment}</th><th>{t.month}</th>
                    <th className="num">{t.amount}</th><th className="num">{t.paidAmount}</th><th className="num">{t.remaining}</th><th>{t.status}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((r) => (
                    <tr key={r.id} className={`click${r.status === 'overdue' ? ' overdue' : r.status === 'paid' ? ' paid' : ''}`} onClick={() => nav(`/sales/${r.sale_id}`)}>
                      <td className="nowrap strong">{date(r.due_date)}</td>
                      <td><div className="strong">{r.client_name}</div><div className="small muted nowrap">{r.client_phone}</div></td>
                      <td className="nowrap">№{r.contract_number}</td>
                      <td className="hide-sm small">{r.apartment_label}</td>
                      <td>{r.number}</td>
                      <td className="num">{money(r.amount)}</td>
                      <td className="num">{money(r.paid_amount)}</td>
                      <td className={`num${r.status === 'overdue' ? ' accent strong' : ''}`}>{money(r.remaining)}</td>
                      <td><InstBadge status={r.status} /> <ReminderMark inst={r} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} count={data.count} onPage={(p) => set({ page: p })} />
          </>
        )}
      </div>
    </div>
  )
}
