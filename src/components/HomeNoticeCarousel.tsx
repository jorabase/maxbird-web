import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Loader2, Megaphone } from 'lucide-react'
import { safeNoticeUrl, type AppNotice } from '../lib/notices'
import { tr, usePreferences } from '../lib/preferences'

/**
 * notice/HomeNoticeCarousel.kt: ONE full-width banner at a time
 * (16:4.8), auto-cycling every 6s with wrap-around, animated dots,
 * bottom scrim with title + action pill, gradient fallback banner.
 * Web pauses auto-play on hover/focus/drag/hidden tab/reduced motion.
 */
export default function HomeNoticeCarousel({
  notices,
  onNoticeClick,
}: {
  notices: AppNotice[]
  onNoticeClick: (notice: AppNotice) => void
}) {
  const { language } = usePreferences()
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [hidden, setHidden] = useState(() => document.hidden)
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set())
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set())
  const dragStartX = useRef<number | null>(null)
  const draggedRef = useRef(false)

  const count = notices.length
  const current = count === 0 ? 0 : Math.min(index, count - 1)

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (count <= 1 || paused || dragging || hidden) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setTimeout(() => {
      setIndex((value) => (Math.min(value, count - 1) + 1) % count)
    }, 6000)
    return () => window.clearTimeout(timer)
  }, [count, current, paused, dragging, hidden])

  if (count === 0) return null

  const goTo = (next: number) => setIndex(((next % count) + count) % count)

  const pill = (notice: AppNotice, fallback: boolean) => (
    <span
      className={`inline-flex max-w-[38%] shrink-0 items-center gap-1 rounded-md border border-white/35 px-1.5 py-[2.5px] text-[10px] font-medium text-white/90 sm:text-xs ${
        fallback ? 'bg-white/[0.18]' : 'bg-black/35'
      }`}
    >
      <span className="truncate">{notice.actionButtonText || tr(language, 'View', 'দেখুন')}</span>
      <ArrowRight size={11} />
    </span>
  )

  const fallbackBanner = (notice: AppNotice) => (
    <span className="flex h-full w-full items-center justify-between gap-2 bg-[linear-gradient(90deg,#0F172A,#1E3A8A,#0284C7)] px-3.5 py-2.5 text-left">
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 text-[#38BDF8]">
          <Megaphone size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-bold text-white sm:text-base">
            {notice.title || tr(language, 'Important Notice', 'গুরুত্বপূর্ণ নোটিশ')}
          </span>
          {notice.description && (
            <span className="mt-0.5 block truncate text-[11px] text-[#E2E8F0] sm:text-sm">
              {notice.description}
            </span>
          )}
        </span>
      </span>
      {safeNoticeUrl(notice.actionUrl) && pill(notice, true)}
    </span>
  )

  const slide = (notice: AppNotice) => {
    const hasAction = Boolean(safeNoticeUrl(notice.actionUrl))
    const showImage = notice.imageUrl !== '' && !failedIds.has(notice.id)
    const content = showImage ? (
      <>
        <img
          alt={notice.title}
          className="absolute inset-0 h-full w-full object-cover"
          draggable={false}
          onError={() => setFailedIds((ids) => new Set(ids).add(notice.id))}
          onLoad={() => setLoadedIds((ids) => new Set(ids).add(notice.id))}
          src={notice.imageUrl}
        />
        {!loadedIds.has(notice.id) && (
          <span className="absolute inset-0 grid place-items-center">
            <Loader2 className="animate-spin text-[#38BDF8]" size={22} strokeWidth={2} />
          </span>
        )}
        {(notice.title !== '' || hasAction) && (
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-[linear-gradient(to_bottom,transparent,rgba(0,0,0,0.13),rgba(0,0,0,0.35))] px-2.5 py-1.5">
            {notice.title !== '' ? (
              <span className="min-w-0 truncate text-[11.5px] font-semibold text-white/95 sm:text-sm">
                {notice.title}
              </span>
            ) : (
              <span className="flex-1" />
            )}
            {hasAction && pill(notice, false)}
          </span>
        )}
      </>
    ) : (
      fallbackBanner(notice)
    )
    const className =
      'relative block aspect-[16/4.8] w-full shrink-0 select-none overflow-hidden rounded-2xl border border-[#38BDF8]/35 bg-[#0A1224] shadow'
    return hasAction ? (
      <button
        aria-label={notice.title || notice.actionButtonText}
        className={`${className} cursor-pointer text-left`}
        key={notice.id}
        onClick={() => {
          if (!draggedRef.current) onNoticeClick(notice)
        }}
        type="button"
      >
        {content}
      </button>
    ) : (
      <article className={className} key={notice.id}>
        {content}
      </article>
    )
  }

  return (
    <div
      aria-label={tr(language, 'Notices', 'নোটিশ')}
      aria-roledescription="carousel"
      className="w-full"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false)
      }}
      onFocus={() => setPaused(true)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') goTo(current - 1)
        if (event.key === 'ArrowRight') goTo(current + 1)
      }}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onPointerCancel={() => {
        dragStartX.current = null
        setDragging(false)
      }}
      onPointerDown={(event) => {
        dragStartX.current = event.clientX
        draggedRef.current = false
        setDragging(true)
      }}
      onPointerUp={(event) => {
        const startX = dragStartX.current
        dragStartX.current = null
        setDragging(false)
        if (startX === null || count <= 1) return
        const delta = event.clientX - startX
        if (Math.abs(delta) > 40) {
          draggedRef.current = true
          goTo(current + (delta < 0 ? 1 : -1))
          window.setTimeout(() => {
            draggedRef.current = false
          }, 0)
        }
      }}
      role="region"
    >
      <div className="touch-pan-y overflow-hidden rounded-2xl">
        <div
          className="flex transition-transform duration-[650ms] ease-[cubic-bezier(0.4,0,0.2,1)]"
          style={{ transform: `translateX(-${current * 100}%)` }}
        >
          {notices.map(slide)}
        </div>
      </div>
      {count > 1 && (
        <div className="mt-2 flex items-center justify-center">
          {notices.map((notice, dotIndex) => (
            <button
              aria-current={dotIndex === current || undefined}
              aria-label={`${dotIndex + 1} / ${count}`}
              className="px-[3px] py-1"
              key={notice.id}
              onClick={() => goTo(dotIndex)}
              type="button"
            >
              <span
                className={`block h-[5px] rounded-full transition-all duration-300 ${
                  dotIndex === current ? 'w-5 bg-[#0284C7]' : 'w-1.5 bg-[#94A3B8]/50'
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
