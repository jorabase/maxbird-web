// Library list + HTML/PDF reader. Reader controls port
// ui/screens/LibraryHtmlReaderScreen.kt: Original/Light/Sepia/Dark themes,
// 75–175% text zoom, loadDataWithBaseURL-equivalent relative-asset base,
// paragraph read-aloud with highlight, TTS rate cycle
// (0.75 -> 1 -> 1.25 -> 1.5) and voice choice/test. The book's own
// window.AndroidApp JS bridge cannot run in a sandboxed srcDoc iframe, so
// read-aloud is driven from here with the browser speechSynthesis voices.
// Bookmarking saves a NOTE item (web addition; Android reader only had
// offline save, which is excluded on web) and the reader carries the same
// student watermark as the lesson player.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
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
import {
  buildNoteContentJson,
  consumeSavedOpenIntent,
  isSavedItem,
  toggleSavedItem,
  SAVED_OPEN_EVENT,
  type SavedOpenIntent,
} from '../lib/savedItems'
import { recordSavedOrQuizActivity } from '../lib/gamification'
import SlideViewerDialog from '../components/SlideViewerDialog'

function isPdf(file: LibraryHtmlFile): boolean {
  return file.fileUrl.toLowerCase().split('?')[0].endsWith('.pdf')
}

type ReaderThemeMode = 'ORIGINAL' | 'LIGHT' | 'SEPIA' | 'DARK'

const READER_THEMES: Array<{ id: ReaderThemeMode; en: string; bn: string; css: string }> = [
  { id: 'ORIGINAL', en: 'Original', bn: 'মূল', css: '' },
  {
    id: 'LIGHT',
    en: 'Light',
    bn: 'লাইট',
    css: 'html, body { background: #FFFFFF !important; color: #111827 !important; }',
  },
  {
    id: 'SEPIA',
    en: 'Sepia',
    bn: 'সেপিয়া',
    css: 'html, body { background: #FBF4E4 !important; color: #3B2F2F !important; } p, li, div, span { color: #3B2F2F !important; }',
  },
  {
    id: 'DARK',
    en: 'Dark',
    bn: 'ডার্ক',
    css: 'html, body { background: #0B1220 !important; color: #E2E8F0 !important; } p, li, h1, h2, h3, h4, span { color: #E2E8F0 !important; }',
  },
]

function toBengaliDigits(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => '০১২৩৪৫৬৭৮৯'[Number(digit)])
}

function localizedDigits(value: number | string, language: 'bn' | 'en'): string {
  return language === 'bn' ? toBengaliDigits(value) : String(value)
}

// OfflineBookTtsManager.splitByLanguageAndSentences (maxChunkChars 420):
// Bangla/English word runs, short English runs (<=5 words) merge into
// Bangla, long runs split at sentence punctuation.
function splitByLanguageAndSentences(
  rawText: string,
  maxChunkChars = 420,
): Array<{ text: string; lang: 'bn' | 'en' }> {
  const cleaned = rawText
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return []
  const hasBangla = /[\u0980-\u09FF]/.test(cleaned)
  const subSplit = (text: string, lang: 'bn' | 'en') => {
    if (text.length <= maxChunkChars) return [{ text, lang }]
    const sentences = text.match(/[^।?!.;]+[।?!.;]?/g) ?? [text]
    const chunks: Array<{ text: string; lang: 'bn' | 'en' }> = []
    let current = ''
    for (const sentence of sentences) {
      if (sentence.length > maxChunkChars) {
        if (current.trim()) chunks.push({ text: current.trim(), lang })
        current = ''
        for (let i = 0; i < sentence.length; i += maxChunkChars) {
          chunks.push({ text: sentence.slice(i, i + maxChunkChars).trim(), lang })
        }
      } else if ((current + sentence).length > maxChunkChars) {
        if (current.trim()) chunks.push({ text: current.trim(), lang })
        current = sentence
      } else {
        current += sentence
      }
    }
    if (current.trim()) chunks.push({ text: current.trim(), lang })
    return chunks.filter((chunk) => chunk.text)
  }
  if (!hasBangla) return subSplit(cleaned, 'en')
  type Run = { words: string[]; lang: 'bn' | 'en' }
  const runs: Run[] = []
  let currentLang: 'bn' | 'en' = 'bn'
  for (const word of cleaned.split(' ')) {
    const lang: 'bn' | 'en' = /[\u0980-\u09FF]/.test(word)
      ? 'bn'
      : /[A-Za-z]/.test(word)
        ? 'en'
        : currentLang
    currentLang = lang
    const last = runs[runs.length - 1]
    if (last && last.lang === lang) last.words.push(word)
    else runs.push({ words: [word], lang })
  }
  const merged: Run[] = []
  for (const run of runs) {
    const englishWords = run.words.filter((word) => /[A-Za-z]/.test(word)).length
    const effective =
      run.lang === 'en' && englishWords <= 5 ? ('bn' as const) : run.lang
    const last = merged[merged.length - 1]
    if (last && last.lang === effective) last.words.push(...run.words)
    else merged.push({ words: [...run.words], lang: effective })
  }
  return merged.flatMap((run) => subSplit(run.words.join(' '), run.lang))
}

// OfflineBookTtsManager voice scoring.
function voiceScore(voice: SpeechSynthesisVoice, lang: 'bn' | 'en'): number {
  const voiceLang = voice.lang.toLowerCase()
  if (!voiceLang.startsWith(lang)) return -Infinity
  let score = 0
  if (voice.localService) score += 500
  else score -= 200
  if (lang === 'bn' && voiceLang === 'bn-bd') score += 120
  if (lang === 'bn' && voiceLang === 'bn-in') score += 60
  if (lang === 'en' && voiceLang === 'en-us') score += 120
  const name = voice.name.toLowerCase()
  if (name.includes('-local')) score += 80
  if (name.includes('ban') || name.includes('baf')) score += 45
  if (name.includes('network')) score -= 180
  return score
}

/** Same identity source as the lesson-player watermark (App profile cache),
 *  falling back to the device-access saved name. Never a dummy name. */
function useWatermark(): string {
  const queryClient = useQueryClient()
  const cached = queryClient.getQueriesData<{
    first_name?: string
    last_name?: string
    user?: { phone?: string }
  }>({ queryKey: ['profile'] })
  for (const [, profile] of cached) {
    const name = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ')
    if (name) return name
    if (profile?.user?.phone) return profile.user.phone
  }
  const savedName = localStorage.getItem('maxbird_saved_student_name')?.split('|')[0].trim()
  return savedName || 'MaxBird'
}

/** Android loadDataWithBaseURL(remoteUrl dir + '/', html): inject <base> so
 *  relative images/styles/fonts in the book resolve against its R2 folder. */
function withAssetBase(html: string, fileUrl: string): string {
  if (!/^https?:\/\//i.test(fileUrl)) return html
  const baseUrl = `${fileUrl.split(/[?#]/)[0].replace(/\/[^/]*$/, '')}/`
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const head = parsed.head ?? parsed.documentElement
  let base = parsed.querySelector('base')
  if (!base) {
    base = parsed.createElement('base')
    head.prepend(base)
  }
  const existing = base.getAttribute('href') ?? ''
  if (!/^https?:\/\//i.test(existing)) base.setAttribute('href', baseUrl)
  return `<!DOCTYPE html>\n${parsed.documentElement.outerHTML}`
}

function Reader({
  file,
  watermark,
  onBack,
}: {
  file: LibraryHtmlFile
  watermark: string
  onBack: () => void
}) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const pdf = isPdf(file)
  const bookmarkId = `note_${file.id}`

  const [isSaved, setIsSaved] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [showSlideViewer, setShowSlideViewer] = useState(false)
  // Android reader theme/zoom are remember-only (not persisted).
  const [theme, setTheme] = useState<ReaderThemeMode>('ORIGINAL')
  const [textZoom, setTextZoom] = useState(100)
  const [speechRate, setSpeechRate] = useState(1)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voiceUri, setVoiceUri] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const [paused, setPaused] = useState(false)
  const [paragraphIndex, setParagraphIndex] = useState(-1)
  const [paragraphCount, setParagraphCount] = useState(0)
  const [readingLanguage, setReadingLanguage] = useState<'bn' | 'en'>('bn')
  const paragraphsRef = useRef<string[]>([])
  const generationRef = useRef(0)
  const rateRef = useRef(speechRate)
  const voiceUriRef = useRef(voiceUri)
  const ttsNodesRef = useRef<HTMLElement[]>([])
  useEffect(() => {
    rateRef.current = speechRate
    voiceUriRef.current = voiceUri
  }, [speechRate, voiceUri])

  const htmlQuery = useQuery({
    queryKey: ['library-file', file.id, file.fileUrl, file.version],
    enabled: !pdf,
    queryFn: () => fetchLibraryFileHtml(file.fileUrl),
  })
  const readerHtml = useMemo(
    () => (htmlQuery.data ? withAssetBase(htmlQuery.data, file.fileUrl) : undefined),
    [file.fileUrl, htmlQuery.data],
  )

  useEffect(() => {
    let cancelled = false
    void isSavedItem(bookmarkId).then((saved) => {
      if (!cancelled) setIsSaved(saved)
    })
    return () => {
      cancelled = true
    }
  }, [bookmarkId])

  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const loadVoices = () => setVoices(window.speechSynthesis.getVoices())
    loadVoices()
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices)
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices)
  }, [])

  const stopSpeech = useCallback(() => {
    generationRef.current += 1
    window.speechSynthesis?.cancel()
    setSpeaking(false)
    setPaused(false)
    setParagraphIndex(-1)
    const doc = frameRef.current?.contentDocument
    doc?.querySelectorAll('.maxbird-tts-hl').forEach((node) => {
      const element = node as HTMLElement
      element.classList.remove('maxbird-tts-hl')
      element.style.backgroundColor = element.getAttribute('data-mb-orig-bg') ?? ''
    })
  }, [])

  useEffect(() => stopSpeech, [stopSpeech])

  // Save scroll ratio on dispose (Android reader onDispose).
  useEffect(
    () => () => {
      const frame = frameRef.current
      const doc = frame?.contentDocument
      if (!frame || !doc) return
      const maxScroll = Math.max(
        1,
        doc.documentElement.scrollHeight - frame.clientHeight,
      )
      const ratio = Math.min(
        1,
        Math.max(0, (frame.contentWindow?.scrollY ?? 0) / maxScroll),
      )
      localStorage.setItem(`html_scroll_pos_${file.id}`, String(ratio))
    },
    [file.id],
  )

  const applyReaderStyle = useCallback(() => {
    const doc = frameRef.current?.contentDocument
    if (!doc?.head || !doc.body) return
    let style = doc.getElementById('maxbird-reader-theme-style') as HTMLStyleElement | null
    if (!style) {
      style = doc.createElement('style')
      style.id = 'maxbird-reader-theme-style'
      doc.head.appendChild(style)
    }
    style.textContent = READER_THEMES.find((entry) => entry.id === theme)?.css ?? ''
    // Android WebView textZoom; CSS zoom is the closest browser equivalent.
    doc.body.style.setProperty('zoom', String(textZoom / 100))
  }, [textZoom, theme])

  useEffect(() => {
    applyReaderStyle()
  }, [applyReaderStyle, readerHtml])

  const pickVoice = useCallback(
    (lang: 'bn' | 'en'): SpeechSynthesisVoice | undefined => {
      const available = window.speechSynthesis.getVoices()
      const selected = available.find((voice) => voice.voiceURI === voiceUriRef.current)
      if (selected && selected.lang.toLowerCase().startsWith(lang)) return selected
      return available
        .map((voice) => ({ voice, score: voiceScore(voice, lang) }))
        .filter((entry) => entry.score > -Infinity)
        .sort((a, b) => b.score - a.score)[0]?.voice
    },
    [],
  )

  const highlightParagraph = useCallback((index: number) => {
    const doc = frameRef.current?.contentDocument
    if (!doc) return
    doc.querySelectorAll('.maxbird-tts-hl').forEach((node) => {
      const element = node as HTMLElement
      element.classList.remove('maxbird-tts-hl')
      element.style.backgroundColor = element.getAttribute('data-mb-orig-bg') ?? ''
    })
    const target = index >= 0 ? ttsNodesRef.current[index] : undefined
    if (!target) return
    if (!target.hasAttribute('data-mb-orig-bg')) {
      target.setAttribute('data-mb-orig-bg', target.style.backgroundColor || '')
    }
    target.classList.add('maxbird-tts-hl')
    target.style.backgroundColor = 'rgba(16, 185, 129, 0.22)'
    target.style.borderRadius = '6px'
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [])

  const speakParagraphAt = useCallback(
    (index: number, generation: number) => {
      const paragraphs = paragraphsRef.current
      if (generation !== generationRef.current) return
      if (index >= paragraphs.length) {
        setSpeaking(false)
        setPaused(false)
        setParagraphIndex(-1)
        highlightParagraph(-1)
        return
      }
      const text = paragraphs[index]
      const segments = splitByLanguageAndSentences(text)
      setReadingLanguage(segments[0]?.lang ?? 'bn')
      setParagraphIndex(index)
      highlightParagraph(index)
      const chunks = segments.length ? segments : [{ text, lang: 'bn' as const }]
      chunks.forEach((chunk, chunkIndex) => {
        const utterance = new SpeechSynthesisUtterance(chunk.text.trim())
        utterance.lang = chunk.lang === 'bn' ? 'bn-BD' : 'en-US'
        utterance.rate = Math.min(Math.max(rateRef.current, 0.6), 2)
        utterance.pitch = 0.98
        const voice = pickVoice(chunk.lang)
        if (voice) utterance.voice = voice
        if (chunkIndex === chunks.length - 1) {
          utterance.onend = () => speakParagraphAt(index + 1, generation)
          utterance.onerror = () => {
            if (generation === generationRef.current) {
              setSpeaking(false)
              setPaused(false)
            }
          }
        }
        window.speechSynthesis.speak(utterance)
      })
    },
    [highlightParagraph, pickVoice],
  )

  const extractParagraphs = useCallback((): string[] => {
    const doc = frameRef.current?.contentDocument
    if (doc?.body) {
      // Same selector/filter as Android startNativeReadAloud().
      const nodes = Array.from(
        doc.querySelectorAll<HTMLElement>(
          'h1,h2,h3,h4,p,li,blockquote,td,th,.card-title,.lesson-text',
        ),
      )
      const filtered = nodes.filter((element) => {
        const view = doc.defaultView
        if (view) {
          const style = view.getComputedStyle(element)
          if (style.display === 'none' || style.visibility === 'hidden') return false
        }
        if (element.closest('button, nav, script, style, .no-tts')) return false
        const text = element.innerText?.replace(/\s+/g, ' ').trim() ?? ''
        if (text.length < 3) return false
        return !nodes.some(
          (other) =>
            other !== element &&
            element.contains(other) &&
            (other.innerText?.trim().length ?? 0) > 3,
        )
      })
      ttsNodesRef.current = filtered
      return filtered.map((element) => element.innerText.replace(/\s+/g, ' ').trim())
    }
    if (!htmlQuery.data) return []
    const parsed = new DOMParser().parseFromString(htmlQuery.data, 'text/html')
    parsed.querySelectorAll('script, style, nav, header, footer').forEach((node) => node.remove())
    const text = parsed.body.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    return text ? [text] : []
  }, [htmlQuery.data])

  const toggleSpeech = () => {
    if (!('speechSynthesis' in window)) return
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
    const paragraphs = extractParagraphs()
    if (!paragraphs.length) {
      setSaveMessage(
        tr(language, 'No readable text found on this page', 'এই পাতায় পড়ার মতো লেখা পাওয়া যায়নি'),
      )
      return
    }
    paragraphsRef.current = paragraphs
    setParagraphCount(paragraphs.length)
    generationRef.current += 1
    window.speechSynthesis.cancel()
    setSpeaking(true)
    setPaused(false)
    speakParagraphAt(
      paragraphIndex >= 0 && paragraphIndex < paragraphs.length
        ? paragraphIndex
        : 0,
      generationRef.current,
    )
  }

  const cycleSpeechRate = () => {
    // Android TTS control bar rate cycle.
    const next =
      speechRate < 0.9 ? 1 : speechRate < 1.15 ? 1.25 : speechRate < 1.4 ? 1.5 : 0.75
    setSpeechRate(next)
    rateRef.current = next
    if (speaking && paragraphIndex >= 0) {
      // Browser utterances cannot change rate mid-speech; restart the
      // current paragraph at the new rate.
      generationRef.current += 1
      window.speechSynthesis.cancel()
      setPaused(false)
      speakParagraphAt(paragraphIndex, generationRef.current)
    }
  }

  const testVoice = (lang: 'bn' | 'en') => {
    if (!('speechSynthesis' in window)) return
    if (window.speechSynthesis.speaking) {
      stopSpeech()
      return
    }
    const utterance = new SpeechSynthesisUtterance(
      lang === 'bn'
        ? 'স্বাগতম! এটি আপনার অফলাইন বাংলা ভয়েস রিডার।'
        : 'Welcome! This is your offline English voice reader.',
    )
    utterance.lang = lang === 'bn' ? 'bn-BD' : 'en-US'
    utterance.rate = Math.min(Math.max(speechRate, 0.6), 2)
    utterance.pitch = 0.98
    const voice = pickVoice(lang)
    if (voice) utterance.voice = voice
    window.speechSynthesis.speak(utterance)
  }

  const toggleBookmark = async () => {
    const nowSaved = await toggleSavedItem({
      id: bookmarkId,
      type: 'NOTE',
      title: file.title,
      subtitle: [file.subjectTitle, file.chapterTitle].filter(Boolean).join(' • ') || null,
      contentJson: buildNoteContentJson({
        url: file.fileUrl,
        pdfTitle: file.title,
        chapterName: file.chapterTitle,
        subjectName: file.subjectTitle,
        libraryFile: file,
      }),
      timestamp: Date.now(),
    })
    setIsSaved(nowSaved)
    if (nowSaved) recordSavedOrQuizActivity()
    setSaveMessage(
      nowSaved
        ? tr(language, 'Item saved', 'আইটেমটি সংরক্ষিত হয়েছে')
        : tr(language, 'Removed from saved items', 'আইটেমটি সংরক্ষণ থেকে মুছে ফেলা হয়েছে'),
    )
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
      queryClient.invalidateQueries({ queryKey: ['gamification-stats'] }),
    ])
  }

  const containerBg =
    theme === 'DARK'
      ? '#0B1220'
      : theme === 'SEPIA'
        ? '#FBF4E4'
        : theme === 'LIGHT'
          ? '#FFFFFF'
          : undefined

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="ghost-btn inline-flex items-center gap-2" onClick={onBack} type="button">
          <ArrowLeft size={18} />
          {tr(language, 'Back to library', 'লাইব্রেরিতে ফিরুন')}
        </button>
        <span className="flex-1" />
        <button
          aria-label={isSaved ? tr(language, 'Remove bookmark', 'সংরক্ষণ থেকে সরান') : tr(language, 'Save note', 'নোট সংরক্ষণ করুন')}
          aria-pressed={isSaved}
          className={`ghost-btn inline-flex items-center gap-2 ${isSaved ? '!text-amber-500' : ''}`}
          onClick={() => void toggleBookmark()}
          type="button"
        >
          {isSaved ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
          {isSaved ? tr(language, 'Saved', 'সংরক্ষিত') : tr(language, 'Save', 'সংরক্ষণ')}
        </button>
        {pdf && (
          <button
            className="ghost-btn inline-flex items-center gap-2"
            onClick={() => setShowSlideViewer(true)}
            type="button"
          >
            <FileText size={18} />
            {tr(language, 'Open PDF viewer', 'PDF ভিউয়ার খুলুন')}
          </button>
        )}
        {!pdf && (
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
              <button aria-label={tr(language, 'Stop voice', 'ভয়েস বন্ধ করুন')} className="ghost-btn" onClick={stopSpeech} type="button">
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
        {saveMessage && (
          <p className="mt-3 rounded-2xl bg-sky-500/10 px-4 py-2 text-sm font-bold text-[#0369A1] dark:text-sky-300">
            {saveMessage}
          </p>
        )}

        {!pdf && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="muted text-sm font-extrabold">{tr(language, 'Theme', 'পড়ার থিম')}</span>
              {READER_THEMES.map((entry) => (
                <button
                  aria-pressed={theme === entry.id}
                  className={`rounded-full px-4 py-2 text-sm font-extrabold ${theme === entry.id ? 'bg-emerald-500 text-white' : 'bg-sky-500/10 text-[#0284C7]'}`}
                  key={entry.id}
                  onClick={() => setTheme(entry.id)}
                  type="button"
                >
                  {language === 'bn' ? entry.bn : entry.en}
                </button>
              ))}
              <span className="mx-1 hidden h-6 w-px bg-slate-500/20 sm:block" />
              <span className="muted text-sm font-extrabold">{tr(language, 'Text Size', 'লেখার সাইজ')}</span>
              <button
                aria-label={tr(language, 'Decrease text size', 'লেখা ছোট করুন')}
                className="rounded-xl bg-sky-500/10 px-3.5 py-2 text-sm font-extrabold text-[#0284C7]"
                onClick={() => setTextZoom((current) => Math.max(current - 10, 75))}
                type="button"
              >
                A-
              </button>
              <span className="min-w-12 text-center text-sm font-extrabold">
                {language === 'bn' ? `${toBengaliDigits(textZoom)}%` : `${textZoom}%`}
              </span>
              <button
                aria-label={tr(language, 'Increase text size', 'লেখা বড় করুন')}
                className="rounded-xl bg-sky-500/10 px-3.5 py-2 text-sm font-extrabold text-[#0284C7]"
                onClick={() => setTextZoom((current) => Math.min(current + 10, 175))}
                type="button"
              >
                A+
              </button>
              {textZoom !== 100 && (
                <button
                  className="text-sm font-extrabold text-emerald-500"
                  onClick={() => setTextZoom(100)}
                  type="button"
                >
                  {tr(language, 'Reset', 'রিসেট')}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="muted text-sm font-extrabold">{tr(language, 'Voice', 'ভয়েস')}</span>
              <select
                aria-label={tr(language, 'Voice', 'ভয়েস')}
                className="surface-2 max-w-56 rounded-full px-3 py-2 text-sm font-bold outline-none"
                onChange={(event) => setVoiceUri(event.target.value)}
                value={voiceUri}
              >
                <option value="">{tr(language, 'Automatic (Bangla/English)', 'স্বয়ংক্রিয় (বাংলা/ইংরেজি)')}</option>
                {voices.map((voice) => (
                  <option key={voice.voiceURI} value={voice.voiceURI}>
                    {voice.name} ({voice.lang})
                  </option>
                ))}
              </select>
              <button
                aria-label={tr(language, 'Speech rate', 'ভয়েসের গতি')}
                className="rounded-full bg-sky-500/10 px-4 py-2 text-sm font-extrabold text-[#0284C7]"
                onClick={cycleSpeechRate}
                type="button"
              >
                {`${Number(speechRate.toPrecision(2))}x`}
              </button>
              <button className="ghost-btn !px-4 !py-2 text-sm" onClick={() => testVoice('bn')} type="button">
                {tr(language, 'Test Bangla voice', 'বাংলা ভয়েস টেস্ট')}
              </button>
              <button className="ghost-btn !px-4 !py-2 text-sm" onClick={() => testVoice('en')} type="button">
                {tr(language, 'Test English voice', 'ইংরেজি ভয়েস টেস্ট')}
              </button>
              {speaking && (
                <>
                  <button
                    className="ghost-btn !px-3 !py-2 text-sm disabled:opacity-40"
                    disabled={paragraphIndex <= 0}
                    onClick={() => {
                      generationRef.current += 1
                      window.speechSynthesis.cancel()
                      setPaused(false)
                      speakParagraphAt(paragraphIndex - 1, generationRef.current)
                    }}
                    type="button"
                  >
                    {tr(language, 'Previous', 'আগেরটি')}
                  </button>
                  <button
                    className="ghost-btn !px-3 !py-2 text-sm disabled:opacity-40"
                    disabled={paragraphIndex >= paragraphCount - 1}
                    onClick={() => {
                      generationRef.current += 1
                      window.speechSynthesis.cancel()
                      setPaused(false)
                      speakParagraphAt(paragraphIndex + 1, generationRef.current)
                    }}
                    type="button"
                  >
                    {tr(language, 'Next', 'পরেরটি')}
                  </button>
                </>
              )}
              {speaking && paragraphIndex >= 0 && (
                <span className="text-sm font-extrabold text-emerald-500">
                  {paused
                    ? tr(language, 'Paused', 'পজ করা')
                    : language === 'bn'
                      ? `পড়া হচ্ছে (${toBengaliDigits(paragraphIndex + 1)}/${toBengaliDigits(paragraphCount)}) • ${readingLanguage === 'en' ? 'ইংরেজি' : 'বাংলা'}`
                      : `Reading (${paragraphIndex + 1}/${paragraphCount}) • ${readingLanguage === 'en' ? 'English' : 'Bangla'}`}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div
        className="relative overflow-hidden rounded-[2rem] border border-slate-500/15 shadow-xl"
        style={containerBg ? { background: containerBg } : undefined}
      >
        {pdf ? (
          <iframe
            className="h-[78vh] w-full bg-white"
            src={libraryFileProxyUrl(file.fileUrl)}
            title={file.title}
          />
        ) : htmlQuery.isLoading ? (
          <div className="surface p-10 text-center font-bold">
            {tr(language, 'Loading book…', 'বই লোড হচ্ছে…')}
          </div>
        ) : htmlQuery.isError ? (
          <div className="surface p-8 text-center font-bold text-rose-500">
            {htmlQuery.error instanceof Error
              ? htmlQuery.error.message
              : tr(language, 'Failed to load book', 'বইটি লোড করা যায়নি')}
          </div>
        ) : (
          <iframe
            className="h-[78vh] w-full bg-white"
            onLoad={() => {
              const frame = frameRef.current
              const doc = frame?.contentDocument
              if (!frame || !doc) return
              applyReaderStyle()
              // window.AndroidApp bridge (LibraryHtmlReaderScreen).
              const frameWindow = frame.contentWindow as unknown as Record<
                string,
                unknown
              > | null
              if (frameWindow) {
                frameWindow.AndroidApp = {
                  speak: (text: string, rate?: number) => {
                    if (!('speechSynthesis' in window)) return
                    generationRef.current += 1
                    const generation = generationRef.current
                    window.speechSynthesis.cancel()
                    const segments = splitByLanguageAndSentences(String(text ?? ''))
                    if (!segments.length) {
                      const done = frameWindow.onAndroidTtsDone
                      if (typeof done === 'function') (done as () => void)()
                      return
                    }
                    const effectiveRate =
                      rate == null || Number.isNaN(rate) || rate <= 0
                        ? 1
                        : Math.min(Math.max(rate, 0.6), 2)
                    segments.forEach((segment, segmentIndex) => {
                      const utterance = new SpeechSynthesisUtterance(segment.text)
                      utterance.lang = segment.lang === 'bn' ? 'bn-BD' : 'en-US'
                      utterance.rate = effectiveRate
                      utterance.pitch = 0.98
                      const voice = pickVoice(segment.lang)
                      if (voice) utterance.voice = voice
                      if (segmentIndex === segments.length - 1) {
                        utterance.onend = () => {
                          if (generation !== generationRef.current) return
                          const done = frameWindow.onAndroidTtsDone
                          if (typeof done === 'function') (done as () => void)()
                        }
                      }
                      window.speechSynthesis.speak(utterance)
                    })
                  },
                  stop: () => stopSpeech(),
                  pause: () => window.speechSynthesis?.pause(),
                  resume: () => window.speechSynthesis?.resume(),
                  isSpeaking: () => Boolean(window.speechSynthesis?.speaking),
                }
              }
              const saved = Number(localStorage.getItem(`html_scroll_pos_${file.id}`) ?? 0)
              if (saved > 0.02) {
                window.setTimeout(() => {
                  const maxScroll = Math.max(0, doc.documentElement.scrollHeight - frame.clientHeight)
                  frame.contentWindow?.scrollTo(0, maxScroll * Math.min(1, Math.max(0, saved)))
                }, 250)
              }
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
            sandbox="allow-same-origin allow-scripts"
            srcDoc={readerHtml}
            title={file.title}
          />
        )}
        {watermark && (
          <div className="pointer-events-none absolute right-4 top-4 z-10 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80 backdrop-blur">
            {watermark}
          </div>
        )}
      </div>

      {showSlideViewer && (
        <SlideViewerDialog
          items={[
            {
              url: libraryFileProxyUrl(file.fileUrl),
              title: file.title,
              downloadId: file.id,
              saveUrl: file.fileUrl,
            },
          ]}
          onClose={() => {
            setShowSlideViewer(false)
            void isSavedItem(bookmarkId).then(setIsSaved)
          }}
          title={file.title}
          watermark={watermark}
        />
      )}
    </section>
  )
}

export default function LibraryPage() {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [selectedClass, setSelectedClass] = useState<LibraryClassGroup | null>(null)
  const [selectedSubject, setSelectedSubject] = useState<LibrarySubject | null>(null)
  const [selectedChapter, setSelectedChapter] = useState<LibraryChapter | null>(null)
  const [selectedFile, setSelectedFile] = useState<LibraryHtmlFile | null>(null)
  const [activeSlide, setActiveSlide] = useState<{ url: string; title: string } | null>(null)
  const watermark = useWatermark()

  // Saved-item route intent (lib/savedItems.openSavedItem): NOTE items land
  // here and open in the reader or SlideViewerDialog, like Android's
  // pdfViewerRoute from SavedItemsScreen.
  useEffect(() => {
    const applyIntent = (intent: SavedOpenIntent | null) => {
      if (!intent) return
      if (intent.kind === 'library-file') {
        setActiveSlide(null)
        setSelectedFile(intent.file)
      } else {
        setSelectedFile(null)
        setActiveSlide({ url: intent.url, title: intent.title })
      }
    }
    applyIntent(consumeSavedOpenIntent())
    const onSavedOpen = (event: Event) => {
      consumeSavedOpenIntent()
      applyIntent((event as CustomEvent<SavedOpenIntent>).detail)
    }
    window.addEventListener(SAVED_OPEN_EVENT, onSavedOpen)
    return () => window.removeEventListener(SAVED_OPEN_EVENT, onSavedOpen)
  }, [])
  const libraryQuery = useQuery({
    queryKey: ['library-index', language],
    queryFn: () => fetchLibraryIndex(false, language),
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
      [file.title, file.chapterTitle, file.subjectTitle, file.classTitle, file.description].some(
        (field) => field.toLowerCase().includes(query),
      ),
    )
  }, [allFiles, search])

  if (selectedFile) {
    return (
      <Reader
        file={selectedFile}
        onBack={() => setSelectedFile(null)}
        watermark={watermark}
      />
    )
  }

  const classes = libraryQuery.data?.index.classes ?? []
  return (
    <>
    <section className="space-y-6">
      <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-7 text-white shadow-2xl shadow-sky-950/20 sm:p-10">
        <div className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/15 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-bold">
              <Library size={17} />
              {localizedDigits(allFiles.length, language)} {tr(language, 'books and lessons', 'বই ও পাঠ')}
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
            onClick={() =>
              void fetchLibraryIndex(true, language).then((result) =>
                queryClient.setQueryData(['library-index', language], result),
              )
            }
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
                onClick={() => { setSelectedClass(classGroup); setSelectedSubject(null); setSelectedChapter(null); setSearch('') }}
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
                onClick={() => { setSelectedSubject(subject); setSelectedChapter(null); setSearch('') }}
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
                onClick={() => { setSelectedChapter(chapter); setSearch('') }}
                type="button"
              >
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/12 font-display font-extrabold text-[#0284C7]">
                  {localizedDigits(chapter.chapterNumber, language)}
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
                    {file.fileSizeBytes > 0
                      ? `${localizedDigits(
                          (file.fileSizeBytes / 1024 / 1024).toFixed(2),
                          language,
                        )} MB`
                      : tr(language, 'Book', 'HTML বই')}
                  </span>
                </span>
                <ChevronRight className="shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
      {activeSlide && (
        <SlideViewerDialog
          items={[{ url: activeSlide.url, title: activeSlide.title }]}
          onClose={() => setActiveSlide(null)}
          title={activeSlide.title}
          watermark={watermark}
        />
      )}
    </>
  )
}
