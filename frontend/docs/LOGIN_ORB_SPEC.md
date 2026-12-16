# Анимация из точек на странице входа CRM (Sultan Saray)

> **Инструкция для Claude.** Нужно встроить анимацию в проект `D:\claude_projects\crm-building` **точно один в один** по этому документу.
> Код ниже — эталон. Копируй его без «улучшений»: не меняй константы, цвета, формы зданий, физику и тайминги.
> Можно править только то, что нужно для сборки (типы, импорты), а сами правки потом перечисли в отчёте.

---

## 1. Что получится

В левой тёмной панели страницы входа (`.login-art`) из ~500 светлых точек собирается силуэт здания. Точки по очереди перестраиваются в 5 объектов:

| # | Объект | Что видно |
|---|--------|-----------|
| 0 | Многоэтажка | высокая башня со шпилем, сетка окон |
| 1 | Жилой комплекс | три корпуса разной высоты |
| 2 | Частный дом | треугольная крыша, дверь, 2 окна, круглое окно на чердаке, труба |
| 3 | Стройка с краном | башенный кран со стрелой и крюком, рядом недостроенный корпус |
| 4 | Дворец с куполом | купол со шпилем, два минарета, аркада из 7 арок (это «Sultan Saray») |

Окна — это **дырки** в облаке точек: в форме рисуется заливка, окна из неё вырезаются, и потом форма сэмплируется сеткой.

### Как анимация реагирует на форму

| Состояние | Когда | Что делают точки |
|-----------|-------|------------------|
| `idle` | ни одно поле не в фокусе | каждые **4 с** собирают следующий объект, мерцают |
| `login` | фокус в поле логина | каждый символ даёт «встряску»; когда длина логина `% 3 === 1` → **перестройка в следующий объект** |
| `password` | фокус в поле пароля | точки гаснут (прозрачность ×0.3, размер 1.2), каждый символ даёт лёгкую встряску (0.6) |
| `loading` | идёт запрос на вход | все точки собираются в **вращающееся кольцо** с бегущим ярким «хвостом» |
| `error` | вход не удался | все точки коралловые, здание трясётся по горизонтали (0.6 с) и проседает вниз, через **1.6 с** анимация возвращается в обычное состояние |
| `success` | вход удался | точки собирают **дворец (#4)** и загораются **снизу вверх** коралловой волной, через **1.4 с** открывается CRM |

**Курсор.** Точки в радиусе 60 px разлетаются от курсора и возвращаются на место пружиной. Быстрые точки (скорость > 2.5) окрашиваются в коралловый.
**Акценты.** Примерно каждая 23-я точка формы всегда коралловая (кроме `loading`, `error` и `success`).
**Лишние точки.** Если точек больше, чем мест в форме, лишние ложатся поверх тех же мест со сдвигом ±1.5 px и прозрачностью ×0.25.

---

## 2. Контекст проекта (не менять)

- Frontend: `frontend/` — React 19 + Vite + TypeScript, без UI-библиотек анимации. **Новых зависимостей не добавлять.**
- Палитра из `frontend/src/index.css`: `--navy #1B2A41`, `--light #F4F6F8`, `--coral #E4572E`. Анимация использует только light `244,246,248` и coral `228,87,46` на фоне navy.
- Страница входа: `frontend/src/pages/Login.tsx`. Стили `.login`, `.login-art`, `.login-form` лежат в `index.css` (~строка 273).
- Сейчас в `.login-art` есть статичное свечение `<div className="glow" />`. **Его нужно убрать**, вместо него будет canvas.

---

## 3. Файлы

Нужно сделать три изменения:

1. **Создать** `frontend/src/components/LoginOrb.tsx` (полный код ниже).
2. **Заменить** `frontend/src/pages/Login.tsx` целиком (полный код ниже).
3. **Дописать и изменить** стили в `frontend/src/index.css`.

### 3.1 `frontend/src/components/LoginOrb.tsx`

```tsx
import { useEffect, useRef } from 'react'

export type OrbState = 'idle' | 'login' | 'password' | 'loading' | 'error' | 'success'

interface Props {
  /** Текущее состояние формы входа */
  state: OrbState
  /** Длина введённого логина: каждый раз, когда length % 3 === 1, здание перестраивается */
  typedLength: number
  /** Счётчик нажатий (увеличивается на каждый ввод в любом поле): даёт «встряску» */
  pulse: number
}

type Pt = [number, number]
type C2D = CanvasRenderingContext2D
interface Particle { x: number; y: number; vx: number; vy: number; s: number }

// ---- Константы (не менять) ----
const SW = 240 // ширина «чертежа» формы
const SH = 200 // высота «чертежа» формы
const STEP = 6 // шаг сетки сэмплирования (меньше = больше точек)
const LIGHT = '244,246,248'
const CORAL = '228,87,46'
const IDLE_SWITCH_SEC = 4
const PALACE = 4 // индекс дворца, собирается при успешном входе
const FRAME = 1 / 60 // фиксированный шаг физики (одинаковая скорость на 60/120/144 Гц)

function cut(c: C2D, fn: () => void) {
  c.globalCompositeOperation = 'destination-out'
  fn()
  c.globalCompositeOperation = 'source-over'
}

function grid(c: C2D, x0: number, y0: number, x1: number, y1: number, w: number, h: number, gx: number, gy: number) {
  for (let y = y0; y + h <= y1; y += h + gy) for (let x = x0; x + w <= x1; x += w + gx) c.fillRect(x, y, w, h)
}

// ---- Формы зданий в координатах 240×200 (земля на y=186..190) ----
const SHAPES: { name: string; draw: (c: C2D) => void }[] = [
  {
    name: 'Многоэтажка',
    draw: (c) => {
      c.fillRect(92, 34, 56, 156)
      c.fillRect(117, 10, 6, 26)
      c.fillRect(30, 186, 180, 4)
      cut(c, () => grid(c, 99, 44, 142, 180, 9, 8, 6, 7))
    },
  },
  {
    name: 'Жилой комплекс',
    draw: (c) => {
      c.fillRect(26, 104, 52, 86)
      c.fillRect(90, 48, 62, 142)
      c.fillRect(164, 82, 52, 108)
      c.fillRect(16, 186, 210, 4)
      cut(c, () => {
        grid(c, 32, 112, 74, 180, 8, 7, 6, 7)
        grid(c, 97, 56, 148, 180, 8, 7, 6, 7)
        grid(c, 170, 90, 212, 180, 8, 7, 6, 7)
      })
    },
  },
  {
    name: 'Частный дом',
    draw: (c) => {
      c.beginPath()
      c.moveTo(44, 110)
      c.lineTo(120, 46)
      c.lineTo(196, 110)
      c.fill()
      c.fillRect(60, 108, 120, 82)
      c.fillRect(150, 54, 14, 34)
      c.fillRect(30, 186, 180, 4)
      cut(c, () => {
        c.fillRect(108, 140, 24, 48)
        c.fillRect(72, 124, 24, 22)
        c.fillRect(144, 124, 24, 22)
        c.beginPath()
        c.arc(120, 88, 9, 0, Math.PI * 2)
        c.fill()
      })
    },
  },
  {
    name: 'Стройка с краном',
    draw: (c) => {
      c.fillRect(64, 26, 12, 164)
      c.fillRect(30, 24, 190, 8)
      c.fillRect(36, 32, 22, 14)
      c.lineWidth = 3
      c.beginPath()
      c.moveTo(70, 10)
      c.lineTo(30, 26)
      c.moveTo(70, 10)
      c.lineTo(210, 26)
      c.stroke()
      c.fillRect(68, 8, 4, 18)
      c.fillRect(178, 32, 2, 58)
      c.fillRect(170, 90, 18, 10)
      c.fillRect(112, 128, 92, 62)
      c.fillRect(20, 186, 210, 4)
      cut(c, () => {
        for (let y = 30; y < 186; y += 12) c.fillRect(67, y, 6, 6)
        grid(c, 119, 136, 200, 184, 9, 8, 7, 8)
      })
    },
  },
  {
    name: 'Дворец с куполом',
    draw: (c) => {
      c.fillRect(28, 118, 184, 72)
      c.beginPath()
      c.arc(120, 104, 40, Math.PI, 0)
      c.fill()
      c.fillRect(80, 100, 80, 20)
      c.fillRect(118, 40, 4, 26)
      c.beginPath()
      c.arc(120, 40, 5, 0, Math.PI * 2)
      c.fill()
      c.fillRect(30, 70, 16, 50)
      c.fillRect(194, 70, 16, 50)
      c.beginPath()
      c.moveTo(28, 72)
      c.lineTo(38, 50)
      c.lineTo(48, 72)
      c.fill()
      c.beginPath()
      c.moveTo(192, 72)
      c.lineTo(202, 50)
      c.lineTo(212, 72)
      c.fill()
      c.fillRect(18, 186, 204, 4)
      cut(c, () => {
        for (let i = 0; i < 7; i++) {
          const x = 44 + i * 24
          c.fillRect(x, 146, 14, 40)
          c.beginPath()
          c.arc(x + 7, 146, 7, 0, Math.PI * 2)
          c.fill()
        }
      })
    },
  },
]

/** Рисует форму на скрытом canvas и превращает её в точки (сетка с шахматным сдвигом рядов). */
function sample(draw: (c: C2D) => void): Pt[] {
  const o = document.createElement('canvas')
  o.width = SW
  o.height = SH
  const c = o.getContext('2d')!
  c.fillStyle = '#000'
  c.strokeStyle = '#000'
  draw(c)
  const d = c.getImageData(0, 0, SW, SH).data
  const pts: Pt[] = []
  for (let y = 0; y < SH; y += STEP)
    for (let x = ((y / STEP) % 2) * (STEP / 2); x < SW; x += STEP)
      if (d[(y * SW + (x | 0)) * 4 + 3] > 128) pts.push([x, y])
  // Сортировка слева направо (снизу вверх внутри колонки), чтобы перестройка «перетекала» плавно
  pts.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  return pts
}

export default function LoginOrb({ state, typedLength, pulse }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const sim = useRef({ t: 0, state: state as OrbState, stateStart: 0, shape: 0, lastSwitch: 0, kick: 0, count: 0 })
  const prev = useRef({ typedLength, pulse })

  // Смена состояния (этот эффект должен идти РАНЬШЕ эффекта ввода)
  useEffect(() => {
    const s = sim.current
    if (s.state !== state) {
      s.state = state
      s.stateStart = s.t
      if (state === 'success') {
        s.shape = PALACE
        s.lastSwitch = s.t
      }
    }
  }, [state])

  // Ввод: встряска и перестройка
  useEffect(() => {
    const s = sim.current
    if (pulse !== prev.current.pulse) s.kick = s.state === 'password' ? 0.6 : 1
    if (typedLength !== prev.current.typedLength && typedLength % 3 === 1 && s.count) {
      s.shape = (s.shape + 1) % s.count
      s.lastSwitch = s.t
    }
    prev.current = { typedLength, pulse }
  }, [typedLength, pulse])

  // Основной цикл
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const host = cv.parentElement ?? cv
    const shapes = SHAPES.map((sh) => ({ name: sh.name, pts: sample(sh.draw) }))
    const s = sim.current
    s.count = shapes.length
    const N = Math.max(...shapes.map((x) => x.pts.length))
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let W = 0
    let H = 0
    let mx = -999
    let my = -999

    const resize = () => {
      const r = cv.getBoundingClientRect()
      const d = window.devicePixelRatio || 1
      W = r.width
      H = r.height
      cv.width = Math.max(1, Math.round(W * d))
      cv.height = Math.max(1, Math.round(H * d))
      ctx.setTransform(d, 0, 0, d, 0, 0)
    }
    resize()

    const P: Particle[] = []
    for (let i = 0; i < N; i++) P.push({ x: Math.random() * W, y: Math.random() * H, vx: 0, vy: 0, s: Math.random() })

    const ro = new ResizeObserver(resize)
    ro.observe(cv)

    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect()
      mx = e.clientX - r.left
      my = e.clientY - r.top
    }
    const onLeave = () => {
      mx = -999
      my = -999
    }
    if (!reduce) {
      host.addEventListener('pointermove', onMove)
      host.addEventListener('pointerleave', onLeave)
      host.addEventListener('pointercancel', onLeave)
    }

    // Форма вписывается в 82% ширины и 62% высоты панели, центр на 47% высоты
    const layout = () => {
      const sc = Math.min((W * 0.82) / SW, (H * 0.62) / SH)
      return { sc, ox: W / 2 - (SW * sc) / 2, oy: H * 0.47 - (SH * sc) / 2 }
    }

    const step = () => {
      s.t += FRAME
      s.kick *= 0.93
      if (s.state === 'idle' && !reduce && s.t - s.lastSwitch > IDLE_SWITCH_SEC) {
        s.shape = (s.shape + 1) % shapes.length
        s.lastSwitch = s.t
      }
      const { sc, ox, oy } = layout()
      const el = s.t - s.stateStart
      const pts = shapes[s.shape].pts
      const L = pts.length
      const shake = s.state === 'error' && el < 0.6 ? Math.sin(el * 60) * 7 * (1 - el / 0.6) : 0
      const cx = W / 2
      const cy = H * 0.47
      const R = Math.min(W, H) * 0.2

      for (let i = 0; i < N; i++) {
        const q = P[i]
        let tx: number
        let ty: number
        if (s.state === 'loading') {
          const a = (i / N) * Math.PI * 2 + s.t * 1.6
          const rr = R + Math.sin(a * 4 + s.t * 3) * 6
          tx = cx + Math.cos(a) * rr
          ty = cy + Math.sin(a) * rr
        } else {
          const pt = pts[i % L]
          tx = ox + pt[0] * sc + shake
          ty = oy + pt[1] * sc
          if (i >= L) {
            tx += (q.s - 0.5) * 3
            ty += (q.s - 0.5) * 3
          }
          if (s.state === 'error') ty += Math.max(0, 0.35 - el) * q.s * 40
        }

        if (reduce) {
          q.x = tx
          q.y = ty
          q.vx = 0
          q.vy = 0
          continue
        }

        // Пружина к цели
        const k = s.state === 'loading' ? 0.05 : 0.035 + q.s * 0.02
        q.vx += (tx - q.x) * k
        q.vy += (ty - q.y) * k

        // Отталкивание от курсора (радиус 60px)
        const dx = q.x - mx
        const dy = q.y - my
        const d2 = dx * dx + dy * dy
        if (d2 < 3600) {
          const f = ((3600 - d2) / 3600) * 2.2
          const d = Math.sqrt(d2) || 1
          q.vx += (dx / d) * f
          q.vy += (dy / d) * f
        }

        // Встряска от ввода
        if (s.kick > 0.05) {
          q.vx += (Math.random() - 0.5) * s.kick * 2
          q.vy += (Math.random() - 0.5) * s.kick * 2
        }

        q.vx *= 0.8
        q.vy *= 0.8
        q.x += q.vx
        q.y += q.vy
      }
    }

    const draw = () => {
      ctx.clearRect(0, 0, W, H)
      const { sc, oy } = layout()
      const el = s.t - s.stateStart
      const L = shapes[s.shape].pts.length
      const st = s.state

      for (let i = 0; i < N; i++) {
        const q = P[i]
        let a = reduce ? 0.75 : 0.55 + 0.35 * Math.sin(s.t * 2 + i * 0.37)
        let col = LIGHT
        let r = 1.6

        if (i >= L && st !== 'loading') a *= 0.25
        if (st === 'password') {
          a *= 0.3
          r = 1.2
        }
        if (st === 'loading') {
          const ph = ((((i / N) * Math.PI * 2 - s.t * 5) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
          a = 0.12 + 0.88 * Math.max(0, 1 - ph / 2.4)
        }
        if (st === 'error') {
          col = CORAL
          a = 0.85
        }
        if (st === 'success') {
          const k2 = el * 1.4 - (1 - (q.y - oy) / (SH * sc))
          a = k2 > 0 ? 0.95 : 0.2
          r = k2 > 0 ? 2 : 1.6
          if (k2 > 0 && k2 < 0.25) col = CORAL
        }
        if (Math.hypot(q.vx, q.vy) > 2.5 && st !== 'error') col = CORAL
        if (st !== 'loading' && st !== 'error' && st !== 'success' && (i * 7919) % 23 === 0 && i < L) col = CORAL

        ctx.fillStyle = `rgba(${col},${a})`
        ctx.fillRect(q.x - r / 2, q.y - r / 2, r, r)
      }
    }

    let raf = 0
    let last = performance.now()
    let acc = 0
    const loop = (now: number) => {
      acc += Math.min(0.1, (now - last) / 1000)
      last = now
      while (acc >= FRAME) {
        step()
        acc -= FRAME
      }
      draw()
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerleave', onLeave)
      host.removeEventListener('pointercancel', onLeave)
    }
  }, [])

  return <canvas ref={ref} className="login-orb" aria-hidden="true" />
}
```

### 3.2 `frontend/src/pages/Login.tsx` (заменить целиком)

Что меняется относительно текущей версии:
- следим за фокусом полей и состоянием запроса → передаём это в `LoginOrb`;
- запрос на вход длится **минимум 900 мс**, чтобы кольцо загрузки успело показаться;
- после успешного входа редирект **задерживается на 1400 мс**, чтобы проигралась анимация успеха (`holdRedirect`);
- `<div className="glow" />` убран.

Тексты, переводы (`t.*`), `Field`, `LangSwitch`, `Logo`, `InstallButton` остаются как были.

```tsx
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
          <b style={{ fontSize: '1.1rem' }}>Sultan Saray</b>
        </div>
        <h1>
          CRM <span className="accent">·</span> {t.navSales.toLowerCase()}, {t.navSchedule.toLowerCase()}, 3D
        </h1>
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
```

> Важно: если `login()` в `AuthContext` сам делает `navigate(...)`, а не просто выставляет `user`, задержка не сработает. Тогда перенеси навигацию сюда (после `SUCCESS_DELAY_MS`) и в отчёте напиши, что поменял.

### 3.3 `frontend/src/index.css`

1. **Удалить** правило `.login-art .glow { ... }` (оно больше не используется).
2. **Добавить** сразу после правила `.login-art { ... }`:

```css
.login-orb { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.login-art > :not(.login-orb) { position: relative; z-index: 1; }
```

3. В мобильном `@media`-блоке, где сейчас стоит `.login-art { padding: 28px; min-height: 220px; }`, **поменять `min-height: 220px` на `min-height: 300px`**, чтобы здание помещалось над формой и не наезжало на заголовок.

Остальное в `.login`, `.login-art`, `.login-form` не трогать.

---

## 4. Чего НЕ делать

- Не подключать библиотеки (framer-motion, three.js, tsparticles и т.п.). Только `<canvas>` 2D.
- Не менять числа: `STEP=6`, пружину `0.035 + s*0.02`, затухание `0.8`, радиус курсора `60px` (`3600`), силу `2.2`, `kick*0.93`, `IDLE_SWITCH_SEC=4`, вписывание `0.82 / 0.62 / 0.47`.
- Не менять порядок и координаты форм.
- Не переводить физику на `dt` вместо фиксированного шага `FRAME`: скорость должна быть одинаковой на любом мониторе.
- Не делать canvas перехватчиком кликов: события курсора слушаем на родителе (`.login-art`).
- Не трогать логику авторизации, кроме задержки редиректа, описанной выше.

---

## 5. Проверка (сделать и отчитаться по каждому пункту)

1. `cd frontend && npm run build` проходит без ошибок TypeScript, `npm run lint` без новых ошибок.
2. `npm run dev`, открыть `/login`:
   - [ ] из точек видна многоэтажка, через ~4 с она перетекает в жилой комплекс, потом дом → кран → дворец → по кругу;
   - [ ] при движении курсора по левой панели точки разлетаются, становятся коралловыми и возвращаются;
   - [ ] в поле логина 1-й, 4-й, 7-й… символ перестраивает здание, каждый символ даёт встряску;
   - [ ] в поле пароля точки гаснут;
   - [ ] при неверном пароле: кольцо загрузки (≥0.9 с) → красное здание трясётся и проседает → через 1.6 с возвращается;
   - [ ] при верном пароле: кольцо → собирается дворец и загорается снизу вверх → через 1.4 с открывается CRM;
   - [ ] в React StrictMode (dev) анимация не дублируется и не ускоряется;
   - [ ] на ширине телефона (~390 px) здание помещается в верхнем блоке и не перекрывает логотип и заголовок;
   - [ ] при включённом «Уменьшить движение» в системе точки стоят неподвижно в форме здания, без мерцания и реакции на курсор;
   - [ ] при возврате на вкладку после долгого перерыва нет «прыжка» (накопление времени ограничено 0.1 с).
3. В отчёте перечисли все отклонения от этого документа (если были) и почему.
