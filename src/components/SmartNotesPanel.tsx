import { useEffect, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  Download,
  FileText,
  Share2,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react'
import SlideViewerDialog from './SlideViewerDialog'
import {
  downloadAllAsZip,
  downloadUrlFile,
  safeFileName,
  useCanViewProfiles,
} from '../lib/gatedDownload'
import { tr, usePreferences } from '../lib/preferences'
import {
  academicChapterAltId,
  academicChapterEffectiveName,
  academicChapterEffectiveNo,
  academicChapterPrimaryId,
  toLocalizedDigits,
} from '../lib/courses'
import {
  getSmartNoteSubjectChapters,
  loadChapterSmartNotes,
  loadSubjectSmartNotes,
  openSmartNoteAttachments,
  type SmartNoteAttachment,
  type SmartNoteResource,
} from '../lib/smartNotes'

interface SmartNotesPanelProps {
  programId: string
  phaseId?: string | null
  subjectCode: string
  subjectTitle: string
  chapterId: string
  altChapterId?: string | null
  chapterName?: string | null
  initialTab?: 'chapter' | 'subject'
  /** Android subjectColorHex; invalid/blank falls back to #2563EB. */
  subjectColor?: string | null
}

interface SelectedChapter {
  id: string
  altId?: string | null
  name: string
  /** True when picked from the chapter list (back returns to the list). */
  fromList: boolean
}

interface OpenRequest {
  resource: SmartNoteResource
  isSubjectSpecific: boolean
  chapter: SelectedChapter | null
}

/**
 * SmartNotesScreen + ChapterResourcesScreen in one panel. Views replace
 * each other, never stack: Subject Notes tab | Chapter Notes tab (chapter
 * list, or the given chapter's resources); picking a chapter replaces the
 * list with its resources; the attachment list replaces the grid view
 * modally and picking a document replaces it with the PDF viewer, whose
 * close returns to the attachment list (Android activeAttachment /
 * selectedTagAttachments). Saving lives only in the viewer's bookmark
 * (note_<downloadId>), exactly like Android — the attachment list has no
 * save button.
 */
export default function SmartNotesPanel({
  programId,
  phaseId,
  subjectCode,
  subjectTitle,
  chapterId,
  altChapterId,
  chapterName,
  initialTab,
  subjectColor,
}: SmartNotesPanelProps) {
  const { language } = usePreferences()
  const accent =
    subjectColor && /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(subjectColor.trim())
      ? subjectColor.trim()
      : '#2563EB'
  const accentSoft = { backgroundColor: `color-mix(in srgb, ${accent} 12%, transparent)` }
  const [tab, setTab] = useState<'subject' | 'chapter'>(
    initialTab ?? (chapterId?.trim() ? 'chapter' : 'subject'),
  )
  const [selectedChapter, setSelectedChapter] = useState<SelectedChapter | null>(
    chapterId?.trim()
      ? { id: chapterId, altId: altChapterId, name: chapterName ?? '', fromList: false }
      : null,
  )
  // Follow a caller-driven chapter change (e.g. picking another chapter
  // while the panel stays mounted); a list-picked chapter is untouched
  // because the props do not change then.
  const propChapterKey = `${chapterId}|${altChapterId ?? ''}|${chapterName ?? ''}`
  const [prevPropChapterKey, setPrevPropChapterKey] = useState(propChapterKey)
  if (prevPropChapterKey !== propChapterKey) {
    setPrevPropChapterKey(propChapterKey)
    setSelectedChapter(
      chapterId?.trim()
        ? { id: chapterId, altId: altChapterId, name: chapterName ?? '', fromList: false }
        : null,
    )
  }
  const [openingKey, setOpeningKey] = useState<string | null>(null)
  const [selectedTitle, setSelectedTitle] = useState('')
  const [attachments, setAttachments] = useState<SmartNoteAttachment[]>([])
  const [activeAttachment, setActiveAttachment] = useState<SmartNoteAttachment | null>(null)
  const [activeFromChapter, setActiveFromChapter] = useState(false)
  const [showSlideViewer, setShowSlideViewer] = useState(false)
  const [message, setMessage] = useState('')
  // Download/share-link icons only for can_view_profiles (same gate as
  // the PDF viewer's share sheet).
  const canViewProfiles = useCanViewProfiles()
  const [zipping, setZipping] = useState(false)

  // Android Toasts are transient.
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 2800)
    return () => window.clearTimeout(timer)
  }, [message])

  // SmartNotesViewModel.initialize loads subject resources and the chapter
  // list together; the chapter list is only needed when no chapter was
  // given (ChapterResourcesScreen entry skips it).
  const subjectQuery = useQuery({
    queryKey: ['smart-notes-subject', programId, phaseId, subjectCode],
    queryFn: () => loadSubjectSmartNotes({ subjectCode, phaseId, programId }),
  })
  const chaptersQuery = useQuery({
    queryKey: ['smart-notes-chapters', programId, phaseId, subjectCode, subjectTitle],
    queryFn: () =>
      getSmartNoteSubjectChapters({ programId, phaseId, subjectCode, subjectTitle }),
    enabled: !chapterId?.trim(),
  })
  const chapterQuery = useQuery({
    queryKey: [
      'smart-notes-chapter',
      programId,
      phaseId,
      subjectCode,
      selectedChapter?.id,
      selectedChapter?.altId,
      selectedChapter?.name,
      language,
    ],
    queryFn: () =>
      loadChapterSmartNotes({
        chapterId: selectedChapter?.id ?? '',
        altChapterId: selectedChapter?.altId,
        chapterName: selectedChapter?.name,
        subjectTitle,
        phaseId,
        subjectCode,
        programId,
        language,
      }),
    enabled: Boolean(selectedChapter?.id?.trim()),
  })

  const openMutation = useMutation({
    mutationFn: (request: OpenRequest) =>
      openSmartNoteAttachments({
        resource: request.resource,
        programId,
        phaseId,
        subjectCode,
        chapterId: request.chapter?.id,
        altChapterId: request.chapter?.altId,
        isSubjectSpecific: request.isSubjectSpecific,
      }),
    onSuccess: (result, request) => {
      // Subject: resource.title ?: E-Book. Chapter:
      // "${resource.title ?: Note} - $chapterName".
      setSelectedTitle(
        request.isSubjectSpecific
          ? (request.resource.title ?? tr(language, 'E-Book', 'ই-বুক'))
          : `${request.resource.title ?? tr(language, 'Note', 'নোট')} - ${request.chapter?.name ?? ''}`,
      )
      setActiveFromChapter(!request.isSubjectSpecific)
      setAttachments(result)
      setActiveAttachment(null)
      setMessage(
        result.length
          ? ''
          : tr(language, 'No PDF found for this resource', 'এই রিসোর্সের কোন পিডিএফ পাওয়া যায়নি'),
      )
    },
    onSettled: () => setOpeningKey(null),
    onError: () => {
      setMessage(tr(language, 'Error loading PDF', 'পিডিএফ লোড করতে ত্রুটি ঘটেছে'))
    },
  })

  const inChapterResources = tab === 'chapter' && selectedChapter != null
  const headerTitle = inChapterResources
    ? selectedChapter.name.trim()
      ? selectedChapter.name
      : tr(language, 'Resources', 'রিসোর্স')
    : subjectTitle.trim()
      ? subjectTitle
      : tr(language, 'Smart Notes', 'স্মার্ট নোট')
  const headerSubtitle = inChapterResources
    ? tr(language, 'Notes & E-Books', 'রিসোর্স ও ই-বুক')
    : tr(language, 'E-Books & Notes', 'ই-বুক ও নোট')

  const switchTab = (next: 'subject' | 'chapter') => {
    setTab(next)
    setMessage('')
  }

  const resourceGrid = (
    resources: SmartNoteResource[],
    isSubjectSpecific: boolean,
    chapter: SelectedChapter | null,
  ) => (
    <div className="mt-6 grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 xl:grid-cols-5">
      {resources.map((resource, index) => {
        const cardKey = resource.id?.trim()
          ? resource.id
          : `${resource.title ?? 'resource'}-${index}`
        const opening = openMutation.isPending && openingKey === cardKey
        return (
          <div className="relative" key={cardKey}>
          <button
            className="mb3-card surface-2 group relative w-full overflow-hidden rounded-2xl px-2 py-4 text-center shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg disabled:cursor-wait sm:rounded-[1.25rem] sm:px-3 sm:py-5"
            disabled={opening}
            onClick={() => {
              // Android card click returns early only when id is null.
              if (resource.id == null) return
              setOpeningKey(cardKey)
              openMutation.mutate({ resource, isSubjectSpecific, chapter })
            }}
            type="button"
          >
            <span className="mx-auto grid h-[52px] w-[52px] place-items-center rounded-full" style={{ ...accentSoft, color: accent }}>
              <ResourceIcon iconUrl={resource.icon_url} />
            </span>
            <span className="mt-2.5 line-clamp-2 block min-h-10 text-xs font-bold leading-5 sm:text-[13px]">
              {resource.title ?? tr(language, 'Resource', 'রিসোর্স')}
            </span>
            {opening && (
              <span className="absolute inset-0 grid place-items-center bg-black/35">
                <Loader2 aria-hidden className="animate-spin text-white" size={26} />
              </span>
            )}
          </button>
          {canViewProfiles && resource.directAttachment?.url?.trim() && (
            <span className="absolute right-1.5 top-1.5 flex gap-1">
              <button
                aria-label={tr(language, 'Download PDF', 'পিডিএফ ডাউনলোড করুন')}
                className="grid h-8 w-8 place-items-center rounded-full bg-emerald-500/15 text-emerald-600 backdrop-blur transition hover:bg-emerald-500/25 dark:text-emerald-400"
                onClick={() => downloadAttachment(resource.directAttachment!)}
                title={tr(language, 'Download PDF', 'পিডিএফ ডাউনলোড করুন')}
                type="button"
              >
                <Download size={15} />
              </button>
              <button
                aria-label={tr(language, 'Copy PDF link', 'পিডিএফ লিংক কপি করুন')}
                className="grid h-8 w-8 place-items-center rounded-full bg-sky-500/15 text-sky-600 backdrop-blur transition hover:bg-sky-500/25 dark:text-sky-400"
                onClick={() => void shareAttachment(resource.directAttachment!)}
                title={tr(language, 'Copy PDF link', 'পিডিএফ লিংক কপি করুন')}
                type="button"
              >
                <Share2 size={15} />
              </button>
            </span>
          )}
          </div>
        )
      })}
    </div>
  )

  const emptyView = (text: string, onRetry: () => void) => (
    <div className="mt-8 px-4 py-6 text-center">
      <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-slate-500/10 text-slate-500 dark:text-slate-400">
        <BookOpen size={32} />
      </span>
      <p className="muted mx-auto mt-4 max-w-md text-[15px] font-medium">{text}</p>
      <button
        className="ghost-btn mx-auto mt-4 inline-flex items-center gap-1.5"
        onClick={onRetry}
        type="button"
      >
        <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
      </button>
    </div>
  )

  const gridSkeleton = (
    <div aria-hidden className="mt-6 grid grid-cols-3 gap-2.5 sm:gap-3.5 md:grid-cols-4 xl:grid-cols-5">
      {Array.from({ length: 9 }, (_, index) => (
        <div className="surface-2 animate-pulse rounded-2xl px-2 py-4 sm:rounded-[1.25rem]" key={index}>
          <div className="mx-auto h-[52px] w-[52px] rounded-full bg-slate-500/15" />
          <div className="mx-auto mt-3 h-3 w-4/5 rounded bg-slate-500/15" />
          <div className="mx-auto mt-2 h-3 w-3/5 rounded bg-slate-500/15" />
        </div>
      ))}
    </div>
  )

  const listSkeleton = (
    <div aria-hidden className="mt-6 grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_, index) => (
        <div className="surface-2 flex animate-pulse items-center gap-3 rounded-2xl p-4" key={index}>
          <div className="min-w-0 flex-1">
            <div className="h-3 w-1/4 rounded bg-slate-500/15" />
            <div className="mt-2.5 h-4 w-4/5 rounded bg-slate-500/15" />
          </div>
          <div className="h-[34px] w-[34px] shrink-0 rounded-full bg-slate-500/15" />
        </div>
      ))}
    </div>
  )

  const pdfFileName = (attachment: SmartNoteAttachment) => {
    const name = safeFileName(attachment.title ?? '', 'maxbird-document')
    return name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`
  }
  const downloadAttachment = (attachment: SmartNoteAttachment) => {
    if (!canViewProfiles || !attachment.url?.trim()) return
    void downloadUrlFile(attachment.url, pdfFileName(attachment))
    setMessage(tr(language, 'Download started!', 'ডাউনলোড শুরু হয়েছে!'))
  }
  const shareAttachment = async (attachment: SmartNoteAttachment) => {
    if (!canViewProfiles || !attachment.url?.trim()) return
    try {
      await navigator.clipboard.writeText(attachment.url)
      setMessage(tr(language, 'PDF link copied to clipboard!', 'পিডিএফ লিংক কপি করা হয়েছে!'))
    } catch {
      setMessage(attachment.url)
    }
  }
  const downloadAllAttachments = async () => {
    if (!canViewProfiles || zipping) return
    const files = attachments
      .filter((attachment) => attachment.url?.trim())
      .map((attachment) => ({ url: attachment.url!, fileName: pdfFileName(attachment) }))
    if (!files.length) return
    setZipping(true)
    setMessage(tr(language, 'Preparing ZIP...', 'ZIP তৈরি হচ্ছে...'))
    try {
      const zipName = `${safeFileName(selectedTitle || subjectTitle, 'maxbird-notes')}.zip`
      const { included, failed } = await downloadAllAsZip(files, zipName)
      setMessage(
        included
          ? tr(
              language,
              failed ? `ZIP downloaded (${included} files, ${failed} failed)` : 'ZIP download started!',
              failed ? `ZIP ডাউনলোড হয়েছে (${included}টি ফাইল, ${failed}টি ব্যর্থ)` : 'ZIP ডাউনলোড শুরু হয়েছে!',
            )
          : tr(language, 'Download failed', 'ডাউনলোড ব্যর্থ হয়েছে'),
      )
    } finally {
      setZipping(false)
    }
  }

  // SlideViewerDialog title: attachment.title ?: Smart Note (subject
  // screen) / chapterName (chapter screen). This exact title feeds the
  // viewer's downloadId and therefore the note_<downloadId> bookmark id.
  const viewerTitle = activeAttachment
    ? (activeAttachment.title ??
      (activeFromChapter
        ? (selectedChapter?.name ?? '')
        : tr(language, 'Smart Note', 'ই-বুক / স্মার্ট নোট')))
    : ''

  return (
    <section className="mb3-panel surface rounded-[2rem] p-4 shadow-sm sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-2">
          {inChapterResources && selectedChapter.fromList && (
            <button
              aria-label="Back"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition hover:bg-slate-500/10"
              onClick={() => {
                setSelectedChapter(null)
                setMessage('')
              }}
              type="button"
            >
              <ArrowLeft size={20} />
            </button>
          )}
          <span
            aria-hidden
            className="mt-2.5 h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: accent }}
          />
          <div className="min-w-0">
            <h4 className="font-display truncate text-xl font-extrabold sm:text-2xl">
              {headerTitle}
            </h4>
            <p className="muted mt-0.5 text-sm font-medium">{headerSubtitle}</p>
          </div>
        </div>
        <div
          aria-label={tr(language, 'Smart Notes', 'স্মার্ট নোট')}
          className="mb3-segmented flex w-full rounded-full border border-slate-500/15 bg-slate-500/8 p-1 sm:w-auto"
          role="tablist"
        >
          {(
            [
              ['subject', tr(language, 'Subject Notes', 'সাবজেক্ট রিসোর্স')],
              ['chapter', tr(language, 'Chapter Notes', 'চ্যাপ্টার রিসোর্স')],
            ] as const
          ).map(([value, label]) => (
            <button
              aria-selected={tab === value}
              className={`mb3-btn flex-1 truncate rounded-full px-3 py-2.5 text-[13px] transition sm:flex-none sm:px-5 ${
                tab === value ? 'font-bold text-white shadow' : 'muted font-medium'
              }`}
              style={tab === value ? { backgroundColor: accent } : undefined}
              key={value}
              onClick={() => switchTab(value)}
              role="tab"
              type="button"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {message && (
        <p
          className="mt-5 rounded-2xl bg-sky-500/10 p-4 text-center font-bold text-[#0369A1] dark:text-sky-300"
          role="status"
        >
          {message}
        </p>
      )}

      {tab === 'subject' ? (
        subjectQuery.isLoading ? (
          gridSkeleton
        ) : subjectQuery.data?.length ? (
          resourceGrid(subjectQuery.data, true, null)
        ) : (
          emptyView(
            tr(
              language,
              'No subject resources found',
              'এই বিষয়ের কোনো সাবজেক্ট রিসোর্স পাওয়া যায়নি',
            ),
            () => void subjectQuery.refetch(),
          )
        )
      ) : selectedChapter ? (
        chapterQuery.isLoading ? (
          gridSkeleton
        ) : chapterQuery.data?.length ? (
          resourceGrid(chapterQuery.data, false, selectedChapter)
        ) : (
          emptyView(
            tr(
              language,
              'No resources found for this chapter',
              'এই অধ্যায়ের জন্য কোনো রিসোর্স পাওয়া যায়নি',
            ),
            () => void chapterQuery.refetch(),
          )
        )
      ) : chaptersQuery.isLoading ? (
        listSkeleton
      ) : chaptersQuery.data?.length ? (
        <div className="mt-6 grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {chaptersQuery.data.map((chapter, index) => {
            const effectiveNo = academicChapterEffectiveNo(chapter)
            const name = academicChapterEffectiveName(chapter, language)
            return (
              <button
                className="mb3-card surface-2 flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg"
                key={chapter.id?.trim() ? chapter.id : (chapter.chapter_id ?? index)}
                onClick={() => {
                  setSelectedChapter({
                    id: academicChapterPrimaryId(chapter),
                    altId: academicChapterAltId(chapter),
                    name,
                    fromList: true,
                  })
                  setMessage('')
                }}
                type="button"
              >
                <span className="min-w-0 flex-1">
                  {effectiveNo != null && (
                    <span className="block text-[11px] font-semibold" style={{ color: accent }}>
                      {tr(
                        language,
                        `Chapter ${effectiveNo}`,
                        `অধ্যায় ${toLocalizedDigits(effectiveNo, language)}`,
                      )}
                    </span>
                  )}
                  <span className="mt-0.5 line-clamp-2 block text-sm font-bold leading-snug">
                    {name}
                  </span>
                </span>
                <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full" style={{ ...accentSoft, color: accent }}>
                  <ChevronRight size={15} />
                </span>
              </button>
            )
          })}
        </div>
      ) : (
        emptyView(tr(language, 'No chapters found', 'কোনো অধ্যায় পাওয়া যায়নি'), () =>
          void chaptersQuery.refetch(),
        )
      )}

      {attachments.length > 0 && !showSlideViewer && (
        <ModalPortal>
        <div
          aria-label={selectedTitle || tr(language, 'Documents', 'ডকুমেন্ট লিস্ট')}
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
          onClick={() => {
            setAttachments([])
            setActiveAttachment(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setAttachments([])
              setActiveAttachment(null)
            }
          }}
          role="dialog"
        >
          <div
            className="mb3-card surface max-h-[500px] w-[90%] max-w-lg overflow-y-auto rounded-3xl p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h5 className="font-display min-w-0 flex-1 truncate text-lg font-extrabold">
                {selectedTitle || tr(language, 'Documents', 'ডকুমেন্ট লিস্ট')}
              </h5>
              <button
                aria-label="Close"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-500/10 transition hover:bg-slate-500/20"
                onClick={() => {
                  setAttachments([])
                  setActiveAttachment(null)
                }}
                type="button"
              >
                <X size={18} />
              </button>
            </div>
            {canViewProfiles && attachments.length > 1 && (
              <button
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white transition disabled:opacity-50"
                disabled={zipping}
                onClick={() => void downloadAllAttachments()}
                style={{ backgroundColor: accent }}
                type="button"
              >
                {zipping ? <Loader2 aria-hidden className="animate-spin" size={16} /> : <Download size={16} />}
                {tr(language, 'Download All (ZIP)', 'সব ডাউনলোড করুন (ZIP)')}
              </button>
            )}
            <div className="mt-4 space-y-2.5">
              {attachments.map((attachment, index) => (
                <div
                  className="mb3-option flex w-full items-center gap-2 rounded-xl border border-slate-500/15 bg-slate-500/5 p-3 transition hover:bg-slate-500/10"
                  key={attachment.id ?? attachment.url ?? index}
                >
                <button
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  onClick={() => {
                    setActiveAttachment(attachment)
                    setShowSlideViewer(true)
                  }}
                  type="button"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-red-500/10 text-red-500">
                    <FileText size={22} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">
                      {attachment.title ?? tr(language, 'PDF Document', 'পিডিএফ ডকুমেন্ট')}
                    </span>
                    {attachment.description?.trim() && (
                      <span className="muted block truncate text-[11px]">
                        {attachment.description}
                      </span>
                    )}
                  </span>
                  <ChevronRight className="shrink-0" size={15} style={{ color: accent }} />
                </button>
                {canViewProfiles && attachment.url?.trim() && (
                  <>
                    <button
                      aria-label={tr(language, 'Download PDF', 'পিডিএফ ডাউনলোড করুন')}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 transition hover:bg-emerald-500/20 dark:text-emerald-400"
                      onClick={() => downloadAttachment(attachment)}
                      title={tr(language, 'Download PDF', 'পিডিএফ ডাউনলোড করুন')}
                      type="button"
                    >
                      <Download size={17} />
                    </button>
                    <button
                      aria-label={tr(language, 'Copy PDF link', 'পিডিএফ লিংক কপি করুন')}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sky-500/12 text-sky-600 transition hover:bg-sky-500/20 dark:text-sky-400"
                      onClick={() => void shareAttachment(attachment)}
                      title={tr(language, 'Copy PDF link', 'পিডিএফ লিংক কপি করুন')}
                      type="button"
                    >
                      <Share2 size={17} />
                    </button>
                  </>
                )}
                </div>
              ))}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
      {showSlideViewer && activeAttachment?.url && (
        <SlideViewerDialog
          initialIndex={0}
          items={[{ url: activeAttachment.url, title: viewerTitle }]}
          onClose={() => setShowSlideViewer(false)}
          title={viewerTitle}
        />
      )}
    </section>
  )
}

function ResourceIcon({ iconUrl }: { iconUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  if (!iconUrl?.trim() || failedUrl === iconUrl) return <BookOpen size={28} />
  return (
    <img
      alt=""
      className="h-8 w-8 object-contain"
      loading="lazy"
      onError={() => setFailedUrl(iconUrl)}
      src={iconUrl}
    />
  )
}
