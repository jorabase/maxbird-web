import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  FileText,
  Library,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
  Volume2,
} from 'lucide-react'
import {
  fetchLibraryFileHtml,
  fetchLibraryIndex,
  libraryFileProxyUrl,
  type LibraryChapter,
  type LibraryClassGroup,
  type LibraryHtmlFile,
  type LibrarySubject,
} from '../lib/library'
import { tr, usePreferences } from '../lib/preferences'

function isPdf(file: LibraryHtmlFile): boolean {
  return file.fileUrl.toLowerCase().split('?')[0].endsWith('.pdf')
}

function Reader({ file, onBack }: { file: LibraryHtmlFile; onBack: () => void }) {
  const { language } = usePreferences()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [speaking, setSpeaking] = useState(false)
  const [paused, setPaused] = useState(false)
  const pdf = isPdf(file)
  const htmlQuery = useQuery({
    queryKey: ['library-file', file.id, file.fileUrl, file.version],
    enabled: !pdf,
    queryFn: () => fetchLibraryFileHtml(file.fileUrl),
  })

  useEffect(() => {
    return () => window.speechSynthesis?.cancel()
  }, [])

  const readerText = useMemo(() => {
    if (!htmlQuery.data) return ''
    const document = new DOMParser().parseFromString(htmlQuery.data, 'text/html')
    document.querySelectorAll('script, style, nav, header, footer').forEach((node) => node.remove())
    return document.body.textContent?.replace(/\s+/g, ' ').trim() ?? ''
  }, [htmlQuery.data])

  const toggleSpeech = () => {
    if (!('speechSynthesis' in window) || !readerText) return
    if (speaking && !paused) {
      window.speechSynthesis.pause()
      setPaused(true)
      return
    }
    if (speaking && paused) {
      window.speechSynthesis.resume()
      setPaused(false)
      return
    }
    window.speechSynthesis.cancel()
    const chunks = readerText.match(/.{1,220}(?:\s|$)/g) ?? [readerText]
    chunks.forEach((chunk, index) => {
      const utterance = new SpeechSynthesisUtterance(chunk.trim())
      utterance.lang = /[\u0980-\u09FF]/.test(chunk) ? 'bn-BD' : 'en-US'
      utterance.rate = 0.92
      if (index === chunks.length - 1) {
        utterance.onend = () => {
          setSpeaking(false)
          setPaused(false)
        }
      }
      window.speechSynthesis.speak(utterance)
    })
    setSpeaking(true)
    setPaused(false)
  }

  const stopSpeech = () => {
    window.speechSynthesis?.cancel()
    setSpeaking(false)
    setPaused(false)
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="ghost-btn inline-flex items-center gap-2" onClick={onBack} type="button">
          <ArrowLeft size={18} />
          {tr(language, 'Back to library', 'লাইব্রেরিতে ফিরুন')}
        </button>
        <span className="flex-1" />
        {!pdf && readerText && (
          <>
            <button className="primary-btn inline-flex items-center gap-2" onClick={toggleSpeech} type="button">
              {speaking && !paused ? <Pause size={18} /> : speaking ? <Play size={18} /> : <Volume2 size={18} />}
              {speaking && !paused
                ? tr(language, 'Pause voice', 'ভয়েস থামান')
                : speaking
                  ? tr(language, 'Resume voice', 'ভয়েস চালু করুন')
                  : tr(language, 'Listen', 'শুনুন')}
            </button>
            {speaking && (
              <button aria-label="Stop voice" className="ghost-btn" onClick={stopSpeech} type="button">
                <Square size={17} />
              </button>
            )}
          </>
        )}
      </div>

      <div className="surface rounded-[2rem] p-6 shadow-sm">
        <p className="text-sm font-extrabold uppercase tracking-wide text-[#0284C7]">
          {[file.classTitle, file.subjectTitle, file.chapterTitle].filter(Boolean).join(' • ')}
        </p>
        <h2 className="font-display mt-2 text-3xl font-extrabold">{file.title}</h2>
        {file.description && <p className="muted mt-2">{file.description}</p>}
      </div>

      {pdf ? (
        <iframe
          className="h-[78vh] w-full rounded-[2rem] border border-slate-500/15 bg-white shadow-xl"
          src={libraryFileProxyUrl(file.fileUrl)}
          title={file.title}
        />
      ) : htmlQuery.isLoading ? (
        <div className="surface rounded-[2rem] p-10 text-center font-bold">
          {tr(language, 'Loading book…', 'বই লোড হচ্ছে…')}
        </div>
      ) : htmlQuery.isError ? (
        <div className="surface rounded-[2rem] p-8 text-center font-bold text-rose-500">
          {htmlQuery.error instanceof Error
            ? htmlQuery.error.message
            : tr(language, 'Failed to load book', 'বইটি লোড করা যায়নি')}
        </div>
      ) : (
        <iframe
          className="h-[78vh] w-full rounded-[2rem] border border-slate-500/15 bg-white shadow-xl"
          onLoad={() => {
            const frame = frameRef.current
            const saved = Number(localStorage.getItem(`html_scroll_pos_${file.id}`) ?? 0)
            const doc = frame?.contentDocument
            if (!frame || !doc) return
            const maxScroll = Math.max(0, doc.documentElement.scrollHeight - frame.clientHeight)
            frame.contentWindow?.scrollTo(0, maxScroll * Math.min(1, Math.max(0, saved)))
            frame.contentWindow?.addEventListener('scroll', () => {
              const currentMax = Math.max(
                1,
                doc.documentElement.scrollHeight - frame.clientHeight,
              )
              localStorage.setItem(
                `html_scroll_pos_${file.id}`,
                String((frame.contentWindow?.scrollY ?? 0) / currentMax),
              )
            })
          }}
          ref={frameRef}
          sandbox="allow-same-origin"
          srcDoc={htmlQuery.data}
          title={file.title}
        />
      )}
    </section>
  )
}

export default function LibraryPage() {
  const { language } = usePreferences()
  const [search, setSearch] = useState('')
  const [selectedClass, setSelectedClass] = useState<LibraryClassGroup | null>(null)
  const [selectedSubject, setSelectedSubject] = useState<LibrarySubject | null>(null)
  const [selectedChapter, setSelectedChapter] = useState<LibraryChapter | null>(null)
  const [selectedFile, setSelectedFile] = useState<LibraryHtmlFile | null>(null)
  const libraryQuery = useQuery({
    queryKey: ['library-index'],
    queryFn: () => fetchLibraryIndex(false),
  })

  const allFiles = useMemo(
    () =>
      (libraryQuery.data?.index.classes ?? []).flatMap((classGroup) =>
        classGroup.subjects.flatMap((subject) =>
          subject.chapters.flatMap((chapter) => chapter.files),
        ),
      ),
    [libraryQuery.data],
  )
  const searchResults = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return []
    return allFiles.filter((file) =>
      [file.title, file.description, file.classTitle, file.subjectTitle, file.chapterTitle]
        .join(' ')
        .toLowerCase()
        .includes(query),
    )
  }, [allFiles, search])

  if (selectedFile) {
    return <Reader file={selectedFile} onBack={() => setSelectedFile(null)} />
  }

  const classes = libraryQuery.data?.index.classes ?? []
  return (
    <section className="space-y-6">
      <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-7 text-white shadow-2xl shadow-sky-950/20 sm:p-10">
        <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/15 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-bold">
              <Library size={17} />
              {allFiles.length} {tr(language, 'books and lessons', 'বই ও পাঠ')}
            </div>
            <h2 className="font-display text-4xl font-extrabold">
              {tr(language, 'MaxBird Library', 'MaxBird লাইব্রেরি')}
            </h2>
            <p className="mt-2 max-w-2xl text-white/80">
              {tr(
                language,
                'Read HTML books and PDFs, search instantly, and listen with voice.',
                'HTML বই ও PDF পড়ুন, দ্রুত খুঁজুন এবং ভয়েসে শুনুন।',
              )}
            </p>
            {libraryQuery.data?.offline && (
              <p className="mt-3 font-bold text-amber-200">
                {tr(language, 'Showing offline cached library', 'অফলাইন ক্যাশ থেকে লাইব্রেরি দেখানো হচ্ছে')}
              </p>
            )}
          </div>
          <button
            className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-3 font-extrabold text-[#0369A1] shadow-lg transition hover:-translate-y-0.5"
            onClick={() => void libraryQuery.refetch()}
            type="button"
          >
            <RefreshCw className={libraryQuery.isFetching ? 'animate-spin' : ''} size={18} />
            {tr(language, 'Refresh', 'রিফ্রেশ')}
          </button>
        </div>
      </div>

      <label className="surface flex items-center gap-3 rounded-full px-5 py-4 shadow-sm">
        <Search className="muted shrink-0" size={20} />
        <input
          className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
          onChange={(event) => setSearch(event.target.value)}
          placeholder={tr(language, 'Search books, subjects or chapters…', 'বই, বিষয় বা অধ্যায় খুঁজুন…')}
          value={search}
        />
      </label>

      {libraryQuery.isLoading && (
        <div className="surface rounded-[2rem] p-10 text-center font-bold">
          {tr(language, 'Loading library…', 'লাইব্রেরি লোড হচ্ছে…')}
        </div>
      )}
      {libraryQuery.isError && (
        <div className="surface rounded-[2rem] p-8 text-center">
          <BookOpen className="mx-auto text-[#0284C7]" size={38} />
          <p className="mx-auto mt-4 max-w-xl font-bold text-rose-500">
            {libraryQuery.error instanceof Error
              ? libraryQuery.error.message
              : tr(language, 'Could not load library.', 'লাইব্রেরি লোড করা যায়নি।')}
          </p>
        </div>
      )}

      {search.trim() ? (
        <div className="grid gap-4 md:grid-cols-2">
          {searchResults.map((file) => (
            <button
              className="surface flex items-start gap-4 rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
              key={file.id}
              onClick={() => setSelectedFile(file)}
              type="button"
            >
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/12 text-[#0284C7]">
                <FileText />
              </span>
              <span className="min-w-0">
                <span className="block font-extrabold">{file.title}</span>
                <span className="muted mt-1 block text-sm">
                  {[file.classTitle, file.subjectTitle, file.chapterTitle].filter(Boolean).join(' • ')}
                </span>
              </span>
            </button>
          ))}
          {!searchResults.length && !libraryQuery.isLoading && (
            <div className="surface rounded-[2rem] p-8 text-center font-bold md:col-span-2">
              {tr(language, 'No matching book found.', 'মিল আছে এমন বই পাওয়া যায়নি।')}
            </div>
          )}
        </div>
      ) : !selectedClass ? (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {classes.map((classGroup) => {
            const chapterCount = classGroup.subjects.reduce(
              (total, subject) => total + subject.chapters.length,
              0,
            )
            const fileCount = classGroup.subjects.reduce(
              (total, subject) =>
                total + subject.chapters.reduce((sum, chapter) => sum + chapter.files.length, 0),
              0,
            )
            return (
              <button
                className="surface group overflow-hidden rounded-[2rem] text-left shadow-sm transition hover:-translate-y-1 hover:shadow-2xl"
                key={classGroup.id}
                onClick={() => setSelectedClass(classGroup)}
                type="button"
              >
                <div
                  className="h-36 p-6 text-white"
                  style={{
                    background: classGroup.colorHex
                      ? `linear-gradient(135deg, ${classGroup.colorHex}, #0284C7)`
                      : 'linear-gradient(135deg, #0369A1, #8B5CF6)',
                  }}
                >
                  {classGroup.badge && (
                    <span className="rounded-full bg-white/20 px-3 py-1 text-xs font-extrabold">
                      {classGroup.badge}
                    </span>
                  )}
                  <h3 className="font-display mt-4 text-2xl font-extrabold">{classGroup.title}</h3>
                  {classGroup.subtitle && <p className="mt-1 text-white/80">{classGroup.subtitle}</p>}
                </div>
                <div className="flex items-center justify-between p-5 font-bold">
                  <span>
                    {classGroup.subjects.length} {tr(language, 'subjects', 'বিষয়')} • {chapterCount}{' '}
                    {tr(language, 'chapters', 'অধ্যায়')} • {fileCount} {tr(language, 'files', 'ফাইল')}
                  </span>
                  <ChevronRight className="transition group-hover:translate-x-1" />
                </div>
              </button>
            )
          })}
        </div>
      ) : !selectedSubject ? (
        <div className="space-y-5">
          <button className="ghost-btn inline-flex items-center gap-2" onClick={() => setSelectedClass(null)} type="button">
            <ArrowLeft size={18} /> {tr(language, 'All classes', 'সব শ্রেণি')}
          </button>
          <h3 className="font-display text-3xl font-extrabold">{selectedClass.title}</h3>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {selectedClass.subjects.map((subject) => (
              <button
                className="surface group overflow-hidden rounded-[2rem] text-left shadow-sm transition hover:-translate-y-1 hover:shadow-2xl"
                key={subject.id}
                onClick={() => setSelectedSubject(subject)}
                type="button"
              >
                {subject.coverUrl ? (
                  <img alt="" className="h-44 w-full object-cover" src={subject.coverUrl} />
                ) : (
                  <div
                    className="grid h-44 place-items-center text-white"
                    style={{
                      background: subject.colorHex
                        ? `linear-gradient(135deg, ${subject.colorHex}, #00B4D8)`
                        : 'linear-gradient(135deg, #0284C7, #10B981)',
                    }}
                  >
                    <BookOpen size={48} />
                  </div>
                )}
                <div className="p-5">
                  <h4 className="font-display text-xl font-extrabold">{subject.title}</h4>
                  {subject.subtitle && <p className="muted mt-1">{subject.subtitle}</p>}
                  <p className="muted mt-3 text-sm font-bold">
                    {subject.chapters.length} {tr(language, 'chapters', 'অধ্যায়')}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : !selectedChapter ? (
        <div className="space-y-5">
          <button className="ghost-btn inline-flex items-center gap-2" onClick={() => setSelectedSubject(null)} type="button">
            <ArrowLeft size={18} /> {selectedClass.title}
          </button>
          <h3 className="font-display text-3xl font-extrabold">{selectedSubject.title}</h3>
          <div className="space-y-3">
            {selectedSubject.chapters.map((chapter) => (
              <button
                className="surface flex w-full items-center gap-4 rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl"
                key={chapter.id}
                onClick={() => setSelectedChapter(chapter)}
                type="button"
              >
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/12 font-display font-extrabold text-[#0284C7]">
                  {chapter.chapterNumber}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold">{chapter.title}</span>
                  {chapter.subtitle && <span className="muted block text-sm">{chapter.subtitle}</span>}
                  <span className="muted text-sm">
                    {chapter.files.length} {tr(language, 'files', 'ফাইল')}
                  </span>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <button className="ghost-btn inline-flex items-center gap-2" onClick={() => setSelectedChapter(null)} type="button">
            <ArrowLeft size={18} /> {selectedSubject.title}
          </button>
          <h3 className="font-display text-3xl font-extrabold">{selectedChapter.title}</h3>
          <div className="grid gap-4 md:grid-cols-2">
            {selectedChapter.files.map((file) => (
              <button
                className="surface flex items-start gap-4 rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                key={file.id}
                onClick={() => setSelectedFile(file)}
                type="button"
              >
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#8B5CF6] text-white">
                  <FileText />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold">{file.title}</span>
                  {file.description && <span className="muted mt-1 block text-sm">{file.description}</span>}
                  <span className="muted mt-2 block text-xs font-bold">
                    {isPdf(file) ? 'PDF' : 'HTML'}
                    {file.fileSizeBytes > 0
                      ? ` • ${(file.fileSizeBytes / 1024 / 1024).toFixed(2)} MB`
                      : ''}
                  </span>
                </span>
                <ChevronRight className="shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
