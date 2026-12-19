// Web port of MaxBirdN ui/components/SlideViewerDialog.kt (browser limits
// apply): full-screen PDF/image viewer with bookmark (note_<downloadId>),
// reading theme (DAY/SEPIA/NIGHT), view mode (vertical scroll / horizontal
// slides), per-PDF last-page restore and keep-screen-on. Android renders
// pages natively (thumbnails, pinch zoom); on web the browser PDF viewer is
// driven through #page=/zoom= fragment params, and images get transform
// zoom/pan. Offline download/share are excluded on web.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize,
  Minus,
  Moon,
  Plus,
  Rows3,
  Columns3,
  Sun,
  Sunset,
  X,
} from 'lucide-react'
import { db } from '../lib/db'
import { tr, usePreferences } from '../lib/preferences'
import { buildNoteContentJson, toggleSavedItem } from '../lib/savedItems'
import { recordSavedOrQuizActivity } from '../lib/gamification'
import { toLocalizedDigits } from '../lib/courses'
import { slideDownloadId, slideLocalDownloadId } from '../lib/slideViewer'

export interface SlideViewerItem {
  url: string
  title?: string | null
  /** Overrides the Android hash downloadId (keeps an existing save id). */
  downloadId?: string | null
  /** Real document url stored in the bookmark when `url` is a proxy url. */
  saveUrl?: string | null
}

interface SlideViewerDialogProps {
  items: SlideViewerItem[]
  initialIndex?: number
  title?: string
  watermark?: string
  onClose: () => void
  onIndexChange?: (index: number) => void
}

type ReadingTheme = 0 | 1 | 2 // DAY, SEPIA, NIGHT
type ViewMode = 0 | 1 // VERTICAL_SCROLL, HORIZONTAL_SLIDES

const CANVAS_BG: Record<ReadingTheme, string> = {
  0: '#0B1120',
  1: '#1C1917',
  2: '#000000',
}
// Android ColorMatrix: SEPIA diag 0.95/0.89/0.76 offsets 18/12/0,
// NIGHT invert RGB with +255 offset (SVG feColorMatrix equivalents).
const CONTENT_FILTER: Record<ReadingTheme, string> = {
  0: 'none',
  1: 'url(#mb-reader-sepia)',
  2: 'url(#mb-reader-night)',
}

function storedOrdinal(key: string, max: number): number {
  const value = Number(localStorage.getItem(key) ?? 0)
  return Number.isFinite(value) ? Math.min(Math.max(Math.trunc(value), 0), max) : 0
}

function isImageUrl(url: string): boolean {
  return /\.(png|jpe?g|webp|gif|bmp|svg)(\?|#|$)/i.test(url)
}
function isPdfUrl(url: string): boolean {
  return /\.pdf(\?|#|$)/i.test(url)
}

export default function SlideViewerDialog({
  items,
  initialIndex = 0,
  title = '',
  watermark = '',
  onClose,
  onIndexChange,
}: SlideViewerDialogProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const containerRef = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(() =>
    Math.min(Math.max(initialIndex, 0), Math.max(items.length - 1, 0)),
  )
  const [theme, setTheme] = useState<ReadingTheme>(() => storedOrdinal('pref_reading_theme', 2) as ReadingTheme)
  const [viewMode, setViewMode] = useState<ViewMode>(() => storedOrdinal('pref_view_mode', 1) as ViewMode)
  const [page, setPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [pdfZoom, setPdfZoom] = useState<number | null>(null)
  const [imageScale, setImageScale] = useState(1)
  const [imagePan, setImagePan] = useState({ x: 0, y: 0 })
  const [bookmarked, setBookmarked] = useState(false)
  const [message, setMessage] = useState('')
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null)

  const item = items[index]
  // Android hashes/saves the exact title passed in; display falls back
  // only when blank.
  const rawTitle = item?.title ?? title
  const itemTitle = rawTitle.trim()
    ? rawTitle
    : tr(language, 'Lecture Notes', 'লেকচার নোট')
  const downloadId = useMemo(() => {
    if (!item) return ''
    if (item.downloadId) return item.downloadId
    const remote =
      item.saveUrl && /^https?:\/\//i.test(item.saveUrl)
        ? item.saveUrl
        : /^https?:\/\//i.test(item.url)
          ? item.url
          : null
    return remote
      ? slideDownloadId(remote, rawTitle)
      : slideLocalDownloadId(item.url, rawTitle)
  }, [item, rawTitle])
  const bookmarkId = `note_${downloadId}`
  const image = item ? isImageUrl(item.url) : false
  const pdf = item ? isPdfUrl(item.url) : false

  // Restore last-read page (Android last_page_<downloadId>, 0-based) and
  // bookmark state whenever the shown document changes.
  useEffect(() => {
    if (!downloadId) return
    const savedPage = Number(localStorage.getItem(`last_page_${downloadId}`) ?? 0)
    const restored = Number.isFinite(savedPage) && savedPage > 0 ? Math.trunc(savedPage) + 1 : 1
    setPage(restored)
    setPageInput(String(restored))
    setPdfZoom(null)
    setImageScale(1)
    setImagePan({ x: 0, y: 0 })
    setMessage('')
    let cancelled = false
    void db.savedItems
      .get(bookmarkId)
      .then((saved) => {
        if (!cancelled) setBookmarked(Boolean(saved))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [bookmarkId, downloadId])

  useEffect(() => {
    localStorage.setItem('pref_reading_theme', String(theme))
    localStorage.setItem('pref_view_mode', String(viewMode))
  }, [theme, viewMode])

  // Persist last page debounced 300ms, immediately on dispose.
  const lastPageRef = useRef<{ id: string; page: number } | null>(null)
  useEffect(() => {
    if (!downloadId || !pdf) return
    lastPageRef.current = { id: downloadId, page }
    const timer = window.setTimeout(() => {
      localStorage.setItem(
        `last_page_${downloadId}`,
        String(Math.max(page - 1, 0)),
      )
    }, 300)
    return () => window.clearTimeout(timer)
  }, [downloadId, page, pdf])
  useEffect(
    () => () => {
      const last = lastPageRef.current
      if (last) {
        localStorage.setItem(
          `last_page_${last.id}`,
          String(Math.max(last.page - 1, 0)),
        )
      }
    },
    [],
  )

  // Android keepScreenOn while reading.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let released = false
    navigator.wakeLock
      ?.request('screen')
      .then((sentinel) => {
        if (released) void sentinel.release().catch(() => undefined)
        else lock = sentinel
      })
      .catch(() => undefined)
    return () => {
      released = true
      void lock?.release().catch(() => undefined)
    }
  }, [])

  const goToIndex = useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(next, 0), items.length - 1)
      setIndex(clamped)
      onIndexChange?.(clamped)
    },
    [items.length, onIndexChange],
  )

  const zoomBy = useCallback(
    (delta: number) => {
      if (image) {
        setImageScale((current) => {
          const next = Math.min(Math.max(current + delta / 100, 1), 4)
          if (next <= 1) setImagePan({ x: 0, y: 0 })
          return next
        })
      } else {
        setPdfZoom((current) => Math.min(Math.max((current ?? 100) + delta, 100), 400))
      }
    },
    [image],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowRight') {
        if (pdf && viewMode === 1) setPage((current) => current + 1)
        else if (items.length > 1) goToIndex(index + 1)
      } else if (event.key === 'ArrowLeft') {
        if (pdf && viewMode === 1) setPage((current) => Math.max(current - 1, 1))
        else if (items.length > 1) goToIndex(index - 1)
      } else if (event.key === '+' || event.key === '=') zoomBy(25)
      else if (event.key === '-') zoomBy(-25)
      else if (event.key === '0') {
        setPdfZoom(null)
        setImageScale(1)
        setImagePan({ x: 0, y: 0 })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [goToIndex, index, items.length, onClose, pdf, viewMode, zoomBy])

  if (!item) return null

  const toggleBookmark = async () => {
    const nowSaved = await toggleSavedItem({
      id: bookmarkId,
      type: 'NOTE',
      title: itemTitle,
      subtitle: tr(language, 'Lecture Notes & Slides', 'লেকচার নোট ও স্লাইড'),
      contentJson: buildNoteContentJson({
        url: item.saveUrl || item.url,
        pdfTitle: rawTitle,
      }),
      timestamp: Date.now(),
    })
    setBookmarked(nowSaved)
    if (nowSaved) recordSavedOrQuizActivity()
    setMessage(
      nowSaved
        ? tr(language, 'Lecture note saved', 'লেকচার নোটটি সংরক্ষিত হয়েছে')
        : tr(language, 'Removed from saved', 'সংরক্ষণ থেকে সরানো হয়েছে'),
    )
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
      queryClient.invalidateQueries({ queryKey: ['gamification-stats'] }),
    ])
  }

  const pdfSrc = (() => {
    const zoom = pdfZoom !== null ? String(pdfZoom) : viewMode === 1 ? 'page-fit' : 'page-width'
    const base = item.url.split('#')[0]
    return `${base}#page=${page}&zoom=${zoom}`
  })()

  const zoomLabel = image
    ? `${toLocalizedDigits(Math.round(imageScale * 100), language)}%`
    : pdfZoom !== null
      ? `${toLocalizedDigits(pdfZoom, language)}%`
      : tr(language, 'Fit', 'ফিট')

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col text-white"
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={itemTitle}
      style={{ background: CANVAS_BG[theme] }}
    >
      <svg aria-hidden="true" className="absolute h-0 w-0">
        <defs>
          <filter id="mb-reader-sepia">
            <feColorMatrix
              type="matrix"
              values="0.95 0 0 0 0.0706 0 0.89 0 0 0.0471 0 0 0.76 0 0 0 0 0 1 0"
            />
          </filter>
          <filter id="mb-reader-night">
            <feColorMatrix
              type="matrix"
              values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0"
            />
          </filter>
        </defs>
      </svg>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <button
          aria-label={tr(language, 'Close', 'বন্ধ করুন')}
          className="rounded-full bg-white/10 p-2.5 transition hover:bg-white/20"
          onClick={onClose}
          type="button"
        >
          <X size={19} />
        </button>
        <h4 className="font-display min-w-0 flex-1 truncate text-base font-extrabold sm:text-lg">
          {itemTitle}
        </h4>
        {items.length > 1 && (
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold">
            {toLocalizedDigits(index + 1, language)} /{' '}
            {toLocalizedDigits(items.length, language)}
          </span>
        )}
        {pdf && (
          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold">
            {tr(language, 'Page', 'পৃষ্ঠা')} {toLocalizedDigits(page, language)}
          </span>
        )}
        <button
          aria-label={bookmarked ? tr(language, 'Remove bookmark', 'সংরক্ষণ থেকে সরান') : tr(language, 'Save note', 'নোট সংরক্ষণ করুন')}
          className="rounded-full bg-white/10 p-2.5 transition hover:bg-white/20"
          onClick={() => void toggleBookmark()}
          type="button"
        >
          {bookmarked ? <BookmarkCheck className="text-amber-400" size={19} /> : <Bookmark size={19} />}
        </button>
        <button
          aria-label={tr(language, 'Reading theme', 'পড়ার থিম')}
          className="rounded-full bg-white/10 p-2.5 transition hover:bg-white/20"
          onClick={() => setTheme(((theme + 1) % 3) as ReadingTheme)}
          type="button"
        >
          {theme === 0 ? <Sun size={19} /> : theme === 1 ? <Sunset size={19} /> : <Moon size={19} />}
        </button>
        {pdf && (
          <button
            aria-label={viewMode === 0 ? tr(language, 'Slide view', 'স্লাইড ভিউ') : tr(language, 'Scroll view', 'স্ক্রল ভিউ')}
            className="rounded-full bg-white/10 p-2.5 transition hover:bg-white/20"
            onClick={() => setViewMode(viewMode === 0 ? 1 : 0)}
            type="button"
          >
            {viewMode === 0 ? <Columns3 size={19} /> : <Rows3 size={19} />}
          </button>
        )}
        <button
          aria-label={tr(language, 'Fullscreen', 'ফুলস্ক্রিন')}
          className="rounded-full bg-white/10 p-2.5 transition hover:bg-white/20"
          onClick={() => {
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
            else void containerRef.current?.requestFullscreen().catch(() => undefined)
          }}
          type="button"
        >
          <Maximize size={19} />
        </button>
        <a
          aria-label={tr(language, 'Open in new tab', 'নতুন ট্যাবে খুলুন')}
          className="rounded-full bg-white/10 p-2.5 transition hover:bg-white/20"
          href={item.url}
          rel="noreferrer"
          target="_blank"
        >
          <ExternalLink size={19} />
        </a>
      </div>

      {message && (
        <p className="mx-4 mb-2 rounded-2xl bg-sky-500/20 px-4 py-2 text-sm font-bold text-sky-200">
          {message}
        </p>
      )}

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {image ? (
          <div
            className={`grid h-full place-items-center overflow-hidden ${imageScale > 1 ? 'cursor-grab active:cursor-grabbing' : ''}`}
            onDoubleClick={() => {
              // Android double-tap: <1.5 -> 2.2, <2.8 -> 3.2, else 1.
              setImageScale((current) =>
                current < 1.5 ? 2.2 : current < 2.8 ? 3.2 : 1,
              )
              setImagePan({ x: 0, y: 0 })
            }}
            onPointerDown={(event) => {
              if (imageScale <= 1) return
              dragRef.current = {
                startX: event.clientX,
                startY: event.clientY,
                panX: imagePan.x,
                panY: imagePan.y,
              }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current
              if (!drag) return
              const rect = event.currentTarget.getBoundingClientRect()
              const maxX = (rect.width * (imageScale - 1)) / 2
              const maxY = (rect.height * (imageScale - 1)) / 2
              setImagePan({
                x: Math.min(
                  Math.max(drag.panX + event.clientX - drag.startX, -maxX),
                  maxX,
                ),
                y: Math.min(
                  Math.max(drag.panY + event.clientY - drag.startY, -maxY),
                  maxY,
                ),
              })
            }}
            onPointerUp={() => {
              dragRef.current = null
            }}
          >
            <img
              alt={itemTitle}
              className="max-h-full max-w-full select-none object-contain"
              draggable={false}
              src={item.url}
              style={{
                transform: `translate(${imagePan.x}px, ${imagePan.y}px) scale(${imageScale})`,
                filter: CONTENT_FILTER[theme],
              }}
            />
          </div>
        ) : (
          <iframe
            className="h-full w-full bg-white"
            key={`${item.url}-${page}-${pdfZoom ?? 'fit'}-${viewMode}`}
            src={pdf ? pdfSrc : item.url}
            style={{ filter: CONTENT_FILTER[theme] }}
            title={itemTitle}
          />
        )}
        {watermark && (
          <div className="pointer-events-none absolute right-4 top-4 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80 backdrop-blur">
            {watermark}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-3">
        {items.length > 1 && (
          <>
            <button
              aria-label={tr(language, 'Previous file', 'আগের ফাইল')}
              className="rounded-full bg-white/10 p-2.5 disabled:opacity-40"
              disabled={index === 0}
              onClick={() => goToIndex(index - 1)}
              type="button"
            >
              <ChevronLeft size={19} />
            </button>
            <button
              aria-label={tr(language, 'Next file', 'পরের ফাইল')}
              className="rounded-full bg-white/10 p-2.5 disabled:opacity-40"
              disabled={index >= items.length - 1}
              onClick={() => goToIndex(index + 1)}
              type="button"
            >
              <ChevronRight size={19} />
            </button>
            <span className="mx-1 h-6 w-px bg-white/20" />
          </>
        )}
        {pdf && (
          <>
            <button
              aria-label={tr(language, 'Previous page', 'আগের পৃষ্ঠা')}
              className="rounded-full bg-white/10 p-2.5 disabled:opacity-40"
              disabled={page <= 1}
              onClick={() => {
                setPage((current) => Math.max(current - 1, 1))
                setPageInput(String(Math.max(page - 1, 1)))
              }}
              type="button"
            >
              <ChevronLeft size={19} />
            </button>
            <input
              aria-label={tr(language, 'Page number', 'পৃষ্ঠা নম্বর')}
              className="w-16 rounded-full bg-white/10 px-3 py-2 text-center text-sm font-extrabold outline-none"
              inputMode="numeric"
              min={1}
              onChange={(event) => setPageInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                const next = Math.max(Math.trunc(Number(pageInput)) || 1, 1)
                setPage(next)
                setPageInput(String(next))
              }}
              type="number"
              value={pageInput}
            />
            <button
              aria-label={tr(language, 'Next page', 'পরের পৃষ্ঠা')}
              className="rounded-full bg-white/10 p-2.5"
              onClick={() => {
                setPage(page + 1)
                setPageInput(String(page + 1))
              }}
              type="button"
            >
              <ChevronRight size={19} />
            </button>
            <span className="mx-1 h-6 w-px bg-white/20" />
          </>
        )}
        <button
          aria-label={tr(language, 'Zoom out', 'ছোট করুন')}
          className="rounded-full bg-white/10 p-2.5"
          onClick={() => zoomBy(-25)}
          type="button"
        >
          <Minus size={19} />
        </button>
        <button
          className="min-w-16 rounded-full bg-white/10 px-3 py-2 text-sm font-extrabold"
          onClick={() => {
            setPdfZoom(null)
            setImageScale(1)
            setImagePan({ x: 0, y: 0 })
          }}
          type="button"
        >
          {zoomLabel}
        </button>
        <button
          aria-label={tr(language, 'Zoom in', 'বড় করুন')}
          className="rounded-full bg-white/10 p-2.5"
          onClick={() => zoomBy(25)}
          type="button"
        >
          <Plus size={19} />
        </button>
      </div>
    </div>
  )
}
