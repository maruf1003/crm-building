import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Box, Building, Pencil, Plus } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { Block, Project } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useAll, useOne } from '../lib/hooks'
import { toFormData } from '../lib/form'
import { uploadLarge } from '../lib/upload'
import { date } from '../lib/format'
import { Empty, Field, Modal, Progress, Spinner, useToast } from '../components/ui'
import { ProjectForm } from './Projects'

export function BlockForm({ projectId, block, onClose }: { projectId: number; block?: Block; onClose: () => void }) {
  const { t } = useI18n()
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState({
    name: block?.name ?? '',
    floors: block?.floors ?? 9,
    entrances: block?.entrances ?? 1,
    completion_date: block?.completion_date ?? '',
    tour_url: block?.tour_url ?? '',
    default_price_per_m2: block?.default_price_per_m2 ?? '',
    description: block?.description ?? '',
  })
  const [files, setFiles] = useState<{ model_3d?: File; model_3d_poster?: File; cover?: File }>({})
  const [progress, setProgress] = useState(0)
  const save = useMutation({
    mutationFn: async () => {
      const model_3d = files.model_3d && (await uploadLarge('model3d', files.model_3d, setProgress))
      const fd = toFormData({ ...v, project: projectId, ...files, model_3d })
      const cfg = { onUploadProgress: (e: { loaded: number; total?: number }) => setProgress(e.total ? Math.round((e.loaded / e.total) * 100) : 0) }
      return block ? api.patch(`/blocks/${block.id}/`, fd, cfg) : api.post('/blocks/', fd, cfg)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/blocks/'] })
      if (block) qc.invalidateQueries({ queryKey: [`/blocks/${block.id}/`] })
      qc.invalidateQueries({ queryKey: ['/projects/'] })
      toast(t.saved)
      onClose()
    },
    onError: (e) => {
      setProgress(0)
      toast(errorText(e), true)
    },
  })
  return (
    <Modal
      title={block ? `${t.block} ${block.name}` : t.newBlock}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t.cancel}</button>
          <button className="btn primary" disabled={!v.name || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && progress ? `${progress}%` : t.save}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t.block}><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label={t.floors}><input type="number" min={1} value={v.floors} onChange={(e) => setV({ ...v, floors: Number(e.target.value) })} /></Field>
        <Field label={t.entrances}><input type="number" min={1} value={v.entrances} onChange={(e) => setV({ ...v, entrances: Number(e.target.value) })} /></Field>
        <Field label={t.completionDate}><input type="date" value={v.completion_date ?? ''} onChange={(e) => setV({ ...v, completion_date: e.target.value })} /></Field>
        <Field label={t.defaultPpm}><input type="number" step="0.01" value={v.default_price_per_m2 ?? ''} onChange={(e) => setV({ ...v, default_price_per_m2: e.target.value })} /></Field>
        <Field label={t.cover}><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFiles({ ...files, cover: e.target.files?.[0] })} /></Field>
        <Field label={t.model3d} hint={t.upload3dHint} full>
          <input type="file" accept=".glb,.gltf,model/gltf-binary,model/gltf+json" onChange={(e) => setFiles({ ...files, model_3d: e.target.files?.[0] })} />
        </Field>
        <Field label={t.model3dPoster}><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFiles({ ...files, model_3d_poster: e.target.files?.[0] })} /></Field>
        <Field label={t.tourUrl}><input type="url" placeholder="https://" value={v.tour_url} onChange={(e) => setV({ ...v, tour_url: e.target.value })} /></Field>
        <Field label={t.description} full><textarea value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      </div>
      {save.isPending && progress > 0 && <Progress value={progress} />}
    </Modal>
  )
}

export default function ProjectDetail() {
  const { id } = useParams()
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const project = useOne<Project>(`/projects/${id}/`)
  const blocks = useAll<Block>('/blocks/', { project: id })
  const [editing, setEditing] = useState(false)
  const [newBlock, setNewBlock] = useState(false)
  if (project.isLoading || !project.data) return <Spinner />
  const p = project.data
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <Link to="/projects" className="btn ghost sm"><ArrowLeft size={16} /> {t.projects}</Link>
          <h1 style={{ marginTop: 6 }}>{p.name}</h1>
          <div className="muted">{p.address} · <span className="badge navy">{tr('ps', p.status)}</span></div>
        </div>
        {canWrite && (
          <div className="actions">
            <button className="btn" onClick={() => setEditing(true)}><Pencil size={16} /> {t.edit}</button>
            <button className="btn primary" onClick={() => setNewBlock(true)}><Plus size={18} /> {t.newBlock}</button>
          </div>
        )}
      </div>
      {p.description && <div className="card muted">{p.description}</div>}
      <h2>{t.blocks}</h2>
      {blocks.isLoading ? <Spinner /> : !blocks.data?.length ? <Empty /> : (
        <div className="tiles">
          {blocks.data.map((b) => (
            <Link key={b.id} to={`/blocks/${b.id}`} className="tile">
              <div className="tile-cover" style={b.cover || b.model_3d_poster ? { backgroundImage: `url(${b.cover || b.model_3d_poster})` } : undefined}>
                {!b.cover && !b.model_3d_poster && <Building size={64} strokeWidth={1} />}
                {(b.model_3d || b.tour_url) && <span className="badge coral"><Box size={12} /> 3D</span>}
              </div>
              <div className="tile-body">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <h2>{t.block} {b.name}</h2>
                  <span className="muted small">{b.floors} {t.floors.toLowerCase()} · {b.entrances} {t.entrances.toLowerCase()}</span>
                </div>
                <Progress value={b.apartments_total ? (b.apartments_sold / b.apartments_total) * 100 : 0} />
                <div className="stats">
                  <div><b>{b.apartments_total}</b><span className="muted">{t.apartmentsCount}</span></div>
                  <div><b>{b.apartments_free}</b><span className="muted">{t.as_free}</span></div>
                  <div><b className="accent">{b.apartments_reserved}</b><span className="muted">{t.as_reserved}</span></div>
                  <div><b>{b.apartments_sold}</b><span className="muted">{t.as_sold}</span></div>
                </div>
                {b.completion_date && <div className="small muted">{t.completionDate}: {date(b.completion_date)}</div>}
              </div>
            </Link>
          ))}
        </div>
      )}
      {editing && <ProjectForm project={p} onClose={() => setEditing(false)} />}
      {newBlock && <BlockForm projectId={p.id} onClose={() => setNewBlock(false)} />}
    </div>
  )
}
