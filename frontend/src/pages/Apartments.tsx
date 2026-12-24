import { useState } from 'react'
import { Box } from 'lucide-react'
import type { Apartment, Block, Project } from '../api/types'
import { useI18n } from '../i18n'
import { useAll, useFilters, useList, useOne } from '../lib/hooks'
import { money } from '../lib/format'
import { AptBadge, Empty, Field, Pager, Spinner } from '../components/ui'
import { ApartmentCard } from './ApartmentModals'

const DEFAULTS = {
  project: '', block: '', entrance: '', rooms: '', status: '', finish: '', floor_min: '', floor_max: '',
  price_min: '', price_max: '', area_min: '', area_max: '', ordering: 'number',
}

export default function Apartments() {
  const { t, tr } = useI18n()
  const { filters: f, page, set, reset } = useFilters(DEFAULTS)
  const projects = useAll<Project>('/projects/')
  const blocks = useAll<Block>('/blocks/', { project: f.project })
  const { data, isLoading } = useList<Apartment>('/apartments/', { ...f, page })
  const [selected, setSelected] = useState<Apartment | null>(null)
  const selBlock = useOne<Block>(selected ? `/blocks/${selected.block}/` : null)

  return (
    <div className="stack">
      <div className="page-head"><h1>{t.apartments}</h1></div>
      <div className="card">
        <div className="filters">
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
          <Field label={t.entrance}><input type="number" min={1} value={f.entrance} onChange={(e) => set({ entrance: e.target.value })} /></Field>
          <Field label={t.rooms}>
            <select value={f.rooms} onChange={(e) => set({ rooms: e.target.value })}>
              <option value="">{t.all}</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t.roomsN(n)}</option>)}
            </select>
          </Field>
          <Field label={t.status}>
            <select value={f.status} onChange={(e) => set({ status: e.target.value })}>
              <option value="">{t.all}</option>
              {(['free', 'reserved', 'sold'] as const).map((s) => <option key={s} value={s}>{tr('as', s)}</option>)}
            </select>
          </Field>
          <Field label={t.finish}>
            <select value={f.finish} onChange={(e) => set({ finish: e.target.value })}>
              <option value="">{t.all}</option>
              <option value="shell">{t.f_shell}</option>
              <option value="renovated">{t.f_renovated}</option>
            </select>
          </Field>
          <Field label={t.floorFrom}><input type="number" value={f.floor_min} onChange={(e) => set({ floor_min: e.target.value })} /></Field>
          <Field label={t.floorTo}><input type="number" value={f.floor_max} onChange={(e) => set({ floor_max: e.target.value })} /></Field>
          <Field label={t.priceFrom}><input type="number" value={f.price_min} onChange={(e) => set({ price_min: e.target.value })} /></Field>
          <Field label={t.priceTo}><input type="number" value={f.price_max} onChange={(e) => set({ price_max: e.target.value })} /></Field>
          <Field label={t.areaFrom}><input type="number" value={f.area_min} onChange={(e) => set({ area_min: e.target.value })} /></Field>
          <Field label={t.areaTo}><input type="number" value={f.area_max} onChange={(e) => set({ area_max: e.target.value })} /></Field>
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
                    {[
                      ['number', t.number], ['', t.project], ['', t.block], ['entrance', t.entrance], ['floor', t.floor],
                      ['rooms', t.rooms], ['area', t.area], ['price', t.price], ['', t.finish], ['', t.status],
                    ].map(([key, label], i) => (
                      <th key={i} className={['area', 'price'].includes(key) ? 'num' : ''} style={{ cursor: key ? 'pointer' : undefined }}
                        onClick={() => key && set({ ordering: f.ordering === key ? `-${key}` : key })}>
                        {label}{f.ordering === key ? ' ↑' : f.ordering === `-${key}` ? ' ↓' : ''}
                      </th>
                    ))}
                    <th>{t.client}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.map((a) => (
                    <tr key={a.id} className="click" onClick={() => setSelected(a)}>
                      <td className="strong">{a.number}{a.tour && <Box size={13} aria-label="3D" style={{ marginLeft: 6, verticalAlign: -2 }} />}</td><td>{a.project_name}</td><td>{a.block_name}</td>
                      <td>{a.entrance}</td><td>{a.floor}</td><td>{t.roomsN(a.rooms)}</td>
                      <td className="num">{a.area}</td><td className="num">{money(a.price)}</td><td>{tr('f', a.finish)}</td>
                      <td><AptBadge status={a.status} /></td>
                      <td className="small">{a.active_sale?.client ?? (a.status === 'reserved' ? a.reserved_for : '')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} count={data.count} onPage={(p) => set({ page: p })} />
          </>
        )}
      </div>
      {selected && selBlock.data && <ApartmentCard apartment={selected} block={selBlock.data} onClose={() => setSelected(null)} />}
    </div>
  )
}
