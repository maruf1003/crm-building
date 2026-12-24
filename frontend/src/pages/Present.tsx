import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Box, X } from 'lucide-react'
import type { Apartment, Block, TourRef } from '../api/types'
import { useI18n } from '../i18n'
import { useAll, useOne } from '../lib/hooks'
import { money } from '../lib/format'
import Model3D from '../components/Model3D'
import { LangSwitch } from '../components/Layout'
import { TourViewer } from '../components/ApartmentTour'

/** Полноэкранный режим для показа объекта клиенту: 3D, свободные квартиры и цены «от». */
export default function Present() {
  const { id } = useParams()
  const nav = useNavigate()
  const { t } = useI18n()
  const block = useOne<Block>(`/blocks/${id}/`)
  const free = useAll<Apartment>('/apartments/', { block: id, status: 'free' })
  const offers = useMemo(() => {
    const map = new Map<number, { count: number; min: number; minArea: number; maxArea: number }>()
    for (const a of free.data ?? []) {
      const cur = map.get(a.rooms) ?? { count: 0, min: Infinity, minArea: Infinity, maxArea: 0 }
      map.set(a.rooms, {
        count: cur.count + 1,
        min: Math.min(cur.min, Number(a.price)),
        minArea: Math.min(cur.minArea, Number(a.area)),
        maxArea: Math.max(cur.maxArea, Number(a.area)),
      })
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0])
  }, [free.data])
  // Туры свободных квартир: одинаковые квартиры ссылаются на один файл — показываем его один раз
  const tours = useMemo(() => {
    const map = new Map<number, { tour: TourRef; label: string }>()
    for (const a of free.data ?? [])
      if (a.tour && !map.has(a.tour.id)) map.set(a.tour.id, { tour: a.tour, label: `${t.roomsN(a.rooms)} · ${a.area} m²` })
    return [...map.values()]
  }, [free.data, t])
  const [viewing, setViewing] = useState<{ tour: TourRef; label: string } | null>(null)
  const b = block.data
  return (
    <div className="present">
      <div className="present-head">
        <div className="grow">
          <h2>{b?.project_name} · {t.block} {b?.name}</h2>
        </div>
        <LangSwitch />
        <button className="btn icon present-close" onClick={() => nav(-1)}><X size={20} /></button>
      </div>
      {b && <Model3D src={b.model_3d} poster={b.model_3d_poster} tourUrl={b.tour_url} alt={b.name} />}
      {tours.length > 0 && (
        <div className="present-tours">
          {tours.map((x) => (
            <button key={x.tour.id} className="btn" onClick={() => setViewing(x)}><Box size={18} /> 3D · {x.label}</button>
          ))}
        </div>
      )}
      <div className="present-info">
        {b && (
          <div>
            <span>{t.floors} / {t.entrances}</span>
            <b>{b.floors} / {b.entrances}</b>
          </div>
        )}
        {offers.map(([rooms, o]) => (
          <div key={rooms}>
            <span>{t.roomsN(rooms)} · {o.minArea === o.maxArea ? o.minArea : `${o.minArea}–${o.maxArea}`} m² · {o.count} {t.as_free.toLowerCase()}</span>
            <b className="accent">{t.fromPrice(money(o.min))}</b>
          </div>
        ))}
      </div>
      {viewing && <TourViewer tour={viewing.tour} title={viewing.label} onClose={() => setViewing(null)} />}
    </div>
  )
}
