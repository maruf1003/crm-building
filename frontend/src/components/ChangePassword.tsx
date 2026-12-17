import { useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useMutation } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import { KeyRound } from 'lucide-react'
import { api, errorText } from '../api/client'
import { useAuth } from '../auth/AuthContext'
import { useI18n } from '../i18n'
import { Field, Modal, PasswordInput, useToast } from './ui'

type Errors = Partial<Record<'old_password' | 'new_password' | 'repeat', string>>

function fieldErrors(err: unknown): Errors | null {
  const data = (err as AxiosError<Record<string, unknown>>)?.response?.data
  if (!data || typeof data !== 'object' || !('old_password' in data || 'new_password' in data)) return null
  const text = (v: unknown) => (Array.isArray(v) ? v.join(' ') : v ? String(v) : undefined)
  return { old_password: text(data.old_password), new_password: text(data.new_password) }
}

function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n()
  const { user } = useAuth()
  const toast = useToast()
  const [v, setV] = useState({ old_password: '', new_password: '', repeat: '' })
  const [errors, setErrors] = useState<Errors>({})
  const save = useMutation({
    mutationFn: () => api.post('/auth/password/', { old_password: v.old_password, new_password: v.new_password }),
    onSuccess: () => {
      toast(t.passwordChanged)
      onClose()
    },
    onError: (e) => {
      const fe = fieldErrors(e)
      if (fe) setErrors(fe)
      else toast(errorText(e), true)
    },
  })
  const submit = () => {
    if (v.new_password !== v.repeat) return setErrors({ repeat: t.passwordMismatch })
    setErrors({})
    save.mutate()
  }
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value })
  return (
    <Modal
      title={t.changePassword}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t.cancel}</button>
          <button className="btn primary" disabled={save.isPending || !v.old_password || !v.new_password || !v.repeat}
            onClick={submit}>{t.save}</button>
        </>
      }
    >
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {/* скрытый логин — чтобы менеджер паролей сохранил новый пароль к нужной учётке */}
        <input type="text" autoComplete="username" value={user?.username ?? ''} hidden readOnly />
        <Field label={t.currentPassword} error={errors.old_password}>
          <PasswordInput autoComplete="current-password" value={v.old_password} onChange={set('old_password')} autoFocus />
        </Field>
        <Field label={t.newPassword} hint={t.passwordRules} error={errors.new_password}>
          <PasswordInput autoComplete="new-password" value={v.new_password} onChange={set('new_password')} />
        </Field>
        <Field label={t.repeatPassword} error={errors.repeat}>
          <PasswordInput autoComplete="new-password" value={v.repeat} onChange={set('repeat')} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

export function ChangePasswordButton({ style }: { style?: CSSProperties }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="btn ghost icon" style={style} onClick={() => setOpen(true)} title={t.changePassword} aria-label={t.changePassword}>
        <KeyRound size={18} />
      </button>
      {/* в body: сайдбар на телефоне сдвинут transform-ом и обрезал бы окно */}
      {open && createPortal(<ChangePasswordModal onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}
