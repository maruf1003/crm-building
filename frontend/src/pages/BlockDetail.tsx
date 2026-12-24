import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, Box, LayoutGrid, Pencil, Plus, Presentation, Rows3 } from 'lucide-react'
import type { Apartment, Block } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useAll, useMedia, useOne } from '../lib/hooks'
import { date, money } from '../lib/format'
import { AptBadge, Spinner } from '../components/ui'
import Model3D from '../components/Model3D'
import ChessBoard from '../components/ChessBoard'
import { BlockTours, TourAssign, TourPanel } from '../components/ApartmentTour'
import { BlockForm } from './ProjectDetail'
import { ApartmentCard, ApartmentForm, BulkCreate } from './ApartmentModals'

export default function BlockDetail() {
  const { id } = useParams()
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const block = useOne<Block>(`/blocks/${id}/`)
  const apartments = useAll<Apartment>('/apartments/', { block: id, ordering: 'number' })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // На широком экране квартира показывается на самой странице, на узком — в окне
  const wide = useMedia('(min-width: 1200px)')
  const [modal, setModal] = useState<'edit' | 'new' | 'bulk' | 'tour' | null>(null)
  const [view, setView] = useState<'chess' | 'list'>('chess')
  const [rooms, setRooms] = useState('')
  const [status, setStatus] = useState('')

  const match = useMemo(
    () => (a: Apartment) => (!rooms || String(a.rooms) === rooms) && (!status || a.status === status),
    [rooms, status],
  )

  if (block.isLoading || !block.data) return <Spinner />
  const b = block.data
  const selected = apartments.data?.find((a) => a.id === selectedId) ?? null
  const select = (a: Apartment) => setSelectedId(a.id)
  const unselect = () => setSelectedId(null)
  const shown = wide ? selected : null
  const list = (apartments.data ?? []).filter(match)

  return (
    <div className={`block-page${shown ? ' with-panel' : ''}`}>
      <div className="page-head">
        <div>
          <Link to={`/projects/${b.project}`} className="btn ghost sm"><ArrowLeft size={16} /> {b.project_name}</Link>
          <h1 style={{ marginTop: 6 }}>{t.block} {b.name}</h1>
          <div className="muted">
            {b.floors} {t.floors.toLowerCase()} · {b.entrances} {t.entrances.toLowerCase()}
            {b.completion_date && <> · {t.completionDate}: {date(b.completion_date)}</>}
          </div>
        </div>
        <div className="actions">
          <Link className="btn dark" to={`/present/${b.id}`}><Presentation size={18} /> {t.present}</Link>
          {canWrite && <button className="btn" onClick={() => setModal('edit')}><Pencil size={16} /> {t.edit}</button>}
        </div>
      </div>

      <div className="block-main">
      <div className={`grid grid-2 block-viewers${shown ? ' pinned' : ''}`} style={{ alignItems: 'start' }}>
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <Model3D src={b.model_3d} poster={b.model_3d_poster} tourUrl={b.tour_url} alt={`${b.project_name} ${b.name}`} />
        </div>
        {shown ? (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            {shown.tour ? (
              <TourPanel key={shown.tour.id} tour={shown.tour} title={`№${shown.number} · ${t.roomsN(shown.rooms)} · ${shown.area} m²`} />
            ) : (
              <div className="viewer">
                <div className="placeholder">
                  <div>
                    <Box size={48} strokeWidth={1.2} />
                    <p>№{shown.number}. {t.tourNone}</p>
                    {canWrite && <button className="btn dark" onClick={() => setModal('tour')}>{t.tourAdd}</button>}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
        <div className="card">
          <div className="grid grid-2 keep-2" style={{ gap: 12 }}>
            <div className="kpi"><div className="label">{t.apartmentsCount}</div><div className="value">{b.apartments_total}</div></div>
            <div className="kpi"><div className="label">{t.as_free}</div><div className="value">{b.apartments_free}</div></div>
            <div className="kpi alert"><div className="label">{t.as_reserved}</div><div className="value">{b.apartments_reserved}</div></div>
            <div className="kpi"><div className="label">{t.as_sold}</div><div className="value">{b.apartments_sold}</div></div>
          </div>
          {b.description && <p className="muted">{b.description}</p>}
          {b.model_3d && <p className="small muted">{t.arHint}</p>}
        </div>
        )}
      </div>

      {!wide && <BlockTours apartments={apartments.data ?? []} />}

      <div className="card">
        <div className="card-head">
          <h2>{view === 'chess' ? t.chessboard : t.apartments}</h2>
          <div className="row">
            <select value={rooms} onChange={(e) => setRooms(e.target.value)} style={{ width: 'auto' }}>
              <option value="">{t.rooms}: {t.all}</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t.roomsN(n)}</option>)}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
              <option value="">{t.status}: {t.all}</option>
              {(['free', 'reserved', 'sold'] as const).map((s) => <option key={s} value={s}>{tr('as', s)}</option>)}
            </select>
            <div className="seg">
              <button className={view === 'chess' ? 'on' : ''} onClick={() => setView('chess')}><LayoutGrid size={16} /></button>
              <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><Rows3 size={16} /></button>
            </div>
            {canWrite && (
              <>
                <button className="btn sm" onClick={() => setModal('tour')}><Box size={14} /> {t.tourManage}</button>
                <button className="btn sm" onClick={() => setModal('bulk')}>{t.bulkCreate}</button>
                <button className="btn sm primary" onClick={() => setModal('new')}><Plus size={14} /> {t.newApartment}</button>
              </>
            )}
          </div>
        </div>
        {apartments.isLoading ? <Spinner /> : view === 'chess' ? (
          <ChessBoard block={b} apartments={apartments.data ?? []} onSelect={select} selectedId={selectedId} highlight={rooms || status ? match : undefined} />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t.number}</th><th>{t.entrance}</th><th>{t.floor}</th><th>{t.rooms}</th>
                  <th className="num">{t.area}</th><th className="num">{t.price}</th><th>{t.finish}</th><th>{t.status}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id} className={`click${a.id === selectedId ? ' on' : ''}`} onClick={() => select(a)}>
                    <td className="strong">{a.number}{a.tour && <Box size={13} aria-label="3D" style={{ marginLeft: 6, verticalAlign: -2 }} />}</td><td>{a.entrance}</td><td>{a.floor}</td><td>{t.roomsN(a.rooms)}</td>
                    <td className="num">{a.area}</td><td className="num">{money(a.price)}</td><td>{tr('f', a.finish)}</td>
                    <td><AptBadge status={a.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </div>

      {selected && <ApartmentCard key={selected.id} apartment={selected} block={b} panel={wide} onClose={unselect} />}
      {modal === 'edit' && <BlockForm projectId={b.project} block={b} onClose={() => setModal(null)} />}
      {modal === 'new' && <ApartmentForm block={b} onClose={() => setModal(null)} />}
      {modal === 'tour' && <TourAssign block={b} preselected={selected ? [selected.id] : []} onClose={() => setModal(null)} />}
      {modal === 'bulk' && <BulkCreate block={b} onClose={() => setModal(null)} />}
    </div>
  )
}
