import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Bell } from 'lucide-react'
import type { MyNotification } from '../api/types'
import { useI18n } from '../i18n'
import { Logo } from './Layout'

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('sv-SE')
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('ru-RU')
const time = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })

/** Колокольчик в шапке кабинета. Красная точка горит, пока клиент не откроет сообщения. */
export function MessagesBell({ unread, onClick }: { unread: number; onClick: () => void }) {
  const { t } = useI18n()
  const label = unread > 0 ? `${t.notifications}: ${t.chatUnread(unread)}` : t.notifications
  return (
    <button className="btn ghost icon bell" onClick={onClick} title={label} aria-label={label}>
      <Bell size={18} />
      {unread > 0 && <span className="bell-dot">{unread > 9 ? '9+' : unread}</span>}
    </button>
  )
}

/**
 * Сообщения клиенту в виде чата: старые сверху, новые снизу. Прочитанными становятся,
 * только когда чат открыт и страница видна на экране (onRead получает id последнего показанного).
 */
export function MessagesChat({ items, onRead, onSale, onClose }: {
  items: MyNotification[] | undefined
  onRead: (upTo: number) => void
  onSale: (sale: number) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const end = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const list = [...(items ?? [])].reverse()
  const unreadIds = list.filter((n) => !n.read).map((n) => n.id)
  const lastUnread = unreadIds.length ? Math.max(...unreadIds) : 0
  // черта «Новые сообщения» остаётся на месте и после того, как они отмечены прочитанными
  const [newFrom, setNewFrom] = useState(0)
  if (!newFrom && unreadIds.length) setNewFrom(Math.min(...unreadIds))

  useEffect(() => {
    if (!lastUnread) return
    const read = () => document.visibilityState === 'visible' && onRead(lastUnread)
    read()
    document.addEventListener('visibilitychange', read)
    return () => document.removeEventListener('visibilitychange', read)
  }, [lastUnread, onRead])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' }) // фигурные скобки нужны: новый Chrome возвращает отсюда Promise
  }, [list.length])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  useEffect(() => {
    back.current?.focus()
    const before = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = before
    }
  }, [])

  return (
    <div className="chat" role="dialog" aria-modal="true" aria-label={t.notifications}>
      <header className="chat-head">
        <button ref={back} className="btn ghost icon" onClick={onClose} aria-label={t.back}><ArrowLeft size={20} /></button>
        <div className="brand-mark"><Logo /></div>
        <div>
          <b>Sultan Saray</b>
          <div className="small">{t.notifications}</div>
        </div>
      </header>
      <div className="chat-body">
        <div className="chat-list">
          {items && !list.length && <div className="chat-empty muted">{t.notifNone}</div>}
          {list.map((n, i) => (
            <div key={n.id} className="chat-item">
              {(i === 0 || dayKey(list[i - 1].created_at) !== dayKey(n.created_at)) && <div className="chat-day">{dayLabel(n.created_at)}</div>}
              {n.id === newFrom && <div className="chat-new">{t.chatNew}</div>}
              <div className={`bubble ${n.kind}`}>
                <div className="strong">{n.title}</div>
                <div>{n.body}</div>
                <div className="bubble-foot">
                  {n.sale ? <button className="text-link" onClick={() => onSale(n.sale!)}>{t.chatOpenSale}</button> : <span />}
                  <time dateTime={n.created_at}>{time(n.created_at)}</time>
                </div>
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>
    </div>
  )
}
