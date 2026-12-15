import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Mail, Pencil, Phone, Plus, Send } from 'lucide-react'
import type { Client, SaleList } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useAll, useOne } from '../lib/hooks'
import { aptsShort, date, money } from '../lib/format'
import { Empty, Progress, SaleBadge, Spinner } from '../components/ui'
import { ClientForm } from './Clients'
import PortalAccess from '../components/PortalAccess'

export default function ClientDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const { t } = useI18n()
  const { canWrite } = useAuth()
  const client = useOne<Client>(`/clients/${id}/`)
  const sales = useAll<SaleList>('/sales/', { client: id })
  const [editing, setEditing] = useState(false)
  if (client.isLoading || !client.data) return <Spinner />
  const c = client.data
  const live = (sales.data ?? []).filter((s) => s.status === 'active')
  const monthlyTotal = live.reduce((sum, s) => sum + Number(s.monthly_amount || 0), 0)
  const aptCount = live.reduce((n, s) => n + 1 + (s.extra_apartments?.length ?? 0), 0)
  const tg = c.telegram.startsWith('@') ? `https://t.me/${c.telegram.slice(1)}` : c.telegram ? `https://t.me/${c.telegram.replace(/\D/g, '')}` : ''
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <Link to="/clients" className="btn ghost sm"><ArrowLeft size={16} /> {t.clients}</Link>
          <h1 style={{ marginTop: 6 }}>{c.full_name}</h1>
        </div>
        {canWrite && (
          <div className="actions">
            <button className="btn" onClick={() => setEditing(true)}><Pencil size={16} /> {t.edit}</button>
            <button className="btn primary" onClick={() => nav(`/sales/new?client=${c.id}`)}><Plus size={18} /> {t.newSale}</button>
          </div>
        )}
      </div>
      <div className="grid grid-3">
        <div className="card">
          <dl className="kv">
            <dt>{t.phone}</dt><dd><a href={`tel:${c.phone.replace(/\s/g, '')}`}><Phone size={14} /> {c.phone}</a>{c.phone2 && <div>{c.phone2}</div>}</dd>
            {c.email && (<><dt>{t.email}</dt><dd><a href={`mailto:${c.email}`}><Mail size={14} /> {c.email}</a></dd></>)}
            {c.telegram && (<><dt>Telegram</dt><dd><a href={tg} target="_blank" rel="noreferrer"><Send size={14} /> {c.telegram}</a></dd></>)}
            {c.passport && (<><dt>{t.passport}</dt><dd>{c.passport}</dd></>)}
            {c.address && (<><dt>{t.clientAddress}</dt><dd>{c.address}</dd></>)}
            {c.notes && (<><dt>{t.notes}</dt><dd>{c.notes}</dd></>)}
          </dl>
        </div>
        <div className="card kpi dark">
          <div className="label">{t.totalToPay}</div>
          <div className="value">{money(c.total_amount)}</div>
          <div className="sub">{t.paid}: {money(c.paid_total)}{aptCount > 0 ? ` · ${t.apartmentsN(aptCount)}` : ''}</div>
          {monthlyTotal > 0 && <div className="sub">{t.monthlyTotal}: <b>{money(monthlyTotal)}</b></div>}
          <div style={{ marginTop: 12 }}><Progress value={c.total_amount ? (c.paid_total / c.total_amount) * 100 : 0} /></div>
        </div>
        <div className={`card kpi${c.overdue_total > 0 ? ' alert' : ''}`}>
          <div className="label">{t.debt}</div>
          <div className="value">{money(c.debt_total)}</div>
          <div className="sub">{t.overdue}: <span className={c.overdue_total > 0 ? 'accent strong' : ''}>{money(c.overdue_total)}</span></div>
        </div>
      </div>
      <PortalAccess clientId={c.id} canWrite={canWrite} />
      <div className="card">
        <div className="card-head"><h2>{t.sales}</h2></div>
        {!sales.data?.length ? <Empty /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>{t.contract}</th><th>{t.apartment}</th><th className="num">{t.totalToPay}</th><th className="num">{t.paid}</th><th className="num">{t.debt}</th><th>{t.nextDue}</th><th>{t.status}</th></tr></thead>
              <tbody>
                {sales.data.map((s) => (
                  <tr key={s.id} className={`click${s.overdue_total > 0 ? ' overdue' : ''}${s.status === 'cancelled' ? ' cancelled' : ''}`} onClick={() => nav(`/sales/${s.id}`)}>
                    <td><div className="strong">№{s.contract_number}</div><div className="small muted">{date(s.contract_date)}</div></td>
                    <td>{s.apartment.project_name} · {aptsShort(s)}<div className="small muted">{s.extra_apartments?.length ? t.apartmentsN(s.extra_apartments.length + 1) : t.roomsN(s.apartment.rooms)}, {s.total_area} m²</div></td>
                    <td className="num">{money(s.total_amount)}</td>
                    <td className="num">{money(s.paid_total)}</td>
                    <td className="num">{money(s.debt_total)}</td>
                    <td>{date(s.next_due_date)}</td>
                    <td><SaleBadge status={s.status} overdue={s.overdue_total} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <ClientForm client={c} onClose={() => setEditing(false)} />}
    </div>
  )
}
