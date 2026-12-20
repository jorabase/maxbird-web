import { useMemo, useState } from 'react'
import { BookOpen, CheckCheck, Copy, Download, FileText, Link2, Loader2, Presentation, X } from 'lucide-react'
import { ModalPortal } from './ModalPortal'
import {
  downloadAllAsZip,
  safeFileName,
  useCanViewProfiles,
} from '../lib/gatedDownload'
import {
  attachmentDisplayTitle,
  attachmentUrl,
  isLessonExam,
  resolveLesson,
  type StudentLessonItem,
} from '../lib/lessons'
import { tr, usePreferences } from '../lib/preferences'
import { loadChapterSmartNotes, openSmartNoteAttachments } from '../lib/smartNotes'
import { formatLessonTitle } from '../lib/subjectChapter'

interface SlideItem {
  key: string
  group: string
  title: string
  kind: string
  url: string
}

interface Props {
  lessons: StudentLessonItem[]
  chapterId: string
  altChapterId?: string | null
  chapterName: string
  programId: string
  phaseId?: string | null
  subjectCode: string
  subjectTitle: string
}

/**
 * Chapter-level bulk lecture-slide download (can_view_profiles only).
 * Lists every class in the chapter with its lecture slide + other
 * attachments, plus chapter practice-book/e-book resources, so Fahim
 * does not need to enter each class. Attachments come from the existing
 * lesson data and the same live-class details resolution LessonPlayer
 * uses (study_materials) — no new GraphQL fields.
 */
export default function ChapterSlidesPanel({
  lessons,
  chapterId,
  altChapterId,
  chapterName,
  programId,
  phaseId,
  subjectCode,
  subjectTitle,
}: Props) {
  const { language } = usePreferences()
  const canViewProfiles = useCanViewProfiles()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [items, setItems] = useState<SlideItem[] | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [showLinks, setShowLinks] = useState(false)
  const [zipping, setZipping] = useState(false)
  const [zipProgress, setZipProgress] = useState<{ done: number; total: number } | null>(null)
  const [message, setMessage] = useState('')

  const classLessons = useMemo(
    () => lessons.filter((lesson) => !isLessonExam(lesson)),
    [lessons],
  )
  const selectedItems = useMemo(
    () => (items ?? []).filter((item) => selected.has(item.key)),
    [items, selected],
  )
  const linksText = selectedItems
    .map((item) => `${item.group} — ${item.title}\n${item.url}`)
    .join('\n\n')

  const groups = useMemo(() => {
    const map = new Map<string, SlideItem[]>()
    for (const item of items ?? []) {
      map.set(item.group, [...(map.get(item.group) ?? []), item])
    }
    return [...map.entries()]
  }, [items])

  if (!canViewProfiles) return null

  const load = async () => {
    setLoading(true)
    setMessage('')
    try {
      const collected: SlideItem[] = []
      const seenUrls = new Set<string>()
      const push = (item: SlideItem) => {
        if (!item.url.trim() || seenUrls.has(item.url)) return
        seenUrls.add(item.url)
        collected.push(item)
      }
      // Per-class slides/attachments, 4 classes at a time.
      let cursor = 0
      const worker = async () => {
        while (cursor < classLessons.length) {
          const lesson = classLessons[cursor++]
          const group =
            formatLessonTitle(lesson.title, language) ||
            tr(language, 'Class', 'ক্লাস')
          // Exact Android lesson-detail resolution (CourseViewModel
          // selectLesson via web resolveLesson): live-class details
          // study_materials first, then lesson attachments, primary
          // slide = first study material. No invented GraphQL fields.
          const resolved = await resolveLesson(lesson, chapterId, language).catch(
            () => null,
          )
          const local: Array<{ title: string; url: string; kind: string }> = []
          if (resolved) {
            for (const attachment of resolved.attachments) {
              const url = attachmentUrl(attachment)
              if (!url?.trim()) continue
              const isSlide = resolved.slideUrl != null && url === resolved.slideUrl
              local.push({
                title:
                  attachmentDisplayTitle(attachment, language) ||
                  tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)'),
                url,
                kind: isSlide
                  ? tr(language, 'Lecture Slide', 'লেকচার স্লাইড')
                  : tr(language, 'Attachment', 'সংযুক্তি'),
              })
            }
            if (
              resolved.slideUrl?.trim() &&
              !local.some((entry) => entry.url === resolved.slideUrl)
            ) {
              local.unshift({
                title: tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)'),
                url: resolved.slideUrl,
                kind: tr(language, 'Lecture Slide', 'লেকচার স্লাইড'),
              })
            }
          }
          const seenLocal = new Set<string>()
          for (const entry of local) {
            if (seenLocal.has(entry.url)) continue
            seenLocal.add(entry.url)
            push({
              key: `${lesson.id}|${entry.url}`,
              group,
              title: entry.title,
              kind: entry.kind,
              url: entry.url,
            })
          }
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(4, classLessons.length) }, worker),
      )
      // Chapter practice books / e-books via existing Smart Notes data.
      try {
        const resources = await loadChapterSmartNotes({
          chapterId,
          altChapterId,
          chapterName,
          subjectTitle,
          phaseId,
          subjectCode,
          programId,
          language,
        })
        for (const resource of resources) {
          const attachments = await openSmartNoteAttachments({
            resource,
            programId,
            phaseId,
            subjectCode,
            chapterId,
            altChapterId,
            isSubjectSpecific: false,
          }).catch(() => [])
          for (const attachment of attachments) {
            if (!attachment.url?.trim()) continue
            push({
              key: `practice|${attachment.url}`,
              group: tr(language, 'Practice Book & E-Book', 'প্র্যাকটিস বুক ও ই-বুক'),
              title:
                attachment.title?.trim() ||
                resource.title?.trim() ||
                tr(language, 'Practice Book', 'প্র্যাকটিস বুক'),
              kind: resource.title?.trim() || tr(language, 'Practice Book', 'প্র্যাকটিস বুক'),
              url: attachment.url,
            })
          }
        }
      } catch {
        // Slides still usable if practice-book load fails.
      }
      // Keep class order (parallel fetch may reorder): sort by lesson index.
      const order = new Map(
        classLessons.map((lesson, index) => [
          formatLessonTitle(lesson.title, language) || tr(language, 'Class', 'ক্লাস'),
          index,
        ]),
      )
      collected.sort(
        (a, b) =>
          (order.get(a.group) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(b.group) ?? Number.MAX_SAFE_INTEGER),
      )
      setItems(collected)
      setSelected(new Set(collected.map((item) => item.key)))
      if (!collected.length) {
        setMessage(
          tr(
            language,
            'No lecture slide or practice book found in this chapter',
            'এই অধ্যায়ে কোনো লেকচার স্লাইড বা প্র্যাকটিস বুক পাওয়া যায়নি',
          ),
        )
      }
    } finally {
      setLoading(false)
    }
  }

  const toggleOpen = () => {
    const next = !open
    setOpen(next)
    if (next && items === null && !loading) void load()
  }

  const fileNameFor = (item: SlideItem) => {
    const base = safeFileName(`${item.group} - ${item.title}`, 'maxbird-slide')
    if (/\.[a-z0-9]{2,5}$/i.test(base)) return base
    const ext = item.url.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1]
    return `${base}.${ext ?? 'pdf'}`
  }

  const downloadSelected = async () => {
    if (!selectedItems.length || zipping) return
    setZipping(true)
    setMessage(tr(language, 'Preparing ZIP...', 'ZIP তৈরি হচ্ছে...'))
    try {
      setZipProgress({ done: 0, total: selectedItems.length })
      const { included, failed } = await downloadAllAsZip(
        selectedItems.map((item) => ({ url: item.url, fileName: fileNameFor(item) })),
        `${safeFileName(chapterName || subjectTitle, 'maxbird-slides')}.zip`,
        (done, total) => setZipProgress({ done, total }),
      )
      setMessage(
        included
          ? tr(
              language,
              failed
                ? `ZIP downloaded (${included} files, ${failed} failed)`
                : 'ZIP download started!',
              failed
                ? `ZIP ডাউনলোড হয়েছে (${included}টি ফাইল, ${failed}টি ব্যর্থ)`
                : 'ZIP ডাউনলোড শুরু হয়েছে!',
            )
          : tr(language, 'Download failed', 'ডাউনলোড ব্যর্থ হয়েছে'),
      )
    } finally {
      setZipping(false)
      setZipProgress(null)
    }
  }

  const copyLinks = async () => {
    try {
      await navigator.clipboard.writeText(linksText)
      setMessage(tr(language, 'All links copied!', 'সব লিংক কপি করা হয়েছে!'))
    } catch {
      setShowLinks(true)
    }
  }

  return (
    <div className="surface rounded-[20px] p-3.5 shadow-sm sm:p-4">
      <button
        aria-expanded={open}
        className="flex w-full items-center gap-3 text-left"
        onClick={toggleOpen}
        type="button"
      >
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-500/12 text-violet-600 dark:text-violet-400">
          <Presentation size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-extrabold">
            {tr(language, 'All Lecture Slides', 'সব লেকচার স্লাইড')}
          </span>
          <span className="muted block truncate text-xs font-medium">
            {tr(
              language,
              'Select slides & practice books of every class, download ZIP or copy links',
              'সব ক্লাসের স্লাইড ও প্র্যাকটিস বুক সিলেক্ট করে ZIP ডাউনলোড বা লিংক কপি করুন',
            )}
          </span>
        </span>
        {loading ? (
          <Loader2 aria-hidden className="animate-spin" size={20} />
        ) : open ? (
          <X size={20} />
        ) : (
          <Download size={20} />
        )}
      </button>

      {open && (
        <ModalPortal>
        <div
          aria-label={tr(language, 'All Lecture Slides', 'সব লেকচার স্লাইড')}
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
          role="dialog"
        >
        <div
          className="mb3-card surface flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[28px] shadow-2xl sm:max-w-2xl sm:rounded-[28px] lg:max-w-3xl"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center gap-3 border-b border-slate-500/12 px-4 py-3.5 sm:px-5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-500/12 text-violet-600 dark:text-violet-400">
              <Presentation size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <h4 className="font-display truncate text-base font-extrabold sm:text-lg">
                {tr(language, 'All Lecture Slides', 'সব লেকচার স্লাইড')}
              </h4>
              <p className="muted truncate text-xs font-semibold">
                {chapterName}
                {items !== null &&
                  ` • ${tr(language, `${items.length} files`, `${items.length}টি ফাইল`)}`}
              </p>
            </div>
            <button
              aria-label={tr(language, 'Close', 'বন্ধ করুন')}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-500/10 transition hover:bg-slate-500/20"
              onClick={() => setOpen(false)}
              type="button"
            >
              <X size={19} />
            </button>
          </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          {loading && (
            <p className="muted flex items-center gap-2 text-sm font-semibold" role="status">
              <Loader2 aria-hidden className="animate-spin" size={16} />
              {tr(
                language,
                'Loading slides of every class...',
                'সব ক্লাসের স্লাইড লোড হচ্ছে...',
              )}
            </p>
          )}
          {message && (
            <p className="rounded-xl bg-sky-500/10 p-3 text-center text-sm font-bold text-[#0369A1] dark:text-sky-300" role="status">
              {message}
            </p>
          )}
          {items !== null && items.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="ghost-btn inline-flex items-center gap-1.5 text-[13px]"
                  onClick={() => setSelected(new Set(items.map((item) => item.key)))}
                  type="button"
                >
                  <CheckCheck size={15} /> {tr(language, 'Select All', 'সব সিলেক্ট')}
                </button>
                <button
                  className="ghost-btn inline-flex items-center gap-1.5 text-[13px]"
                  onClick={() => setSelected(new Set())}
                  type="button"
                >
                  <X size={15} /> {tr(language, 'Select None', 'কোনোটাই নয়')}
                </button>
                <span className="muted text-[13px] font-bold">
                  {tr(
                    language,
                    `${selectedItems.length} of ${items.length} selected`,
                    `${items.length}টির মধ্যে ${selectedItems.length}টি সিলেক্ট`,
                  )}
                </span>
              </div>

              <div className="space-y-4">
                {groups.map(([group, groupItems]) => (
                  <div key={group}>
                    <h5 className="flex items-center gap-2 text-[13px] font-extrabold">
                      <span className="min-w-0 flex-1 truncate">{group}</span>
                      <span className="shrink-0 rounded-full bg-violet-500/12 px-2 py-0.5 text-[11px] font-extrabold text-violet-600 dark:text-violet-400">
                        {tr(language, `${groupItems.length} files`, `${groupItems.length}টি`)}
                      </span>
                    </h5>
                    <div className="mt-1.5 space-y-1.5">
                      {groupItems.map((item) => (
                        <label
                          className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-2.5 transition ${
                            selected.has(item.key)
                              ? 'border-emerald-500/40 bg-emerald-500/8'
                              : 'border-slate-500/15 bg-slate-500/5 hover:bg-slate-500/10'
                          }`}
                          key={item.key}
                        >
                          <input
                            checked={selected.has(item.key)}
                            className="h-5 w-5 shrink-0 accent-emerald-600"
                            onChange={(event) =>
                              setSelected((prev) => {
                                const next = new Set(prev)
                                if (event.target.checked) next.add(item.key)
                                else next.delete(item.key)
                                return next
                              })
                            }
                            type="checkbox"
                          />
                          <FileText aria-hidden className="shrink-0 text-red-500" size={18} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold">{item.title}</span>
                            <span
                              className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-extrabold ${
                                item.group ===
                                tr(language, 'Practice Book & E-Book', 'প্র্যাকটিস বুক ও ই-বুক')
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                  : item.kind === tr(language, 'Lecture Slide', 'লেকচার স্লাইড')
                                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-400'
                                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                              }`}
                            >
                              {item.group ===
                              tr(language, 'Practice Book & E-Book', 'প্র্যাকটিস বুক ও ই-বুক') ? (
                                <BookOpen aria-hidden size={11} />
                              ) : (
                                <Presentation aria-hidden size={11} />
                              )}
                              {item.kind}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {zipProgress && (
                <div aria-live="polite">
                  <div className="h-2.5 overflow-hidden rounded-full bg-slate-500/15">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                      style={{
                        width: `${zipProgress.total ? Math.round((zipProgress.done / zipProgress.total) * 100) : 0}%`,
                      }}
                    />
                  </div>
                  <p className="muted mt-1.5 text-center text-xs font-bold">
                    {tr(
                      language,
                      `ZIP: ${zipProgress.done}/${zipProgress.total} files`,
                      `ZIP: ${zipProgress.total}টির মধ্যে ${zipProgress.done}টি ফাইল`,
                    )}
                  </p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-extrabold text-white transition hover:brightness-110 disabled:opacity-50"
                  disabled={!selectedItems.length || zipping}
                  onClick={() => void downloadSelected()}
                  type="button"
                >
                  {zipping ? (
                    <Loader2 aria-hidden className="animate-spin" size={16} />
                  ) : (
                    <Download size={16} />
                  )}
                  {tr(language, 'Download Selected (ZIP)', 'সিলেক্ট করা ডাউনলোড (ZIP)')}
                </button>
                <button
                  className="ghost-btn inline-flex min-h-11 items-center gap-2 text-sm"
                  disabled={!selectedItems.length}
                  onClick={() => setShowLinks((value) => !value)}
                  type="button"
                >
                  <Link2 size={16} /> {tr(language, 'Show Links', 'লিংক দেখুন')}
                </button>
              </div>

              {showLinks && selectedItems.length > 0 && (
                <div className="space-y-2">
                  <textarea
                    aria-label={tr(language, 'Selected links', 'সিলেক্ট করা লিংকসমূহ')}
                    className="surface-2 h-44 w-full resize-y rounded-xl border border-slate-500/20 p-3 text-xs leading-relaxed"
                    readOnly
                    value={linksText}
                  />
                  <button
                    className="ghost-btn inline-flex items-center gap-2 text-sm"
                    onClick={() => void copyLinks()}
                    type="button"
                  >
                    <Copy size={15} /> {tr(language, 'Copy All Links', 'সব লিংক কপি করুন')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        </div>
        </div>
        </ModalPortal>
      )}
    </div>
  )
}
