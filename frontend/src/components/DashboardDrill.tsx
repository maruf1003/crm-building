import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, X } from 'lucide-react'
import type { Apartment, Client, Installment, Payment, SaleList } from '../api/types'
import { useI18n } from '../i18n'
import { useList } from '../lib/hooks'
import { aptsShort, date, money } from '../lib/format'
import { Empty, InstBadge, ReminderMark, SaleBadge, Spinner } from './ui'

/** Что показывать под карточками дашборда: адрес API, фильтры и ссылка на полную страницу. */
export interface Drill {
  key: string
  title: string
  kind: 'sales' | 'clients' | 'installments' | 'payments' | 'apartments'
  params: Record<string, string | undefined>
  /** Полная страница с теми же фильтрами */
  href: string
}

const URLS = {
  sales: '/sales/',
  clients: '/clients/',
  installments: '/installments/',
  payments: '/payments/',
  apartments: '/apartments/',
} as const

type InstRow = Installment & { sale_id: number; contract_number: string; client_name: string; client_phone: string; apartment_label: string }

const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + Number(f(r) || 0), 0)

export default function DashboardDrill({ drill, onClose }: { drill: Drill; onClose: () => void }) {
  const { t, tr } = useI18n()
  const nav = useNavigate()
  const { data, isLoading } = useList<unknown>(URLS[drill.kind], { ...drill.params, page_size: 500 })
  const rows = (data?.results ?? []) as never[]
  const more = (data?.count ?? 0) > rows.length

  let table: React.ReactNode = null
  if (drill.kind === 'sales') {
    const r = rows as SaleList[]
    table = (
      <table>
        <thead><tr><th>{t.contract}</th><th>{t.client}</th><th>{t.apartment}</th><th className="num">{t.totalToPay}</th><th className="num">{t.paid}</th><th className="num">{t.debt}</th><th className="num">{t.overdue}</th><th>{t.status}</th></tr></thead>
        <tbody>
          {r.map((s) => (
            <tr key={s.id} className={`click${s.overdue_total > 0 ? ' overdue' : ''}`} onClick={() => nav(`/sales/${s.id}`)}>
              <td className="strong nowrap">№{s.contract_number}<div className="small muted">{date(s.contract_date)}</div></td>
              <td>{s.client.full_name}<div className="small muted">{s.client.phone}</div></td>
              <td className="nowrap">{aptsShort(s)}</td>
              <td className="num">{money(s.total_amount)}</td>
              <td className="num">{money(s.paid_total)}</td>
              <td className="num strong">{money(s.debt_total)}</td>
              <td className={`num${s.overdue_total > 0 ? ' accent strong' : ' muted'}`}>{money(s.overdue_total)}</td>
              <td><SaleBadge status={s.status} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={3}>{t.total}</td><td className="num">{money(sum(r, (s) => s.total_amount))}</td><td className="num">{money(sum(r, (s) => s.paid_total))}</td><td className="num">{money(sum(r, (s) => s.debt_total))}</td><td className="num">{money(sum(r, (s) => s.overdue_total))}</td><td /></tr></tfoot>
      </table>
    )
  } else if (drill.kind === 'clients') {
    const r = rows as Client[]
    table = (
      <table>
        <thead><tr><th>{t.client}</th><th>{t.phone}</th><th className="num">{t.paid}</th><th className="num">{t.debt}</th><th className="num">{t.overdue}</th></tr></thead>
        <tbody>
          {r.map((c) => (
            <tr key={c.id} className={`click${c.overdue_total > 0 ? ' overdue' : ''}`} onClick={() => nav(`/clients/${c.id}`)}>
              <td className="strong">{c.full_name}</td>
              <td className="nowrap">{c.phone}</td>
              <td className="num">{money(c.paid_total)}</td>
              <td className="num strong">{money(c.debt_total)}</td>
              <td className={`num${c.overdue_total > 0 ? ' accent strong' : ' muted'}`}>{money(c.overdue_total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={2}>{t.total}</td><td className="num">{money(sum(r, (c) => c.paid_total))}</td><td className="num">{money(sum(r, (c) => c.debt_total))}</td><td className="num">{money(sum(r, (c) => c.overdue_total))}</td></tr></tfoot>
      </table>
    )
  } else if (drill.kind === 'installments') {
    const r = rows as InstRow[]
    table = (
      <table>
        <thead><tr><th>{t.dueDate}</th><th>{t.client}</th><th>{t.phone}</th><th>{t.apartment}</th><th className="num">{t.amount}</th><th className="num">{t.remaining}</th><th>{t.status}</th></tr></thead>
        <tbody>
          {r.map((i) => (
            <tr key={i.id} className={`click${i.status === 'overdue' ? ' overdue' : ''}`} onClick={() => nav(`/sales/${i.sale_id}`)}>
              <td className="nowrap strong">{date(i.due_date)}</td>
              <td>{i.client_name}<div className="small muted">№{i.contract_number}</div></td>
              <td className="nowrap">{i.client_phone}</td>
              <td>{i.apartment_label}</td>
              <td className="num">{money(i.amount)}</td>
              <td className="num strong">{money(i.remaining)}</td>
              <td><InstBadge status={i.status} /> <ReminderMark inst={i} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={4}>{t.total}</td><td className="num">{money(sum(r, (i) => i.amount))}</td><td className="num">{money(sum(r, (i) => i.remaining))}</td><td /></tr></tfoot>
      </table>
    )
  } else if (drill.kind === 'payments') {
    const r = rows as Payment[]
    table = (
      <table>
        <thead><tr><th>{t.paidAt}</th><th>{t.client}</th><th>{t.apartment}</th><th>{t.kind}</th><th className="num">{t.amount}</th></tr></thead>
        <tbody>
          {r.map((p) => (
            <tr key={p.id} className="click" onClick={() => nav(`/sales/${p.sale}`)}>
              <td className="nowrap">{date(p.paid_at)}</td>
              <td>{p.client_name}<div className="small muted">№{p.contract_number}</div></td>
              <td>{p.apartment_label}</td>
              <td>{tr('pk', p.kind)} · {tr('pm', p.method)}</td>
              <td className="num strong">{money(p.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={4}>{t.total}</td><td className="num">{money(sum(r, (p) => p.amount))}</td></tr></tfoot>
      </table>
    )
  } else {
    const r = rows as Apartment[]
    table = (
      <table>
        <thead><tr><th>{t.block}</th><th>{t.aptNumber}</th><th>{t.entrance} / {t.floor}</th><th>{t.rooms}</th><th className="num">{t.area}</th><th className="num">{t.price}</th><th>{t.status}</th></tr></thead>
        <tbody>
          {r.map((a) => (
            <tr key={a.id} className="click" onClick={() => nav(`/blocks/${a.block}`)}>
              <td>{a.block_name}</td>
              <td className="strong">{a.number}</td>
              <td>{a.entrance} / {a.floor}</td>
              <td>{t.roomsN(a.rooms)}</td>
              <td className="num">{a.area}</td>
              <td className="num">{money(a.price)}</td>
              <td>{a.active_sale ? <span>{a.active_sale.client} <span className="small muted">№{a.active_sale.contract_number}</span></span> : tr('as', a.status)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={4}>{t.total}: {data?.count ?? 0}</td><td className="num">{sum(r, (a) => a.area).toFixed(2)}</td><td className="num">{money(sum(r, (a) => a.price))}</td><td /></tr></tfoot>
      </table>
    )
  }

  return (
    <div className="card drill" id="drill">
      <div className="card-head">
        <h2>{drill.title} <span className="muted small">· {data?.count ?? 0}</span></h2>
        <div className="row">
          <Link className="btn sm" to={drill.href}>{t.open} <ArrowRight size={14} /></Link>
          <button className="btn ghost icon" onClick={onClose} aria-label={t.close}><X size={18} /></button>
        </div>
      </div>
      {isLoading ? <Spinner /> : !rows.length ? <Empty /> : (
        <>
          <div className="table-wrap" style={{ maxHeight: 520, overflowY: 'auto' }}>{table}</div>
          {more && <p className="small muted" style={{ marginBottom: 0 }}>{rows.length} / {data?.count}. <Link to={drill.href}>{t.open} →</Link></p>}
        </>
      )}
    </div>
  )
}
