import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, UserCheck, UserX } from 'lucide-react'
import { api, errorText, DEMO } from '../api/client'
import { useI18n } from '../i18n'
import { date } from '../lib/format'
import { useToast } from './ui'

interface Access { enabled: boolean; username: string | null; last_login: string | null; password?: string }

/** Карточка «Доступ в личный кабинет» на странице клиента: выдать, сбросить пароль, закрыть. */
export default function PortalAccess({ clientId, canWrite }: { clientId: number; canWrite: boolean }) {
  const { t } = useI18n()
  const toast = useToast()
  const qc = useQueryClient()
  const key = ['portal-access', clientId]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Access>(`/clients/${clientId}/portal-access/`).then((r) => r.data), enabled: !DEMO })
  const [fresh, setFresh] = useState<Access | null>(null)
  const [busy, setBusy] = useState(false)
  if (DEMO) return null
  const a = q.data

  const run = async (method: 'post' | 'delete') => {
    setBusy(true)
    try {
      const { data } = await api.request<Access>({ method, url: `/clients/${clientId}/portal-access/` })
      setFresh(method === 'post' ? data : null)
      qc.setQueryData(key, data)
    } catch (e) {
      toast(errorText(e), true)
    } finally {
      setBusy(false)
    }
  }
  const message = fresh?.password ? t.portalMessage(fresh.username ?? '', fresh.password, window.location.origin) : ''
  const copy = async () => {
    await navigator.clipboard.writeText(message).catch(() => undefined)
    toast(t.portalCopied)
  }

  return (
    <div className="card stack">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <h2><KeyRound size={18} /> {t.portalAccess}</h2>
        {a && <span className={`badge ${a.enabled ? 'solid' : 'muted'}`}>{a.enabled ? t.portalOn : t.portalOff}</span>}
      </div>
      <div className="small muted">{t.portalHint}</div>
      {a?.enabled && (
        <dl className="kv">
          <dt>{t.username}</dt><dd className="strong">{a.username}</dd>
          <dt>{t.portalLastLogin}</dt><dd>{a.last_login ? date(a.last_login) : '—'}</dd>
        </dl>
      )}
      {fresh?.password && (
        <div className="hint-box stack" style={{ gap: 8 }}>
          <div className="small strong">{t.portalPasswordOnce}</div>
          <pre className="secret">{message}</pre>
          <div><button className="btn sm" onClick={copy}><Copy size={14} /> {t.portalCopy}</button></div>
        </div>
      )}
      {canWrite && (
        <div className="row">
          <button className="btn primary" disabled={busy} onClick={() => run('post')}>
            <UserCheck size={16} /> {a?.enabled ? t.portalReset : t.portalGive}
          </button>
          {a?.enabled && (
            <button className="btn danger" disabled={busy} onClick={() => run('delete')}><UserX size={16} /> {t.portalRevoke}</button>
          )}
        </div>
      )}
    </div>
  )
}
