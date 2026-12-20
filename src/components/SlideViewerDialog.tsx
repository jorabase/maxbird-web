// Web port of MaxBirdN ui/components/SlideViewerDialog.kt +
// ui/screens/PdfViewerScreen.kt (browser limits apply): full-screen
// PDF/image viewer that replaces the underlying view, with bookmark
// (note_<downloadId>), reading theme (DAY/SEPIA/NIGHT), view mode
// (vertical scroll / horizontal slides), per-PDF last-page restore with
// the Android "Resumed at Page X" banner, jump-to-page dialog,
// permission-gated share sheet and keep-screen-on. Android renders pages
// natively (page count, thumbnails, scrubber, pinch zoom); on web the
// browser PDF viewer is driven through #page=/zoom= fragment params, so
// the total page count is unknown here and thumbnails/scrubber/last-page
// cannot be shown honestly. Images get transform zoom/pan. Offline
// download is excluded on web.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns3,
  Copy,
  History,
  Maximize,
  Minus,
  Moon,
  Plus,
  Rows3,
  Send,
  Share2,
  Sun,
  X,
} from 'lucide-react'
import { db } from '../lib/db'
import { checkDeviceAccess } from '../lib/access'
import { tr, usePreferences } from '../lib/preferences'
import { buildNoteContentJson, toggleSavedItem } from '../lib/savedItems'
import { toLocalizedDigits } from '../lib/courses'
import {
  normalizePageInput,
  slideDownloadId,
  slideLocalDownloadId,
  slideRemoteCandidateUrl,
} from '../lib/slideViewer'

export interface SlideViewerItem {
  url: string
  title?: string | null
  /** Overrides the Android hash downloadId (keeps an existing save id). */
  downloadId?: string | null
  /** initialRemoteUrl: used only when `url` itself is not http(s). */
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
  const [pdfZoom, setPdfZoom] = useState<number | null>(null)
  const [imageScale, setImageScale] = useState(1)
  const [imagePan, setImagePan] = useState({ x: 0, y: 0 })
  const [bookmarked, setBookmarked] = useState(false)
  const [message, setMessage] = useState('')
  const [canShare, setCanShare] = useState(false)
  const [showShareSheet, setShowShareSheet] = useState(false)
  const [showJumpDialog, setShowJumpDialog] = useState(false)
  const [jumpInput, setJumpInput] = useState('1')
  const [resumedPage, setResumedPage] = useState(0)
  const [loadedKey, setLoadedKey] = useState('')
  const [errorKey, setErrorKey] = useState('')
  const [retryNonce, setRetryNonce] = useState(0)
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null)

  // Keep index inside the item list if the caller swaps items, and follow
  // a caller-driven initialIndex change (Android opens a fresh dialog).
  const prevInitialRef = useRef(initialIndex)
  useEffect(() => {
    if (prevInitialRef.current !== initialIndex) {
      prevInitialRef.current = initialIndex
      setIndex(Math.min(Math.max(initialIndex, 0), Math.max(items.length - 1, 0)))
    } else if (index > items.length - 1) {
      setIndex(Math.max(items.length - 1, 0))
    }
  }, [index, initialIndex, items.length])

  const item = items[index]
  // Android hashes/saves the exact title passed in; the top bar falls back
  // to "Lecture Slides", the saved note to "Lecture Notes".
  const rawTitle = item?.title ?? title
  const itemTitle = rawTitle.trim()
    ? rawTitle
    : tr(language, 'Lecture Slides', 'লেকচার স্লাইড')
  const remoteCandidateUrl = item
    ? slideRemoteCandidateUrl(item.url, item.saveUrl)
    : null
  const downloadId = useMemo(() => {
    if (!item) return ''
    if (item.downloadId) return item.downloadId
    return remoteCandidateUrl
      ? slideDownloadId(remoteCandidateUrl, rawTitle)
      : slideLocalDownloadId(item.url, rawTitle)
  }, [item, rawTitle, remoteCandidateUrl])
  const bookmarkId = `note_${downloadId}`
  const image = item ? isImageUrl(item.url) : false
  // PdfViewerContent always renders a PDF, whatever the url looks like;
  // only image attachments (web multi-item viewer) are not PDFs.
  const pdf = Boolean(item) && !image
  const contentKey = item ? `${item.url}#${retryNonce}` : ''

  // Restore last-read page (Android last_page_<downloadId>, 0-based) and
  // bookmark state whenever the shown document changes.
  useEffect(() => {
    if (!downloadId) return
    const savedPage = Number(localStorage.getItem(`last_page_${downloadId}`) ?? 0)
    const restored =
      Number.isFinite(savedPage) && savedPage > 0 ? Math.trunc(savedPage) + 1 : 1
    setPage(restored)
    setResumedPage(restored > 1 ? restored : 0)
    setPdfZoom(null)
    setImageScale(1)
    setImagePan({ x: 0, y: 0 })
    setMessage('')
    setShowShareSheet(false)
    setShowJumpDialog(false)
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

  // Android "Resumed at Page X" banner auto-hides after 2800ms.
  useEffect(() => {
    if (!resumedPage) return
    const timer = window.setTimeout(() => setResumedPage(0), 2800)
    return () => window.clearTimeout(timer)
  }, [resumedPage])

  // Toast-style message auto-clears like the Android Toast.
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 2800)
    return () => window.clearTimeout(timer)
  }, [message])

  // Share is gated by the server-verified can_view_profiles permission,
  // re-checked on open exactly like PdfViewerContent; default is false.
  useEffect(() => {
    let cancelled = false
    setCanShare(false)
    void checkDeviceAccess()
      .then((result) => {
        if (!cancelled) setCanShare(result.can_view_profiles === true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [item?.url])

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

  // Android keepScreenOn while reading; also lock body scroll so the
  // replaced view behind never scrolls under the viewer.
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
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      released = true
      void lock?.release().catch(() => undefined)
      document.body.style.overflow = previousOverflow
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

  const goToPage = useCallback((next: number) => {
    setPage(Math.max(Math.trunc(next) || 1, 1))
  }, [])

  const zoomBy = useCallback(
    (delta: number) => {
      if (image) {
        setImageScale((current) => {
          const next = Math.min(Math.max(current + delta / 100, 1), 4)
          if (next <= 1.01) setImagePan({ x: 0, y: 0 })
          return next
        })
      } else {
        setPdfZoom((current) =>
          Math.min(Math.max((current ?? 100) + delta, 100), 400),
        )
      }
    },
    [image],
  )

  const resetZoom = useCallback(() => {
    setPdfZoom(null)
    setImageScale(1)
    setImagePan({ x: 0, y: 0 })
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable
      if (event.key === 'Escape') {
        if (showJumpDialog) setShowJumpDialog(false)
        else if (showShareSheet) setShowShareSheet(false)
        else onClose()
        return
      }
      if (typing) return
      if (event.key === 'ArrowRight') {
        if (pdf && viewMode === 1) goToPage(page + 1)
        else if (items.length > 1) goToIndex(index + 1)
      } else if (event.key === 'ArrowLeft') {
        if (pdf && viewMode === 1) goToPage(page - 1)
        else if (items.length > 1) goToIndex(index - 1)
      } else if (event.key === '+' || event.key === '=') zoomBy(25)
      else if (event.key === '-') zoomBy(-25)
      else if (event.key === '0') resetZoom()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    goToIndex,
    goToPage,
    index,
    items.length,
    onClose,
    page,
    pdf,
    resetZoom,
    showJumpDialog,
    showShareSheet,
    viewMode,
    zoomBy,
  ])

  if (!item) return null

  const toggleBookmark = async () => {
    const nowSaved = await toggleSavedItem({
      id: bookmarkId,
      type: 'NOTE',
      title: rawTitle.trim()
        ? rawTitle
        : tr(language, 'Lecture Notes', 'লেকচার নোট'),
      subtitle: tr(language, 'Lecture Notes & Slides', 'লেকচার নোট ও স্লাইড'),
      contentJson: buildNoteContentJson({
        // Android targetUrl = remoteCandidateUrl ?: slideUrl.
        url: remoteCandidateUrl ?? item.url,
        pdfTitle: rawTitle,
      }),
      timestamp: Date.now(),
    })
    setBookmarked(nowSaved)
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

  const shareFile = async () => {
    setShowShareSheet(false)
    if (!canShare) return
    const shareUrl = remoteCandidateUrl ?? new URL(item.url, window.location.href).href
    try {
      if (navigator.share) {
        await navigator.share({ title: rawTitle, url: shareUrl })
      } else {
        await navigator.clipboard.writeText(shareUrl)
        setMessage(
          tr(language, 'PDF link copied to clipboard!', 'পিডিএফ লিংক কপি করা হয়েছে!'),
        )
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      setMessage(
        tr(
          language,
          `Failed to share file: ${error instanceof Error ? error.message : ''}`,
          `ফাইল শেয়ার করতে ব্যর্থ হয়েছে: ${error instanceof Error ? error.message : ''}`,
        ),
      )
    }
  }

  const copyLink = async () => {
    setShowShareSheet(false)
    if (!canShare) return
    if (!remoteCandidateUrl) {
      setMessage(
        tr(
          language,
          'Online link unavailable (local file)',
          'এই ফাইলের অনলাইন লিংক পাওয়া যায়নি (লোকাল ফাইল)',
        ),
      )
      return
    }
    try {
      await navigator.clipboard.writeText(remoteCandidateUrl)
      setMessage(
        tr(language, 'PDF link copied to clipboard!', 'পিডিএফ লিংক কপি করা হয়েছে!'),
      )
    } catch (error) {
      setMessage(
        tr(
          language,
          `Failed to share file: ${error instanceof Error ? error.message : ''}`,
          `ফাইল শেয়ার করতে ব্যর্থ হয়েছে: ${error instanceof Error ? error.message : ''}`,
        ),
      )
    }
  }

  const pdfSrc = (() => {
    const zoom = pdfZoom !== null ? String(pdfZoom) : viewMode === 1 ? 'page-fit' : 'page-width'
    const base = item.url.split('#')[0]
    return `${base}#page=${page}&zoom=${zoom}`
  })()

  const zoomPercent = image ? Math.round(imageScale * 100) : (pdfZoom ?? 100)
  // Android zoom/page pills always use Bengali digits (no tr()).
  const zoomLabel = `${toLocalizedDigits(zoomPercent, 'bn')}%`
  const pageLabel = tr(
    language,
    `Page ${page}`,
    `পৃষ্ঠা ${toLocalizedDigits(page, language)}`,
  )
  const loading = loadedKey !== contentKey && errorKey !== contentKey

  const iconButton =
    'grid h-10 w-10 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/10 disabled:opacity-30'

  return (
    <div
      className="fixed inset-0 z-[80] flex h-dvh flex-col overflow-hidden text-white"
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

      {/* PdfViewerTopBar: row 1 back + title + bookmark/share, row 2 page
          + scrollable tools, so the title never wraps or crushes. */}
      <div
        className="shrink-0 bg-[#0B1120]/95 shadow-lg"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="mx-auto flex w-full max-w-6xl items-center gap-1 px-2 pt-1 sm:px-4">
          <button
            aria-label={tr(language, 'Close', 'বন্ধ করুন')}
            className={iconButton}
            onClick={onClose}
            type="button"
          >
            <ArrowLeft size={21} />
          </button>
          <div className="min-w-0 flex-1 px-1">
            <h4 className="font-display truncate text-[15px] font-extrabold sm:text-base">
              {itemTitle}
            </h4>
            <p className="truncate text-[11px] font-semibold text-slate-400">
              {pdf ? pageLabel : ''}
              {items.length > 1
                ? `${pdf ? ' • ' : ''}${toLocalizedDigits(index + 1, language)} / ${toLocalizedDigits(items.length, language)}`
                : ''}
            </p>
          </div>
          {canShare && (
            <button
              aria-label={tr(language, 'Share', 'শেয়ার করুন')}
              className={iconButton}
              onClick={() => setShowShareSheet(true)}
              type="button"
            >
              <Share2 size={19} />
            </button>
          )}
          <button
            aria-label={
              bookmarked
                ? tr(language, 'Remove bookmark', 'সংরক্ষণ থেকে সরান')
                : tr(language, 'Save note', 'নোট সংরক্ষণ করুন')
            }
            aria-pressed={bookmarked}
            className={iconButton}
            onClick={() => void toggleBookmark()}
            type="button"
          >
            {bookmarked ? (
              <BookmarkCheck className="text-amber-500" size={19} />
            ) : (
              <Bookmark size={19} />
            )}
          </button>
        </div>
        <div className="mx-auto flex w-full max-w-6xl items-center gap-1 overflow-x-auto px-3 pb-1.5 pt-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-5">
          {pdf && (
            <button
              aria-label={
                viewMode === 0
                  ? tr(language, 'Slide mode', 'স্লাইড মোড')
                  : tr(language, 'Scroll mode', 'স্ক্রল মোড')
              }
              className={`${iconButton} ${viewMode === 1 ? 'text-sky-400' : ''}`}
              onClick={() => setViewMode(viewMode === 0 ? 1 : 0)}
              type="button"
            >
              {viewMode === 0 ? <Columns3 size={19} /> : <Rows3 size={19} />}
            </button>
          )}
          <button
            aria-label={tr(language, 'Reading theme', 'রিডিং থিম')}
            className={`${iconButton} ${
              theme === 0
                ? 'text-amber-400'
                : theme === 1
                  ? 'text-amber-200'
                  : 'text-blue-300'
            }`}
            onClick={() => setTheme(((theme + 1) % 3) as ReadingTheme)}
            type="button"
          >
            {theme === 0 ? (
              <Sun size={19} />
            ) : theme === 1 ? (
              <BookOpen size={19} />
            ) : (
              <Moon size={19} />
            )}
          </button>
          <button
            aria-label={tr(language, 'Fullscreen', 'ফুলস্ক্রিন')}
            className={iconButton}
            onClick={() => {
              if (document.fullscreenElement)
                void document.exitFullscreen().catch(() => undefined)
              else
                void containerRef.current
                  ?.requestFullscreen()
                  .catch(() => undefined)
            }}
            type="button"
          >
            <Maximize size={19} />
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {image ? (
          <div
            className={`grid h-full place-items-center overflow-hidden ${
              imageScale > 1 ? 'cursor-grab touch-none active:cursor-grabbing' : ''
            }`}
            onDoubleClick={(event) => {
              // Android double-tap: <1.5 -> 2.2, <2.8 -> 3.2, else 1,
              // zooming toward the tapped focal point.
              const rect = event.currentTarget.getBoundingClientRect()
              const nextScale =
                imageScale < 1.5 ? 2.2 : imageScale < 2.8 ? 3.2 : 1
              if (nextScale <= 1.01) {
                resetZoom()
                return
              }
              const ratio = nextScale / imageScale
              const focusX = event.clientX - rect.left - rect.width / 2
              const focusY = event.clientY - rect.top - rect.height / 2
              const maxX = (rect.width * (nextScale - 1)) / 2
              const maxY = (rect.height * (nextScale - 1)) / 2
              setImageScale(nextScale)
              setImagePan({
                x: Math.min(
                  Math.max((imagePan.x - focusX) * ratio + focusX, -maxX),
                  maxX,
                ),
                y: Math.min(
                  Math.max((imagePan.y - focusY) * ratio + focusY, -maxY),
                  maxY,
                ),
              })
            }}
            onPointerCancel={() => {
              dragRef.current = null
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
            onWheel={(event) => {
              if (event.ctrlKey || event.metaKey) {
                event.preventDefault()
                zoomBy(event.deltaY < 0 ? 25 : -25)
              }
            }}
          >
            <img
              alt={itemTitle}
              className="max-h-full max-w-full select-none object-contain"
              draggable={false}
              onError={() => setErrorKey(contentKey)}
              onLoad={() => setLoadedKey(contentKey)}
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
            key={`${item.url}-${page}-${pdfZoom ?? 'fit'}-${viewMode}-${retryNonce}`}
            onLoad={() => setLoadedKey(contentKey)}
            src={pdfSrc}
            style={{ filter: CONTENT_FILTER[theme] }}
            title={itemTitle}
          />
        )}

        {loading && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0F172A] p-6 text-center shadow-xl">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-[3px] border-sky-400/25 border-t-sky-400" />
              <p className="mt-4 font-bold">
                {image
                  ? itemTitle
                  : tr(language, 'Preparing PDF...', 'পিডিএফ প্রস্তুত হচ্ছে...')}
              </p>
              {!image && (
                <p className="mt-1 line-clamp-2 text-sm text-white/70">{itemTitle}</p>
              )}
            </div>
          </div>
        )}
        {errorKey === contentKey && (
          <div className="absolute inset-0 grid place-items-center p-6">
            <div className="w-full max-w-sm rounded-2xl border border-red-500/30 bg-[#0F172A] p-6 text-center shadow-xl">
              <p className="font-bold">
                {tr(language, 'Unable to open PDF', 'পিডিএফ ভিউ করতে সমস্যা হয়েছে')}
              </p>
              <p className="mt-1 break-words text-sm text-white/70">{itemTitle}</p>
              <button
                className="mt-5 rounded-full bg-sky-600 px-5 py-2.5 font-bold"
                onClick={() => {
                  setErrorKey('')
                  setLoadedKey('')
                  setRetryNonce((current) => current + 1)
                }}
                type="button"
              >
                {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
              </button>
            </div>
          </div>
        )}

        {resumedPage > 1 && pdf && (
          <div className="absolute left-1/2 top-3 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-sky-400/40 bg-[#0F172A]/95 py-1 pl-3 pr-1.5 shadow-xl">
            <History className="shrink-0 text-sky-400" size={15} />
            <span className="truncate text-xs font-semibold">
              {tr(
                language,
                `Resumed at Page ${resumedPage}`,
                `পৃষ্ঠা ${toLocalizedDigits(resumedPage, language)} থেকে শুরু হয়েছে`,
              )}
            </span>
            <button
              className="shrink-0 rounded-full bg-sky-400/20 px-3 py-1 text-xs font-bold text-sky-300"
              onClick={() => {
                setResumedPage(0)
                goToPage(1)
              }}
              type="button"
            >
              {tr(language, 'Page 1', '১ম পৃষ্ঠা')}
            </button>
          </div>
        )}

        {message && (
          <p className="absolute bottom-3 left-1/2 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-full bg-[#0F172A]/95 px-4 py-2 text-center text-sm font-bold text-sky-200 shadow-xl">
            {message}
          </p>
        )}
        {watermark && (
          <div className="pointer-events-none absolute right-4 top-4 max-w-[45%] truncate rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80 backdrop-blur">
            {watermark}
          </div>
        )}
      </div>

      {/* Bottom HUD: zoom + page navigation, one scrollable row that
          never overflows on mobile and centres on desktop. */}
      <div
        className="shrink-0 px-3 pt-2"
        style={{
          paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        <div className="mx-auto flex w-fit max-w-full items-center gap-0.5 overflow-x-auto rounded-3xl border border-white/15 bg-[#0B1120]/95 px-2 py-1.5 shadow-xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.length > 1 && (
            <>
              <button
                aria-label={tr(language, 'Previous file', 'আগের ফাইল')}
                className={iconButton}
                disabled={index === 0}
                onClick={() => goToIndex(index - 1)}
                type="button"
              >
                <ChevronLeft size={20} />
              </button>
              <button
                aria-label={tr(language, 'Next file', 'পরের ফাইল')}
                className={iconButton}
                disabled={index >= items.length - 1}
                onClick={() => goToIndex(index + 1)}
                type="button"
              >
                <ChevronRight size={20} />
              </button>
              <span className="mx-1 h-5 w-px shrink-0 bg-white/20" />
            </>
          )}
          <button
            aria-label={tr(language, 'Zoom out', 'জুম আউট')}
            className={iconButton}
            disabled={zoomPercent <= 101}
            onClick={() => zoomBy(-25)}
            type="button"
          >
            <Minus size={20} />
          </button>
          <button
            aria-label={zoomLabel}
            className={`min-w-14 shrink-0 rounded-[10px] px-2 py-1.5 text-xs font-bold ${
              zoomPercent > 105
                ? 'bg-sky-700/35 text-sky-400'
                : 'bg-white/10 text-white/90'
            }`}
            onClick={resetZoom}
            type="button"
          >
            {zoomLabel}
          </button>
          <button
            aria-label={tr(language, 'Zoom in', 'জুম ইন')}
            className={iconButton}
            disabled={zoomPercent >= 400}
            onClick={() => zoomBy(25)}
            type="button"
          >
            <Plus size={20} />
          </button>
          {pdf && (
            <>
              <span className="mx-1 h-5 w-px shrink-0 bg-white/20" />
              <button
                aria-label={tr(language, 'Previous page', 'আগের পৃষ্ঠা')}
                className={iconButton}
                disabled={page <= 1}
                onClick={() => goToPage(page - 1)}
                type="button"
              >
                {viewMode === 0 ? <ChevronUp size={22} /> : <ChevronLeft size={22} />}
              </button>
              <button
                aria-label={tr(language, 'Jump to Page', 'পৃষ্ঠা পরিবর্তন')}
                className="shrink-0 rounded-[14px] border border-sky-400/40 bg-slate-800 px-3 py-1.5 text-[13px] font-bold"
                onClick={() => {
                  setJumpInput(String(page))
                  setShowJumpDialog(true)
                }}
                type="button"
              >
                {toLocalizedDigits(page, 'bn')}
              </button>
              <button
                aria-label={tr(language, 'Next page', 'পরের পৃষ্ঠা')}
                className={iconButton}
                onClick={() => goToPage(page + 1)}
                type="button"
              >
                {viewMode === 0 ? (
                  <ChevronDown size={22} />
                ) : (
                  <ChevronRight size={22} />
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {showJumpDialog && (
        <div
          className="absolute inset-0 z-10 grid place-items-center bg-black/60 p-4"
          onClick={() => setShowJumpDialog(false)}
          role="presentation"
        >
          <div
            aria-label={tr(language, 'Jump to Page', 'পৃষ্ঠা পরিবর্তন')}
            className="w-full max-w-sm rounded-3xl bg-[#0F172A] p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <h5 className="font-display text-base font-extrabold">
              {tr(language, 'Jump to Page', 'পৃষ্ঠা পরিবর্তন')}
            </h5>
            <input
              aria-label={tr(language, 'Jump to Page', 'পৃষ্ঠা পরিবর্তন')}
              autoFocus
              className="mt-4 w-full rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-center text-lg font-extrabold outline-none focus:border-sky-400"
              inputMode="numeric"
              onChange={(event) =>
                setJumpInput(normalizePageInput(event.target.value))
              }
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                const target = Number.parseInt(jumpInput, 10)
                setShowJumpDialog(false)
                if (Number.isFinite(target) && target >= 1) goToPage(target)
              }}
              value={jumpInput}
            />
            <button
              className="mt-3 w-full rounded-2xl bg-white/10 px-4 py-2.5 text-sm font-bold"
              onClick={() => {
                setShowJumpDialog(false)
                goToPage(1)
              }}
              type="button"
            >
              {tr(language, 'First Page', 'প্রথম পৃষ্ঠা')}
            </button>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                className="rounded-full px-4 py-2.5 font-bold text-sky-300"
                onClick={() => setShowJumpDialog(false)}
                type="button"
              >
                {tr(language, 'Cancel', 'বাতিল')}
              </button>
              <button
                className="rounded-full bg-sky-600 px-5 py-2.5 font-extrabold"
                onClick={() => {
                  const target = Number.parseInt(jumpInput, 10)
                  setShowJumpDialog(false)
                  // Android: an out-of-range entry just dismisses.
                  if (Number.isFinite(target) && target >= 1) goToPage(target)
                }}
                type="button"
              >
                {tr(language, 'Go', 'যান')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showShareSheet && canShare && (
        <div
          className="absolute inset-0 z-10 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
          onClick={() => setShowShareSheet(false)}
          role="presentation"
        >
          <div
            aria-label={tr(language, 'Share PDF', 'পিডিএফ শেয়ার')}
            className="w-full max-w-md rounded-t-3xl bg-[#0F172A] p-5 shadow-2xl sm:rounded-3xl"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            style={{
              paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
            }}
          >
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h5 className="font-display text-lg font-extrabold">
                  {tr(language, 'Share PDF', 'পিডিএফ শেয়ার')}
                </h5>
                <p className="truncate text-sm text-white/70">
                  {rawTitle.trim()
                    ? rawTitle
                    : tr(language, 'PDF Lecture File', 'পিডিএফ লেকচার ফাইল')}
                </p>
              </div>
              <button
                aria-label={tr(language, 'Close', 'বন্ধ করুন')}
                className={iconButton}
                onClick={() => setShowShareSheet(false)}
                type="button"
              >
                <X size={19} />
              </button>
            </div>
            <button
              className="mt-5 flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-slate-800 p-4 text-left"
              onClick={() => void shareFile()}
              type="button"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-400/15 text-sky-400">
                <Send size={21} />
              </span>
              <span className="min-w-0">
                <span className="block font-bold">
                  {tr(language, 'Share File', 'ফাইল পাঠান')}
                </span>
                <span className="block text-xs text-white/65">
                  {tr(
                    language,
                    'Send PDF directly via WhatsApp, Telegram, or other apps',
                    'হোয়াটসঅ্যাপ, টেলিগ্রাম বা অন্য অ্যাপে সরাসরি পাঠান',
                  )}
                </span>
              </span>
            </button>
            <button
              className="mt-3 flex w-full items-center gap-3.5 rounded-2xl border border-white/10 bg-slate-800 p-4 text-left"
              onClick={() => void copyLink()}
              type="button"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-400/15 text-emerald-400">
                <Copy size={20} />
              </span>
              <span className="min-w-0">
                <span className="block font-bold">
                  {tr(language, 'Copy Link', 'লিংক কপি করুন')}
                </span>
                <span className="block text-xs text-white/65">
                  {tr(
                    language,
                    'Copy the direct PDF download link',
                    'পিডিএফ ডাউনলোডের লিংকটি কপি করুন',
                  )}
                </span>
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
