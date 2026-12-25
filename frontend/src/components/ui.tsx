import { createContext, useCallback, useContext, useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { BellRing, Eye, EyeOff, X, Search } from 'lucide-react'
import { useI18n } from '../i18n'
import DotOrb from './DotOrb'
import type { AptStatus, InstStatus, Reminder, SaleStatus } from '../api/types'

export function Spinner() {
  const { t } = useI18n()
  return <DotOrb size={48} label={t.loading} />
}

/** Полноэкранная загрузка — та же, что в index.html до запуска JS (стили .boot там же) */
export function BootScreen() {
  const { t } = useI18n()
  return (
    <div className="boot">
      <DotOrb size={72} label={t.loading} />
      Sultan Saray
    </div>
  )
}

export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useI18n()
  return <div className="empty">{children ?? t.empty}</div>
}

/** Поле пароля с «глазком»: показать / скрыть набранное */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const { t } = useI18n()
  const [shown, setShown] = useState(false)
  const label = shown ? t.hidePassword : t.showPassword
  return (
    <span className="pw-input">
      <input {...props} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        className="pw-eye"
        onMouseDown={(e) => e.preventDefault()} // фокус остаётся в поле
        onClick={() => setShown((v) => !v)}
        title={label}
        aria-label={label}
        aria-pressed={shown}
      >
        {shown ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </span>
  )
}

export function Field({ label, hint, error, children, full }: { label: string; hint?: string; error?: string; children: ReactNode; full?: boolean }) {
  return (
    <label className={`field${full ? ' full' : ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small className="hint">{hint}</small>}
      {error && <small className="err">{error}</small>}
    </label>
  )
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const { t } = useI18n()
  const [local, setLocal] = useState(value)
  useEffect(() => setLocal(value), [value])
  useEffect(() => {
    const id = setTimeout(() => local !== value && onChange(local), 350)
    return () => clearTimeout(id)
  }, [local, value, onChange])
  return (
    <div className="searchbox">
      <Search size={16} />
      <input value={local} onChange={(e) => setLocal(e.target.value)} placeholder={placeholder ?? t.search} />
    </div>
  )
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="close">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Pager({ page, count, pageSize = 25, onPage }: { page: number; count: number; pageSize?: number; onPage: (p: number) => void }) {
  const { t } = useI18n()
  const pages = Math.max(1, Math.ceil(count / pageSize))
  return (
    <div className="pager">
      <span className="muted small">
        {t.total}: <b>{count}</b>
      </span>
      {pages > 1 && (
        <div className="row">
          <button className="btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>‹</button>
          <span className="small">
            {t.page} {page} {t.of} {pages}
          </span>
          <button className="btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>›</button>
        </div>
      )}
    </div>
  )
}

export function AptBadge({ status }: { status: AptStatus }) {
  const { tr } = useI18n()
  const cls = status === 'sold' ? 'solid' : status === 'reserved' ? 'coral' : 'outline'
  return <span className={`badge ${cls}`}>{tr('as', status)}</span>
}

export function InstBadge({ status }: { status: InstStatus }) {
  const { tr } = useI18n()
  const cls = status === 'overdue' ? 'coral' : status === 'paid' ? 'solid' : status === 'partial' ? 'navy' : 'outline'
  return <span className={`badge ${cls}`}>{tr('is', status)}</span>
}

/** Отметка продавцу: клиенту уже напомнили об этом платеже. Тёмная — ушло на телефон или в Telegram, светлая — видно только в кабинете. */
export function ReminderMark({ inst }: { inst: { status: InstStatus; reminder?: Reminder | null } }) {
  const { t } = useI18n()
  const r = inst.reminder
  if (!r || inst.status === 'paid') return null
  const sent = r.push || r.telegram
  const when = new Date(r.sent_at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  const via = [r.telegram && 'Telegram', r.push && t.remPhone].filter(Boolean).join(', ')
  const text = `${sent ? `${t.remSent}: ${via}` : t.remCabinetOnly} · ${when}${r.read ? ` · ${t.remRead}` : ''}`
  return (
    <span className={`reminder-mark${sent ? ' sent' : ''}`} title={text} role="img" aria-label={text}>
      <BellRing size={13} /> {when.slice(0, 5)}
    </span>
  )
}

export function SaleBadge({ status, overdue }: { status: SaleStatus; overdue?: number }) {
  const { t, tr } = useI18n()
  if (status === 'active' && overdue && overdue > 0) return <span className="badge coral">{t.overdue}</span>
  const cls = status === 'completed' ? 'solid' : status === 'cancelled' ? 'muted' : 'navy'
  return <span className={`badge ${cls}`}>{tr('ss', status)}</span>
}

export function Progress({ value, alert }: { value: number; alert?: boolean }) {
  return (
    <div className={`progress${alert ? ' alert' : ''}`}>
      <div style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  )
}

// ---------- toast ----------
const ToastCtx = createContext<(msg: string, err?: boolean) => void>(() => undefined)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null)
  const show = useCallback((msg: string, err?: boolean) => setToast({ msg, err }), [])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), toast.err ? 6000 : 2800)
    return () => clearTimeout(id)
  }, [toast])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && <div className={`toast${toast.err ? ' err' : ''}`}>{toast.msg}</div>}
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)
