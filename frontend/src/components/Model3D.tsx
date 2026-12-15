import '@google/model-viewer'
import { Box, ExternalLink } from 'lucide-react'
import { useI18n } from '../i18n'

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string
        poster?: string
        alt?: string
        ar?: boolean
        'ar-modes'?: string
        'camera-controls'?: boolean
        'auto-rotate'?: boolean
        'shadow-intensity'?: string
        exposure?: string
        'environment-image'?: string
        'touch-action'?: string
        loading?: string
      }
    }
  }
}

interface Props {
  src: string | null
  poster?: string | null
  tourUrl?: string
  alt: string
  className?: string
}

/** 3D-просмотр модели блока: вращение, зум, AR на телефонах. */
export default function Model3D({ src, poster, tourUrl, alt, className }: Props) {
  const { t } = useI18n()
  if (!src) {
    return (
      <div className={`viewer ${className ?? ''}`}>
        <div className="placeholder">
          <div>
            <Box size={48} strokeWidth={1.2} />
            <p>{t.no3d}</p>
            {tourUrl && (
              <a className="btn dark" href={tourUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={16} /> 3D-tour
              </a>
            )}
          </div>
        </div>
      </div>
    )
  }
  return (
    <div className={`viewer ${className ?? ''}`}>
      <model-viewer
        src={src}
        poster={poster ?? undefined}
        alt={alt}
        ar
        ar-modes="webxr scene-viewer quick-look"
        camera-controls
        auto-rotate
        shadow-intensity="1"
        exposure="1"
        touch-action="pan-y"
        loading="eager"
      >
        <button slot="ar-button" className="btn primary ar-btn">AR</button>
      </model-viewer>
      {tourUrl && (
        <div className="toolbar">
          <a className="btn sm" href={tourUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={14} /> 3D-tour
          </a>
        </div>
      )}
    </div>
  )
}
