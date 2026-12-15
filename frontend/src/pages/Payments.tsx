import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import { download } from '../api/client'
import type { Payment } from '../api/types'
import { useI18n } from '../i18n'
import { useFilters, useList } from '../lib/hooks'
import { date, money } from '../lib/format'
import { Empty, Field, Pager, SearchInput, Spinner, useToast } from '../components/ui'
import { ObjectSellerPeriod } from '../components/SharedFilters'

const DEFAULTS = {
  search: '', project: '', block: '', seller: '', date_from: '', date_to: '', method: '', kind: '',
  is_cancelled: 'false', amount_min: '', amount_max: '', ordering: '-paid_at',
}

export default function Payments() {
  const { t, tr, lang } = useI18n()
  const toast = useToast()
  const nav = useNavigate()
  const { filters: f, page, set, reset } = useFilters(DEFAULTS)
  const { data, isLoading } = useList<Payment>('/payments/', { ...f, page })
  const pageSum = data?.results.reduce((s, p) => s + (p.is_cancelled ? 0 : Number(p.amount)), 0) ?? 0
  const exportXlsx = () => download('/reports/payments.xlsx', { ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), lang }, 'payments.xlsx').catch(() => toast('Error', true))
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.payments}</h1>
        <button className="btn dark" onClick={exportXlsx}><Download size={16} /> {t.downloadXlsx}</button>
      </div>
      <div className="card">
        <div className="filters">
          <Field label={t.search}><SearchInput value={f.search} onChange={(v) => set({ search: v })} placeholder={`${t.fullName}, ${t.contract}, ${t.receiptNumber}`} /></Field>
          <ObjectSellerPeriod f={f} set={set} periodLabel={t.paidAt} />
          <Field label={t.method}>
            <select value={f.method} onChange={(e) => set({ method: e.target.value })}>
              <option value="">{t.all}</option>
              {(['cash', 'card', 'transfer'] as const).map((m) => <option key={m} value={m}>{tr('pm', m)}</option>)}
            </select>
          </Field>
          <Field label={t.kind}>
            <select value={f.kind} onChange={(e) => set({ kind: e.target.value })}>
              <option value="">{t.all}</option>
              {(['down_payment', 'installment', 'full'] as const).map((m) => <option key={m} value={m}>{tr('pk', m)}</option>)}
            </select>
          </Field>
          <Field label={t.cancelled}>
            <select value={f.is_cancelled} onChange={(e) => set({ is_cancelled: e.target.value })}>
              <option value="">{t.any}</option><option value="false">{t.no}</option><option value="true">{t.yes}</option>
            </select>
          </Field>
          <Field label={`${t.amount} ≥`}><input type="number" value={f.amount_min} onChange={(e) => set({ amount_min: e.target.value })} /></Field>
          <Field label={`${t.amount} ≤`}><input type="number" value={f.amount_max} onChange={(e) => set({ amount_max: e.target.value })} /></Field>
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
                    <th>{t.paidAt}</th><th>{t.client}</th><th>{t.contract}</th><th className="hide-sm">{t.apartment}</th>
                    <th>{t.kind}</th><th>{t.method}</th><th className="num">{t.amount}</th><th className="hide-sm">{t.acceptedBy}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((p) => (
                    <tr key={p.id} className={`click${p.is_cancelled ? ' cancelled' : ''}`} onClick={() => nav(`/sales/${p.sale}`)}>
                      <td className="nowrap">{date(p.paid_at)}</td>
                      <td className="strong">{p.client_name}</td>
                      <td className="nowrap">№{p.contract_number}</td>
                      <td className="hide-sm small">{p.apartment_label}</td>
                      <td>{tr('pk', p.kind)}</td>
                      <td>{tr('pm', p.method)}</td>
                      <td className="num strong">{money(p.amount)}</td>
                      <td className="hide-sm small">{p.created_by?.full_name}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td colSpan={6}>{t.total} ({t.page.toLowerCase()})</td><td className="num">{money(pageSum)}</td><td className="hide-sm" /></tr></tfoot>
              </table>
            </div>
            <Pager page={page} count={data.count} onPage={(p) => set({ page: p })} />
          </>
        )}
      </div>
    </div>
  )
}
