import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Box, ChevronRight, Eye, Maximize, Trash2, X } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { Apartment, ApartmentTour, Block, TourRef } from '../api/types'
import { useI18n } from '../i18n'
import { fileSize } from '../lib/format'
import { useAll } from '../lib/hooks'
import { uploadLarge } from '../lib/upload'
import { Empty, Field, Modal, Spinner, useToast } from './ui'

/** 3D-тур квартиры на весь экран. Файл открывается изолированно: доступа к данным CRM у него нет. */
export function TourViewer({ tour, title, onClose }: { tour: TourRef; title: string; onClose: () => void }) {
  const { t } = useI18n()
  const [loading, setLoading] = useState(true)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    // Esc закрывает только просмотр, а не карточку квартиры под ним
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return createPortal(
    <div className="present tour-view" role="dialog" aria-modal="true" aria-label={title}>
      <div className="present-head">
        <h2 className="grow">{title}</h2>
        <button className="btn icon present-close" onClick={onClose} aria-label={t.close}><X size={20} /></button>
      </div>
      <div className="tour-frame">
        {loading && <div className="tour-loading"><Spinner /></div>}
        <iframe
          ref={frame}
          src={tour.file}
          title={title}
          sandbox="allow-scripts allow-pointer-lock"
          onLoad={() => {
            setLoading(false)
            frame.current?.focus() // чтобы сразу работали клавиши W A S D
          }}
        />
      </div>
    </div>,
    document.body,
  )
}

/**
 * 3D-тур прямо на странице. «На весь экран» разворачивает этот же iframe: тур не загружается заново
 * и остаётся на том же месте. Для одинаковых квартир (один тур) задавайте key={tour.id}.
 */
export function TourPanel({ tour, title }: { tour: TourRef; title: string }) {
  const { t } = useI18n()
  const [src] = useState(tour.file) // ссылка со временем меняется, а открытый тур перезагружать не нужно
  const [loading, setLoading] = useState(true)
  const [full, setFull] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFull(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false) }
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  const open = () => {
    setFull(true)
    // Если браузер не умеет или не разрешил, тур всё равно займёт всё окно (класс present)
    box.current?.requestFullscreen?.().catch(() => undefined)
    frame.current?.focus()
  }
  const close = () => {
    setFull(false)
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
  }
  return (
    <div ref={box} className={full ? 'present tour-full' : 'tour-panel'}>
      <div className={full ? 'present-head' : 'tour-panel-head'}>
        <b className="grow">{title}</b>
        {full
          ? <button className="btn icon present-close" onClick={close} aria-label={t.close}><X size={20} /></button>
          : <button className="btn sm dark" onClick={open}><Maximize size={14} /> {t.fullscreen}</button>}
      </div>
      <div className="tour-frame">
        {loading && <div className="tour-loading"><Spinner /></div>}
        <iframe ref={frame} src={src} title={title} sandbox="allow-scripts allow-pointer-lock" onLoad={() => setLoading(false)} />
      </div>
    </div>
  )
}

/** Крупная кнопка тура: на телефоне и планшете, где тур не помещается прямо на страницу. */
export function TourTile({ title, hint, onClick }: { title: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" className="tour-tile" onClick={onClick}>
      <span className="tour-tile-icon"><Box size={24} /></span>
      <span className="grow"><b>{title}</b>{hint && <small>{hint}</small>}</span>
      <ChevronRight size={20} />
    </button>
  )
}

/** Все туры блока списком: одинаковые квартиры ссылаются на один файл, он показывается один раз. */
export function BlockTours({ apartments }: { apartments: Apartment[] }) {
  const { t } = useI18n()
  const [viewing, setViewing] = useState<{ tour: TourRef; label: string } | null>(null)
  const items = useMemo(() => {
    const map = new Map<number, { tour: TourRef; label: string; count: number }>()
    for (const a of apartments) {
      if (!a.tour) continue
      const cur = map.get(a.tour.id)
      if (cur) cur.count++
      else map.set(a.tour.id, { tour: a.tour, label: `${t.roomsN(a.rooms)} · ${a.area} m²`, count: 1 })
    }
    return [...map.values()]
  }, [apartments, t])
  if (!items.length) return null
  return (
    <div className="card block-tours">
      <h2>{t.tourManage}</h2>
      {items.map((x) => (
        <TourTile key={x.tour.id} title={x.tour.name} hint={`${x.label} · ${t.apartmentsN(x.count)}`} onClick={() => setViewing(x)} />
      ))}
      {viewing && <TourViewer tour={viewing.tour} title={viewing.label} onClose={() => setViewing(null)} />}
    </div>
  )
}

/** Прикрепить один файл 3D-тура сразу к нескольким квартирам блока. */
export function TourAssign({ block, preselected = [], onClose }: { block: Block; preselected?: number[]; onClose: () => void }) {
  const { t } = useI18n()
  const toast = useToast()
  const qc = useQueryClient()
  const apartments = useAll<Apartment>('/apartments/', { block: block.id, ordering: 'number' })
  const tours = useAll<ApartmentTour>('/tours/')
  const [source, setSource] = useState<'new' | 'existing'>('new')
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [tourId, setTourId] = useState<number | null>(null)
  const [picked, setPicked] = useState<Set<number>>(() => new Set(preselected))
  const [progress, setProgress] = useState<number | null>(null)
  const [viewing, setViewing] = useState<ApartmentTour | null>(null)

  // Одинаковые квартиры: столько же комнат и та же площадь
  const groups = useMemo(() => {
    const map = new Map<string, Apartment[]>()
    for (const a of apartments.data ?? []) {
      const key = `${a.rooms}|${Number(a.area)}`
      map.set(key, [...(map.get(key) ?? []), a])
    }
    return [...map.entries()].sort(([, [a]], [, [b]]) => a.rooms - b.rooms || Number(a.area) - Number(b.area))
  }, [apartments.data])

  const toggle = (ids: number[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev)
      for (const id of ids) if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['/apartments/'] })
    qc.invalidateQueries({ queryKey: ['/tours/'] })
  }

  const pickedWithTour = (apartments.data ?? []).filter((a) => picked.has(a.id) && a.tour)
  const replaced = pickedWithTour.filter((a) => source === 'new' || a.tour?.id !== tourId).length

  const save = useMutation({
    mutationFn: async () => {
      let id = tourId
      if (source === 'new' && file) {
        const fd = new FormData()
        fd.append('name', name.trim() || file.name)
        setProgress(0)
        fd.append('file', await uploadLarge('tour', file, setProgress))
        const { data } = await api.post<ApartmentTour>('/tours/', fd, {
          onUploadProgress: (e) => setProgress(e.total ? Math.round((e.loaded / e.total) * 100) : null),
        })
        id = data.id
        // Если прикрепить не получится, повтор возьмёт уже загруженный файл
        setSource('existing')
        setTourId(id)
      }
      return api.post<{ updated: number }>('/apartments/set-tour/', { apartments: [...picked], tour: id })
    },
    onSuccess: (r) => {
      toast(t.tourAttached(r.data.updated))
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
    onSettled: () => {
      setProgress(null)
      refresh()
    },
  })
  const detach = useMutation({
    mutationFn: () => api.post('/apartments/set-tour/', { apartments: pickedWithTour.map((a) => a.id), tour: null }),
    onSuccess: () => {
      refresh()
      toast(t.saved)
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
  })
  const del = useMutation({
    mutationFn: (id: number) => api.delete(`/tours/${id}/`),
    onSuccess: (_, id) => {
      if (tourId === id) setTourId(null)
      refresh()
      toast(t.deleted)
    },
    onError: (e) => toast(errorText(e), true),
  })

  const busy = save.isPending || detach.isPending || del.isPending
  const ready = picked.size > 0 && (source === 'new' ? !!file : !!tourId)
  return (
    <>
      <Modal
        title={t.tourTitle}
        onClose={() => !busy && !viewing && onClose()}
        wide
        footer={
          <>
            <span className="muted">{t.tourPicked(picked.size)}</span>
            <div className="spacer" />
            {pickedWithTour.length > 0 && (
              <button className="btn" disabled={busy} onClick={() => confirm(t.tourDetachQ(pickedWithTour.length)) && detach.mutate()}>{t.tourDetach}</button>
            )}
            <button className="btn primary" disabled={!ready || busy} onClick={() => save.mutate()}>
              {progress !== null ? `${t.loading} ${progress}%` : t.tourAttach}
            </button>
          </>
        }
      >
        <h3>1. {t.tourStepFile}</h3>
        <div>
          <div className="seg">
            <button className={source === 'new' ? 'on' : ''} disabled={busy} onClick={() => setSource('new')}>{t.tourNew}</button>
            <button className={source === 'existing' ? 'on' : ''} disabled={busy} onClick={() => setSource('existing')}>{t.tourExisting} ({tours.data?.length ?? 0})</button>
          </div>
        </div>
        {source === 'new' ? (
          <div className="form-grid" style={{ alignItems: 'start' }}>
            <Field label={t.tourFile} hint={t.tourFileHint}>
              <input type="file" accept=".html,.htm,text/html" disabled={busy} onChange={(e) => {
                const f = e.target.files?.[0] ?? null
                setFile(f)
                if (f && !name) setName(f.name.replace(/\.html?$/i, ''))
              }} />
            </Field>
            <Field label={t.tourName}>
              <input value={name} maxLength={150} disabled={busy} placeholder={t.tourNamePlaceholder} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
        ) : tours.isLoading ? <Spinner /> : !tours.data?.length ? <Empty /> : (
          <div className="tour-list">
            {tours.data.map((x) => (
              <div key={x.id} className={`tour-row${tourId === x.id ? ' on' : ''}`}>
                <label className="check">
                  <input type="radio" name="tour" checked={tourId === x.id} disabled={busy} onChange={() => setTourId(x.id)} />
                  <span><b>{x.name}</b> <span className="muted small">{fileSize(x.size)} · {t.apartmentsN(x.apartments_count)}</span></span>
                </label>
                <button className="btn ghost icon" title={t.tourOpen} aria-label={t.tourOpen} onClick={() => setViewing(x)}><Eye size={16} /></button>
                <button className="btn ghost icon" title={t.delete} aria-label={t.delete} disabled={busy}
                  onClick={() => confirm(t.tourDeleteQ(x.name, x.apartments_count)) && del.mutate(x.id)}><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
        )}

        <h3>2. {t.tourStepApts}</h3>
        <p className="small muted" style={{ margin: 0 }}>{t.tourAptsHint}</p>
        {apartments.isLoading ? <Spinner /> : !groups.length ? <Empty /> : groups.map(([key, list]) => {
          const ids = list.map((a) => a.id)
          const count = ids.filter((id) => picked.has(id)).length
          return (
            <div key={key} className="tour-group">
              <label className="check">
                <input type="checkbox" checked={count === ids.length} disabled={busy}
                  ref={(el) => { if (el) el.indeterminate = count > 0 && count < ids.length }}
                  onChange={() => toggle(ids, count < ids.length)} />
                <span><b>{t.roomsN(list[0].rooms)} · {Number(list[0].area)} m²</b> <span className="muted small">{count} / {ids.length}</span></span>
              </label>
              <div className="chips">
                {list.map((a) => (
                  <button key={a.id} type="button" className={`chip${picked.has(a.id) ? ' on' : ''}`} aria-pressed={picked.has(a.id)} disabled={busy}
                    title={`${t.entrance} ${a.entrance} · ${t.floor} ${a.floor}${a.tour ? ` · 3D: ${a.tour.name}` : ''}`}
                    onClick={() => toggle([a.id], !picked.has(a.id))}>
                    №{a.number}{a.tour && <Box size={13} style={{ marginLeft: 5, verticalAlign: -2 }} />}
                  </button>
                ))}
              </div>
            </div>
          )
        })}
        {ready && replaced > 0 && <p className="small accent" style={{ margin: 0 }}>{t.tourReplace(replaced)}</p>}
      </Modal>
      {viewing && <TourViewer tour={viewing} title={viewing.name} onClose={() => setViewing(null)} />}
    </>
  )
}
