import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark, BookmarkCheck, FileText, NotebookTabs, X } from 'lucide-react'
import { db } from '../lib/db'
import { buildNoteContentJson } from '../lib/savedItems'
import SlideViewerDialog from './SlideViewerDialog'
import { slideDownloadId } from '../lib/slideViewer'
import { tr, usePreferences } from '../lib/preferences'
import {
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
}

export default function SmartNotesPanel({
  programId,
  phaseId,
  subjectCode,
  subjectTitle,
  chapterId,
  altChapterId,
  chapterName,
}: SmartNotesPanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'chapter' | 'subject'>('subject')
  const [selectedTitle, setSelectedTitle] = useState('')
  const [attachments, setAttachments] = useState<SmartNoteAttachment[]>([])
  const [activeAttachment, setActiveAttachment] = useState<SmartNoteAttachment | null>(null)
  const [showSlideViewer, setShowSlideViewer] = useState(false)
  const [message, setMessage] = useState('')

  const chapterQuery = useQuery({
    queryKey: ['smart-notes-chapter', programId, phaseId, subjectCode, chapterId, altChapterId, language],
    queryFn: () =>
      loadChapterSmartNotes({
        chapterId,
        altChapterId,
        phaseId,
        subjectCode,
        programId,
        language,
      }),
  })
  const subjectQuery = useQuery({
    queryKey: ['smart-notes-subject', programId, phaseId, subjectCode],
    queryFn: () => loadSubjectSmartNotes({ subjectCode, phaseId, programId }),
  })
  const savedQuery = useQuery({
    queryKey: ['saved-items'],
    queryFn: () => db.savedItems.orderBy('timestamp').reverse().toArray(),
  })

  const openMutation = useMutation({
    mutationFn: (resource: SmartNoteResource) =>
      openSmartNoteAttachments({
        resource,
        programId,
        phaseId,
        subjectCode,
        chapterId,
        altChapterId,
        isSubjectSpecific: tab === 'subject',
      }),
    onSuccess: (result, resource) => {
      setSelectedTitle(
        tab === 'subject'
          ? (resource.title ?? tr(language, 'E-Book', 'ই-বুক'))
          : `${resource.title ?? tr(language, 'Note', 'নোট')} - ${chapterName ?? ''}`,
      )
      setAttachments(result)
      setActiveAttachment(result[0] ?? null)
      setMessage(
        result.length
          ? ''
          : tr(language, 'No PDF found for this resource', 'এই রিসোর্সের কোন পিডিএফ পাওয়া যায়নি'),
      )
    },
    onError: (error) => {
      setMessage(
        error instanceof Error
          ? error.message
          : tr(language, 'Could not load PDF', 'পিডিএফ লোড করা যায়নি'),
      )
    },
  })

  const resources = tab === 'chapter' ? chapterQuery.data : subjectQuery.data
  const loading = tab === 'chapter' ? chapterQuery.isLoading : subjectQuery.isLoading
  const error = tab === 'chapter' ? chapterQuery.error : subjectQuery.error

  // SlideViewerDialog title = attachment.title ?: Smart Note; bookmark
  // downloadId hashes that exact title.
  const noteSaveId = (attachment: SmartNoteAttachment) =>
    `note_${slideDownloadId(
      attachment.url ?? '',
      attachment.title ?? tr(language, 'Smart Note', 'ই-বুক / স্মার্ট নোট'),
    )}`

  const saveAttachment = async (attachment: SmartNoteAttachment) => {
    if (!attachment.url) return
    const id = noteSaveId(attachment)
    const legacyId = `note_${attachment.id || attachment.url}`
    const existing = (await db.savedItems.get(id)) ?? (await db.savedItems.get(legacyId))
    if (existing) {
      await db.savedItems.bulkDelete([id, legacyId])
      setMessage(tr(language, 'Removed from saved items', 'আইটেমটি সংরক্ষণ থেকে মুছে ফেলা হয়েছে'))
    } else {
      await db.savedItems.put({
        id,
        type: 'NOTE',
        title: attachment.title || selectedTitle || tr(language, 'Smart Note', 'স্মার্ট নোট'),
        subtitle: [subjectTitle, chapterName].filter(Boolean).join(' • '),
        contentJson: buildNoteContentJson({
          url: attachment.url,
          pdfTitle: attachment.title || selectedTitle,
          chapterName,
          subjectName: subjectTitle,
        }),
        timestamp: Date.now(),
      })
      setMessage(tr(language, 'Item saved', 'আইটেমটি সংরক্ষিত হয়েছে'))
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
    ])
  }

  return (
    <section className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h4 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
            <NotebookTabs className="text-[#0284C7]" />
            {tr(language, 'Smart Notes', 'স্মার্ট নোট')}
          </h4>
          <p className="muted mt-1">
            {[subjectTitle, chapterName].filter(Boolean).join(' • ')}
          </p>
        </div>
        <div className="flex rounded-full bg-sky-500/10 p-1">
          <button
            className={`rounded-full px-4 py-2 text-sm font-extrabold ${tab === 'chapter' ? 'bg-[#0284C7] text-white' : 'text-[#0284C7]'}`}
            onClick={() => setTab('chapter')}
            type="button"
          >
            {tr(language, 'Chapter notes', 'অধ্যায়ের নোট')}
          </button>
          <button
            className={`rounded-full px-4 py-2 text-sm font-extrabold ${tab === 'subject' ? 'bg-[#0284C7] text-white' : 'text-[#0284C7]'}`}
            onClick={() => setTab('subject')}
            type="button"
          >
            {tr(language, 'Subject notes', 'বিষয়ের নোট')}
          </button>
        </div>
      </div>

      {message && (
        <p className="mt-5 rounded-2xl bg-sky-500/10 p-4 font-bold text-[#0369A1] dark:text-sky-300">
          {message}
        </p>
      )}

      {loading ? (
        <p className="muted mt-8 text-center font-bold">
          {tr(language, 'Loading smart notes…', 'স্মার্ট নোট লোড হচ্ছে…')}
        </p>
      ) : error ? (
        <p className="mt-8 text-center font-bold text-rose-500">
          {error instanceof Error
            ? error.message
            : tr(language, 'Failed to load resources', 'রিসোর্স লোড করতে সমস্যা হয়েছে')}
        </p>
      ) : resources?.length ? (
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {resources.map((resource, index) => (
            <button
              className="surface-2 group rounded-[1.5rem] p-5 text-left transition hover:-translate-y-1 hover:shadow-xl disabled:opacity-50"
              disabled={openMutation.isPending}
              key={resource.id ?? `${resource.title}-${index}`}
              onClick={() => openMutation.mutate(resource)}
              type="button"
            >
              {resource.icon_url ? (
                <img alt="" className="h-12 w-12 object-contain" src={resource.icon_url} />
              ) : (
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-sky-500/12 text-[#0284C7]">
                  <FileText />
                </span>
              )}
              <span className="mt-4 block font-extrabold leading-snug">
                {resource.title || tr(language, 'PDF Notes', 'পিডিএফ নোট')}
              </span>
              <span className="muted mt-2 block text-sm font-bold">
                {openMutation.isPending
                  ? tr(language, 'Opening…', 'খোলা হচ্ছে…')
                  : tr(language, 'Open PDF', 'PDF খুলুন')}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-8 text-center">
          <FileText className="mx-auto text-[#0284C7]" size={36} />
          <p className="mt-3 font-bold">
            {tr(language, 'No smart notes were returned here yet.', 'এখানে এখনো কোনো স্মার্ট নোট পাওয়া যায়নি।')}
          </p>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="mt-7 rounded-[1.75rem] border border-slate-500/15 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h5 className="font-display text-xl font-extrabold">{selectedTitle}</h5>
            <button
              aria-label="Close attachments"
              className="ghost-btn !rounded-full !p-2"
              onClick={() => {
                setAttachments([])
                setActiveAttachment(null)
              }}
              type="button"
            >
              <X size={18} />
            </button>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {attachments.map((attachment, index) => (
              <button
                className={`rounded-full px-4 py-2 text-sm font-extrabold ${
                  activeAttachment?.url === attachment.url
                    ? 'bg-[#0284C7] text-white'
                    : 'bg-sky-500/10 text-[#0284C7]'
                }`}
                key={attachment.id ?? attachment.url ?? index}
                onClick={() => setActiveAttachment(attachment)}
                type="button"
              >
                {attachment.title || `${tr(language, 'File', 'ফাইল')} ${index + 1}`}
              </button>
            ))}
          </div>
          {activeAttachment?.url && (
            <>
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  className="primary-btn inline-flex items-center gap-2"
                  onClick={() => setShowSlideViewer(true)}
                  type="button"
                >
                  <FileText size={17} />
                  {tr(language, 'Open PDF', 'PDF খুলুন')}
                </button>
                <button
                  className="ghost-btn inline-flex items-center gap-2"
                  onClick={() => void saveAttachment(activeAttachment)}
                  type="button"
                >
                  {(savedQuery.data ?? []).some(
                    (item) =>
                      item.id === noteSaveId(activeAttachment) ||
                      item.id === `note_${activeAttachment.id || activeAttachment.url}`,
                  ) ? (
                    <BookmarkCheck size={17} />
                  ) : (
                    <Bookmark size={17} />
                  )}
                  {tr(language, 'Save note', 'নোট সংরক্ষণ করুন')}
                </button>
              </div>
              {activeAttachment.description && (
                <p className="muted mt-3">{activeAttachment.description}</p>
              )}
              <button
                className="mt-4 grid h-44 w-full place-items-center rounded-[1.5rem] border border-dashed border-sky-500/30 bg-sky-500/5 font-extrabold text-[#0284C7] transition hover:bg-sky-500/10"
                onClick={() => setShowSlideViewer(true)}
                type="button"
              >
                <span className="flex flex-col items-center gap-2">
                  <FileText size={34} />
                  {activeAttachment.title || selectedTitle}
                  <span className="text-sm">{tr(language, 'Tap to read', 'পড়তে ট্যাপ করুন')}</span>
                </span>
              </button>
            </>
          )}
        </div>
      )}
      {showSlideViewer && activeAttachment?.url && (
        <SlideViewerDialog
          initialIndex={0}
          items={[
            {
              url: activeAttachment.url,
              title:
                activeAttachment.title ??
                tr(language, 'Smart Note', 'ই-বুক / স্মার্ট নোট'),
            },
          ]}
          onClose={() => setShowSlideViewer(false)}
          title={
            activeAttachment.title ??
            tr(language, 'Smart Note', 'ই-বুক / স্মার্ট নোট')
          }
        />
      )}
    </section>
  )
}
