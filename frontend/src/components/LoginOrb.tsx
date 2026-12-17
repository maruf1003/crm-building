import { useEffect, useRef } from 'react'

export type OrbState = 'idle' | 'login' | 'password' | 'loading' | 'error' | 'success'

interface Props {
  /** Текущее состояние формы входа */
  state: OrbState
  /** Длина введённого логина: каждый новый символ ускоряет стройку */
  typedLength: number
  /** Счётчик нажатий (увеличивается на каждый ввод в любом поле): даёт «встряску» */
  pulse: number
}

type Pt = [number, number]
type C2D = CanvasRenderingContext2D
interface Particle { x: number; y: number; vx: number; vy: number; s: number; a: number }

// ---- Константы ----
const SW = 240 // ширина «чертежа» сцены
const SH = 200 // высота «чертежа» сцены
const G = 186 // уровень земли
const STEP = 5 // шаг сетки сэмплирования зданий
const LIGHT = '244,246,248'
const CORAL = '228,87,46'
const FRAME = 1 / 60 // фиксированный шаг физики (одинаковая скорость на 60/120/144 Гц)

const JIB_Y = 24 // низ стрелы крана
const PARK_X = 70 // куда отъезжает тележка, когда стройка закончена
const PARK_Y = 42
const CABLE = 40 // точек на тележку, трос и крюк
const LOAD = 12 // точек в «грузе» на крюке
const HOLD_SEC = 3 // сколько стоит готовый квартал
const CLEAR_SEC = 1.2 // сколько он «рассыпается»
const TYPE_BOOST = 0.07 // насколько символ логина продвигает стройку

// Шар загрузки (тот же стиль, что public/dot-orb.js)
const GOLDEN = Math.PI * (3 - Math.sqrt(5))
const TILT_C = Math.cos(0.38) // наклон оси шара
const TILT_S = Math.sin(0.38)
const ORB_SPIN = 0.55 // вращение, рад/с
const ORB_SCAN = 1.9 // скорость меридиана, рад/с
const ORB_SCAN_W = 0.42 // ширина меридиана, рад

// Зима: снегопад и снег на крышах, кране и земле (декабрь — февраль)
const SNOW = '236,243,250'
const SNOW_GROW_SEC = 14 // за сколько снег ложится полностью
const isWinter = () => [11, 0, 1].includes(new Date().getMonth())
interface Flake { x: number; y: number; vx: number; vy: number; z: number; ph: number }

/** Точки, на которые ложится снег: верх каждого столбца точек (крыши, уступы) */
function snowTops(pts: Pt[]): number[] {
  const top = new Map<number, number>()
  pts.forEach(([x, y], k) => {
    const c = Math.round(x * 2)
    const cur = top.get(c)
    if (cur === undefined || pts[cur][1] > y) top.set(c, k)
  })
  return [...top.values()]
}

type Kind = 'block' | 'stepped' | 'slant' | 'round' | 'spire' | 'twin' | 'tashkent'
interface Spec { kind: Kind; h: number }

// Три участка под стрелой крана
const SLOTS = [
  { x: 50, w: 44 },
  { x: 108, w: 50 },
  { x: 174, w: 48 },
]

// Циклы застройки: формы зданий меняются, Ташкентская телебашня есть в каждом цикле
const CYCLES: Spec[][] = [
  [{ kind: 'block', h: 96 }, { kind: 'tashkent', h: 142 }, { kind: 'stepped', h: 122 }],
  [{ kind: 'tashkent', h: 142 }, { kind: 'round', h: 112 }, { kind: 'slant', h: 128 }],
  [{ kind: 'twin', h: 118 }, { kind: 'spire', h: 134 }, { kind: 'tashkent', h: 142 }],
  [{ kind: 'slant', h: 104 }, { kind: 'tashkent', h: 142 }, { kind: 'round', h: 126 }],
  [{ kind: 'stepped', h: 116 }, { kind: 'twin', h: 100 }, { kind: 'tashkent', h: 142 }],
]

function cut(c: C2D, fn: () => void) {
  c.globalCompositeOperation = 'destination-out'
  fn()
  c.globalCompositeOperation = 'source-over'
}

function grid(c: C2D, x0: number, y0: number, x1: number, y1: number, w: number, h: number, gx: number, gy: number) {
  for (let y = y0; y + h <= y1; y += h + gy) for (let x = x0; x + w <= x1; x += w + gx) c.fillRect(x, y, w, h)
}

/** Окна 6×6 — дырки в облаке точек */
function windows(c: C2D, x0: number, y0: number, x1: number, y1: number) {
  cut(c, () => grid(c, x0, y0, x1, y1, 6, 6, 5, 5))
}

/** Рисует здание на участке (x, w) высотой h. Возвращает проверку «точка — акцент» (если есть). */
function drawBuilding(c: C2D, kind: Kind, x: number, w: number, h: number): ((px: number, py: number) => boolean) | null {
  const top = G - h
  switch (kind) {
    case 'block': {
      c.fillRect(x, top, w, h)
      c.fillRect(x + w / 2 - 8, top - 6, 16, 6)
      windows(c, x + 5, top + 6, x + w - 4, G - 3)
      return null
    }
    case 'stepped': {
      const h1 = h * 0.5
      const h2 = h * 0.8
      c.fillRect(x, G - h1, w, h1)
      c.fillRect(x + 6, G - h2, w - 12, h2 - h1 + 1)
      c.fillRect(x + 12, top + 10, w - 24, h - h2 - 9)
      c.fillRect(x + w / 2 - 2.5, top, 5, 12)
      windows(c, x + 5, G - h1 + 6, x + w - 4, G - 3)
      windows(c, x + 11, G - h2 + 6, x + w - 10, G - h1 - 3)
      return null
    }
    case 'slant': {
      c.beginPath()
      c.moveTo(x, G)
      c.lineTo(x, top + h * 0.24)
      c.lineTo(x + w, top)
      c.lineTo(x + w, G)
      c.fill()
      windows(c, x + 5, top + h * 0.24 + 8, x + w - 4, G - 3)
      return null
    }
    case 'round': {
      const r = w / 2
      c.fillRect(x, top + r, w, h - r)
      c.beginPath()
      c.arc(x + r, top + r, r, Math.PI, 0)
      c.fill()
      windows(c, x + 5, top + r + 6, x + w - 4, G - 3)
      cut(c, () => {
        c.beginPath()
        c.arc(x + r, top + r + 2, r * 0.45, Math.PI, 0)
        c.fill()
      })
      return null
    }
    case 'spire': {
      const body = h * 0.74
      c.fillRect(x + 3, G - body, w - 6, body)
      c.beginPath()
      c.moveTo(x + 3, G - body)
      c.lineTo(x + w / 2, top + 12)
      c.lineTo(x + w - 3, G - body)
      c.fill()
      c.fillRect(x + w / 2 - 2.5, top, 5, 16)
      windows(c, x + 8, G - body + 6, x + w - 7, G - 3)
      return null
    }
    case 'twin': {
      const tw = Math.round(w * 0.38)
      c.fillRect(x, top + 14, tw, h - 14)
      c.fillRect(x + w - tw, top, tw, h)
      c.fillRect(x + tw, G - h * 0.62, w - 2 * tw, 8)
      windows(c, x + 4, top + 20, x + tw - 3, G - 3)
      windows(c, x + w - tw + 4, top + 6, x + w - 3, G - 3)
      return null
    }
    case 'tashkent': {
      // Ташкентская телебашня: три расставленные опоры, сужающийся ствол,
      // «капсула» смотровой площадки на ~0.6 высоты и антенна.
      const cx = x + w / 2
      const legTop = G - h * 0.2
      const shaftTop = G - h * 0.82
      const podY = G - h * 0.6
      c.lineWidth = 6
      c.beginPath()
      c.moveTo(x + 3, G)
      c.lineTo(cx - 2, legTop)
      c.moveTo(x + w - 3, G)
      c.lineTo(cx + 2, legTop)
      c.stroke()
      c.fillRect(cx - 3, legTop, 6, G - legTop)
      c.beginPath()
      c.moveTo(cx - 6, legTop + 2)
      c.lineTo(cx - 3.5, shaftTop)
      c.lineTo(cx + 3.5, shaftTop)
      c.lineTo(cx + 6, legTop + 2)
      c.fill()
      c.beginPath()
      c.ellipse(cx, podY, 15, 7, 0, 0, Math.PI * 2)
      c.fill()
      c.beginPath()
      c.ellipse(cx, podY - 11, 10, 4.5, 0, 0, Math.PI * 2)
      c.fill()
      c.beginPath()
      c.ellipse(cx, podY + 30, 8, 3.5, 0, 0, Math.PI * 2)
      c.fill()
      c.fillRect(cx - 2.5, top, 5, shaftTop - top + 1)
      return (px, py) => {
        const a = (px - cx) / 16
        const b = (py - podY) / 8
        const b2 = (py - podY + 11) / 5.5
        return a * a + b * b <= 1 || (px - cx) ** 2 / 121 + b2 * b2 <= 1
      }
    }
  }
}

interface Building { pts: Pt[]; acc: boolean[]; cx: number; dur: number; off: number }

/** Рисует здание на скрытом canvas и превращает в точки снизу вверх (этаж за этажом). */
function sampleBuilding(spec: Spec, slot: { x: number; w: number }): Omit<Building, 'off'> {
  const o = document.createElement('canvas')
  o.width = SW
  o.height = SH
  const c = o.getContext('2d')!
  c.fillStyle = '#000'
  c.strokeStyle = '#000'
  const accent = drawBuilding(c, spec.kind, slot.x, slot.w, spec.h)
  const d = c.getImageData(0, 0, SW, SH).data
  const pts: Pt[] = []
  for (let y = 0; y < G; y += STEP)
    for (let x = ((y / STEP) % 2) * (STEP / 2); x < SW; x += STEP)
      if (d[(y * SW + (x | 0)) * 4 + 3] > 128) pts.push([x, y])
  pts.sort((a, b) => b[1] - a[1] || a[0] - b[0])
  const acc = pts.map(([px, py], k) => (accent ? accent(px, py) : false) || (k * 7919) % 23 === 0)
  return { pts, acc, cx: slot.x + slot.w / 2, dur: 0.9 + pts.length / 80 }
}

/** Неподвижная часть: башенный кран и земля, точками по линиям. */
function cranePoints(): Pt[] {
  const out: Pt[] = []
  const line = (x0: number, y0: number, x1: number, y1: number, gap: number, ends = true) => {
    const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / gap))
    for (let i = ends ? 0 : 1; i <= (ends ? n : n - 1); i++) out.push([x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n])
  }
  // мачта: два пояса и раскосы
  line(26, 18, 26, G, 5)
  line(34, 18, 34, G, 5)
  for (let y = 24; y + 10 <= G; y += 10) line(26, y, 34, y + 10, 4, false)
  // стрела и противовесная консоль
  line(10, 18, 236, 18, 5)
  line(40, JIB_Y, 236, JIB_Y, 5)
  line(10, JIB_Y, 22, JIB_Y, 5)
  for (let x = 40; x + 10 <= 236; x += 10) {
    line(x, JIB_Y, x + 5, 18, 4, false)
    line(x + 5, 18, x + 10, JIB_Y, 4, false)
  }
  // оголовок и ванты
  out.push([30, 4])
  line(30, 4, 26, 18, 5, false)
  line(30, 4, 34, 18, 5, false)
  line(30, 4, 236, 18, 8, false)
  line(30, 4, 10, 18, 6, false)
  // противовес и кабина
  for (let y = 27; y <= 39; y += 4) for (let x = 10; x <= 22; x += 4) out.push([x, y])
  for (let y = 27; y <= 33; y += 4) for (let x = 37; x <= 45; x += 4) out.push([x, y])
  // земля
  for (let x = 4; x <= 236; x += 5) out.push([x, 189])
  return out
}

export default function LoginOrb({ state, typedLength, pulse }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const sim = useRef({
    t: 0,
    state: state as OrbState,
    stateStart: 0,
    kick: 0,
    boost: 0,
    // стройка
    cycle: 0,
    bi: 0, // какое здание строится
    prog: 0, // прогресс текущего здания 0..1
    phase: 'move' as 'move' | 'build' | 'hold' | 'clear',
    phaseStart: 0,
    trolleyX: PARK_X,
    hookY: PARK_Y,
  })
  const prev = useRef({ typedLength, pulse })

  // Смена состояния (этот эффект должен идти РАНЬШЕ эффекта ввода)
  useEffect(() => {
    const s = sim.current
    if (s.state !== state) {
      s.state = state
      s.stateStart = s.t
    }
  }, [state])

  // Ввод: встряска и ускорение стройки
  useEffect(() => {
    const s = sim.current
    if (pulse !== prev.current.pulse) s.kick = s.state === 'password' ? 0.6 : 1
    if (typedLength > prev.current.typedLength) s.boost += TYPE_BOOST
    prev.current = { typedLength, pulse }
  }, [typedLength, pulse])

  // Основной цикл
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    if (!ctx) return
    const host = cv.parentElement ?? cv
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const crane = cranePoints()
    const B0 = crane.length + CABLE
    const cycles: Building[][] = CYCLES.map((specs) => {
      let off = B0
      return specs.map((sp, j) => {
        const b = { ...sampleBuilding(sp, SLOTS[j]), off }
        off += b.pts.length
        return b
      })
    })
    const N = Math.max(...cycles.map((bs) => bs.reduce((n, b) => n + b.pts.length, B0)))

    // Зима: где лежит снег у крана (стрела, противовес, кабина, земля) и на крышах
    const winter = isWinter()
    const craneSnow = crane.flatMap(([x, y], i) =>
      y === 189 || y === 18 || (y === 27 && (x <= 22 || (x >= 37 && x <= 45))) ? [i] : [])
    const roofSnow = cycles.map((bs) => bs.map((b) => snowTops(b.pts)))

    const s = sim.current
    s.cycle %= cycles.length
    if (reduce) {
      // Без движения: готовый квартал первого цикла
      s.cycle = 0
      s.bi = cycles[0].length
      s.phase = 'hold'
    }

    let W = 0
    let H = 0
    let mx = -999
    let my = -999
    let wind = 0 // порыв ветра от движения курсора
    let snow = reduce ? 1 : 0.3 // сколько снега лежит, 0..1
    const flakes: Flake[] = []
    const fillFlakes = () => {
      const n = winter ? Math.round(Math.min(170, Math.max(45, (W * H) / 5200))) : 0
      while (flakes.length < n)
        flakes.push({ x: Math.random() * W, y: Math.random() * H, vx: 0, vy: 0, z: 0.25 + Math.random() * 0.75, ph: Math.random() * 6.3 })
      flakes.length = n
    }

    const resize = () => {
      const r = cv.getBoundingClientRect()
      const d = window.devicePixelRatio || 1
      W = r.width
      H = r.height
      cv.width = Math.max(1, Math.round(W * d))
      cv.height = Math.max(1, Math.round(H * d))
      ctx.setTransform(d, 0, 0, d, 0, 0)
      fillFlakes()
    }
    resize()

    const P: Particle[] = []
    for (let i = 0; i < N; i++) P.push({ x: Math.random() * W, y: Math.random() * H, vx: 0, vy: 0, s: Math.random(), a: 0 })
    const TX = new Float32Array(N)
    const TY = new Float32Array(N)
    const VIS = new Float32Array(N)
    const COL = new Uint8Array(N) // 0 — светлая, 1 — коралловая
    // Шар загрузки: точки равномерно по сфере (спираль Фибоначчи)
    const SPHERE: [number, number, number][] = []
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N
      const r = Math.sqrt(1 - y * y)
      SPHERE.push([Math.cos(i * GOLDEN) * r, y, Math.sin(i * GOLDEN) * r])
    }
    const DEPTH = new Float32Array(N) // 0 — дальняя сторона шара, 1 — ближняя
    const GLOW = new Float32Array(N) // близость к меридиану-сканеру

    const ro = new ResizeObserver(resize)
    ro.observe(cv)

    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect()
      const x = e.clientX - r.left
      if (mx > -999) wind = Math.max(-3, Math.min(3, wind + (x - mx) * 0.02))
      mx = x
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

    // Сцена вписывается в 82% ширины и 62% высоты панели, центр на 47% высоты
    const layout = () => {
      const sc = Math.min((W * 0.82) / SW, (H * 0.62) / SH)
      return { sc, ox: W / 2 - (SW * sc) / 2, oy: H * 0.47 - (SH * sc) / 2 }
    }

    const setPhase = (p: typeof s.phase) => {
      s.phase = p
      s.phaseStart = s.t
    }

    /** Ход стройки: подъезд крана → этажи → готовый квартал → рассыпается → следующий цикл */
    const advance = () => {
      const bs = cycles[s.cycle]
      if (s.state === 'success') {
        if (s.phase !== 'hold' || s.bi < bs.length) {
          s.bi = bs.length
          s.prog = 0
          setPhase('hold')
        }
        return
      }
      if (reduce || s.state === 'loading' || s.state === 'error') return
      const pe = s.t - s.phaseStart
      if (s.phase === 'move') {
        const b = bs[s.bi]
        const near = Math.abs(s.trolleyX - b.cx) < 1.5 && Math.abs(s.hookY - hookTarget()) < 3
        if ((pe > 0.4 && near) || pe > 3 || s.boost > 0) setPhase('build')
      } else if (s.phase === 'build') {
        s.prog += FRAME / bs[s.bi].dur + s.boost
        s.boost = 0
        if (s.prog >= 1) {
          s.prog = 0
          s.bi++
          setPhase(s.bi >= bs.length ? 'hold' : 'move')
        }
      } else if (s.phase === 'hold') {
        if (pe > HOLD_SEC) setPhase('clear')
      } else if (pe > CLEAR_SEC) {
        s.cycle = (s.cycle + 1) % cycles.length
        s.bi = 0
        s.prog = 0
        setPhase('move')
        // невидимые точки нового цикла стартуют с крюка
        for (let i = B0; i < N; i++) {
          const q = P[i]
          q.x = hookPx().x
          q.y = hookPx().y
          q.vx = 0
          q.vy = 0
          q.a = 0
        }
      }
      s.boost = 0
    }

    /** Куда должен опуститься крюк: чуть выше текущего верха стройки */
    const hookTarget = () => {
      const bs = cycles[s.cycle]
      if (s.phase === 'hold' || s.phase === 'clear' || s.bi >= bs.length) return PARK_Y
      const b = bs[s.bi]
      if (s.phase === 'move' && Math.abs(s.trolleyX - b.cx) > 4) return PARK_Y // сначала едем поверху
      const built = Math.floor(s.prog * b.pts.length)
      const topY = built > 0 ? b.pts[built - 1][1] : G
      return Math.max(PARK_Y - 8, topY - 26)
    }

    const hookPx = () => {
      const { sc, ox, oy } = layout()
      return { x: ox + s.trolleyX * sc, y: oy + (s.hookY + 8) * sc }
    }

    const targets = () => {
      const bs = cycles[s.cycle]
      // кран и земля
      for (let i = 0; i < crane.length; i++) {
        TX[i] = crane[i][0]
        TY[i] = crane[i][1]
        VIS[i] = 1
        COL[i] = 0
      }
      // тележка, трос, крюк
      const tx = s.trolleyX
      const hy = s.hookY
      const rig: Pt[] = [
        [tx - 3, JIB_Y + 3],
        [tx + 3, JIB_Y + 3],
        [tx, hy],
        [tx - 2.5, hy + 3],
        [tx + 2.5, hy + 3],
      ]
      for (let y = JIB_Y + 6; y < hy - 2 && rig.length < CABLE; y += 5) rig.push([tx, y])
      for (let j = 0; j < CABLE; j++) {
        const i = crane.length + j
        const p = rig[j] ?? [tx, hy]
        TX[i] = p[0]
        TY[i] = p[1]
        VIS[i] = j < rig.length ? 1 : 0
        COL[i] = j >= 2 && j <= 4 ? 1 : 0
      }
      // здания
      const pe = s.t - s.phaseStart
      const carrying = s.phase === 'move' || s.phase === 'build'
      let end = B0
      bs.forEach((b, j) => {
        const L = b.pts.length
        const built = j < s.bi ? L : j === s.bi ? Math.floor(s.prog * L) : 0
        for (let k = 0; k < L; k++) {
          const i = b.off + k
          if (k < built) {
            TX[i] = b.pts[k][0]
            TY[i] = b.pts[k][1]
            VIS[i] = 1
            COL[i] = b.acc[k] ? 1 : 0
            if (s.phase === 'clear') {
              TY[i] = Math.min(G, TY[i] + pe * pe * 60 * (0.5 + P[i].s))
              VIS[i] = 0
            }
          } else if (carrying && j === s.bi && k - built < LOAD) {
            const n = k - built
            TX[i] = tx + ((n % 4) - 1.5) * 4
            TY[i] = hy + 8 + Math.floor(n / 4) * 4
            VIS[i] = 1
            COL[i] = 1
          } else {
            TX[i] = tx
            TY[i] = hy + 8
            VIS[i] = 0
            COL[i] = 0
          }
        }
        end = b.off + L
      })
      for (let i = end; i < N; i++) {
        TX[i] = tx
        TY[i] = hy + 8
        VIS[i] = 0
        COL[i] = 0
      }
    }

    const step = () => {
      s.t += FRAME
      s.kick *= 0.93
      advance()
      const bs = cycles[s.cycle]
      const tgtX = s.phase === 'hold' || s.phase === 'clear' || s.bi >= bs.length ? PARK_X : bs[s.bi].cx
      if (reduce) {
        s.trolleyX = tgtX
        s.hookY = hookTarget()
      } else {
        s.trolleyX += Math.max(-1.6, Math.min(1.6, (tgtX - s.trolleyX) * 0.06))
        s.hookY += Math.max(-1.6, Math.min(1.6, (hookTarget() - s.hookY) * 0.06))
      }
      targets()

      const { sc, ox, oy } = layout()
      const el = s.t - s.stateStart
      const shake = s.state === 'error' && el < 0.6 ? Math.sin(el * 60) * 7 * (1 - el / 0.6) : 0
      // Загрузка: точечный шар (как шарик загрузки сайта) размером со сцену
      const cx = W / 2
      const cy = H * 0.47
      const R = (Math.min(W * 0.82, H * 0.62) / 2) * (1 + 0.035 * Math.sin(s.t * 1.7))
      const rot = s.t * ORB_SPIN
      const scan = (s.t * ORB_SCAN) % (Math.PI * 2)
      const cr = Math.cos(rot)
      const sr = Math.sin(rot)

      for (let i = 0; i < N; i++) {
        const q = P[i]
        let tx: number
        let ty: number
        let vis = VIS[i]
        if (s.state === 'loading') {
          const [x, y, z] = SPHERE[i]
          const x1 = x * cr - z * sr
          const z1 = x * sr + z * cr
          let d = Math.abs(Math.atan2(z1, x1) - scan)
          if (d > Math.PI) d = Math.PI * 2 - d
          GLOW[i] = Math.max(0, 1 - d / ORB_SCAN_W)
          const y2 = y * TILT_C - z1 * TILT_S
          DEPTH[i] = (y * TILT_S + z1 * TILT_C + 1) / 2
          tx = cx + x1 * R
          ty = cy + y2 * R
          vis = 1
        } else {
          tx = ox + TX[i] * sc + shake
          ty = oy + TY[i] * sc
          if (s.state === 'error') ty += Math.max(0, 0.35 - el) * q.s * 40
        }

        if (reduce) {
          q.x = tx
          q.y = ty
          q.vx = 0
          q.vy = 0
          q.a = vis
          continue
        }

        q.a += (vis - q.a) * (vis > q.a ? 0.12 : 0.05)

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
      if (winter && !reduce) stepSnow()
    }

    /** Снегопад: падают с качанием, ветер от курсора, разлетаются от курсора и от ввода */
    const stepSnow = () => {
      snow = Math.min(1, snow + FRAME / SNOW_GROW_SEC)
      wind *= 0.985
      const slow = s.state === 'loading' ? 0.4 : 1
      const breeze = 0.25 * Math.sin(s.t * 0.23)
      for (const f of flakes) {
        const fall = (0.25 + 0.85 * f.z) * slow
        const sway = Math.sin(s.t * (0.9 + f.z) + f.ph) * 0.35
        f.vx += ((wind + breeze) * f.z + sway - f.vx) * 0.04
        f.vy += (fall - f.vy) * 0.05
        const dx = f.x - mx
        const dy = f.y - my
        const d2 = dx * dx + dy * dy
        if (d2 < 4900) {
          const k = ((4900 - d2) / 4900) * 0.9
          const d = Math.sqrt(d2) || 1
          f.vx += (dx / d) * k
          f.vy += (dy / d) * k
        }
        if (s.kick > 0.05) {
          f.vx += (Math.random() - 0.5) * s.kick * 1.5
          f.vy += (Math.random() - 0.6) * s.kick * 1.5
        }
        f.x += f.vx
        f.y += f.vy
        if (f.y > H + 6) {
          f.y = -6
          f.x = Math.random() * W
        } else if (f.y < -40) f.y = H
        if (f.x < -10) f.x = W + 10
        else if (f.x > W + 10) f.x = -10
      }
    }

    const drawFlakes = (near: boolean) => {
      for (const f of flakes) {
        if (f.z > 0.6 !== near) continue
        ctx.fillStyle = `rgba(${SNOW},${(0.2 + 0.6 * f.z) * (s.state === 'password' ? 0.6 : 1)})`
        ctx.beginPath()
        ctx.arc(f.x, f.y, 0.5 + 1.7 * f.z, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    /** Снег на крышах и стреле крана (мягкие комочки) и сугробы на земле (точечный холм) */
    const drawSnowCover = () => {
      if (s.state === 'loading' || snow < 0.02) return
      const { sc, ox, oy } = layout()
      const rx = Math.max(1.6, sc * 1.25)
      const ry = Math.max(0.9, sc * 0.6)
      const lift = STEP * sc * 0.32
      const cap = (i: number) => {
        const q = P[i]
        const a = q.a * snow * 0.6
        if (a < 0.02) return
        ctx.fillStyle = `rgba(${SNOW},${a})`
        ctx.beginPath()
        ctx.ellipse(q.x, q.y - lift, rx, ry, 0, 0, Math.PI * 2)
        ctx.fill()
      }
      for (const i of craneSnow) if (crane[i][1] !== 189) cap(i)

      // Сугробы: поверхность волнами, под ней редкие точки снега
      const groundA = Math.min(1, P[craneSnow[0]]?.a ?? 1) * snow
      const y0 = oy + 189 * sc
      const dot = Math.max(1.2, sc * 0.8)
      for (let x = ox + 2 * sc; x <= ox + 238 * sc; x += Math.max(2.4, sc * 1.6)) {
        const bx = (x - ox) / sc
        const d = snow * sc * (1.4 + 1.8 * (0.5 + 0.5 * Math.sin(bx * 0.09)) + 1.6 * (0.5 + 0.5 * Math.sin(bx * 0.031 + 1.7)))
        ctx.fillStyle = `rgba(${SNOW},${0.7 * groundA})`
        ctx.fillRect(x - dot / 2, y0 - d - dot / 2, dot, dot)
        ctx.fillStyle = `rgba(${SNOW},${0.22 * groundA})`
        for (let y = y0 - d + dot * 2.2; y < y0 + dot; y += dot * 2.2) ctx.fillRect(x - dot / 2, y, dot * 0.8, dot * 0.8)
      }

      if (s.phase === 'clear') return
      const bs = cycles[s.cycle]
      bs.forEach((b, j) => {
        const built = j < s.bi ? b.pts.length : j === s.bi ? Math.floor(s.prog * b.pts.length) : 0
        for (const k of roofSnow[s.cycle][j]) if (k < built) cap(b.off + k)
      })
    }

    const draw = () => {
      ctx.clearRect(0, 0, W, H)
      const { sc, oy } = layout()
      if (winter) drawFlakes(false)
      const el = s.t - s.stateStart
      const st = s.state

      for (let i = 0; i < N; i++) {
        const q = P[i]
        if (q.a < 0.01) continue
        let a = reduce ? 0.75 : 0.55 + 0.35 * Math.sin(s.t * 2 + i * 0.37)
        let col = LIGHT
        let r = 1.6

        if (st === 'password') {
          a *= 0.3
          r = 1.2
        }
        if (st === 'loading') {
          // ближние точки крупнее и ярче, меридиан-сканер коралловый
          const k = DEPTH[i]
          const g = GLOW[i]
          ctx.fillStyle = `rgba(${g > 0.15 ? CORAL : LIGHT},${Math.min(1, 0.08 + 0.8 * k + g * 0.2 * k) * q.a})`
          ctx.beginPath()
          ctx.arc(q.x, q.y, 0.5 + 1.3 * k + g * 0.6, 0, Math.PI * 2)
          ctx.fill()
          continue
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
        if (st !== 'error' && st !== 'success' && COL[i]) col = CORAL

        ctx.fillStyle = `rgba(${col},${a * q.a})`
        ctx.fillRect(q.x - r / 2, q.y - r / 2, r, r)
      }
      if (winter) {
        drawSnowCover()
        drawFlakes(true)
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
    if (reduce) step()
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
