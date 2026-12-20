import { useEffect, useRef, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Loader2,
  Megaphone,
  X,
} from 'lucide-react'
import { safeNoticeUrl, type AppNotice } from '../lib/notices'
import { tr, usePreferences } from '../lib/preferences'

function localizedDigits(value: number, language: 'bn' | 'en'): string {
  return language === 'bn'
    ? String(value).replace(/\d/g, (digit) => '০১২৩৪৫৬৭৮৯'[Number(digit)])
    : String(value)
}

/**
 * notice/NoticePopupDialog.kt: startup popup modal. No outside-click
 * dismiss (dismissOnClickOutside = false); Esc/back dismisses with the
 * current "don't show again today" choice. Manual pager only (arrows do
 * not wrap), counter + pill dots when there is more than one notice.
 */
export default function NoticePopupDialog({
  notices,
  onDismiss,
  onNoticeActionClick,
}: {
  notices: AppNotice[]
  onDismiss: (dontShowAgainToday: boolean) => void
  onNoticeActionClick: (notice: AppNotice) => void
}) {
  const { language } = usePreferences()
  const [page, setPage] = useState(0)
  const [dontShowAgainToday, setDontShowAgainToday] = useState(false)
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set())
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set())
  const dialogRef = useRef<HTMLDivElement>(null)
  const dontShowRef = useRef(dontShowAgainToday)
  dontShowRef.current = dontShowAgainToday
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss

  const count = notices.length
  const current = count === 0 ? 0 : Math.min(page, count - 1)
  const notice = notices[current]

  useEffect(() => {
    dialogRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onDismissRef.current(dontShowRef.current)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  if (!notice) return null

  const hasAction = Boolean(safeNoticeUrl(notice.actionUrl))
  const canGoBack = current > 0
  const canGoNext = current < count - 1
  const imageFailed = failedIds.has(notice.id)

  const image = (
    <>
      {imageFailed ? (
        <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#111C30]">
          <ImageOff className="text-[#64748B]" size={28} />
          <span className="text-xs text-[#94A3B8]">
            {tr(language, 'Image failed to load', 'ছবি লোড করা যায়নি')}
          </span>
        </span>
      ) : (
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
              <Loader2 className="animate-spin text-[#38BDF8]" size={28} strokeWidth={2.5} />
            </span>
          )}
        </>
      )}
    </>
  )
  const imageClassName =
    'relative block aspect-[16/9] w-full select-none overflow-hidden rounded-[20px] border border-white/[0.12] bg-[#0B1528] shadow-lg'

  return (
    <ModalPortal>
    <div
      aria-label={tr(language, 'Notice', 'বিশেষ নোটিশ')}
      aria-modal="true"
      className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-slate-950/70 p-3 backdrop-blur-sm"
      role="dialog"
    >
      <div
        className="relative max-h-[92dvh] w-[92vw] max-w-[520px] overflow-y-auto rounded-[28px] border border-[#38BDF8]/40 bg-[linear-gradient(to_bottom,#131F36,#0A1222,#070D19)] p-[18px] shadow-2xl shadow-sky-500/25 outline-none"
        ref={dialogRef}
        tabIndex={-1}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/45 bg-[#0284C7]/[0.22] px-3 py-1.5 text-xs font-extrabold text-[#E0F2FE]">
            <Megaphone className="text-[#38BDF8]" size={16} />
            {tr(language, 'Notice', 'বিশেষ নোটিশ')}
          </span>
          <span className="flex items-center gap-2">
            {count > 1 && (
              <span className="rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-1 text-[11.5px] font-bold text-[#BAE6FD]">
                {localizedDigits(current + 1, language)} / {localizedDigits(count, language)}
              </span>
            )}
            <button
              aria-label={tr(language, 'Close', 'বন্ধ করুন')}
              className="grid h-[34px] w-[34px] place-items-center rounded-full border border-white/15 bg-white/[0.08] text-white/85 transition hover:bg-white/[0.16]"
              onClick={() => onDismiss(dontShowAgainToday)}
              type="button"
            >
              <X size={17} />
            </button>
          </span>
        </div>

        <div className="mt-3.5 flex flex-col items-center" key={notice.id}>
          {hasAction ? (
            <button
              aria-label={notice.title || notice.actionButtonText}
              className={`${imageClassName} cursor-pointer`}
              onClick={() => onNoticeActionClick(notice)}
              type="button"
            >
              {image}
            </button>
          ) : (
            <div className={imageClassName}>{image}</div>
          )}

          {notice.title !== '' && (
            <h3 className="mt-3.5 w-full px-1 text-center text-[17px] font-extrabold leading-[22px] text-white">
              {notice.title}
            </h3>
          )}
          {notice.description && (
            <p className="mt-1.5 line-clamp-5 w-full px-1.5 text-center text-[13px] leading-[19px] text-[#CBD5E1]">
              {notice.description}
            </p>
          )}
          {hasAction && (
            <button
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[linear-gradient(90deg,#0284C7,#2563EB,#4F46E5)] text-[14.5px] font-bold text-white shadow-lg shadow-sky-700/40 transition active:scale-[0.97]"
              onClick={() => onNoticeActionClick(notice)}
              type="button"
            >
              {notice.actionButtonText || tr(language, 'View Details', 'বিস্তারিত দেখুন')}
              <ExternalLink size={16} />
            </button>
          )}
        </div>

        {count > 1 && (
          <div className="mt-3 flex items-center justify-center">
            <button
              aria-label={tr(language, 'Previous', 'পূর্ববর্তী')}
              className={`grid h-[30px] w-[30px] place-items-center rounded-full transition ${
                canGoBack ? 'bg-white/[0.08] text-white hover:bg-white/[0.16]' : 'text-white/20'
              }`}
              disabled={!canGoBack}
              onClick={() => setPage(current - 1)}
              type="button"
            >
              <ChevronLeft size={20} />
            </button>
            <span className="mx-2.5 flex items-center gap-[5px]">
              {notices.map((item, dotIndex) => (
                <button
                  aria-current={dotIndex === current || undefined}
                  aria-label={`${localizedDigits(dotIndex + 1, language)} / ${localizedDigits(count, language)}`}
                  className="py-1"
                  key={item.id}
                  onClick={() => setPage(dotIndex)}
                  type="button"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all duration-250 ${
                      dotIndex === current ? 'w-5 bg-[#38BDF8]' : 'w-1.5 bg-white/25'
                    }`}
                  />
                </button>
              ))}
            </span>
            <button
              aria-label={tr(language, 'Next', 'পরবর্তী')}
              className={`grid h-[30px] w-[30px] place-items-center rounded-full transition ${
                canGoNext ? 'bg-white/[0.08] text-white hover:bg-white/[0.16]' : 'text-white/20'
              }`}
              disabled={!canGoNext}
              onClick={() => setPage(current + 1)}
              type="button"
            >
              <ChevronRight size={20} />
            </button>
          </div>
        )}

        <div className="mt-3.5 border-t border-white/[0.08] pt-3">
          <div className="flex items-center justify-between gap-3">
            <button
              aria-checked={dontShowAgainToday}
              className="flex items-center gap-2 rounded-[10px] px-1.5 py-1.5 text-left"
              onClick={() => setDontShowAgainToday((value) => !value)}
              role="checkbox"
              type="button"
            >
              <span
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border-[1.2px] transition ${
                  dontShowAgainToday
                    ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0F172A]'
                    : 'border-white/30 bg-white/[0.08] text-transparent'
                }`}
              >
                <Check size={14} strokeWidth={3} />
              </span>
              <span
                className={`text-xs font-medium ${
                  dontShowAgainToday ? 'text-[#E2E8F0]' : 'text-[#94A3B8]'
                }`}
              >
                {tr(language, "Don't show again today", 'আজকে আর দেখাবেন না')}
              </span>
            </button>
            <button
              className="shrink-0 rounded-xl border border-white/15 bg-white/10 px-4 py-2 text-[12.5px] font-bold text-[#E2E8F0] transition hover:bg-white/[0.16]"
              onClick={() => onDismiss(dontShowAgainToday)}
              type="button"
            >
              {tr(language, 'Close', 'বন্ধ করুন')}
            </button>
          </div>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}
