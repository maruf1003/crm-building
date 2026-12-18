import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { Client, Project, User } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useAll, useFilters, useList } from '../lib/hooks'
import { money } from '../lib/format'
import { Empty, Field, Modal, Pager, SearchInput, Spinner, useToast } from '../components/ui'

export type ClientDraft = Pick<Client, 'full_name' | 'phone' | 'phone2' | 'email' | 'telegram' | 'passport' | 'address' | 'notes'>

export const emptyClient: ClientDraft = { full_name: '', phone: '+998 ', phone2: '', email: '', telegram: '', passport: '', address: '', notes: '' }

export function ClientFields({ v, onChange }: { v: ClientDraft; onChange: (v: ClientDraft) => void }) {
  const { t } = useI18n()
  const f = (k: keyof ClientDraft) => ({ value: v[k], onChange: (e: { target: { value: string } }) => onChange({ ...v, [k]: e.target.value }) })
  return (
    <div className="form-grid">
      <Field label={`${t.fullName} *`} full><input {...f('full_name')} placeholder={t.fullNamePh} /></Field>
      <Field label={`${t.phone} *`}><input type="tel" {...f('phone')} /></Field>
      <Field label={t.phone2}><input type="tel" {...f('phone2')} /></Field>
      <Field label={t.email}><input type="email" {...f('email')} /></Field>
      <Field label={t.telegram}><input placeholder="@username" {...f('telegram')} /></Field>
      <Field label={t.passport}><input {...f('passport')} /></Field>
      <Field label={t.clientAddress}><input {...f('address')} /></Field>
      <Field label={t.notes} full><textarea {...f('notes')} /></Field>
    </div>
  )
}

export function ClientForm({ client, onClose }: { client?: Client; onClose: () => void }) {
  const { t } = useI18n()
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState<ClientDraft>(client ?? emptyClient)
  const save = useMutation({
    mutationFn: () => (client ? api.patch(`/clients/${client.id}/`, v) : api.post('/clients/', v)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/clients/'] })
      if (client) qc.invalidateQueries({ queryKey: [`/clients/${client.id}/`] })
      toast(t.saved)
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
  })
  return (
    <Modal title={client ? client.full_name : t.newClient} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t.cancel}</button><button className="btn primary" disabled={!v.full_name || !v.phone || save.isPending} onClick={() => save.mutate()}>{t.save}</button></>}>
      <ClientFields v={v} onChange={setV} />
    </Modal>
  )
}

const DEFAULTS = { search: '', has_overdue: '', has_debt: '', project: '', seller: '', ordering: 'full_name' }

export default function Clients() {
  const { t } = useI18n()
  const { canWrite } = useAuth()
  const nav = useNavigate()
  const { filters: f, page, set, reset } = useFilters(DEFAULTS)
  const { data, isLoading } = useList<Client>('/clients/', { ...f, page })
  const projects = useAll<Project>('/projects/')
  const sellers = useQuery({ queryKey: ['sellers'], queryFn: async () => (await api.get<User[]>('/auth/sellers/')).data })
  const [creating, setCreating] = useState(false)
  const sortBy = (key: string) => set({ ordering: f.ordering === `-${key}` ? key : `-${key}` })
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.clients}</h1>
        {canWrite && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={18} /> {t.newClient}</button>}
      </div>
      <div className="card">
        <div className="filters">
          <Field label={t.search}><SearchInput value={f.search} onChange={(v) => set({ search: v })} placeholder={`${t.fullName}, ${t.phone}, Telegram`} /></Field>
          <Field label={t.project}>
            <select value={f.project} onChange={(e) => set({ project: e.target.value })}>
              <option value="">{t.all}</option>
              {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label={t.seller}>
            <select value={f.seller} onChange={(e) => set({ seller: e.target.value })}>
              <option value="">{t.all}</option>
              {sellers.data?.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
            </select>
          </Field>
          <Field label={t.hasOverdue}>
            <select value={f.has_overdue} onChange={(e) => set({ has_overdue: e.target.value })}>
              <option value="">{t.any}</option><option value="true">{t.yes}</option><option value="false">{t.no}</option>
            </select>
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
                    <th style={{ cursor: 'pointer' }} onClick={() => set({ ordering: f.ordering === 'full_name' ? '-full_name' : 'full_name' })}>{t.fullName}</th>
                    <th>{t.phone}</th>
                    <th className="hide-sm">Telegram / {t.email}</th>
                    <th className="num">{t.salesCount}</th>
                    <th className="num" style={{ cursor: 'pointer' }} onClick={() => sortBy('paid_total')}>{t.paid}</th>
                    <th className="num" style={{ cursor: 'pointer' }} onClick={() => sortBy('debt_total')}>{t.debt}</th>
                    <th className="num" style={{ cursor: 'pointer' }} onClick={() => sortBy('overdue_total')}>{t.overdue}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((c) => (
                    <tr key={c.id} className={`click${c.overdue_total > 0 ? ' overdue' : ''}`} onClick={() => nav(`/clients/${c.id}`)}>
                      <td className="strong">{c.full_name}</td>
                      <td className="nowrap">{c.phone}</td>
                      <td className="hide-sm small">{c.telegram}<div className="muted">{c.email}</div></td>
                      <td className="num">{c.sales_count}</td>
                      <td className="num">{money(c.paid_total)}</td>
                      <td className="num">{money(c.debt_total)}</td>
                      <td className={`num${c.overdue_total > 0 ? ' accent strong' : ' muted'}`}>{money(c.overdue_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} count={data.count} onPage={(p) => set({ page: p })} />
          </>
        )}
      </div>
      {creating && <ClientForm onClose={() => setCreating(false)} />}
    </div>
  )
}
