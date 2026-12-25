import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Send } from 'lucide-react'
import { api } from '../api/client'
import type { MyTelegram } from '../api/types'
import { useI18n } from '../i18n'

/** Напоминания в Telegram: ссылка на бота с одноразовым кодом. Пока бот не настроен на сервере, блока нет. */
export function TelegramConnect() {
  const { t, lang } = useI18n()
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: ['my-telegram', lang],
    queryFn: () => api.get<MyTelegram>('/my/telegram/', { params: { lang } }).then((r) => r.data),
    refetchOnWindowFocus: 'always', // клиент вернулся из Telegram — сразу видно, что подключено
    refetchInterval: 30 * 60 * 1000, // код в ссылке живёт час
  })
  const wrongLang = !!data?.connected && data.lang !== lang
  useEffect(() => {
    // бот пишет на том языке, который выбран в кабинете
    if (wrongLang) api.patch('/my/telegram/', { lang }).catch(() => undefined)
  }, [wrongLang, lang])

  if (!data?.enabled || !data.url) return null
  const disconnect = async () => {
    await api.delete('/my/telegram/').catch(() => undefined)
    qc.invalidateQueries({ queryKey: ['my-telegram'] })
  }
  if (data.connected)
    return (
      <div className="row">
        <span className="badge solid"><Send size={13} /> {t.tgConnected}</span>
        <button className="btn ghost sm" onClick={disconnect}>{t.notifOff}</button>
      </div>
    )
  return (
    <div className="stack" style={{ gap: 8 }}>
      <a className="btn primary" href={data.url} target="_blank" rel="noopener noreferrer"><Send size={16} /> {t.tgConnect}</a>
      <div className="small muted">{t.tgHint}</div>
    </div>
  )
}
