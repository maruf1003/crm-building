import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Box, Plus, Trash2, X } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { Apartment, Block } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { toFormData } from '../lib/form'
import { addMonths, date, money, today } from '../lib/format'
import { AptBadge, Field, Modal, useToast } from '../components/ui'
import { TourAssign, TourViewer } from '../components/ApartmentTour'

function useInvalidateApartments() {
  const qc = useQueryClient()
  return () => {
    qc.invalidateQueries({ queryKey: ['/apartments/'] })
    qc.invalidateQueries({ queryKey: ['/blocks/'] })
    qc.invalidateQueries({ queryKey: ['/projects/'] })
  }
}

export function ApartmentForm({ block, apartment, onClose }: { block: Block; apartment?: Apartment; onClose: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const invalidate = useInvalidateApartments()
  const [v, setV] = useState({
    number: apartment?.number ?? '',
    entrance: apartment?.entrance ?? 1,
    floor: apartment?.floor ?? 1,
    rooms: apartment?.rooms ?? 2,
    area: apartment?.area ?? '',
    price_per_m2: apartment?.price_per_m2 ?? block.default_price_per_m2 ?? '',
    price: apartment?.price ?? '',
    finish: apartment?.finish ?? 'shell',
    has_balcony: apartment?.has_balcony ?? false,
    notes: apartment?.notes ?? '',
  })
  const [layout, setLayout] = useState<File | undefined>()
  const save = useMutation({
    mutationFn: async () => {
      const fd = toFormData({ ...v, block: block.id, layout, price: v.price === '' ? undefined : v.price })
      return apartment ? api.patch(`/apartments/${apartment.id}/`, fd) : api.post('/apartments/', fd)
    },
    onSuccess: () => {
      invalidate()
      toast(t.saved)
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
  })
  const auto = Number(v.area || 0) * Number(v.price_per_m2 || 0)
  return (
    <Modal
      title={apartment ? `${t.apartment} №${apartment.number}` : t.newApartment}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t.cancel}</button>
          <button className="btn primary" disabled={save.isPending || !v.number || !v.area} onClick={() => save.mutate()}>{t.save}</button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t.aptNumber}><input type="number" min={1} value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} /></Field>
        <Field label={t.entrance}>
          <select value={v.entrance} onChange={(e) => setV({ ...v, entrance: Number(e.target.value) })}>
            {Array.from({ length: block.entrances }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </Field>
        <Field label={t.floor}>
          <select value={v.floor} onChange={(e) => setV({ ...v, floor: Number(e.target.value) })}>
            {Array.from({ length: block.floors }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </Field>
        <Field label={t.rooms}>
          <select value={v.rooms} onChange={(e) => setV({ ...v, rooms: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{t.roomsN(n)}</option>)}
          </select>
        </Field>
        <Field label={t.area}><input type="number" step="0.01" value={v.area} onChange={(e) => setV({ ...v, area: e.target.value })} /></Field>
        <Field label={t.pricePerM2}><input type="number" step="0.01" value={v.price_per_m2} onChange={(e) => setV({ ...v, price_per_m2: e.target.value })} /></Field>
        <Field label={t.price} hint={`${t.priceAuto}: ${money(auto)}`}>
          <input type="number" step="0.01" value={v.price} onChange={(e) => setV({ ...v, price: e.target.value })} placeholder={String(auto || '')} />
        </Field>
        <Field label={t.finish}>
          <select value={v.finish} onChange={(e) => setV({ ...v, finish: e.target.value as Apartment['finish'] })}>
            <option value="shell">{t.f_shell}</option>
            <option value="renovated">{t.f_renovated}</option>
          </select>
        </Field>
        <Field label={t.layout}><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLayout(e.target.files?.[0])} /></Field>
        <label className="check"><input type="checkbox" checked={v.has_balcony} onChange={(e) => setV({ ...v, has_balcony: e.target.checked })} /> {t.balcony}</label>
        <Field label={t.notes} full><textarea value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

export function BulkCreate({ block, onClose }: { block: Block; onClose: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const invalidate = useInvalidateApartments()
  const [entrances, setEntrances] = useState<number[]>(Array.from({ length: block.entrances }, (_, i) => i + 1))
  const [v, setV] = useState({
    floor_from: 1,
    floor_to: block.floors,
    start_number: block.apartments_total + 1,
    price_per_m2: block.default_price_per_m2 ?? '',
    finish: 'shell',
  })
  const [layout, setLayout] = useState([{ rooms: 1, area: '' as string | number }, { rooms: 2, area: '' as string | number }])
  const count = entrances.length * Math.max(0, v.floor_to - v.floor_from + 1) * layout.length
  const save = useMutation({
    mutationFn: () => api.post('/apartments/bulk-create/', { ...v, block: block.id, entrances, layout }),
    onSuccess: (r) => {
      invalidate()
      toast(`${t.saved}: ${r.data.length}`)
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
  })
  return (
    <Modal
      title={t.bulkCreate}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="muted">{t.willCreate(count)}</span>
          <div className="spacer" />
          <button className="btn" onClick={onClose}>{t.cancel}</button>
          <button className="btn primary" disabled={!count || save.isPending || layout.some((l) => !l.area) || !v.price_per_m2} onClick={() => save.mutate()}>{t.save}</button>
        </>
      }
    >
      <div className="row">
        <span className="strong">{t.entrances}:</span>
        {Array.from({ length: block.entrances }, (_, i) => i + 1).map((e) => (
          <label key={e} className="check">
            <input type="checkbox" checked={entrances.includes(e)} onChange={(ev) => setEntrances(ev.target.checked ? [...entrances, e] : entrances.filter((x) => x !== e))} /> {e}
          </label>
        ))}
      </div>
      <div className="form-grid">
        <Field label={t.floorFrom}><input type="number" min={1} max={block.floors} value={v.floor_from} onChange={(e) => setV({ ...v, floor_from: Number(e.target.value) })} /></Field>
        <Field label={t.floorTo}><input type="number" min={1} max={block.floors} value={v.floor_to} onChange={(e) => setV({ ...v, floor_to: Number(e.target.value) })} /></Field>
        <Field label={t.startNumber}><input type="number" min={1} value={v.start_number} onChange={(e) => setV({ ...v, start_number: Number(e.target.value) })} /></Field>
        <Field label={t.pricePerM2}><input type="number" step="0.01" value={v.price_per_m2} onChange={(e) => setV({ ...v, price_per_m2: e.target.value })} /></Field>
        <Field label={t.finish}>
          <select value={v.finish} onChange={(e) => setV({ ...v, finish: e.target.value })}>
            <option value="shell">{t.f_shell}</option>
            <option value="renovated">{t.f_renovated}</option>
          </select>
        </Field>
      </div>
      <h3>{t.floorTemplate}</h3>
      <div className="stack" style={{ gap: 8 }}>
        {layout.map((row, i) => (
          <div className="row" key={i}>
            <span className="muted" style={{ width: 24 }}>{i + 1}.</span>
            <select style={{ width: 140 }} value={row.rooms} onChange={(e) => setLayout(layout.map((r, j) => (j === i ? { ...r, rooms: Number(e.target.value) } : r)))}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t.roomsN(n)}</option>)}
            </select>
            <input style={{ width: 140 }} type="number" step="0.01" placeholder={t.area} value={row.area} onChange={(e) => setLayout(layout.map((r, j) => (j === i ? { ...r, area: e.target.value } : r)))} />
            <button className="btn ghost icon" onClick={() => setLayout(layout.filter((_, j) => j !== i))} disabled={layout.length === 1}><Trash2 size={16} /></button>
          </div>
        ))}
        <div><button className="btn sm" onClick={() => setLayout([...layout, { rooms: 2, area: '' }])}><Plus size={14} /> {t.addRow}</button></div>
      </div>
    </Modal>
  )
}

/** Карточка квартиры: окно или (panel) колонка справа, которая после действий остаётся открытой. */
export function ApartmentCard({ apartment: a, block, onClose, panel }: { apartment: Apartment; block: Block; onClose: () => void; panel?: boolean }) {
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const invalidate = useInvalidateApartments()
  const [mode, setMode] = useState<'view' | 'edit' | 'reserve' | 'tour'>('view')
  const [showTour, setShowTour] = useState(false)
  const done = () => (panel ? setMode('view') : onClose())
  const [res, setRes] = useState({ reserved_until: addMonths(today(), 0), reserved_for: '' })
  const act = useMutation({
    mutationFn: (kind: 'reserve' | 'unreserve') => api.post(`/apartments/${a.id}/${kind}/`, kind === 'reserve' ? res : undefined),
    onSuccess: () => {
      invalidate()
      toast(t.saved)
      done()
    },
    onError: (e) => toast(errorText(e), true),
  })
  const del = useMutation({
    mutationFn: () => api.delete(`/apartments/${a.id}/`),
    onSuccess: () => {
      invalidate()
      toast(t.deleted)
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
  })
  const dialog = mode === 'edit' ? <ApartmentForm block={block} apartment={a} onClose={done} />
    : mode === 'tour' ? <TourAssign block={block} preselected={[a.id]} onClose={done} /> : null
  if (dialog && !panel) return dialog
  const title = `${t.apartment} №${a.number}`
  const footer = canWrite && (
          <>
            {a.status !== 'sold' && !a.active_sale && (
              <button className="btn ghost icon modal-delete" title={t.delete} aria-label={t.delete} disabled={del.isPending}
                onClick={() => confirm(t.deleteApartmentQ(a.number)) && del.mutate()}><Trash2 size={16} /></button>
            )}
            <button className="btn" onClick={() => setMode('edit')}>{t.edit}</button>
            {a.status === 'free' && mode === 'view' && <button className="btn" onClick={() => setMode('reserve')}>{t.reserve}</button>}
            {a.status === 'reserved' && <button className="btn" onClick={() => act.mutate('unreserve')}>{t.unreserve}</button>}
            {mode === 'reserve' && <button className="btn dark" disabled={!res.reserved_for} onClick={() => act.mutate('reserve')}>{t.confirm}</button>}
            {a.status !== 'sold' && <button className="btn primary" onClick={() => nav(`/sales/new?apartment=${a.id}`)}>{t.sell}</button>}
          </>
  )
  const body = (
    <>
      <div className="row"><AptBadge status={a.status} /> <span className="muted">{a.project_name} · {t.block} {a.block_name}</span></div>
      {((a.tour && !panel) || canWrite) && (
        <div className="row">
          {a.tour && !panel && <button className="btn dark" onClick={() => setShowTour(true)}><Box size={18} /> {t.tourOpen}</button>}
          {canWrite && <button className="btn" onClick={() => setMode('tour')}>{!a.tour && <Box size={16} />} {a.tour ? t.tourChange : t.tourAdd}</button>}
        </div>
      )}
      {showTour && a.tour && (
        <TourViewer tour={a.tour} title={`${t.apartment} №${a.number} · ${t.roomsN(a.rooms)} · ${a.area} m²`} onClose={() => setShowTour(false)} />
      )}
      {a.layout && <img src={a.layout} alt={t.layout} style={{ width: '100%', borderRadius: 12, background: 'var(--light)' }} />}
      <dl className="kv">
        <dt>{t.entrance} / {t.floor}</dt><dd>{a.entrance} / {a.floor}</dd>
        <dt>{t.rooms}</dt><dd>{t.roomsN(a.rooms)}</dd>
        <dt>{t.area}</dt><dd>{a.area}</dd>
        <dt>{t.pricePerM2}</dt><dd>{money(a.price_per_m2)}</dd>
        <dt>{t.price}</dt><dd className="strong">{money(a.price)}</dd>
        <dt>{t.finish}</dt><dd>{tr('f', a.finish)}</dd>
        <dt>{t.balcony}</dt><dd>{a.has_balcony ? t.yes : t.no}</dd>
        {a.status === 'reserved' && (<><dt>{t.reservedUntil}</dt><dd className="accent">{date(a.reserved_until)} · {a.reserved_for}</dd></>)}
        {a.active_sale && (<><dt>{t.sale}</dt><dd><Link to={`/sales/${a.active_sale.id}`}>№{a.active_sale.contract_number} · {a.active_sale.client}</Link></dd></>)}
        {a.notes && (<><dt>{t.notes}</dt><dd>{a.notes}</dd></>)}
      </dl>
      {mode === 'reserve' && (
        <div className="form-grid">
          <Field label={t.reservedUntil}><input type="date" value={res.reserved_until} onChange={(e) => setRes({ ...res, reserved_until: e.target.value })} /></Field>
          <Field label={t.reservedFor}><input value={res.reserved_for} onChange={(e) => setRes({ ...res, reserved_for: e.target.value })} /></Field>
        </div>
      )}
    </>
  )
  if (!panel) return <Modal title={title} onClose={onClose} footer={footer}>{body}</Modal>
  return (
    <aside className="card apt-panel" aria-label={title}>
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="btn ghost icon" onClick={onClose} aria-label={t.close}><X size={18} /></button>
      </div>
      <div className="modal-body">{body}</div>
      {footer && <div className="modal-foot">{footer}</div>}
      {dialog && createPortal(dialog, document.body)}
    </aside>
  )
}
