/**
 * Шарик загрузки из точек. Сам код — в public/dot-orb.js: он подключается в index.html
 * обычным скриптом, чтобы шарик крутился ещё до загрузки бандла. Здесь — типизированная обёртка.
 */
export interface DotOrbOptions {
  /** Размер в CSS-пикселях */
  size: number
  /** Цвет точек, "r,g,b" */
  color?: string
  /** Цвет сканера, "r,g,b" */
  accent?: string
  /** Множитель скорости */
  speed?: number
}

declare global {
  interface Window {
    mountDotOrb?: (cv: HTMLCanvasElement, opts: DotOrbOptions) => () => void
  }
}

export function mountDotOrb(cv: HTMLCanvasElement, opts: DotOrbOptions): () => void {
  return window.mountDotOrb?.(cv, opts) ?? (() => {})
}
