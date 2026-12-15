import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { dictionaries, type Dict, type Lang } from './dict'

interface I18n {
  lang: Lang
  t: Dict
  setLang: (l: Lang) => void
  /** Перевод кода из API по префиксу: tr('as', 'free') → t.as_free */
  tr: (prefix: string, code: string) => string
}

const Ctx = createContext<I18n | null>(null)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem('lang') as Lang) || 'ru')
  const value = useMemo<I18n>(() => {
    const t = dictionaries[lang]
    return {
      lang,
      t,
      setLang: (l) => {
        localStorage.setItem('lang', l)
        document.documentElement.lang = l
        setLangState(l)
      },
      tr: (prefix, code) => {
        const v = (t as Record<string, unknown>)[`${prefix}_${code}`]
        return typeof v === 'string' ? v : code
      },
    }
  }, [lang])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useI18n() {
  const v = useContext(Ctx)
  if (!v) throw new Error('I18nProvider missing')
  return v
}
