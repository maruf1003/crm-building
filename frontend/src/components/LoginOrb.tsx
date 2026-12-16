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
