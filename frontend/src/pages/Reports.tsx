import { useState } from 'react'
import { CalendarClock, Download, Wallet } from 'lucide-react'
import { download, errorText } from '../api/client'
import { useI18n } from '../i18n'
import type { Lang } from '../i18n/dict'
import { Field, useToast } from '../components/ui'
import { ObjectSellerPeriod } from '../components/SharedFilters'

const BASE = { project: '', block: '', seller: '', date_from: '', date_to: '' }

export default function Reports() {
  const { t, tr, lang } = useI18n()
  const toast = useToast()
  const [reportLang, setReportLang] = useState<Lang>(lang)
  const [sched, setSched] = useState({ ...BASE, status: '', has_overdue: '' })
  const [pays, setPays] = useState({ ...BASE, method: '', kind: '' })
  const [busy, setBusy] = useState('')
  const run = async (key: string, url: string, params: Record<string, string>) => {
    setBusy(key)
    try {
      await download(url, { ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), lang: reportLang }, `${key}.xlsx`)
    } catch (e) {
      toast(errorText(e), true)
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.navReports}</h1>
        <Field label={t.reportLang}>
          <select value={reportLang} onChange={(e) => setReportLang(e.target.value as Lang)} style={{ width: 160 }}>
            <option value="ru">Русский</option>
            <option value="uz">O'zbekcha</option>
          </select>
        </Field>
      </div>
      <div className="card">
        <div className="card-head">
          <div className="row"><CalendarClock className="accent" /><h2>{t.reportSchedule}</h2></div>
          <button className="btn primary" disabled={busy === 'schedule'} onClick={() => run('schedule', '/reports/schedule.xlsx', sched)}>
            <Download size={16} /> {busy === 'schedule' ? t.loading : t.downloadXlsx}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>{t.reportScheduleHint}</p>
        <div className="filters">
          <ObjectSellerPeriod f={sched} set={(p) => setSched({ ...sched, ...p })} periodLabel={t.dueDate} />
          <Field label={t.lineStatus}>
            <select value={sched.status} onChange={(e) => setSched({ ...sched, status: e.target.value })}>
              <option value="">{t.all}</option>
              {(['overdue', 'unpaid', 'upcoming', 'partial', 'paid'] as const).map((s) => <option key={s} value={s}>{tr('is', s)}</option>)}
            </select>
          </Field>
          <Field label={t.hasOverdue}>
            <select value={sched.has_overdue} onChange={(e) => setSched({ ...sched, has_overdue: e.target.value })}>
              <option value="">{t.any}</option><option value="true">{t.yes}</option><option value="false">{t.no}</option>
            </select>
          </Field>
        </div>
      </div>
      <div className="card">
        <div className="card-head">
          <div className="row"><Wallet className="accent" /><h2>{t.reportPayments}</h2></div>
          <button className="btn primary" disabled={busy === 'payments'} onClick={() => run('payments', '/reports/payments.xlsx', pays)}>
            <Download size={16} /> {busy === 'payments' ? t.loading : t.downloadXlsx}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>{t.reportPaymentsHint}</p>
        <div className="filters">
          <ObjectSellerPeriod f={pays} set={(p) => setPays({ ...pays, ...p })} periodLabel={t.paidAt} />
          <Field label={t.method}>
            <select value={pays.method} onChange={(e) => setPays({ ...pays, method: e.target.value })}>
              <option value="">{t.all}</option>
              {(['cash', 'card', 'transfer'] as const).map((m) => <option key={m} value={m}>{tr('pm', m)}</option>)}
            </select>
          </Field>
          <Field label={t.kind}>
            <select value={pays.kind} onChange={(e) => setPays({ ...pays, kind: e.target.value })}>
              <option value="">{t.all}</option>
              {(['down_payment', 'installment', 'full'] as const).map((m) => <option key={m} value={m}>{tr('pk', m)}</option>)}
            </select>
          </Field>
        </div>
      </div>
    </div>
  )
}
