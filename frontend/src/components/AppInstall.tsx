import { useState } from 'react'
import { Bell, Download, Share } from 'lucide-react'
import { useI18n } from '../i18n'
import { isIos, usePush, useInstall } from '../lib/pwa'

/**
 * Кнопка «Установить приложение» — видна всегда, пока страница открыта в браузере (не как приложение).
 * Chrome/Edge/Android — системный диалог; где диалога нет (iPhone, уже установлено, Firefox) — подсказка.
 */
export function InstallButton({ className = 'btn', compact, card }: { className?: string; compact?: boolean; card?: boolean }) {
  const { t } = useI18n()
  const inst = useInstall()
  const [showHint, setShowHint] = useState(false)
  if (inst.installed) return null
  return (
    <div className={card ? 'card stack' : 'stack'} style={{ gap: 8 }}>
      <button
        type="button"
        className={className}
        title={t.installHint}
        onClick={() => (inst.canPrompt ? inst.prompt() : setShowHint((v) => !v))}
      >
        <Download size={16} /> {t.installApp}
      </button>
      {!compact && <div className="small muted">{t.installHint}</div>}
      {showHint && (
        <div className="hint-box small">
          {isIos() ? <><Share size={14} /> {t.installIos}</> : t.installManual}
        </div>
      )}
    </div>
  )
}

/** Включение push-напоминаний на этом устройстве. */
export function PushToggle() {
  const { t, lang } = useI18n()
  const push = usePush(lang)
  if (push.state === 'loading') return null
  if (push.state === 'on')
    return (
      <div className="row">
        <span className="badge solid"><Bell size={13} /> {t.notifEnabled}</span>
      </div>
    )
  const note =
    push.state === 'denied' ? t.notifDenied
    : push.state === 'unsupported' ? t.notifUnsupported
    : push.state === 'server-off' ? t.notifServerOff
    : t.notifOnHint
  return (
    <div className="stack" style={{ gap: 8 }}>
      {push.state === 'off' && (
        <button className="btn primary" onClick={push.enable}><Bell size={16} /> {t.notifOn}</button>
      )}
      <div className="small muted">{note}</div>
    </div>
  )
}
