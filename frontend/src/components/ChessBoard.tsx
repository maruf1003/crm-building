import { useMemo } from 'react'
import { Box } from 'lucide-react'
import type { Apartment, Block } from '../api/types'
import { useI18n } from '../i18n'
import { moneyShort } from '../lib/format'

interface Props {
  block: Block
  apartments: Apartment[]
  onSelect: (a: Apartment) => void
  highlight?: (a: Apartment) => boolean
  selectedId?: number | null
}

/** Шахматка: подъезды по горизонтали, этажи сверху вниз, цвет — статус квартиры. */
export default function ChessBoard({ block, apartments, onSelect, highlight, selectedId }: Props) {
  const { t, tr } = useI18n()
  const grid = useMemo(() => {
    const map = new Map<string, Apartment[]>()
    for (const a of apartments) {
      const key = `${a.entrance}:${a.floor}`
      map.set(key, [...(map.get(key) ?? []), a].sort((x, y) => x.number - y.number))
    }
    return map
  }, [apartments])
  const entrances = Array.from({ length: block.entrances }, (_, i) => i + 1)
  const floors = Array.from({ length: block.floors }, (_, i) => block.floors - i)

  return (
    <div className="stack">
      <div className="legend">
        <span><i /> {t.as_free}</span>
        <span><i className="reserved" /> {t.as_reserved}</span>
        <span><i className="sold" /> {t.as_sold}</span>
      </div>
      <div className="chess-wrap">
        <div className="chess">
          {entrances.map((e) => (
            <div className="chess-entrance" key={e}>
              <h4>{t.entrance} {e}</h4>
              {floors.map((f) => (
                <div className="chess-row" key={f}>
                  <span className="chess-floor">{f}</span>
                  {(grid.get(`${e}:${f}`) ?? []).map((a) => (
                    <button
                      key={a.id}
                      className={`cell ${a.status}${highlight && !highlight(a) ? ' dim' : ''}${a.id === selectedId ? ' on' : ''}`}
                      aria-pressed={a.id === selectedId}
                      onClick={() => onSelect(a)}
                      title={`№${a.number} · ${t.roomsN(a.rooms)} · ${a.area} m² · ${tr('as', a.status)}`}
                    >
                      {a.tour && <Box className="has-tour" size={12} aria-label="3D" />}
                      <b>{a.number}</b>
                      <span>{a.rooms}k · {Number(a.area).toFixed(0)}</span>
                      <span style={{ fontSize: '0.68rem', opacity: 0.8 }}>{moneyShort(a.price)}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
