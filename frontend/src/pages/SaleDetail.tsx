import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, CalendarClock, FileText, Pencil, Plus, Printer, RefreshCw, Trash2, Upload } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { AuditEntry, DocumentFile, PayKind, PayMethod, Payment, SaleDetail as Sale, ScheduleRow } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useOne } from '../lib/hooks'
import { aptsShort, date, fileSize, money, today } from '../lib/format'
import { Empty, Field, InstBadge, ReminderMark, Modal, Progress, SaleBadge, Spinner, useToast } from '../components/ui'
import ScheduleEditor from '../components/ScheduleEditor'
import PaymentDaySelect from '../components/PaymentDaySelect'
import { onDay } from '../lib/schedule'

function useSaleMutation(saleId: number, fn: (body?: unknown) => Promise<unknown>, onDone?: () => void) {
  const qc = useQueryClient()
  const toast = useToast()
  const { t } = useI18n()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [`/sales/${saleId}/`] })
      qc.invalidateQueries({ queryKey: ['/sales/'] })
      qc.invalidateQueries({ queryKey: ['/payments/'] })
      qc.invalidateQueries({ queryKey: ['/clients/'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      toast(t.saved)
      onDone?.()
    },
    onError: (e) => toast(errorText(e), true),
  })
}

function PaymentModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const { t } = useI18n()
  const next = sale.installments.find((i) => i.status !== 'paid')
  const [v, setV] = useState({
    amount: String(next ? next.remaining : sale.summary.debt),
    paid_at: today(),
    method: 'cash' as PayMethod,
    kind: (sale.payment_type === 'full' ? 'full' : sale.summary.down_payment_paid < sale.down_payment ? 'down_payment' : 'installment') as PayKind,
    receipt_number: '',
    comment: '',
  })
  const m = useSaleMutation(sale.id, () => api.post('/payments/', { ...v, sale: sale.id }), onClose)
  return (
    <Modal title={t.addPayment} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t.cancel}</button><button className="btn primary" disabled={!Number(v.amount) || m.isPending} onClick={() => m.mutate(undefined)}>{t.save}</button></>}>
      <div className="row muted small">{t.debt}: <b>{money(sale.summary.debt)}</b>{sale.summary.overdue_amount > 0 && <span className="badge coral">{t.overdue}: {money(sale.summary.overdue_amount)}</span>}</div>
      <div className="form-grid">
        <Field label={`${t.amount}, $`}><input type="number" step="0.01" min={0.01} value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} autoFocus /></Field>
        <Field label={t.paidAt}><input type="date" value={v.paid_at} onChange={(e) => setV({ ...v, paid_at: e.target.value })} /></Field>
        <Field label={t.method}>
          <select value={v.method} onChange={(e) => setV({ ...v, method: e.target.value as PayMethod })}>
            <option value="cash">{t.pm_cash}</option><option value="card">{t.pm_card}</option><option value="transfer">{t.pm_transfer}</option>
          </select>
        </Field>
        <Field label={t.kind}>
          <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as PayKind })}>
            <option value="installment">{t.pk_installment}</option><option value="down_payment">{t.pk_down_payment}</option><option value="full">{t.pk_full}</option>
          </select>
        </Field>
        <Field label={t.receiptNumber}><input value={v.receipt_number} onChange={(e) => setV({ ...v, receipt_number: e.target.value })} /></Field>
        <Field label={t.comment}><input value={v.comment} onChange={(e) => setV({ ...v, comment: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function ReasonModal({ title, text, onClose, onConfirm, busy }: { title: string; text?: string; onClose: () => void; onConfirm: (r: string) => void; busy: boolean }) {
  const { t } = useI18n()
  const [reason, setReason] = useState('')
  return (
    <Modal title={title} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t.cancel}</button><button className="btn primary" disabled={!reason.trim() || busy} onClick={() => onConfirm(reason)}>{t.confirm}</button></>}>
      {text && <p className="muted" style={{ margin: 0 }}>{text}</p>}
      <Field label={t.reason}><textarea value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
    </Modal>
  )
}

function ScheduleModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'edit' | 'regen'>('edit')
  const [rows, setRows] = useState<ScheduleRow[]>(sale.installments.map((i) => ({ due_date: i.due_date, amount: i.amount })))
  const [regen, setRegen] = useState({ months: sale.months, first_due_date: sale.first_due_date ?? today(), payment_day: sale.payment_day, down_payment: sale.down_payment, discount: sale.discount })
  const target = sale.total_amount - sale.down_payment
  const save = useSaleMutation(sale.id, () => api.put(`/sales/${sale.id}/schedule/`, rows), onClose)
  const re = useSaleMutation(sale.id, () => api.post(`/sales/${sale.id}/regenerate-schedule/`, regen), onClose)
  return (
    <Modal title={t.editSchedule} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>{t.cancel}</button>
        {mode === 'edit'
          ? <button className="btn primary" disabled={save.isPending} onClick={() => save.mutate(undefined)}>{t.save}</button>
          : <button className="btn primary" disabled={re.isPending} onClick={() => re.mutate(undefined)}>{t.regenerate}</button>}
      </>}>
      <div className="seg">
        <button className={mode === 'edit' ? 'on' : ''} onClick={() => setMode('edit')}>{t.editSchedule}</button>
        <button className={mode === 'regen' ? 'on' : ''} onClick={() => setMode('regen')}>{t.regenerate}</button>
      </div>
      {mode === 'edit' ? (
        <ScheduleEditor rows={rows} onChange={setRows} target={target} />
      ) : (
        <div className="form-grid">
          <Field label={t.discount}><input type="number" step="0.01" value={regen.discount} onChange={(e) => setRegen({ ...regen, discount: Number(e.target.value) })} /></Field>
          <Field label={t.downPayment}><input type="number" step="0.01" value={regen.down_payment} onChange={(e) => setRegen({ ...regen, down_payment: Number(e.target.value) })} /></Field>
          <Field label={t.months}><input type="number" min={1} max={240} value={regen.months} onChange={(e) => setRegen({ ...regen, months: Number(e.target.value) })} /></Field>
          <Field label={t.paymentDay}>
            <PaymentDaySelect value={regen.payment_day} onChange={(d) => setRegen({ ...regen, payment_day: d, first_due_date: d && regen.first_due_date ? onDay(regen.first_due_date, d) : regen.first_due_date })} />
          </Field>
          <Field label={t.firstDueDate}><input type="date" value={regen.first_due_date} onChange={(e) => setRegen({ ...regen, first_due_date: e.target.value })} /></Field>
        </div>
      )}
    </Modal>
  )
}

/** Меняет день оплаты: сдвигает даты неоплаченных месяцев, суммы и платежи остаются как были. */
function PaymentDayModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const { t } = useI18n()
  const [day, setDay] = useState<number | null>(sale.payment_day)
  const save = useSaleMutation(sale.id, () => api.post(`/sales/${sale.id}/payment-day/`, { payment_day: day }), onClose)
  const rows = sale.installments.filter((i) => i.remaining > 0).map((i) => ({ ...i, next: day ? onDay(i.due_date, day) : i.due_date }))
  const newlyLate = rows.filter((r) => r.due_date >= today() && r.next < today())
  return (
    <Modal title={t.changePaymentDay} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t.cancel}</button><button className="btn primary" disabled={!day || save.isPending} onClick={() => save.mutate(undefined)}>{t.save}</button></>}>
      <p className="muted" style={{ margin: 0 }}>{t.changePaymentDayText}</p>
      <Field label={t.paymentDay} hint={(day ?? 0) > 28 ? t.paymentDayShort : t.paymentDayHint}><PaymentDaySelect value={day} onChange={setDay} /></Field>
      {newlyLate.length > 0 && <div className="error-box">{t.paymentDayLate}: {newlyLate.map((r) => date(r.next)).join(', ')}</div>}
      {!!day && rows.length > 0 && (
        <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
          <table className="keep-table">
            <thead><tr><th>{t.month}</th><th>{t.dateWas}</th><th>{t.dateWillBe}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}><td>{r.number}</td><td className="muted nowrap">{date(r.due_date)}</td><td className="strong nowrap">{date(r.next)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}

function Receipt({ sale, payment, onClose }: { sale: Sale; payment: Payment; onClose: () => void }) {
  const { t, tr } = useI18n()
  return (
    <Modal title={`${t.receipt} #${payment.id}`} onClose={onClose}
      footer={<button className="btn dark" onClick={() => window.print()}><Printer size={16} /> {t.print}</button>}>
      <div id="receipt" className="stack" style={{ gap: 10 }}>
        <h2>Sultan Saray · {t.receipt} #{payment.receipt_number || payment.id}</h2>
        <dl className="kv">
          <dt>{t.paidAt}</dt><dd>{date(payment.paid_at)}</dd>
          <dt>{t.client}</dt><dd>{sale.client.full_name}, {sale.client.phone}</dd>
          <dt>{t.contract}</dt><dd>№{sale.contract_number} {t.contractDate.toLowerCase()} {date(sale.contract_date)}</dd>
          <dt>{t.apartment}</dt><dd>{sale.apartment.project_name}, {t.block} {aptsShort(sale)}</dd>
          <dt>{t.kind}</dt><dd>{tr('pk', payment.kind)} · {tr('pm', payment.method)}</dd>
          <dt>{t.amount}</dt><dd style={{ fontSize: '1.4rem' }} className="strong">{money(payment.amount)}</dd>
          <dt>{t.debt}</dt><dd>{money(sale.summary.debt)}</dd>
          <dt>{t.acceptedBy}</dt><dd>{payment.created_by?.full_name}</dd>
        </dl>
        <div className="row" style={{ marginTop: 30, justifyContent: 'space-between' }}>
          <span>{t.acceptedBy}: ____________</span><span>{t.client}: ____________</span>
        </div>
      </div>
    </Modal>
  )
}

function Documents({ sale }: { sale: Sale }) {
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const [docType, setDocType] = useState<DocumentFile['doc_type']>('contract')
  const [over, setOver] = useState(false)
  const upload = useSaleMutation(sale.id, async (files) => {
    for (const file of files as File[]) {
      const fd = new FormData()
      fd.append('sale', String(sale.id))
      fd.append('doc_type', docType)
      fd.append('file', file)
      await api.post('/documents/', fd)
    }
  })
  const remove = useSaleMutation(sale.id, (id) => api.delete(`/documents/${id}/`))
  return (
    <div className="card">
      <div className="card-head">
        <h2>{t.documents}</h2>
        {canWrite && (
          <select value={docType} onChange={(e) => setDocType(e.target.value as DocumentFile['doc_type'])} style={{ width: 'auto' }}>
            {(['contract', 'passport', 'receipt', 'other'] as const).map((d) => <option key={d} value={d}>{tr('dt', d)}</option>)}
          </select>
        )}
      </div>
      {canWrite && (
        <label className={`dropzone${over ? ' over' : ''}`} style={{ display: 'block', marginBottom: 12 }}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); upload.mutate(Array.from(e.dataTransfer.files)) }}>
          <Upload size={20} /> <div className="strong">{upload.isPending ? t.loading : t.uploadDocument}</div>
          <div className="small">{t.docFormats}</div>
          <input type="file" multiple hidden accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp,.zip,.rar,.txt" onChange={(e) => upload.mutate(Array.from(e.target.files ?? []))} />
        </label>
      )}
      {!sale.documents.length ? <Empty /> : (
        <div className="doc-list">
          {sale.documents.map((d) => (
            <div className="doc" key={d.id}>
              <FileText size={22} className="accent" />
              <div className="grow">
                <a className="name" href={d.file} target="_blank" rel="noreferrer">{d.title}</a>
                <div className="small muted">{tr('dt', d.doc_type)} · {fileSize(d.size)} · {date(d.created_at)} · {d.uploaded_by?.full_name}</div>
              </div>
              <a className="btn sm" href={`${d.file}?download=1`}>{t.download}</a>
              {canWrite && <button className="btn ghost icon" onClick={() => confirm(`${t.delete}?`) && remove.mutate(d.id)}><Trash2 size={16} /></button>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function History({ sale }: { sale: Sale }) {
  const { t, tr } = useI18n()
  // Ключ начинается с ключа продажи: любое действие на странице обновляет и историю
  const q = useQuery({
    queryKey: [`/sales/${sale.id}/`, 'history'],
    queryFn: async () => (await api.get<AuditEntry[]>(`/sales/${sale.id}/history/`)).data,
  })
  const details = (e: AuditEntry) => {
    const d = e.details
    if (e.model === 'Sale' && e.action === 'create') return d.total ? `${t.totalToPay}: ${money(d.total)}` : ''
    if (e.model === 'Sale' && e.action === 'payment') return [money(d.amount), d.kind && tr('pk', d.kind)].filter(Boolean).join(' · ')
    if (e.action === 'payment_day') return d.day ? t.everyMonthOn(Number(d.day)) : ''
    if (e.action === 'regenerate_schedule') return d.months ? t.monthsN(d.months) : ''
    if (e.model === 'Payment') return [e.object_repr.split(' · ')[0], d.reason].filter(Boolean).join(' · ')
    if (e.model === 'Document') return [d.doc_type && tr('dt', d.doc_type), e.object_repr].filter(Boolean).join(' · ')
    return d.reason ?? ''
  }
  const when = (iso: string) => {
    const dt = new Date(iso)
    return `${date(dt.toLocaleDateString('sv-SE'))} ${dt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`
  }
  return (
    <div className="card">
      <div className="card-head"><h2>{t.history}</h2></div>
      {q.isLoading ? <Spinner /> : !q.data?.length ? <Empty /> : (
        <div className="table-wrap">
          <table className="history">
            <thead><tr><th>{t.when}</th><th>{t.who}</th><th>{t.action}</th></tr></thead>
            <tbody>
              {q.data.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap small muted">{when(e.created_at)}</td>
                  <td className="strong">{e.user?.full_name || '—'}</td>
                  <td>
                    {tr('h', `${e.model.toLowerCase()}_${e.action}`)}
                    {details(e) && <div className="small muted">{details(e)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function SaleDetail() {
  const { id } = useParams()
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const q = useOne<Sale>(`/sales/${id}/`)
  const [modal, setModal] = useState<'pay' | 'schedule' | 'day' | 'cancel' | null>(null)
  const [cancelPayment, setCancelPayment] = useState<Payment | null>(null)
  const [receipt, setReceipt] = useState<Payment | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const saleId = Number(id)
  const cancelSale = useSaleMutation(saleId, (reason) => api.post(`/sales/${saleId}/cancel/`, { reason }), () => setModal(null))
  const cancelPay = useSaleMutation(saleId, (reason) => api.post(`/payments/${cancelPayment?.id}/cancel/`, { reason }), () => setCancelPayment(null))
  if (q.isLoading || !q.data) return <Spinner />
  const s = q.data
  const active = s.status !== 'cancelled'
  const sm = s.summary
  const payments = s.payments.filter((p) => showCancelled || !p.is_cancelled)

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <Link to="/sales" className="btn ghost sm"><ArrowLeft size={16} /> {t.sales}</Link>
          <h1 style={{ marginTop: 6 }}>{t.contract} №{s.contract_number} <SaleBadge status={s.status} overdue={sm.overdue_amount} /></h1>
          <div className="muted">
            <Link to={`/clients/${s.client.id}`} className="strong">{s.client.full_name}</Link> · {s.client.phone} · {date(s.contract_date)} · {t.seller}: {s.seller.full_name}
          </div>
        </div>
        <div className="actions">
          {active && <Link to={`/sales/${s.id}/contract`} className="btn"><FileText size={16} /> {t.contractDoc}</Link>}
          {canWrite && active && (
            <>
              <button className="btn primary" onClick={() => setModal('pay')}><Plus size={18} /> {t.addPayment}</button>
              {s.payment_type === 'installment' && <button className="btn" onClick={() => setModal('schedule')}><Pencil size={16} /> {t.editSchedule}</button>}
              <button className="btn danger" onClick={() => setModal('cancel')}><Ban size={16} /> {t.cancelSale}</button>
            </>
          )}
        </div>
      </div>
      {s.status === 'cancelled' && <div className="error-box">{t.ss_cancelled}: {date(s.cancelled_at)} · {s.cancel_reason}</div>}

      <div className="grid grid-4">
        <div className="card kpi dark">
          <div className="label">{t.totalToPay}</div>
          <div className="value">{money(sm.total)}</div>
          <div className="sub">{s.discount > 0 ? `${t.discount}: ${money(s.discount)}` : tr('pt', s.payment_type)}</div>
        </div>
        <div className="card kpi">
          <div className="label">{t.paid}</div>
          <div className="value">{money(sm.paid)}</div>
          <div style={{ marginTop: 8 }}><Progress value={sm.progress} /></div>
          <div className="sub">{sm.progress.toFixed(0)}%</div>
        </div>
        <div className="card kpi">
          <div className="label">{t.debt}</div>
          <div className="value">{money(sm.debt)}</div>
          <div className="sub">{sm.next_due ? `${t.nextDue}: ${date(sm.next_due.due_date)} · ${money(sm.next_due.amount)}` : '—'}</div>
        </div>
        <div className={`card kpi${sm.overdue_amount > 0 ? ' alert' : ''}`}>
          <div className="label">{t.overdue}</div>
          <div className="value">{money(sm.overdue_amount)}</div>
          <div className="sub">{sm.overdue_months} {t.monthsShort} · {sm.overdue_days} {t.overdueDays}</div>
        </div>
      </div>

      <div className="grid grid-3" style={{ alignItems: 'start' }}>
        <div className="card">
          <div className="card-head"><h2>{t.apartment}</h2></div>
          <dl className="kv">
            <dt>{t.project}</dt><dd>{s.apartment.project_name}</dd>
            <dt>{t.address}</dt><dd>{s.apartment.project_address}</dd>
            <dt>{t.block}</dt><dd><Link to={`/blocks/${s.apartment.block}`}>{s.apartment.block_name}</Link></dd>
            {[s.apartment, ...(s.extra_apartments ?? [])].map((a) => (
              <div key={a.id} style={{ display: 'contents' }}>
                <dt>{t.aptNumber}</dt>
                <dd><span className="strong">{a.number}</span> <span className="small muted">· {t.entrance} {a.entrance} / {t.floor} {a.floor} · {t.roomsN(a.rooms)} · {a.area} m² · {tr('f', a.finish)}</span></dd>
              </div>
            ))}
            {s.extra_apartments?.length > 0 && (<><dt>{t.totalArea}</dt><dd>{s.total_area} m²</dd></>)}
            {s.price_per_m2 != null && (<><dt>{t.pricePerM2}</dt><dd>{money(s.price_per_m2)}</dd></>)}
            <dt>{t.price}</dt><dd>{money(s.price)}</dd>
            {s.payment_type === 'installment' && (<>
              <dt>{t.downPayment}</dt><dd>{money(s.down_payment)}</dd>
              <dt>{t.months}</dt><dd>{s.months}</dd>
              <dt>{t.paymentDay}</dt><dd className={s.payment_day ? 'strong' : 'accent'}>{s.payment_day ? t.everyMonthOn(s.payment_day) : t.notSet}</dd>
              <dt>{t.monthly}</dt><dd className="strong">{money(s.monthly_amount)}</dd>
            </>)}
            {s.notes && (<><dt>{t.notes}</dt><dd>{s.notes}</dd></>)}
          </dl>
        </div>
        <div className="card" style={{ gridColumn: 'span 2' }}>
          <div className="card-head">
            <h2>{t.schedule}</h2>
            {canWrite && active && s.payment_type === 'installment' && (
              <div className="row">
                {s.installments.some((i) => i.remaining > 0) && <button className="btn sm" onClick={() => setModal('day')}><CalendarClock size={14} /> {t.changePaymentDay}</button>}
                <button className="btn sm" onClick={() => setModal('schedule')}><RefreshCw size={14} /> {t.editSchedule}</button>
              </div>
            )}
          </div>
          {s.installments.some((i) => i.reminder && i.status !== 'paid') && <div className="small muted" style={{ marginBottom: 8 }}>{t.remLegend}</div>}
          {!s.installments.length ? <Empty>{t.pt_full}</Empty> : (
            <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>
              <table>
                <thead><tr><th>{t.month}</th><th>{t.dueDate}</th><th className="num">{t.amount}</th><th className="num">{t.paidAmount}</th><th className="num">{t.remaining}</th><th>{t.status}</th><th className="hide-sm">{t.paidDate}</th></tr></thead>
                <tbody>
                  {s.installments.map((i) => (
                    <tr key={i.id} className={i.status === 'overdue' ? 'overdue' : i.status === 'paid' ? 'paid' : ''}>
                      <td>{i.number}</td>
                      <td className="nowrap">{date(i.due_date)}</td>
                      <td className="num">{money(i.amount)}</td>
                      <td className="num">{money(i.paid_amount)}</td>
                      <td className={`num${i.status === 'overdue' ? ' accent strong' : ''}`}>{money(i.remaining)}</td>
                      <td><InstBadge status={i.status} /> <ReminderMark inst={i} /></td>
                      <td className="hide-sm">{date(i.paid_date)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>{t.total}</td>
                    <td className="num">{money(s.installments.reduce((a, i) => a + Number(i.amount), 0))}</td>
                    <td className="num">{money(s.installments.reduce((a, i) => a + Number(i.paid_amount), 0))}</td>
                    <td className="num">{money(s.installments.reduce((a, i) => a + Number(i.remaining), 0))}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>{t.payments}</h2>
          <label className="check small"><input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> {t.showCancelled}</label>
        </div>
        {!payments.length ? <Empty /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>{t.paidAt}</th><th>{t.kind}</th><th>{t.method}</th><th className="num">{t.amount}</th><th className="hide-sm">{t.receiptNumber}</th><th className="hide-sm">{t.comment}</th><th className="hide-sm">{t.acceptedBy}</th><th /></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className={p.is_cancelled ? 'cancelled' : ''}>
                    <td className="nowrap">{date(p.paid_at)}</td>
                    <td>{tr('pk', p.kind)}</td>
                    <td>{tr('pm', p.method)}</td>
                    <td className="num strong">{money(p.amount)}</td>
                    <td className="hide-sm">{p.receipt_number}</td>
                    <td className="hide-sm small">{p.is_cancelled ? `${t.cancelled}: ${p.cancel_reason}` : p.comment}</td>
                    <td className="hide-sm small">{p.created_by?.full_name}</td>
                    <td className="nowrap right">
                      {!p.is_cancelled && <button className="btn ghost icon" title={t.receipt} onClick={() => setReceipt(p)}><Printer size={16} /></button>}
                      {canWrite && active && !p.is_cancelled && <button className="btn ghost icon" title={t.cancelPayment} onClick={() => setCancelPayment(p)}><Ban size={16} /></button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Documents sale={s} />

      <History sale={s} />

      {modal === 'pay' && <PaymentModal sale={s} onClose={() => setModal(null)} />}
      {modal === 'schedule' && <ScheduleModal sale={s} onClose={() => setModal(null)} />}
      {modal === 'day' && <PaymentDayModal sale={s} onClose={() => setModal(null)} />}
      {modal === 'cancel' && <ReasonModal title={t.cancelSale} text={t.cancelSaleConfirm} busy={cancelSale.isPending} onClose={() => setModal(null)} onConfirm={(r) => cancelSale.mutate(r)} />}
      {cancelPayment && <ReasonModal title={`${t.cancelPayment}: ${money(cancelPayment.amount)}`} busy={cancelPay.isPending} onClose={() => setCancelPayment(null)} onConfirm={(r) => cancelPay.mutate(r)} />}
      {receipt && <Receipt sale={s} payment={receipt} onClose={() => setReceipt(null)} />}
    </div>
  )
}
