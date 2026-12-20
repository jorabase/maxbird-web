// Port of MaxBirdN ui/components/QuizRichContent.kt: ordered text/image
import { ModalPortal } from './ModalPortal'
// segments from Markdown images, HTML <img> tags and bare image URLs,
// white image cards with loading/error states and a fullscreen zoom
// dialog. Android renders equation images as images and leaves plain
// text untouched; on the web, $...$ / \(...\) LaTeX-ish spans and common
// commands (\frac, \sqrt, ^, _) additionally render as styled text.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Image as ImageIcon, Loader2, RefreshCw, X, ZoomIn } from 'lucide-react'
import { tr, usePreferences } from '../lib/preferences'

type Segment = { type: 'text'; value: string } | { type: 'image'; url: string; alt?: string }

// QuizContentParser: Markdown image, HTML image, then bare URL segments.
function parseQuizContent(content?: string | null): Segment[] {
  if (!content?.trim()) return []
  const text = content.trim()
  const pattern =
    /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|<img\s+[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*>|(https?:\/\/[\w\d:#@%/;$()~_?+\-=\\.&]+)/gi
  const segments: Segment[] = []
  let lastIndex = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > lastIndex) {
      const prefix = text.slice(lastIndex, index).trim()
      if (prefix) segments.push({ type: 'text', value: prefix })
    }
    const url = (match[2] || match[3] || match[4] || '').replace(/[),.;]+$/, '')
    if (url) segments.push({ type: 'image', url, alt: match[1]?.trim() || undefined })
    lastIndex = index + match[0].length
  }
  if (lastIndex < text.length) {
    const suffix = text.slice(lastIndex).trim()
    if (suffix) segments.push({ type: 'text', value: suffix })
  }
  return segments.length ? segments : [{ type: 'text', value: text }]
}

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ',
  lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ',
  omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π',
  Sigma: 'Σ', Phi: 'Φ', Omega: 'Ω', times: '×', cdot: '·', div: '÷',
  pm: '±', mp: '∓', leq: '≤', geq: '≥', neq: '≠', approx: '≈', equiv: '≡',
  propto: '∝', infty: '∞', partial: '∂', nabla: '∇', sum: 'Σ', prod: 'Π',
  int: '∫', sqrt: '√', angle: '∠', degree: '°', circ: '°', perp: '⊥',
  parallel: '∥', therefore: '∴', because: '∵', rightarrow: '→', to: '→',
  leftarrow: '←', Rightarrow: '⇒', leftrightarrow: '↔', in: '∈', notin: '∉',
  subset: '⊂', cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃',
  log: 'log', ln: 'ln', sin: 'sin', cos: 'cos', tan: 'tan', lim: 'lim',
  min: 'min', max: 'max', text: '', mathrm: '', mathbf: '', mathit: '',
  left: '', right: '', big: '', Big: '', quad: ' ', qquad: '  ', cdotp: '·',
}

// Render one LaTeX-ish span (delimiters already removed) as styled text.
function renderMath(source: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let rest = source
  let key = 0
  const pushText = (value: string) => {
    if (value) nodes.push(<span key={`${keyPrefix}-${key++}`}>{value}</span>)
  }
  // \frac{a}{b} / \dfrac / \tfrac, with one level of nested braces.
  const fracPattern = /^\\[dt]?frac\{((?:[^{}]|\{[^{}]*\})*)\}\{((?:[^{}]|\{[^{}]*\})*)\}/
  while (rest.length) {
    const frac = rest.match(fracPattern)
    if (frac) {
      nodes.push(
        <span
          className="mx-0.5 inline-flex flex-col items-center align-middle leading-tight"
          key={`${keyPrefix}-${key++}`}
        >
          <span className="border-b border-current px-1 text-[0.82em]">
            {renderMath(frac[1], `${keyPrefix}f${key}`)}
          </span>
          <span className="px-1 text-[0.82em]">{renderMath(frac[2], `${keyPrefix}d${key}`)}</span>
        </span>,
      )
      rest = rest.slice(frac[0].length)
      continue
    }
    const sqrt = rest.match(/^\\sqrt(?:\[([^\]]*)\])?\{((?:[^{}]|\{[^{}]*\})*)\}/)
    if (sqrt) {
      nodes.push(
        <span key={`${keyPrefix}-${key++}`}>
          {sqrt[1] ? <sup className="text-[0.7em]">{renderMath(sqrt[1], `${keyPrefix}r${key}`)}</sup> : null}
          √<span className="border-t border-current px-0.5">{renderMath(sqrt[2], `${keyPrefix}s${key}`)}</span>
        </span>,
      )
      rest = rest.slice(sqrt[0].length)
      continue
    }
    const script = rest.match(/^([_^])(?:\{((?:[^{}]|\{[^{}]*\})*)\}|(\S))/)
    if (script) {
      const Tag = script[1] === '^' ? 'sup' : 'sub'
      nodes.push(
        <Tag className="text-[0.72em]" key={`${keyPrefix}-${key++}`}>
          {renderMath(script[2] ?? script[3] ?? '', `${keyPrefix}x${key}`)}
        </Tag>,
      )
      rest = rest.slice(script[0].length)
      continue
    }
    const command = rest.match(/^\\([a-zA-Z]+)/)
    if (command) {
      const name = command[1]
      if (name in LATEX_SYMBOLS) {
        pushText(LATEX_SYMBOLS[name])
        rest = rest.slice(command[0].length)
        // \text{...} style wrappers: keep the braced content.
        if (LATEX_SYMBOLS[name] === '' && rest.startsWith('{')) {
          const braced = rest.match(/^\{((?:[^{}]|\{[^{}]*\})*)\}/)
          if (braced) {
            nodes.push(<span key={`${keyPrefix}-${key++}`}>{renderMath(braced[1], `${keyPrefix}t${key}`)}</span>)
            rest = rest.slice(braced[0].length)
          }
        }
      } else {
        pushText(name)
        rest = rest.slice(command[0].length)
      }
      continue
    }
    if (rest[0] === '{' || rest[0] === '}') {
      rest = rest.slice(1)
      continue
    }
    const plain = rest.match(/^[^\\_^{}$]+/)
    if (plain) {
      pushText(plain[0].replace(/\\([%&#$_])/g, '$1'))
      rest = rest.slice(plain[0].length)
      continue
    }
    pushText(rest[0])
    rest = rest.slice(1)
  }
  return nodes
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

// Plain-text segment: <br>/<sup>/<sub> survive, other tags are stripped
// (Android shows the raw string; the web must not inject raw HTML),
// **bold** pairs and $...$ / \(...\) math spans render styled.
function renderTextSegment(raw: string, keyPrefix: string): ReactNode[] {
  const withBreaks = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<sup>(.*?)<\/sup>/gis, '^{$1}')
    .replace(/<sub>(.*?)<\/sub>/gis, '_{$1}')
    .replace(/<[^>]+>/g, '')
  const text = decodeEntities(withBreaks).replace(/\n{3,}/g, '\n\n').trim()
  const nodes: ReactNode[] = []
  const pattern =
    /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\*\*([^*]+)\*\*/g
  let lastIndex = 0
  let key = 0
  const pushPlain = (value: string) => {
    if (!value) return
    // Bare LaTeX commands / x^2 style scripts outside delimiters.
    if (/\\[a-zA-Z]/.test(value) || /[_^]\{/.test(value) || /\S\^\d/.test(value)) {
      nodes.push(<span key={`${keyPrefix}-${key++}`}>{renderMath(value, `${keyPrefix}m${key}`)}</span>)
    } else {
      nodes.push(<span key={`${keyPrefix}-${key++}`}>{value}</span>)
    }
  }
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    pushPlain(text.slice(lastIndex, index))
    const math = match[1] ?? match[2] ?? match[3] ?? match[4]
    if (math != null) {
      nodes.push(
        <span className="font-medium" key={`${keyPrefix}-${key++}`}>
          {renderMath(math, `${keyPrefix}M${key}`)}
        </span>,
      )
    } else if (match[5] != null) {
      nodes.push(<strong key={`${keyPrefix}-${key++}`}>{match[5]}</strong>)
    }
    lastIndex = index + match[0].length
  }
  pushPlain(text.slice(lastIndex))
  return nodes
}

export function QuizImageCard({
  imageUrl,
  altText,
  maxHeightClass = 'max-h-40',
}: {
  imageUrl: string
  altText?: string | null
  maxHeightClass?: string
}) {
  const { language } = usePreferences()
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const [zoomOpen, setZoomOpen] = useState(false)
  const src = retry ? `${imageUrl}${imageUrl.includes('?') ? '&' : '?'}retry=${retry}` : imageUrl

  return (
    <>
      <span
        aria-label={altText || tr(language, 'Image', 'চিত্র')}
        className="relative block max-w-full cursor-zoom-in overflow-hidden rounded-[10px] border border-slate-500/20 bg-white p-1 text-left shadow-sm transition hover:shadow-md"
        onClick={(event) => {
          event.stopPropagation()
          if (state === 'error') {
            setState('loading')
            setRetry((value) => value + 1)
          } else {
            setZoomOpen(true)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            event.stopPropagation()
            if (state === 'error') {
              setState('loading')
              setRetry((value) => value + 1)
            } else {
              setZoomOpen(true)
            }
          }
        }}
        role="button"
        tabIndex={0}
      >
        {state === 'loading' && (
          <span className="flex min-h-16 items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-500">
            <Loader2 className="animate-spin" size={18} />
            {tr(language, 'Loading image...', 'ছবি লোড হচ্ছে...')}
          </span>
        )}
        {state === 'error' ? (
          <span className="flex items-center gap-1.5 rounded-md bg-[#FEF2F2] px-2.5 py-1.5 text-xs font-semibold text-[#DC2626]">
            <ImageIcon size={16} />
            {tr(language, 'Image failed to load (Tap)', 'ছবি লোড করা যায়নি (ক্লিক করুন)')}
          </span>
        ) : (
          <img
            alt={altText || tr(language, 'Image', 'চিত্র')}
            className={`${maxHeightClass} w-auto max-w-full rounded-lg object-contain ${state === 'loading' ? 'hidden' : ''}`}
            loading="lazy"
            onError={() => setState('error')}
            onLoad={() => setState('loaded')}
            src={src}
          />
        )}
        {state === 'loaded' && (
          <span className="absolute bottom-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/55 text-white">
            <ZoomIn aria-label={tr(language, 'Zoom in', 'বড় করে দেখুন')} size={14} />
          </span>
        )}
      </span>
      {zoomOpen && <QuizImageZoomDialog imageUrl={imageUrl} onDismiss={() => setZoomOpen(false)} />}
    </>
  )
}

function QuizImageZoomDialog({
  imageUrl,
  onDismiss,
}: {
  imageUrl: string
  onDismiss: () => void
}) {
  const { language } = usePreferences()
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading')
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const gestureRef = useRef<{ distance: number; scale: number } | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDismiss])

  const clampScale = (value: number) => Math.min(5, Math.max(0.7, value))

  return (
    <ModalPortal>
    <div
      aria-modal="true"
      className="fixed inset-0 z-[90] bg-black/[0.92]"
      onClick={onDismiss}
      role="dialog"
    >
      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 px-4 py-6">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1.5 text-[13px] font-medium text-white">
          <ZoomIn size={16} />
          {tr(language, 'Pinch to zoom or pan', 'জুম বা প্যান করুন')}
        </span>
        <span className="flex gap-2">
          {(scale !== 1 || offset.x !== 0 || offset.y !== 0) && (
            <button
              aria-label={tr(language, 'Reset', 'রিসেট')}
              className="grid h-10 w-10 place-items-center rounded-full bg-white/20 text-white"
              onClick={(event) => {
                event.stopPropagation()
                setScale(1)
                setOffset({ x: 0, y: 0 })
              }}
              type="button"
            >
              <RefreshCw size={19} />
            </button>
          )}
          <button
            aria-label={tr(language, 'Close', 'বন্ধ করুন')}
            className="grid h-10 w-10 place-items-center rounded-full bg-white/20 text-white"
            onClick={onDismiss}
            type="button"
          >
            <X size={20} />
          </button>
        </span>
      </div>
      <div
        className="grid h-full touch-none place-items-center overflow-hidden p-6"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={() => {
          setScale((value) => (value > 1 ? 1 : 2.5))
          setOffset({ x: 0, y: 0 })
        }}
        onPointerCancel={(event) => pointersRef.current.delete(event.pointerId)}
        onPointerDown={(event) => {
          pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          if (pointersRef.current.size === 2) {
            const [a, b] = [...pointersRef.current.values()]
            gestureRef.current = {
              distance: Math.hypot(a.x - b.x, a.y - b.y),
              scale,
            }
          }
        }}
        onPointerMove={(event) => {
          const previous = pointersRef.current.get(event.pointerId)
          if (!previous) return
          pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
          if (pointersRef.current.size === 2 && gestureRef.current) {
            const [a, b] = [...pointersRef.current.values()]
            const distance = Math.hypot(a.x - b.x, a.y - b.y)
            if (gestureRef.current.distance > 0) {
              setScale(clampScale(gestureRef.current.scale * (distance / gestureRef.current.distance)))
            }
          } else if (pointersRef.current.size === 1 && scale > 1) {
            setOffset((value) => ({
              x: value.x + event.clientX - previous.x,
              y: value.y + event.clientY - previous.y,
            }))
          }
        }}
        onPointerUp={(event) => {
          pointersRef.current.delete(event.pointerId)
          gestureRef.current = null
        }}
        onWheel={(event) => setScale((value) => clampScale(value * (event.deltaY < 0 ? 1.12 : 0.89)))}
      >
        {state === 'loading' && <Loader2 className="animate-spin text-white" size={36} />}
        {state === 'error' ? (
          <span className="flex flex-col items-center gap-2 text-white">
            <ImageIcon size={48} />
            <span className="text-sm">{tr(language, 'Unable to load image', 'চিত্রটি লোড করা সম্ভব হয়নি')}</span>
          </span>
        ) : (
          <img
            alt={tr(language, 'Fullscreen image', 'ফুলস্ক্রিন চিত্র')}
            className={`max-h-full w-full max-w-5xl select-none object-contain ${state === 'loading' ? 'hidden' : ''}`}
            draggable={false}
            onError={() => setState('error')}
            onLoad={() => setState('loaded')}
            src={imageUrl}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          />
        )}
      </div>
    </div>
    </ModalPortal>
  )
}

export default function QuizRichContent({
  text,
  className = '',
  maxImageHeightClass = 'max-h-40',
}: {
  text?: string | null
  className?: string
  maxImageHeightClass?: string
}) {
  const segments = useMemo(() => parseQuizContent(text), [text])
  if (!segments.length) return null
  return (
    <span className={`flex flex-col items-start gap-2 ${className}`}>
      {segments.map((segment, index) =>
        segment.type === 'image' ? (
          <QuizImageCard
            altText={segment.alt}
            imageUrl={segment.url}
            key={`${segment.url}-${index}`}
            maxHeightClass={maxImageHeightClass}
          />
        ) : (
          <span className="whitespace-pre-wrap break-words" key={`${segment.value}-${index}`}>
            {renderTextSegment(segment.value, `seg${index}`)}
          </span>
        ),
      )}
    </span>
  )
}
