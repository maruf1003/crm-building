import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { errorText } from '../api/client'
import { Field } from '../components/ui'
import { LangSwitch, Logo } from '../components/Layout'
import { InstallButton } from '../components/AppInstall'
import LoginOrb, { type OrbState } from '../components/LoginOrb'

const MIN_LOADING_MS = 900 // минимум показа кольца загрузки
const SUCCESS_DELAY_MS = 1400 // сколько показывается анимация успеха перед редиректом
const ERROR_FLASH_MS = 1600 // сколько держится состояние ошибки

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function Login() {
  const { user, login } = useAuth()
  const { t } = useI18n()
  const [username, setU] = useState('')
  const [password, setP] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [focus, setFocus] = useState<'none' | 'username' | 'password'>('none')
  const [flash, setFlash] = useState<'error' | 'success' | null>(null)
  const [pulse, setPulse] = useState(0)
  const [holdRedirect, setHoldRedirect] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  if (user && !holdRedirect) return <Navigate to="/" replace />

  const orbState: OrbState =
    flash ?? (busy ? 'loading' : focus === 'password' ? 'password' : focus === 'username' ? 'login' : 'idle')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    window.clearTimeout(timer.current)
    setBusy(true)
    setError('')
    setFlash(null)
    setHoldRedirect(true)
    try {
      await Promise.all([login(username, password), sleep(MIN_LOADING_MS)])
      setFlash('success')
      timer.current = window.setTimeout(() => setHoldRedirect(false), SUCCESS_DELAY_MS)
    } catch (err) {
      setHoldRedirect(false)
      setError(errorText(err))
      setFlash('error')
      timer.current = window.setTimeout(() => setFlash(null), ERROR_FLASH_MS)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login-art">
        <LoginOrb state={orbState} typedLength={username.length} pulse={pulse} />
        <div className="row">
          <div className="brand-mark" style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--light)', display: 'grid', placeItems: 'center' }}>
            <Logo />
          </div>
        </div>
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h1>{t.login}</h1>
            <LangSwitch />
          </div>
          <Field label={t.username}>
            <input
              value={username}
              onChange={(e) => {
                setU(e.target.value)
                setPulse((n) => n + 1)
              }}
              onFocus={() => setFocus('username')}
              onBlur={() => setFocus('none')}
              autoComplete="username"
              required
              autoFocus
            />
          </Field>
          <Field label={t.password}>
            <input
              type="password"
              value={password}
              onChange={(e) => {
                setP(e.target.value)
                setPulse((n) => n + 1)
              }}
              onFocus={() => setFocus('password')}
              onBlur={() => setFocus('none')}
              autoComplete="current-password"
              required
            />
          </Field>
          {error && <div className="error-box">{error}</div>}
          <button className="btn primary" disabled={busy}>{t.signIn}</button>
          <InstallButton className="btn ghost" compact />
        </form>
      </div>
    </div>
  )
}
