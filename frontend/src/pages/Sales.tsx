import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import type { SaleList } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useFilters, useList } from '../lib/hooks'
import { aptsShort, date, money } from '../lib/format'
import { Empty, Field, Pager, Progress, SaleBadge, SearchInput, Spinner } from '../components/ui'
import { ObjectSellerPeriod } from '../components/SharedFilters'

const DEFAULTS = {
  search: '', project: '', block: '', seller: '', date_from: '', date_to: '', status: '', payment_type: '',
  rooms: '', has_overdue: '', has_debt: '', overdue_days_min: '', ordering: '-contract_date',
}

export default function Sales() {
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const nav = useNavigate()
  const { filters: f, page, set, reset } = useFilters(DEFAULTS)
  const { data, isLoading } = useList<SaleList>('/sales/', { ...f, page })
  const sortable = (key: string, label: string, num = true) => (
    <th className={num ? 'num' : ''} style={{ cursor: 'pointer' }} onClick={() => set({ ordering: f.ordering === `-${key}` ? key : `-${key}` })}>
      {label}{f.ordering === key ? ' ↑' : f.ordering === `-${key}` ? ' ↓' : ''}
    </th>
  )
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.sales}</h1>
        {canWrite && <Link to="/sales/new" className="btn primary"><Plus size={18} /> {t.newSale}</Link>}
      </div>
      <div className="card">
        <div className="filters">
          <Field label={t.search}><SearchInput value={f.search} onChange={(v) => set({ search: v })} placeholder={`${t.contract}, ${t.fullName}, ${t.phone}`} /></Field>
          <ObjectSellerPeriod f={f} set={set} periodLabel={t.contractDate} />
          <Field label={t.status}>
            <select value={f.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="">{t.all}</option>
              {(['active', 'completed', 'cancelled'] as const).map((s) => <option key={s} value={s}>{tr('ss', s)}</option>)}
            </select>
          </Field>
          <Field label={t.paymentType}>
            <select value={f.payment_type} onChange={(e) => set({ payment_type: e.target.value })}>
              <option value="">{t.all}</option>
              <option value="installment">{t.pt_installment}</option>
              <option value="full">{t.pt_full}</option>
            </select>
          </Field>
          <Field label={t.rooms}>
            <select value={f.rooms} onChange={(e) => set({ rooms: e.target.value })}>
              <option value="">{t.all}</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t.roomsN(n)}</option>)}
            </select>
          </Field>
          <Field label={t.hasOverdue}>
            <select value={f.has_overdue} onChange={(e) => set({ has_overdue: e.target.value })}>
              <option value="">{t.any}</option><option value="true">{t.yes}</option><option value="false">{t.no}</option>
            </select>
          </Field>
          <Field label={`${t.overdue} ≥ N ${t.overdueDays}`}>
            <input type="number" min={1} value={f.overdue_days_min} onChange={(e) => set({ overdue_days_min: e.target.value })} />
          </Field>
          <Field label={t.hasDebt}>
            <select value={f.has_debt} onChange={(e) => set({ has_debt: e.target.value })}>
              <option value="">{t.any}</option><option value="true">{t.yes}</option><option value="false">{t.no}</option>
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
                    {sortable('contract_date', t.contract, false)}
                    <th>{t.client}</th>
                    <th>{t.apartment}</th>
                    <th className="hide-sm">{t.seller}</th>
                    {sortable('price', t.totalToPay)}
                    {sortable('paid_total', t.paid)}
                    {sortable('debt_total', t.debt)}
                    {sortable('overdue_total', t.overdue)}
                    {sortable('next_due_date', t.nextDue, false)}
                    <th>{t.status}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((s) => (
                    <tr key={s.id} className={`click${s.overdue_total > 0 && s.status === 'active' ? ' overdue' : ''}${s.status === 'cancelled' ? ' cancelled' : ''}`} onClick={() => nav(`/sales/${s.id}`)}>
                      <td><div className="strong nowrap">№{s.contract_number}</div><div className="small muted">{date(s.contract_date)} · {tr('pt', s.payment_type)}</div></td>
                      <td><div className="strong">{s.client.full_name}</div><div className="small muted nowrap">{s.client.phone}</div><div className="small muted show-sm">{t.seller}: {s.seller.full_name}</div></td>
                      <td className="nowrap">{aptsShort(s)}<div className="small muted">{s.extra_apartments?.length ? t.apartmentsN(s.extra_apartments.length + 1) : t.roomsN(s.apartment.rooms)} · {s.total_area} m²</div></td>
                      <td className="hide-sm small">{s.seller.full_name}</td>
                      <td className="num">{money(s.total_amount)}</td>
                      <td className="num">{money(s.paid_total)}<div style={{ width: 80, marginLeft: 'auto', marginTop: 4 }}><Progress value={s.total_amount ? (s.paid_total / s.total_amount) * 100 : 0} /></div></td>
                      <td className="num">{money(s.debt_total)}</td>
                      <td className={`num${s.overdue_total > 0 ? ' accent strong' : ' muted'}`}>{money(s.overdue_total)}</td>
                      <td className="nowrap">{date(s.next_due_date)}</td>
                      <td><SaleBadge status={s.status} overdue={s.overdue_total} /></td>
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
