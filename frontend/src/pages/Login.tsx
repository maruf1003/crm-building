import { useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { errorText } from '../api/client'
import { Field } from '../components/ui'
import { LangSwitch, Logo } from '../components/Layout'
import { InstallButton } from '../components/AppInstall'

export default function Login() {
  const { user, login } = useAuth()
  const { t } = useI18n()
  const [username, setU] = useState('')
  const [password, setP] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  if (user) return <Navigate to="/" replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await login(username, password)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login">
      <div className="login-art">
        <div className="row">
          <div className="brand-mark" style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--light)', display: 'grid', placeItems: 'center' }}>
            <Logo />
          </div>
          <b style={{ fontSize: '1.1rem' }}>Sultan Saray</b>
        </div>
        <h1>
          CRM <span className="accent">·</span> {t.navSales.toLowerCase()}, {t.navSchedule.toLowerCase()}, 3D
        </h1>
        <div className="glow" />
      </div>
      <div className="login-form">
        <form onSubmit={submit}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h1>{t.login}</h1>
            <LangSwitch />
          </div>
          <Field label={t.username}>
            <input value={username} onChange={(e) => setU(e.target.value)} autoComplete="username" required autoFocus />
          </Field>
          <Field label={t.password}>
            <input type="password" value={password} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />
          </Field>
          {error && <div className="error-box">{error}</div>}
          <button className="btn primary" disabled={busy}>{t.signIn}</button>
          <InstallButton className="btn ghost" compact />
        </form>
      </div>
    </div>
  )
}
