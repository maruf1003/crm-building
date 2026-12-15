import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import type { Block, Project, User } from '../api/types'
import { useI18n } from '../i18n'
import { useAll } from '../lib/hooks'
import { Field } from './ui'

/** Общие фильтры: объект, блок, продавец, период. */
export function ObjectSellerPeriod({ f, set, periodLabel }: {
  f: { project: string; block: string; seller: string; date_from: string; date_to: string }
  set: (p: Record<string, string>) => void
  periodLabel?: string
}) {
  const { t } = useI18n()
  const projects = useAll<Project>('/projects/')
  const blocks = useAll<Block>('/blocks/', { project: f.project })
  const sellers = useQuery({ queryKey: ['sellers'], queryFn: async () => (await api.get<User[]>('/auth/sellers/')).data })
  return (
    <>
      <Field label={t.project}>
        <select value={f.project} onChange={(e) => set({ project: e.target.value, block: '' })}>
          <option value="">{t.all}</option>
          {projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <Field label={t.block}>
        <select value={f.block} onChange={(e) => set({ block: e.target.value })}>
          <option value="">{t.all}</option>
          {blocks.data?.map((b) => <option key={b.id} value={b.id}>{b.project_name} · {b.name}</option>)}
        </select>
      </Field>
      <Field label={t.seller}>
        <select value={f.seller} onChange={(e) => set({ seller: e.target.value })}>
          <option value="">{t.all}</option>
          {sellers.data?.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
        </select>
      </Field>
      <Field label={`${periodLabel ?? t.period}: ${t.dateFrom.toLowerCase()}`}>
        <input type="date" value={f.date_from} onChange={(e) => set({ date_from: e.target.value })} />
      </Field>
      <Field label={t.dateTo}>
        <input type="date" value={f.date_to} onChange={(e) => set({ date_to: e.target.value })} />
      </Field>
    </>
  )
}
