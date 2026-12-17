import { useEffect, useRef } from 'react'
import { mountDotOrb } from '../lib/dotOrb'

/** Шарик загрузки из точек (см. lib/dotOrb.ts) */
export default function DotOrb({ size = 48, label }: { size?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => (ref.current ? mountDotOrb(ref.current, { size }) : undefined), [size])
  return <canvas ref={ref} className="dot-orb" width={size} height={size} style={{ width: size, height: size }} role="status" aria-label={label} />
}
