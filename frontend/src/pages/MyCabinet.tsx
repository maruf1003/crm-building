import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Bell, CalendarClock, CheckCircle2, LogOut } from 'lucide-react'
import { api, errorText } from '../api/client'
import type { MyCabinet as Cabinet, MyNotification, MySale } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { date, money } from '../lib/format'
import { InstBadge, Progress, Spinner } from '../components/ui'
import { InstallButton, PushToggle } from '../components/AppInstall'
import { MessagesBell, MessagesChat } from '../components/MessagesChat'
import { setIconBadge } from '../lib/pwa'
import { TelegramConnect } from '../components/TelegramConnect'
import { ChangePasswordButton } from '../components/ChangePassword'
import { LangSwitch, Logo } from '../components/Layout'

const pct = (v: number) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`

function SaleCard({ s, focus }: { s: MySale; focus: boolean }) {
  const { t, tr } = useI18n()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [focus])
  const done = s.status === 'completed' || s.remaining <= 0
  const [all, setAll] = useState(false)
  // по умолчанию: закрытые и просроченные месяцы + ближайшие 6, остальное по кнопке
  const firstOpen = s.installments.findIndex((i) => i.status !== 'paid' && i.status !== 'overdue')
  const cut = firstOpen < 0 ? s.installments.length : firstOpen + 6
  const rows = all ? s.installments : s.installments.slice(0, cut)
  return (
    <div className="card stack" ref={ref} style={{ scrollMarginTop: 80 }}>
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <h2>№{s.contract_number} · {date(s.contract_date)}</h2>
          <div className="muted small">{s.apartments[0]?.project}</div>
        </div>
        {done ? <span className="badge solid"><CheckCircle2 size={13} /> {tr('ss', 'completed')}</span>
          : s.overdue_amount > 0 ? <span className="badge coral">{t.overdue}</span> : null}
      </div>

      <div className="my-apts">
        {s.apartments.map((a) => (
          <div key={`${a.block}-${a.number}`} className="my-apt">
            <div className="strong">{t.myAptLine(a.block, a.number)}</div>
            <div className="small muted">
              {t.roomsN(a.rooms)} · {a.area} m² · {t.floor.toLowerCase()} {a.floor} · {t.entrance.toLowerCase()} {a.entrance}
            </div>
            {a.completion_date && <div className="small muted">{t.myCompletion}: {date(a.completion_date)}</div>}
          </div>
        ))}
      </div>

      <dl className="kv">
        <dt>{t.myTotal}</dt><dd className="strong">{money(s.total)}{s.discount > 0 && <span className="muted small"> ({t.myDiscount} {money(s.discount)})</span>}</dd>
        {s.price_per_m2 ? (<><dt>{t.myArea}</dt><dd>{s.total_area} m² × {money(s.price_per_m2)}</dd></>) : null}
        <dt>{t.myDown}</dt><dd>{money(s.down_payment)} <span className="small muted">· {t.myPaid.toLowerCase()} {money(s.down_paid)}</span></dd>
        {s.months > 0 && (<><dt>{t.myMonthly}</dt><dd>{money(s.monthly_amount)} × {s.months}</dd></>)}
        {s.payment_day ? (<><dt>{t.paymentDay}</dt><dd>{t.everyMonthOn(s.payment_day)}</dd></>) : null}
        {s.next_due && (<><dt>{t.myNext}</dt><dd><b>{money(s.next_due.amount)}</b> · {date(s.next_due.date)}</dd></>)}
      </dl>

      <div className="my-split">
        <div><div className="label">{t.myPaid}</div><div className="big">{money(s.paid)}</div><div className="small muted">{pct(s.paid_percent)}</div></div>
        <div className="right"><div className="label">{t.myLeft}</div><div className="big accent">{money(s.remaining)}</div><div className="small muted">{pct(s.remaining_percent)}</div></div>
      </div>
      <Progress value={s.paid_percent} />

      {s.installments.length > 0 && (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>{t.schedule}</h3>
            <span className="small muted">{t.myMonthsClosed(s.months_closed, s.installments.length)}</span>
          </div>
          <div className="table-wrap">
            <table className="compact keep-table">
              <thead><tr><th>№</th><th>{t.myDate}</th><th className="num">{t.amount}</th><th className="num hide-sm">{t.myPaid}</th><th>{t.status}</th></tr></thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.number} className={i.status === 'overdue' ? 'overdue' : i.status === 'paid' ? 'closed' : ''}>
                    <td>{i.number}</td>
                    <td className="nowrap">{date(i.due_date)}</td>
                    <td className="num">{money(i.amount)}</td>
                    <td className="num hide-sm">{i.paid_amount > 0 ? money(i.paid_amount) : '—'}</td>
                    <td>
                      {i.status === 'paid'
                        ? <span className="badge solid"><CheckCircle2 size={12} /> {t.myClosed}{i.paid_date ? ` ${date(i.paid_date)}` : ''}</span>
                        : <InstBadge status={i.status} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length < s.installments.length && (
            <button className="btn ghost sm" onClick={() => setAll(true)}>{t.myShowAll(s.installments.length)}</button>
          )}
        </>
      )}

      {s.payments.length > 0 && (
        <details>
          <summary className="strong" style={{ cursor: 'pointer' }}>{t.myPayments} ({s.payments.length})</summary>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table className="keep-table">
              <thead><tr><th>{t.myDate}</th><th className="num">{t.amount}</th><th>{t.status}</th></tr></thead>
              <tbody>
                {s.payments.map((p, n) => (
                  <tr key={n}>
                    <td className="nowrap">{date(p.paid_at)}</td>
                    <td className="num">{money(p.amount)}</td>
                    <td className="small">{tr('pk', p.kind)} · {tr('pm', p.method)}{p.receipt_number ? ` · №${p.receipt_number}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  )
}

function useNotifications() {
  const { lang } = useI18n()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['my-notifications', lang],
    queryFn: () => api.get<MyNotification[]>('/my/notifications/', { params: { lang } }).then((r) => r.data),
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
  })
  const unread = (q.data ?? []).filter((n) => !n.read).length
  const loaded = !!q.data

  useEffect(() => {
    // push пришёл при открытом приложении — сообщение сразу появляется в чате
    const sw = navigator.serviceWorker
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'push') qc.invalidateQueries({ queryKey: ['my-notifications'] })
    }
    sw?.addEventListener('message', onMessage)
    return () => sw?.removeEventListener('message', onMessage)
  }, [qc])

  useEffect(() => {
    if (loaded) setIconBadge(unread)
  }, [loaded, unread])

  const markRead = useCallback(async (upTo: number) => {
    await api.post('/my/notifications/', { up_to: upTo }).catch(() => undefined)
    qc.invalidateQueries({ queryKey: ['my-notifications'] })
  }, [qc])

  return { items: q.data, unread, markRead }
}

function Notifications({ items, unread, onOpen }: { items: MyNotification[]; unread: number; onOpen: () => void }) {
  const { t } = useI18n()
  const last = items[0]
  return (
    <div className="card stack" id="notifications">
      <div className="card-head" style={{ marginBottom: 0 }}>
        <h2><Bell size={18} /> {t.notifications}{unread > 0 && <span className="badge coral" style={{ marginLeft: 8 }}>{unread}</span>}</h2>
      </div>
      {!last ? <div className="muted small">{t.notifNone}</div> : (
        <button className={`notif ${last.kind}${last.read ? '' : ' unread'}`} onClick={onOpen}>
          <span className="strong">{last.title}</span>
          <span className="small notif-text">{last.body}</span>
          <span className="small text-link">{t.chatOpen}</span>
        </button>
      )}
      <PushToggle />
      <TelegramConnect />
    </div>
  )
}

export default function MyCabinet() {
  const { t } = useI18n()
  const { user, logout } = useAuth()
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const location = useLocation()
  const focusSale = Number(params.get('sale')) || null
  const notes = useNotifications()
  // чат открыт, пока в адресе ?chat=1: кнопка «Назад» на телефоне закрывает его, а push открывает сразу
  const chat = params.get('chat') === '1'
  const openChat = () => setParams({ chat: '1' }, { state: { chat: true } })
  const opened = !!(location.state as { chat?: boolean } | null)?.chat
  const closeChat = useCallback(() => {
    if (opened) nav(-1)
    else setParams({}, { replace: true })
  }, [opened, nav, setParams])
  const q = useQuery({ queryKey: ['my'], queryFn: () => api.get<Cabinet>('/my/').then((r) => r.data), refetchOnWindowFocus: true })
  const d = q.data
  const tot = d?.totals
  return (
    <div className="portal">
      <header className="portal-top">
        <div className="row">
          <div className="brand-mark"><Logo /></div>
          <b>Sultan Saray</b>
        </div>
        <div className="row">
          <MessagesBell unread={notes.unread} onClick={openChat} />
          <LangSwitch />
          <ChangePasswordButton />
          <button className="btn ghost icon" onClick={logout} title={t.logout} aria-label={t.logout}><LogOut size={18} /></button>
        </div>
      </header>
      <main className="portal-main stack">
        {q.isError ? <div className="error-box">{errorText(q.error)}</div> : !d || !tot ? <Spinner /> : (
          <>
            <div>
              <h1 style={{ margin: '4px 0 2px' }}>{t.myGreeting(d.client.full_name || user?.full_name || '')}</h1>
              <div className="muted">{t.myCabinet}</div>
            </div>

            {tot.overdue_amount > 0 && (
              <div className="alert-box">
                <AlertTriangle size={20} />
                <div>{t.myOverdueAlert(money(tot.overdue_amount), d.sales.reduce((n, s) => n + s.overdue_months, 0))}</div>
              </div>
            )}

            <div className="grid my-kpis">
              <div className="card kpi dark">
                <div className="label">{t.myPaid}</div>
                <div className="value">{money(tot.paid)}</div>
                <div className="sub">{pct(tot.paid_percent)} · {t.myTotal.toLowerCase()} {money(tot.total)}</div>
                <div style={{ marginTop: 12 }}><Progress value={tot.paid_percent} /></div>
              </div>
              <div className="card kpi">
                <div className="label">{t.myLeft}</div>
                <div className="value accent">{money(tot.remaining)}</div>
                <div className="sub">{pct(tot.remaining_percent)}</div>
              </div>
              <div className={`card kpi${tot.overdue_amount > 0 ? ' alert' : ''}`}>
                <div className="label"><CalendarClock size={14} /> {t.myNext}</div>
                {tot.next_due ? (
                  <>
                    <div className="value">{money(tot.next_due.amount)}</div>
                    <div className="sub">{date(tot.next_due.date)}{tot.monthly_amount > 0 ? ` · ${t.myMonthly.toLowerCase()} ${money(tot.monthly_amount)}` : ''}</div>
                  </>
                ) : <div className="sub" style={{ marginTop: 8 }}>{t.myNextNone}</div>}
              </div>
            </div>

            <Notifications items={notes.items ?? []} unread={notes.unread} onOpen={openChat} />

            <h2 style={{ margin: '6px 0 -4px' }}>{t.myPurchases}</h2>
            {!d.sales.length ? <div className="card muted">{t.myNoSales}</div>
              : d.sales.map((s) => <SaleCard key={s.id} s={s} focus={focusSale === s.id} />)}

            <InstallButton className="btn dark" card />
          </>
        )}
      </main>
      {chat && <MessagesChat items={notes.items} onRead={notes.markRead} onClose={closeChat} onSale={(sale) => setParams({ sale: String(sale) }, { replace: true })} />}
    </div>
  )
}
