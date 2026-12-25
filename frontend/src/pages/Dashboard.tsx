import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AlertTriangle, Building, CalendarClock, CircleDollarSign, FileSignature, Wallet } from 'lucide-react'
import { api, clean } from '../api/client'
import type { Block, Dashboard as D, Project, User } from '../api/types'
import { useI18n } from '../i18n'
import { useAll, useFilters } from '../lib/hooks'
import { date, money, moneyShort, today } from '../lib/format'
import { Empty, Field, Spinner } from '../components/ui'
import DashboardDrill, { type Drill } from '../components/DashboardDrill'

const NAVY = '#1B2A41'
const CORAL = '#E4572E'

const DEFAULTS = { project: '', block: '', seller: '', date_from: '', date_to: '' }

export default function Dashboard() {
  const { t } = useI18n()
  const nav = useNavigate()
  const { filters, set, reset } = useFilters(DEFAULTS)
  const projects = useAll<Project>('/projects/')
  const blocks = useAll<Block>('/blocks/', { project: filters.project })
  const sellers = useQuery({ queryKey: ['sellers'], queryFn: async () => (await api.get<User[]>('/auth/sellers/')).data })
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', filters],
    queryFn: async () => (await api.get<D>('/dashboard/', { params: clean(filters) })).data,
  })

  // Ссылка из карточки в список с теми же фильтрами (объект/блок/продавец)
  const to = (path: string, params: Record<string, string | undefined>) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, v)
    const s = q.toString()
    return s ? `${path}?${s}` : path
  }
  const scope = { project: filters.project, block: filters.block, seller: filters.seller }
  const in30 = (() => { const d = new Date(); d.setDate(d.getDate() + 30); return d.toLocaleDateString('sv-SE') })()
  const [open, setOpen] = useState('')
  const toggle = (k: string) => {
    setOpen((v) => (v === k ? '' : k))
    setTimeout(() => document.getElementById('drill')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 150)
  }
  const period = { date_from: data?.period.date_from, date_to: data?.period.date_to }
  const drills: Record<string, Omit<Drill, 'href'> & { path: string }> = {
    portfolio: { key: 'portfolio', title: t.kpiPortfolio, kind: 'sales', path: '/sales', params: { ...scope, ordering: '-contract_date' } },
    debt: { key: 'debt', title: t.kpiDebt, kind: 'clients', path: '/clients', params: { has_debt: 'true', project: filters.project, seller: filters.seller, ordering: '-debt_total' } },
    overdue: { key: 'overdue', title: t.kpiOverdue, kind: 'sales', path: '/sales', params: { ...scope, has_overdue: 'true', ordering: '-overdue_total' } },
    upcoming: { key: 'upcoming', title: t.kpiUpcoming, kind: 'installments', path: '/schedule', params: { ...scope, status: 'unpaid', date_from: today(), date_to: in30, ordering: 'due_date' } },
    period: { key: 'period', title: t.kpiSalesPeriod, kind: 'sales', path: '/sales', params: { ...scope, ...period, ordering: '-contract_date' } },
    received: { key: 'received', title: t.kpiReceived, kind: 'payments', path: '/payments', params: { ...scope, ...period, is_cancelled: 'false', ordering: '-paid_at' } },
    sold: { key: 'sold', title: t.kpiSold, kind: 'apartments', path: '/apartments', params: { project: filters.project, block: filters.block, status: 'sold', ordering: 'number' } },
    free: { key: 'free', title: `${t.kpiFree} / ${t.kpiReserved}`, kind: 'apartments', path: '/apartments', params: { project: filters.project, block: filters.block, status: 'free,reserved', ordering: 'number' } },
  }
  const d = open ? drills[open] : null
  const drill: Drill | null = d ? { ...d, href: to(d.path, d.params) } : null

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.navDashboard}</h1>
      </div>
      <div className="card">
        <div className="filters">
          <Field label={t.project}>
            <select value={filters.project} onChange={(e) => set({ project: e.target.value, block: '' })}>
              <option value="">{t.all}</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t.block}>
            <select value={filters.block} onChange={(e) => set({ block: e.target.value })}>
              <option value="">{t.all}</option>
              {blocks.data?.map((b) => <option key={b.id} value={b.id}>{b.project_name} · {b.name}</option>)}
            </select>
          </Field>
          <Field label={t.seller}>
            <select value={filters.seller} onChange={(e) => set({ seller: e.target.value })}>
              <option value="">{t.all}</option>
              {sellers.data?.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
            </select>
          </Field>
          <Field label={t.dateFrom}>
            <input type="date" value={filters.date_from} onChange={(e) => set({ date_from: e.target.value })} />
          </Field>
          <Field label={t.dateTo}>
            <input type="date" value={filters.date_to} onChange={(e) => set({ date_to: e.target.value })} />
          </Field>
          <button className="btn" onClick={reset}>{t.reset}</button>
        </div>
      </div>

      {isLoading || !data ? (
        <Spinner />
      ) : (
        <>
          <div className="grid grid-4">
            <button type="button" className={`card kpi link${open === 'portfolio' ? ' on' : ''}`} aria-expanded={open === 'portfolio'} onClick={() => toggle('portfolio')}>
              <CircleDollarSign className="icon" size={36} />
              <div className="label">{t.kpiPortfolio}</div>
              <div className="value">{money(data.portfolio.total)}</div>
              <div className="sub">{t.paid}: {money(data.portfolio.paid)}</div>
            </button>
            <button type="button" className={`card kpi link${open === 'debt' ? ' on' : ''}`} aria-expanded={open === 'debt'} onClick={() => toggle('debt')}>
              <Wallet className="icon" size={36} />
              <div className="label">{t.kpiDebt}</div>
              <div className="value">{money(data.portfolio.debt)}</div>
              <div className="sub">{t.contractsN(data.portfolio.contracts)}</div>
            </button>
            <button type="button" className={`card kpi alert link${open === 'overdue' ? ' on' : ''}`} aria-expanded={open === 'overdue'} onClick={() => toggle('overdue')}>
              <AlertTriangle className="icon" size={36} />
              <div className="label">{t.kpiOverdue}</div>
              <div className="value">{money(data.portfolio.overdue)}</div>
              <div className="sub">{data.portfolio.overdue_clients} {t.kpiOverdueClients}</div>
            </button>
            <button type="button" className={`card kpi link${open === 'upcoming' ? ' on' : ''}`} aria-expanded={open === 'upcoming'} onClick={() => toggle('upcoming')}>
              <CalendarClock className="icon" size={36} />
              <div className="label">{t.kpiUpcoming}</div>
              <div className="value">{money(data.upcoming_30d.amount)}</div>
              <div className="sub">{data.upcoming_30d.count} × {t.payment.toLowerCase()}</div>
            </button>
            <button type="button" className={`card kpi link${open === 'period' ? ' on' : ''}`} aria-expanded={open === 'period'} onClick={() => toggle('period')}>
              <FileSignature className="icon" size={36} />
              <div className="label">{t.kpiSalesPeriod}</div>
              <div className="value">{data.period.count}</div>
              <div className="sub">{money(data.period.amount)} · {date(data.period.date_from)} – {date(data.period.date_to)}</div>
            </button>
            <button type="button" className={`card kpi link${open === 'received' ? ' on' : ''}`} aria-expanded={open === 'received'} onClick={() => toggle('received')}>
              <Wallet className="icon" size={36} />
              <div className="label">{t.kpiReceived}</div>
              <div className="value">{money(data.period.received)}</div>
              <div className="sub">{t.pt_installment}: {data.period.installment} · {t.pt_full}: {data.period.full}</div>
            </button>
            <button type="button" className={`card kpi link${open === 'sold' ? ' on' : ''}`} aria-expanded={open === 'sold'} onClick={() => toggle('sold')}>
              <Building className="icon" size={36} />
              <div className="label">{t.kpiSold}</div>
              <div className="value">
                {data.apartments.sold} <span className="muted small">/ {data.apartments.total}</span>
              </div>
              <div className="sub">{data.apartments.total ? Math.round((data.apartments.sold / data.apartments.total) * 100) : 0}%</div>
            </button>
            <button type="button" className={`card kpi link${open === 'free' ? ' on' : ''}`} aria-expanded={open === 'free'} onClick={() => toggle('free')}>
              <Building className="icon" size={36} />
              <div className="label">{t.kpiFree} / {t.kpiReserved}</div>
              <div className="value">
                {data.apartments.free} <span className="accent">/ {data.apartments.reserved}</span>
              </div>
              <div className="sub">{t.freeValue}: {moneyShort(data.apartments.free_value)}</div>
            </button>
          </div>
          {drill && <DashboardDrill key={drill.key + JSON.stringify(drill.params)} drill={drill} onClose={() => setOpen('')} />}

          <div className="card">
            <div className="card-head"><h2>{t.chartCash}</h2></div>
            <div className="chart">
              <ResponsiveContainer>
                <AreaChart data={data.monthly} margin={{ left: 8, right: 8, top: 8 }}>
                  <defs>
                    <linearGradient id="gReceived" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={NAVY} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={NAVY} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(27,42,65,.08)" vertical={false} />
                  <XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={12} />
                  <YAxis tickFormatter={(v) => moneyShort(v)} tickLine={false} axisLine={false} fontSize={12} width={64} />
                  <Tooltip formatter={(v) => money(Number(v))} />
                  <Legend />
                  <Area type="monotone" dataKey="received" name={t.received} stroke={NAVY} strokeWidth={2.5} fill="url(#gReceived)" />
                  <Area type="monotone" dataKey="planned" name={t.planned} stroke={CORAL} strokeWidth={2} strokeDasharray="5 4" fill="none" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-2 dash-2">
            <div className="card">
              <div className="card-head">
                <h2>{t.topDebtors}</h2>
                <Link className="btn sm" to="/sales?has_overdue=true">{t.all}</Link>
              </div>
              {data.top_debtors.length === 0 ? (
                <Empty />
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>{t.client}</th>
                        <th>{t.apartment}</th>
                        <th className="num">{t.overdue}</th>
                        <th className="num hide-sm">{t.debt}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.top_debtors.map((d) => (
                        <tr key={d.sale_id} className="click overdue" onClick={() => nav(`/sales/${d.sale_id}`)}>
                          <td>
                            <div className="strong">{d.client}</div>
                            <div className="small muted">{d.phone}</div>
                          </td>
                          <td>{d.apartment}</td>
                          <td className="num">
                            <div className="accent strong">{money(d.overdue)}</div>
                            <div className="small muted">{d.overdue_days} {t.overdueDays}</div>
                          </td>
                          <td className="num hide-sm">{money(d.debt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="card">
              <div className="card-head"><h2>{t.byBlocks}</h2></div>
              <div className="chart" style={{ height: Math.max(220, data.by_block.length * 46) }}>
                <ResponsiveContainer>
                  <BarChart
                    data={data.by_block.map((b) => ({ ...b, label: `${b.block__project__name} · ${b.block__name}` }))}
                    layout="vertical"
                    margin={{ left: 8, right: 8 }}
                  >
                    <CartesianGrid stroke="rgba(27,42,65,.08)" horizontal={false} />
                    <XAxis type="number" tickLine={false} axisLine={false} fontSize={12} />
                    <YAxis type="category" dataKey="label" width={130} tickLine={false} axisLine={false} fontSize={12} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="sold" name={t.as_sold} stackId="a" fill={NAVY} />
                    <Bar dataKey="reserved" name={t.as_reserved} stackId="a" fill={CORAL} />
                    <Bar dataKey="free" name={t.as_free} stackId="a" fill="rgba(27,42,65,.15)" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid grid-2 dash-2">
            <div className="card">
              <div className="card-head"><h2>{t.bySellers}</h2></div>
              {data.by_seller.length === 0 ? <Empty /> : (
                <div className="table-wrap">
                  <table className="keep-table">
                    <tbody>
                      {data.by_seller.map((s) => (
                        <tr key={s.seller}>
                          <td className="strong">{s.name}</td>
                          <td className="num">{s.count}</td>
                          <td className="num">{money(s.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="card">
              <div className="card-head"><h2>{t.byRooms}</h2></div>
              <div className="chart" style={{ height: 220 }}>
                <ResponsiveContainer>
                  <BarChart data={data.by_rooms.map((r) => ({ ...r, label: t.roomsN(r.rooms) }))}>
                    <CartesianGrid stroke="rgba(27,42,65,.08)" vertical={false} />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={12} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={12} width={30} />
                    <Tooltip />
                    <Bar dataKey="count" name={t.as_sold} fill={NAVY} radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
