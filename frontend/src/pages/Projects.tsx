import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Building2, Plus } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { Project } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { useAll } from '../lib/hooks'
import { toFormData } from '../lib/form'
import { Empty, Field, Modal, Spinner, useToast } from '../components/ui'

export function ProjectForm({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { t } = useI18n()
  const qc = useQueryClient()
  const toast = useToast()
  const [v, setV] = useState({
    name: project?.name ?? '',
    address: project?.address ?? '',
    description: project?.description ?? '',
    status: project?.status ?? 'construction',
  })
  const [cover, setCover] = useState<File | undefined>()
  const save = useMutation({
    mutationFn: async () => {
      const fd = toFormData({ ...v, cover })
      return project ? api.patch(`/projects/${project.id}/`, fd) : api.post('/projects/', fd)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['/projects/'] })
      toast(t.saved)
      onClose()
    },
    onError: (e) => toast(errorText(e), true),
  })
  return (
    <Modal
      title={project ? project.name : t.newProject}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t.cancel}</button>
          <button className="btn primary" disabled={!v.name || !v.address || save.isPending} onClick={() => save.mutate()}>{t.save}</button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={t.title} full><input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label={t.address} full><input value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} /></Field>
        <Field label={t.status}>
          <select value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as Project['status'] })}>
            <option value="planning">{t.ps_planning}</option>
            <option value="construction">{t.ps_construction}</option>
            <option value="completed">{t.ps_completed}</option>
          </select>
        </Field>
        <Field label={t.cover}><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setCover(e.target.files?.[0])} /></Field>
        <Field label={t.description} full><textarea value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

export default function Projects() {
  const { t, tr } = useI18n()
  const { canWrite } = useAuth()
  const { data, isLoading } = useAll<Project>('/projects/')
  const [creating, setCreating] = useState(false)
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t.projects}</h1>
        {canWrite && (
          <button className="btn primary" onClick={() => setCreating(true)}><Plus size={18} /> {t.newProject}</button>
        )}
      </div>
      {isLoading ? <Spinner /> : !data?.length ? <Empty /> : (
        <div className="tiles">
          {data.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="tile">
              <div className="tile-cover" style={p.cover ? { backgroundImage: `url(${p.cover})` } : undefined}>
                {!p.cover && <Building2 size={64} strokeWidth={1} />}
                <span className="badge solid">{tr('ps', p.status)}</span>
              </div>
              <div className="tile-body">
                <div>
                  <h2>{p.name}</h2>
                  <div className="muted small">{p.address}</div>
                </div>
                <div className="stats">
                  <div><b>{p.blocks_count}</b><span className="muted">{t.blocks}</span></div>
                  <div><b>{p.apartments_total}</b><span className="muted">{t.apartmentsCount}</span></div>
                  <div><b>{p.apartments_free}</b><span className="muted">{t.as_free}</span></div>
                  <div><b className="accent">{p.apartments_sold}</b><span className="muted">{t.as_sold}</span></div>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
      {creating && <ProjectForm onClose={() => setCreating(false)} />}
    </div>
  )
}
