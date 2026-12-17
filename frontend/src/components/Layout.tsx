import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  LayoutDashboard, Building2, DoorOpen, Users, FileSignature, CalendarClock, Wallet, FileSpreadsheet,
  Menu, LogOut, Shield, PanelLeftClose,
} from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import type { Lang } from '../i18n/dict'
import { DEMO } from '../api/client'
import { InstallButton } from './AppInstall'
import { ChangePasswordButton } from './ChangePassword'
import { Spinner } from './ui'

export function LangSwitch() {
  const { lang, setLang } = useI18n()
  return (
    <div className="seg" role="group" aria-label="language">
      {(['ru', 'uz'] as Lang[]).map((l) => (
        <button key={l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  )
}

export function Logo() {
  return (
    <svg width="22" height="22" viewBox="0 0 64 64" aria-hidden>
      <path d="M12 52V26l20-14 20 14v26H40V36H24v16z" fill="#1B2A41" />
      <circle cx="32" cy="27" r="5" fill="#E4572E" />
    </svg>
  )
}

export default function Layout() {
  const { user, logout, canWrite } = useAuth()
  const { t, lang } = useI18n()
  const [open, setOpen] = useState(false) // телефон: меню выезжает поверх страницы
  // компьютер: меню можно спрятать, выбор запоминается
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar-collapsed') === '1')
  useEffect(() => {
    localStorage.setItem('sidebar-collapsed', collapsed ? '1' : '0')
  }, [collapsed])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const isMobile = () => window.matchMedia('(max-width: 860px)').matches
  const closeSidebar = () => (isMobile() ? setOpen(false) : setCollapsed(true))
  const openSidebar = () => (isMobile() ? setOpen(true) : setCollapsed(false))
  const loc = useLocation()
  const [lastPath, setLastPath] = useState(loc.pathname)
  if (lastPath !== loc.pathname) {
    setLastPath(loc.pathname)
    setOpen(false)
  }

  const links = [
    { to: '/', label: t.navDashboard, icon: LayoutDashboard, end: true },
    { to: '/projects', label: t.navProjects, icon: Building2 },
    { to: '/apartments', label: t.navApartments, icon: DoorOpen },
    { to: '/clients', label: t.navClients, icon: Users },
    { to: '/sales', label: t.navSales, icon: FileSignature },
    { to: '/schedule', label: t.navSchedule, icon: CalendarClock },
    { to: '/payments', label: t.navPayments, icon: Wallet },
    { to: '/reports', label: t.navReports, icon: FileSpreadsheet },
  ]

  return (
    <div className={`shell${open ? ' open' : ''}${collapsed ? ' collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Logo />
          </div>
          <div>
            Sultan Saray
            <small>CRM</small>
          </div>
          <button className="btn ghost icon sidebar-close" onClick={closeSidebar} title={t.close} aria-label={t.close}>
            <PanelLeftClose size={18} />
          </button>
        </div>
        <nav className="nav">
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end}>
              <Icon size={18} />
              {label}
            </NavLink>
          ))}
          {!DEMO && user?.role === 'admin' && <div className="sep" />}
          {!DEMO && user?.role === 'admin' && (
            <a href="/admin/" target="_blank" rel="noreferrer">
              <Shield size={18} />
              {t.navAdmin}
            </a>
          )}
        </nav>
        <div className="sidebar-foot">
          <div className="user-chip">
            <div className="avatar">{(user?.full_name || user?.username || '?').slice(0, 1).toUpperCase()}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{user?.full_name}</div>
              <div className="small" style={{ opacity: 0.6 }}>
                {user?.role === 'admin' ? t.roleAdmin : t.roleSeller}
              </div>
            </div>
            <ChangePasswordButton style={{ color: 'inherit' }} />
            <button className="btn ghost icon" style={{ color: 'inherit' }} onClick={logout} title={t.logout}>
              <LogOut size={18} />
            </button>
          </div>
          <LangSwitch />
          <InstallButton className="btn sm install-side" compact />
        </div>
      </aside>
      <div className="backdrop" onClick={() => setOpen(false)} />
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon burger" onClick={openSidebar} aria-label="menu" title="Menu">
            <Menu size={20} />
          </button>
          <div className="grow" />
          {DEMO && <span className="badge">{lang === 'uz' ? 'Demo: o‘zgarishlar saqlanmaydi' : 'Демо: изменения не сохраняются'}</span>}
          {!canWrite && <span className="badge coral">{t.readOnly}</span>}
        </header>
        <main className="content">
          <Suspense fallback={<Spinner />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}
