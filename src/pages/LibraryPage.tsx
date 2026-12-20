// Library list + HTML/PDF reader. Reader ports
import { ModalPortal } from '../components/ModalPortal'
// ui/screens/LibraryHtmlReaderScreen.kt + LibraryVoiceSettingsDialog.kt +
// tts/OfflineBookTtsManager.kt: Original/Light/Sepia/Dark themes, 75-175%
// text zoom, loadDataWithBaseURL-equivalent relative-asset base, scroll
// progress save/restore, paragraph read-aloud with highlight, bottom TTS
// control bar (prev/play-pause/next/stop, rate cycle 0.75 -> 1 -> 1.25 ->
// 1.5), voice choice/test dialog, and the book's window.AndroidApp bridge
// (speak/stop/pause/resume/isSpeaking + onAndroidTtsDone). Offline
// TTS/downloads are excluded on web: browser speechSynthesis only, so the
// Android offline/system voice-pack strings become browser-voice strings.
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
  Check,
  ChevronRight,
  CloudOff,
  FileText,
  GraduationCap,
  Headphones,
  Library,
  Mic,
  Pause,
  Play,
  RefreshCw,
  Search,
  SearchX,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  X,
} from 'lucide-react'
import {
  fetchLibraryFileHtml,
  fetchLibraryIndex,
  getCachedLibraryIndex,
  libraryAllFiles,
  libraryClassTotalFiles,
  libraryDownloadSubtitle,
  libraryFileProxyUrl,
  librarySubjectTotalFiles,
  type LibraryHtmlFile,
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
import SlideViewerDialog, { InlinePdfViewer } from '../components/SlideViewerDialog'

function isPdf(file: LibraryHtmlFile): boolean {
  return file.fileUrl.toLowerCase().split(/[?#]/)[0].endsWith('.pdf')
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

// OfflineBookTtsManager.splitByLanguageAndSentences (maxChunkChars 420):
// Bangla/English word runs seeded by detectDominantLanguage, short English
// runs (<=5 words) merge into Bangla, long runs sub-split at sentence
// punctuation (। ? ! . ;) accumulating up to 420 chars, over-long sentences
// chunked at exactly 420 chars.
function splitByLanguageAndSentences(
  rawText: string,
  maxChunkChars = 420,
): Array<{ text: string; lang: 'bn' | 'en' }> {
  const cleaned = rawText
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return []
  const isBanglaChar = (ch: string) => ch >= '\u0980' && ch <= '\u09FF'
  const hasBangla = [...cleaned].some(isBanglaChar)
  let mergedRuns: Array<{ text: string; lang: 'bn' | 'en' }>
  if (!hasBangla) {
    mergedRuns = [{ text: cleaned, lang: 'en' }]
  } else {
    let bnCount = 0
    let enCount = 0
    for (const ch of cleaned) {
      if (isBanglaChar(ch)) bnCount += 1
      else if (/[A-Za-z]/.test(ch)) enCount += 1
    }
    const primaryLang: 'bn' | 'en' = bnCount === 0 && enCount > 0 ? 'en' : 'bn'
    const rawRuns: Array<{ text: string; lang: 'bn' | 'en' }> = []
    let currentBuf = ''
    let currentLang: 'bn' | 'en' = primaryLang
    for (const word of cleaned.split(' ')) {
      if (!word) continue
      const wordLang: 'bn' | 'en' = [...word].some(isBanglaChar)
        ? 'bn'
        : /[A-Za-z]/.test(word)
          ? 'en'
          : currentLang
      if (currentBuf && wordLang !== currentLang) {
        rawRuns.push({ text: currentBuf.trim(), lang: currentLang })
        currentBuf = ''
      }
      currentLang = wordLang
      currentBuf = currentBuf ? `${currentBuf} ${word}` : word
    }
    if (currentBuf) rawRuns.push({ text: currentBuf.trim(), lang: currentLang })
    const normalized: Array<{ text: string; lang: 'bn' | 'en' }> = []
    for (const run of rawRuns) {
      const englishWordCount = run.text
        .split(' ')
        .filter((token) => /[A-Za-z]/.test(token)).length
      const effectiveLang: 'bn' | 'en' =
        run.lang === 'en' && englishWordCount <= 5 ? 'bn' : run.lang
      const last = normalized[normalized.length - 1]
      if (last && last.lang === effectiveLang) {
        last.text = `${last.text} ${run.text}`.trim()
      } else {
        normalized.push({ text: run.text, lang: effectiveLang })
      }
    }
    mergedRuns = normalized
  }
  const finalSegments: Array<{ text: string; lang: 'bn' | 'en' }> = []
  for (const run of mergedRuns) {
    if (run.text.length <= maxChunkChars) {
      finalSegments.push(run)
      continue
    }
    // Kotlin: run.text.split(Regex("(?<=[।?!.;])\\s+")) -- manual scan so
    // older Safari without regex lookbehind still parses the bundle.
    const sentences: string[] = []
    let sentenceStart = 0
    for (let i = 0; i < run.text.length; i += 1) {
      if ('।?!.;'.includes(run.text[i]) && /\s/.test(run.text[i + 1] ?? '')) {
        sentences.push(run.text.slice(sentenceStart, i + 1))
        let j = i + 1
        while (j < run.text.length && /\s/.test(run.text[j])) j += 1
        sentenceStart = j
        i = j - 1
      }
    }
    sentences.push(run.text.slice(sentenceStart))
    let acc = ''
    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim()
      if (!sentence) continue
      if (acc && acc.length + sentence.length + 1 > maxChunkChars) {
        finalSegments.push({ text: acc.trim(), lang: run.lang })
        acc = ''
      }
      if (sentence.length > maxChunkChars) {
        if (acc) {
          finalSegments.push({ text: acc.trim(), lang: run.lang })
          acc = ''
        }
        for (let i = 0; i < sentence.length; i += maxChunkChars) {
          finalSegments.push({
            text: sentence.slice(i, i + maxChunkChars).trim(),
            lang: run.lang,
          })
        }
      } else {
        acc = acc ? `${acc} ${sentence}` : sentence
      }
    }
    if (acc) finalSegments.push({ text: acc.trim(), lang: run.lang })
  }
  return finalSegments.filter((segment) => segment.text)
}

// OfflineBookTtsManager voice scoring (Android voice quality and
// not-installed penalties have no browser equivalent; localService is
// the offline-voice equivalent).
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
  const { language, theme: appTheme } = usePreferences()
  const queryClient = useQueryClient()
  const frameRef = useRef<HTMLIFrameElement>(null)
  const pdf = isPdf(file)
  const bookmarkId = `note_${file.id}`

  const [isSaved, setIsSaved] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [showSlideViewer, setShowSlideViewer] = useState(false)
  // Android reader theme/zoom/rate are remember-only (not persisted).
  const [theme, setTheme] = useState<ReaderThemeMode>('ORIGINAL')
  const [textZoom, setTextZoom] = useState(100)
  const [speechRate, setSpeechRate] = useState(1)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voiceUri, setVoiceUri] = useState('')
  const [showTtsControlBar, setShowTtsControlBar] = useState(false)
  const [showVoiceSettings, setShowVoiceSettings] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [paused, setPaused] = useState(false)
  const [isNativeReading, setIsNativeReading] = useState(false)
  const [isHtmlDrivenSpeech, setIsHtmlDrivenSpeech] = useState(false)
  const [testSpeaking, setTestSpeaking] = useState(false)
  const [paragraphIndex, setParagraphIndex] = useState(-1)
  const [paragraphCount, setParagraphCount] = useState(0)
  const [readingLanguage, setReadingLanguage] = useState<'bn' | 'en'>('bn')
  const paragraphsRef = useRef<string[]>([])
  const generationRef = useRef(0)
  const rateRef = useRef(speechRate)
  const voiceUriRef = useRef(voiceUri)
  const speakingRef = useRef(false)
  const pausedRef = useRef(false)
  const ttsNodesRef = useRef<HTMLElement[]>([])
  useEffect(() => {
    rateRef.current = speechRate
    voiceUriRef.current = voiceUri
    speakingRef.current = speaking
    pausedRef.current = paused
  }, [speechRate, voiceUri, speaking, paused])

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

  const clearHighlight = useCallback(() => {
    const doc = frameRef.current?.contentDocument
    doc?.querySelectorAll('.maxbird-tts-hl').forEach((node) => {
      const element = node as HTMLElement
      element.classList.remove('maxbird-tts-hl')
      element.style.outline = ''
      element.style.backgroundColor = element.getAttribute('data-mb-orig-bg') ?? ''
      element.style.borderRadius = element.getAttribute('data-mb-orig-radius') ?? ''
    })
  }, [])

  // OfflineBookTtsManager.stop(): generation-safe (stale onDone never
  // fires), speaking/paused cleared, paragraph index retained so Play
  // resumes from the same paragraph like Android.
  const stopPlayback = useCallback(() => {
    generationRef.current += 1
    window.speechSynthesis?.cancel()
    setSpeaking(false)
    setPaused(false)
  }, [])

  // Release TTS on exit (Android reader onDispose).
  useEffect(
    () => () => {
      generationRef.current += 1
      window.speechSynthesis?.cancel()
    },
    [],
  )

  // Save scroll ratio on dispose (Android reader onDispose); the iframe
  // scroll listener below also saves continuously.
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

  const bestVoice = useCallback(
    (lang: 'bn' | 'en'): SpeechSynthesisVoice | undefined =>
      voices
        .map((voice) => ({ voice, score: voiceScore(voice, lang) }))
        .filter((entry) => entry.score > -Infinity)
        .sort((a, b) => b.score - a.score)[0]?.voice,
    [voices],
  )
  const banglaVoice = bestVoice('bn')
  const englishVoice = bestVoice('en')
  // Android engineLabel: Google/Device Offline TTS by offline Bangla
  // availability. Offline is excluded on web, so browser voices only.
  const engineLabel = tr(
    language,
    'Browser TTS (Bangla + English)',
    'ব্রাউজার TTS (বাংলা + ইংরেজি)',
  )

  const highlightParagraph = useCallback(
    (index: number) => {
      clearHighlight()
      const target = index >= 0 ? ttsNodesRef.current[index] : undefined
      if (!target) return
      if (!target.hasAttribute('data-mb-orig-bg')) {
        target.setAttribute('data-mb-orig-bg', target.style.backgroundColor || '')
        target.setAttribute('data-mb-orig-radius', target.style.borderRadius || '')
      }
      target.classList.add('maxbird-tts-hl')
      target.style.backgroundColor = 'rgba(16, 185, 129, 0.22)'
      target.style.borderRadius = '6px'
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    },
    [clearHighlight],
  )

  const speakParagraphAtRef = useRef<(index: number, generation: number) => void>(
    () => {},
  )
  const speakParagraphAt = useCallback(
    (index: number, generation: number) => {
      const paragraphs = paragraphsRef.current
      if (generation !== generationRef.current) return
      if (index < 0 || index >= paragraphs.length) {
        setSpeaking(false)
        setPaused(false)
        setIsNativeReading(false)
        setParagraphIndex(-1)
        highlightParagraph(-1)
        return
      }
      const text = paragraphs[index]
      const segments = splitByLanguageAndSentences(text)
      const chunks = segments.length ? segments : [{ text, lang: 'bn' as const }]
      setSpeaking(true)
      setPaused(false)
      setIsNativeReading(true)
      setIsHtmlDrivenSpeech(false)
      setTestSpeaking(false)
      setReadingLanguage(chunks[0].lang)
      setParagraphIndex(index)
      highlightParagraph(index)
      chunks.forEach((chunk, chunkIndex) => {
        const utterance = new SpeechSynthesisUtterance(chunk.text.trim())
        const voice = pickVoice(chunk.lang)
        // Android sets the picked voice directly (bn-IN fallback included);
        // utterance.lang follows it so the browser does not re-pick.
        utterance.lang = voice?.lang ?? (chunk.lang === 'bn' ? 'bn-BD' : 'en-US')
        utterance.rate = Math.min(Math.max(rateRef.current, 0.6), 2)
        utterance.pitch = 0.98
        if (voice) utterance.voice = voice
        utterance.onstart = () => {
          if (generation === generationRef.current) setReadingLanguage(chunk.lang)
        }
        if (chunkIndex === chunks.length - 1) {
          const advance = () => {
            if (generation === generationRef.current) {
              speakParagraphAtRef.current(index + 1, generation)
            }
          }
          // Android segment error completes the segment and reading
          // continues to the next paragraph; it does not stop the book.
          utterance.onend = advance
          utterance.onerror = advance
        }
        window.speechSynthesis.speak(utterance)
      })
    },
    [highlightParagraph, pickVoice],
  )
  useEffect(() => {
    speakParagraphAtRef.current = speakParagraphAt
  }, [speakParagraphAt])

  const extractParagraphs = useCallback((): string[] => {
    const doc = frameRef.current?.contentDocument
    if (!doc?.body) return []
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
  }, [])

  const startNativeReadAloud = () => {
    if (!('speechSynthesis' in window)) return
    setShowTtsControlBar(true)
    let paragraphs: string[]
    try {
      paragraphs = extractParagraphs()
    } catch {
      setSaveMessage(tr(language, 'Unable to process text', 'টেক্সট প্রসেস করা যায়নি'))
      return
    }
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
    speakParagraphAt(
      paragraphIndex >= 0 && paragraphIndex < paragraphs.length ? paragraphIndex : 0,
      generationRef.current,
    )
  }

  // Android reader-options Audio action: toggles the TTS bar, starting
  // native read-aloud when opening it idle, stopping speech when closing.
  const toggleReadAloud = () => {
    if (!showTtsControlBar) {
      setShowTtsControlBar(true)
      if (!speaking && !isHtmlDrivenSpeech) startNativeReadAloud()
    } else {
      if (speaking && !paused) {
        setIsNativeReading(false)
        stopPlayback()
        clearHighlight()
      }
      setShowTtsControlBar(false)
    }
  }

  const playPause = () => {
    if (speaking && !paused) {
      // Browser pause holds the exact position; Android pause snapshots
      // the segment and resume re-speaks it from its start.
      window.speechSynthesis.pause()
      setPaused(true)
    } else if (paused) {
      window.speechSynthesis.resume()
      setPaused(false)
    } else {
      startNativeReadAloud()
    }
  }

  const skipParagraph = (nextIndex: number) => {
    generationRef.current += 1
    window.speechSynthesis.cancel()
    speakParagraphAt(nextIndex, generationRef.current)
  }

  const cycleSpeechRate = () => {
    // Android TTS control bar rate cycle.
    const next =
      speechRate < 0.9 ? 1 : speechRate < 1.15 ? 1.25 : speechRate < 1.4 ? 1.5 : 0.75
    setSpeechRate(next)
    rateRef.current = next
    if (isNativeReading && paragraphIndex >= 0 && paragraphIndex < paragraphsRef.current.length) {
      // Browser utterances cannot change rate mid-speech; Android likewise
      // restarts the current paragraph at the new rate.
      generationRef.current += 1
      window.speechSynthesis.cancel()
      speakParagraphAt(paragraphIndex, generationRef.current)
    }
  }

  const testVoice = (lang: 'bn' | 'en') => {
    if (!('speechSynthesis' in window)) return
    if (testSpeaking || window.speechSynthesis.speaking) {
      // Android preview uses its own TTS manager; the browser has one
      // shared speechSynthesis queue, so testing stops current speech.
      setIsNativeReading(false)
      setIsHtmlDrivenSpeech(false)
      setTestSpeaking(false)
      stopPlayback()
      clearHighlight()
      return
    }
    const utterance = new SpeechSynthesisUtterance(
      lang === 'bn'
        ? 'স্বাগতম! এটি আপনার অফলাইন বাংলা ভয়েস রিডার।'
        : 'Welcome! This is your English voice reader.',
    )
    const voice = pickVoice(lang)
    utterance.lang = voice?.lang ?? (lang === 'bn' ? 'bn-BD' : 'en-US')
    utterance.rate = Math.min(Math.max(speechRate, 0.6), 2)
    utterance.pitch = 0.98
    if (voice) utterance.voice = voice
    utterance.onstart = () => setTestSpeaking(true)
    utterance.onend = () => setTestSpeaking(false)
    utterance.onerror = () => setTestSpeaking(false)
    setTestSpeaking(true)
    window.speechSynthesis.speak(utterance)
  }

  const closeVoiceSettings = () => {
    if (testSpeaking) {
      setTestSpeaking(false)
      stopPlayback()
    }
    setShowVoiceSettings(false)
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

  // Android containerBg / WebView background by reader theme + app theme.
  const containerBg =
    theme === 'DARK'
      ? '#0B1220'
      : theme === 'SEPIA'
        ? '#FBF4E4'
        : theme === 'LIGHT'
          ? '#FFFFFF'
          : appTheme === 'dark'
            ? '#0B1220'
            : '#0F172A'
  const frameBg =
    theme === 'ORIGINAL' && appTheme !== 'dark' ? '#FFFFFF' : containerBg
  const audioActive = speaking || showTtsControlBar
  const ttsStatus = paused
    ? tr(language, 'Paused', 'পজ করা')
    : speaking && isNativeReading && paragraphCount > 0
      ? language === 'bn'
        ? `পড়া হচ্ছে (${toBengaliDigits(paragraphIndex + 1)}/${toBengaliDigits(paragraphCount)}) • ${readingLanguage === 'en' ? 'English' : 'বাংলা'}`
        : `Reading (${paragraphIndex + 1}/${paragraphCount}) • ${readingLanguage === 'en' ? 'English' : 'Bangla'}`
      : speaking
        ? `${engineLabel} • ${readingLanguage === 'en' ? 'English' : tr(language, 'Bangla', 'বাংলা')}`
        : engineLabel

  return (
    <section className="min-w-0 space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <button className="ghost-btn inline-flex items-center gap-2 text-sm shadow-sm" onClick={onBack} type="button">
          <ArrowLeft size={18} />
          {tr(language, 'Back', 'পেছনে')}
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
            className="ghost-btn inline-flex items-center gap-2 text-sm shadow-sm"
            onClick={() => setShowSlideViewer(true)}
            type="button"
          >
            <FileText size={18} />
            {tr(language, 'Open PDF viewer', 'PDF ভিউয়ার খুলুন')}
          </button>
        )}
        {!pdf && (
          <>
            <button
              aria-pressed={audioActive}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-extrabold shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] sm:px-5 ${audioActive ? 'bg-emerald-500 text-white' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'}`}
              onClick={toggleReadAloud}
              type="button"
            >
              {speaking && !paused ? <Volume2 size={18} /> : <Headphones size={18} />}
              {audioActive
                ? tr(language, 'Stop Audio', 'অডিও বন্ধ')
                : tr(language, 'Read Aloud', 'অডিও রিডার')}
            </button>
            <button
              className="inline-flex items-center gap-2 rounded-full bg-violet-500/15 px-4 py-2.5 text-sm font-extrabold text-violet-600 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] dark:text-violet-400 sm:px-5"
              onClick={() => {
                if ('speechSynthesis' in window) {
                  setVoices(window.speechSynthesis.getVoices())
                }
                setShowVoiceSettings(true)
              }}
              type="button"
            >
              <Mic size={18} />
              {tr(language, 'Voice', 'ভয়েস')}
            </button>
          </>
        )}
      </div>

      <div className="surface rounded-[1.75rem] p-5 shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-6">
        <p className="break-words text-xs font-extrabold uppercase leading-relaxed tracking-wide text-[#0284C7] sm:text-[13px]">
          {[
            file.classTitle,
            file.subjectTitle,
            file.chapterTitle,
            tr(language, 'Online', 'অনলাইন'),
          ]
            .filter(Boolean)
            .join(' • ')}
        </p>
        <h2 className="font-display mt-2 break-words text-xl font-extrabold leading-tight sm:text-2xl">
          {file.title || tr(language, 'Book', 'বই')}
        </h2>
        {file.description && <p className="muted mt-2 break-words text-sm leading-relaxed sm:text-[15px]">{file.description}</p>}
        {saveMessage && (
          <p className="mt-3 break-words rounded-2xl bg-sky-500/10 px-4 py-2.5 text-sm font-bold leading-relaxed text-[#0369A1] dark:text-sky-300">
            {saveMessage}
          </p>
        )}

        {!pdf && (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-500/10 pt-4">
            <span className="muted text-sm font-extrabold">{tr(language, 'Theme', 'পড়ার থিম')}</span>
            {READER_THEMES.map((entry) => (
              <button
                aria-pressed={theme === entry.id}
                className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-sm font-extrabold shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] ${theme === entry.id ? 'bg-emerald-500 text-white' : 'bg-sky-500/10 text-[#0284C7]'}`}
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
              className="shrink-0 rounded-xl bg-sky-500/10 px-3.5 py-2 text-sm font-extrabold text-[#0284C7] transition duration-200 hover:bg-sky-500/15 active:scale-[0.97]"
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
              className="shrink-0 rounded-xl bg-sky-500/10 px-3.5 py-2 text-sm font-extrabold text-[#0284C7] transition duration-200 hover:bg-sky-500/15 active:scale-[0.97]"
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
        )}
      </div>

      <div
        className="relative overflow-hidden rounded-[1.75rem] border border-slate-500/15 shadow-[0_18px_45px_rgb(15_23_42/0.10)] transition-[padding] duration-300"
        style={{
          background: containerBg,
          // Android pads the WebView by 108dp while the TTS bar is shown.
          paddingBottom: showTtsControlBar && !pdf ? 118 : 0,
        }}
      >
        {pdf ? (
          <InlinePdfViewer
            className="h-[72dvh] sm:h-[76dvh]"
            title={file.title}
            url={libraryFileProxyUrl(file.fileUrl)}
          />
        ) : htmlQuery.isLoading ? (
          <div className="grid min-h-[50vh] place-items-center p-10">
            <div className="flex flex-col items-center gap-2.5 text-center">
              <RefreshCw className="animate-spin text-emerald-500" size={28} />
              <p
                className={`text-sm font-bold ${theme === 'LIGHT' || theme === 'SEPIA' ? 'text-slate-700' : 'text-white/85'}`}
              >
                {tr(language, 'Opening book...', 'বইটি খোলা হচ্ছে...')}
              </p>
            </div>
          </div>
        ) : htmlQuery.isError ? (
          <div className="grid min-h-[50vh] place-items-center p-7">
            <div className="flex flex-col items-center gap-3 text-center">
              <CloudOff className="text-rose-500" size={48} />
              <p
                className={`max-w-xl text-sm font-bold ${theme === 'LIGHT' || theme === 'SEPIA' ? 'text-slate-600' : 'text-slate-300'}`}
              >
                {htmlQuery.error instanceof Error && htmlQuery.error.message
                  ? htmlQuery.error.message
                  : tr(language, 'Unable to load book online.', 'অনলাইন থেকে বইটি লোড করা যায়নি।')}
              </p>
              <button
                className="rounded-xl bg-emerald-500 px-5 py-2.5 font-extrabold text-white transition hover:-translate-y-0.5"
                onClick={() => void htmlQuery.refetch()}
                type="button"
              >
                {tr(language, 'Try Again', 'আবার চেষ্টা করুন')}
              </button>
            </div>
          </div>
        ) : (
          <iframe
            className="h-[72dvh] w-full sm:h-[76dvh]"
            onLoad={() => {
              const frame = frameRef.current
              const doc = frame?.contentDocument
              if (!frame || !doc) return
              applyReaderStyle()
              // window.AndroidApp bridge (LibraryHtmlReaderScreen): books
              // calling speak(text[, rate]) / stop() get onAndroidTtsDone()
              // only on natural completion or segment error, never after
              // stop() (generation guard).
              const frameWindow = frame.contentWindow as unknown as Record<
                string,
                unknown
              > | null
              if (frameWindow) {
                const notifyDone = () => {
                  const done = frameWindow.onAndroidTtsDone
                  if (typeof done === 'function') (done as () => void)()
                }
                frameWindow.AndroidApp = {
                  speak: (text: string, rate?: number) => {
                    if (!('speechSynthesis' in window)) return
                    const safeText = String(text ?? '').trim()
                    if (!safeText) {
                      notifyDone()
                      return
                    }
                    const segments = splitByLanguageAndSentences(safeText)
                    if (!segments.length) {
                      notifyDone()
                      return
                    }
                    generationRef.current += 1
                    const generation = generationRef.current
                    window.speechSynthesis.cancel()
                    // speak(text) uses the current reader rate; an explicit
                    // invalid rate falls back to 1.0 (Android bridge).
                    const effectiveRate =
                      rate === undefined
                        ? rateRef.current
                        : Number.isNaN(rate) || rate <= 0
                          ? 1
                          : Math.min(Math.max(rate, 0.6), 2)
                    setIsHtmlDrivenSpeech(true)
                    setIsNativeReading(false)
                    setTestSpeaking(false)
                    setSpeaking(true)
                    setPaused(false)
                    setReadingLanguage(segments[0].lang)
                    segments.forEach((segment, segmentIndex) => {
                      const utterance = new SpeechSynthesisUtterance(segment.text)
                      const voice = pickVoice(segment.lang)
                      utterance.lang =
                        voice?.lang ?? (segment.lang === 'bn' ? 'bn-BD' : 'en-US')
                      utterance.rate = Math.min(Math.max(effectiveRate, 0.6), 2)
                      utterance.pitch = 0.98
                      if (voice) utterance.voice = voice
                      utterance.onstart = () => {
                        if (generation === generationRef.current) {
                          setReadingLanguage(segment.lang)
                        }
                      }
                      if (segmentIndex === segments.length - 1) {
                        const finish = () => {
                          if (generation !== generationRef.current) return
                          setSpeaking(false)
                          setPaused(false)
                          setIsHtmlDrivenSpeech(false)
                          notifyDone()
                        }
                        utterance.onend = finish
                        utterance.onerror = finish
                      }
                      window.speechSynthesis.speak(utterance)
                    })
                  },
                  stop: () => {
                    setIsHtmlDrivenSpeech(false)
                    stopPlayback()
                  },
                  pause: () => {
                    if (speakingRef.current && !pausedRef.current) {
                      window.speechSynthesis?.pause()
                      setPaused(true)
                    }
                  },
                  resume: () => {
                    if (pausedRef.current) {
                      window.speechSynthesis?.resume()
                      setPaused(false)
                    }
                  },
                  // Android isSpeaking is false while paused.
                  isSpeaking: () => speakingRef.current && !pausedRef.current,
                }
              }
              const saved = Number(localStorage.getItem(`html_scroll_pos_${file.id}`) ?? 0)
              if (saved > 0.02) {
                window.setTimeout(() => {
                  const maxScroll = Math.max(0, doc.documentElement.scrollHeight - frame.clientHeight)
                  frame.contentWindow?.scrollTo(0, maxScroll * Math.min(1, Math.max(0, saved)))
                }, 250)
              }
              frame.contentWindow?.addEventListener(
                'scroll',
                () => {
                  const currentMax = Math.max(
                    1,
                    doc.documentElement.scrollHeight - frame.clientHeight,
                  )
                  localStorage.setItem(
                    `html_scroll_pos_${file.id}`,
                    String((frame.contentWindow?.scrollY ?? 0) / currentMax),
                  )
                },
                { passive: true },
              )
            }}
            ref={frameRef}
            sandbox="allow-same-origin allow-scripts"
            srcDoc={readerHtml}
            style={{ background: frameBg }}
            title={file.title}
          />
        )}
        {watermark && (
          <div className="pointer-events-none absolute right-4 top-4 z-10 max-w-[45%] truncate rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80 backdrop-blur">
            {watermark}
          </div>
        )}

        {/* Bottom floating TTS audio player bar (Android reader). */}
        {showTtsControlBar && !pdf && (
          <div className="surface absolute inset-x-2.5 bottom-2.5 z-20 rounded-[1.375rem] !border-emerald-500/45 px-3.5 py-2.5 shadow-[0_18px_45px_rgb(2_44_34/0.28)] sm:inset-x-4 sm:bottom-3.5">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${speaking && !paused ? 'bg-emerald-500' : 'bg-amber-500'}`}
              />
              <p className="min-w-0 flex-1 truncate text-xs font-extrabold">{ttsStatus}</p>
              <button
                aria-label={tr(language, 'Speech rate', 'ভয়েসের গতি')}
                className="shrink-0 rounded-lg bg-emerald-500/15 px-2 py-1 text-xs font-extrabold text-emerald-500"
                onClick={cycleSpeechRate}
                type="button"
              >
                {/* Android String.format("%.2g", rate): 1.0x, 1.3x for 1.25. */}
                {`${speechRate.toPrecision(2)}x`}
              </button>
              <button
                aria-label={tr(language, 'Close', 'বন্ধ করুন')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition hover:bg-slate-500/15"
                onClick={() => {
                  setIsNativeReading(false)
                  stopPlayback()
                  clearHighlight()
                  setShowTtsControlBar(false)
                }}
                type="button"
              >
                <X size={18} />
              </button>
            </div>
            <div className="mt-1 flex items-center justify-evenly">
              <button
                aria-label={tr(language, 'Previous', 'আগের')}
                className="grid h-11 w-11 place-items-center rounded-full transition hover:bg-slate-500/15 disabled:opacity-40"
                disabled={paragraphCount === 0 || paragraphIndex <= 0}
                onClick={() => {
                  if (paragraphIndex > 0) skipParagraph(paragraphIndex - 1)
                }}
                type="button"
              >
                <SkipBack size={22} />
              </button>
              <button
                aria-label={
                  speaking && !paused
                    ? tr(language, 'Pause', 'পজ')
                    : tr(language, 'Play', 'চালু')
                }
                className="grid h-[46px] w-[46px] place-items-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30 transition hover:-translate-y-0.5"
                onClick={playPause}
                type="button"
              >
                {speaking && !paused ? <Pause size={26} /> : <Play size={26} />}
              </button>
              <button
                aria-label={tr(language, 'Next', 'পরের')}
                className="grid h-11 w-11 place-items-center rounded-full transition hover:bg-slate-500/15 disabled:opacity-40"
                disabled={paragraphCount === 0 || paragraphIndex >= paragraphCount - 1}
                onClick={() => {
                  if (paragraphIndex < paragraphCount - 1) {
                    skipParagraph(paragraphIndex + 1)
                  }
                }}
                type="button"
              >
                <SkipForward size={22} />
              </button>
              <button
                aria-label={tr(language, 'Stop', 'থামান')}
                className="grid h-11 w-11 place-items-center rounded-full text-rose-500 transition hover:bg-rose-500/10"
                onClick={() => {
                  setIsNativeReading(false)
                  setIsHtmlDrivenSpeech(false)
                  setTestSpeaking(false)
                  stopPlayback()
                  clearHighlight()
                }}
                type="button"
              >
                <Square size={22} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Voice settings dialog (LibraryVoiceSettingsDialog, browser voices;
          Android offline/system voice-pack download is excluded on web). */}
      {showVoiceSettings && (
        <ModalPortal>
        <div
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
          onClick={closeVoiceSettings}
          role="dialog"
        >
          <div
            className="surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-[1.5rem] p-5 shadow-2xl sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-500">
                <Mic size={22} />
              </span>
              <div className="min-w-0">
                <h3 className="truncate text-base font-extrabold">
                  {tr(language, 'Voice', 'ভয়েস')}
                </h3>
                <p className="muted truncate text-xs font-bold">
                  {tr(language, 'Browser TTS', 'ব্রাউজার TTS')}
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3">
                <p className="flex items-center gap-1.5 text-sm font-extrabold">
                  <Check className="shrink-0 text-emerald-500" size={16} />
                  {engineLabel}
                </p>
                <p className="muted mt-1 text-xs leading-5">
                  {banglaVoice
                    ? tr(
                        language,
                        'Bangla & English voices are ready for book reading.',
                        'বাংলা ও ইংরেজি ভয়েস প্রস্তুত। বই শুনে পড়তে পারবেন।',
                      )
                    : tr(
                        language,
                        'No Bangla voice was found in this browser. Bangla reading may use the default voice.',
                        'এই ব্রাউজারে বাংলা ভয়েস পাওয়া যায়নি। বাংলা পড়ায় ডিফল্ট ভয়েস ব্যবহৃত হতে পারে।',
                      )}
                </p>
                {(banglaVoice || englishVoice) && (
                  <p className="muted mt-1 truncate text-xs font-bold">
                    {[banglaVoice?.name, englishVoice?.name].filter(Boolean).join(' • ')}
                  </p>
                )}
              </div>

              <label className="block">
                <span className="muted text-xs font-extrabold">
                  {tr(language, 'Voice', 'ভয়েস')}
                </span>
                <select
                  aria-label={tr(language, 'Voice', 'ভয়েস')}
                  className="surface-2 mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm font-bold outline-none"
                  onChange={(event) => setVoiceUri(event.target.value)}
                  value={voiceUri}
                >
                  <option value="">
                    {tr(language, 'Automatic (Bangla/English)', 'স্বয়ংক্রিয় (বাংলা/ইংরেজি)')}
                  </option>
                  {voices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.name} ({voice.lang})
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex gap-2">
                <button
                  className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 break-words rounded-xl leading-tight shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] bg-emerald-500/15 px-2.5 py-2 text-xs font-extrabold text-emerald-700 dark:text-emerald-300"
                  onClick={() => testVoice('bn')}
                  type="button"
                >
                  {testSpeaking ? <Square size={16} /> : <Volume2 size={16} />}
                  {testSpeaking
                    ? tr(language, 'Stop', 'থামান')
                    : tr(language, 'Bangla Test', 'বাংলা টেস্ট')}
                </button>
                <button
                  className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 break-words rounded-xl leading-tight shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] bg-sky-500/15 px-2.5 py-2 text-xs font-extrabold text-sky-700 dark:text-sky-300"
                  onClick={() => testVoice('en')}
                  type="button"
                >
                  <Play size={16} />
                  English Test
                </button>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                className="rounded-xl bg-emerald-500 px-5 py-2.5 font-extrabold text-white transition hover:-translate-y-0.5"
                onClick={closeVoiceSettings}
                type="button"
              >
                {tr(language, 'Done', 'ঠিক আছে')}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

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


// LibraryScreen.kt list helpers: class palette, safe accent parsing,
// AppFileDownloadManager.formatFileSize, InfoMiniPill, breadcrumb chip
// and LibraryEmptyStateView.
const CLASS_PALETTE = ['#10B981', '#0284C7', '#8B5CF6', '#F59E0B', '#EC4899', '#06B6D4']

function safeAccentColor(hex: string, fallback: string): string {
  const clean = hex.trim().startsWith('#') ? hex.trim() : `#${hex.trim()}`
  return /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(clean) ? clean.slice(0, 7) : fallback
}

function formatLibraryFileSize(bytes: number, language: 'bn' | 'en'): string {
  if (bytes <= 0) return language === 'bn' ? 'HTML বই' : 'Book'
  const kb = bytes / 1024
  const mb = kb / 1024
  const gb = mb / 1024
  const formatted =
    gb >= 1
      ? `${gb.toFixed(2)} GB`
      : mb >= 1
        ? `${mb.toFixed(1)} MB`
        : `${Math.max(kb, 1).toFixed(0)} KB`
  if (language !== 'bn') return formatted
  return toBengaliDigits(formatted)
    .replace('GB', 'জিবি')
    .replace('MB', 'মেগাবাইট')
    .replace('KB', 'কেবি')
}

function InfoPill({ text, color }: { text: string; color?: string }) {
  return (
    <span
      className="max-w-full break-words rounded-md px-1.5 py-0.5 text-[10.5px] font-bold leading-snug"
      style={
        color
          ? { background: `${color}24`, color }
          : { background: 'rgb(100 116 139 / 0.14)' }
      }
    >
      {text}
    </span>
  )
}

function BreadcrumbChip({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      aria-current={active ? 'page' : undefined}
      className={`max-w-[8.5rem] shrink-0 truncate whitespace-nowrap rounded-[0.625rem] px-2.5 py-2 text-[11.5px] leading-tight shadow-sm transition duration-200 hover:-translate-y-px hover:shadow sm:max-w-[10.625rem] ${
        active
          ? 'bg-emerald-500/15 font-bold text-emerald-600 dark:text-emerald-400'
          : 'bg-slate-500/10 font-medium'
      }`}
      disabled={active}
      onClick={onClick}
      type="button"
    >
      {label}
    </button>
  )
}

function LibraryEmptyState({
  icon,
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  icon: React.ReactNode
  title: string
  subtitle: string
  actionLabel: string
  onAction: () => void
}) {
  return (
    <div className="surface rounded-[1.75rem] px-5 py-9 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:px-7 sm:py-10">
      <span className="mx-auto grid h-[4.5rem] w-[4.5rem] place-items-center rounded-full bg-emerald-500/14 text-emerald-500">
        {icon}
      </span>
      <h3 className="font-display mt-4 text-[17px] font-extrabold">{title}</h3>
      <p className="muted mx-auto mt-2 max-w-xl break-words text-[13px] leading-[19px]">
        {subtitle}
      </p>
      <button
        className="mt-5 min-h-[2.875rem] max-w-full break-words rounded-[0.875rem] bg-emerald-500 px-5 py-2.5 font-bold leading-tight text-white shadow-md shadow-emerald-600/20 transition duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98]"
        onClick={onAction}
        type="button"
      >
        {actionLabel}
      </button>
    </div>
  )
}

export default function LibraryPage() {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  // LibraryViewModel keeps selection as IDs and re-resolves them against
  // the latest index (LibraryUiState.activeNavLevel), so a refresh or
  // language change never leaves a stale class/subject/chapter snapshot.
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null)
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null)
  const [selectedChapterId, setSelectedChapterId] = useState<string | null>(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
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
    // ViewModel init seeds the cached index instantly (offline snapshot),
    // then loadLibrary(forceRefresh = false) fetches fresh data.
    initialData: () => getCachedLibraryIndex(language) ?? undefined,
    initialDataUpdatedAt: 0,
  })

  const allFiles = useMemo(
    () => (libraryQuery.data ? libraryAllFiles(libraryQuery.data.index) : []),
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

  if (selectedFile && isPdf(selectedFile)) {
    return (
      <SlideViewerDialog
        items={[
          {
            url: libraryFileProxyUrl(selectedFile.fileUrl),
            title: selectedFile.title,
            downloadId: selectedFile.id,
            saveUrl: selectedFile.fileUrl,
          },
        ]}
        onClose={() => setSelectedFile(null)}
        title={selectedFile.title}
        watermark={watermark}
      />
    )
  }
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
  const selectedClass = classes.find((classGroup) => classGroup.id === selectedClassId) ?? null
  const selectedSubject =
    selectedClass?.subjects.find((subject) => subject.id === selectedSubjectId) ?? null
  const selectedChapter =
    selectedSubject?.chapters.find((chapter) => chapter.id === selectedChapterId) ?? null
  const offline = libraryQuery.data?.offline ?? false
  const query = search.trim()
  const showSearch = classes.length > 0 || search.length > 0

  // LibraryViewModel.navigateBack(): one level up, handled internally.
  const navigateBack = () => {
    if (selectedChapterId) setSelectedChapterId(null)
    else if (selectedSubjectId) setSelectedSubjectId(null)
    else if (selectedClassId) setSelectedClassId(null)
  }
  const jumpToRoot = () => {
    setSelectedClassId(null)
    setSelectedSubjectId(null)
    setSelectedChapterId(null)
  }
  const refreshLibrary = () => {
    // loadLibrary(forceRefresh = true): clear error, mark refreshing,
    // keep the current index on failure.
    setRefreshError(null)
    setIsRefreshing(true)
    void fetchLibraryIndex(true, language)
      .then((result) => queryClient.setQueryData(['library-index', language], result))
      .catch((error: unknown) =>
        setRefreshError(
          error instanceof Error
            ? error.message
            : tr(language, 'Could not load library.', 'লাইব্রেরি লোড করা যায়নি।'),
        ),
      )
      .finally(() => setIsRefreshing(false))
  }

  const headerTitle = selectedChapter
    ? selectedChapter.title
    : selectedSubject
      ? selectedSubject.title
      : selectedClass
        ? selectedClass.title
        : tr(language, 'Library', 'লাইব্রেরি')
  const headerSub = selectedChapter
    ? `${selectedSubject?.title ?? ''} • ${tr(language, 'Lessons', 'পাঠ')}`
    : selectedSubject
      ? `${selectedClass?.title ?? ''} • ${tr(language, 'Chapters', 'অধ্যায়')}`
      : selectedClass
        ? tr(language, 'Select Subject', 'বিষয় নির্বাচন করুন')
        : offline
          ? tr(language, 'Cached • Pull to refresh', 'ক্যাশ • নিচে টেনে রিফ্রেশ করুন')
          : tr(language, 'Interactive Books', 'ইন্টারেক্টিভ বই')

  const fileCard = (file: LibraryHtmlFile, showBreadcrumbSubtitle: boolean) => (
    <button
      className="surface flex w-full min-w-0 items-center gap-3.5 rounded-[1.25rem] p-4 text-left shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.11)] active:translate-y-0 active:scale-[0.99] hover:border-sky-500/35 sm:gap-4 sm:p-5"
      key={file.id}
      onClick={() => setSelectedFile(file)}
      type="button"
    >
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[0.8125rem] bg-sky-500/12 text-[#0284C7]">
        <FileText size={24} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-md bg-sky-500/14 px-1.5 py-0.5 text-[10.5px] font-bold text-[#0284C7]">
            {tr(language, 'Online', 'অনলাইন')}
          </span>
          <span className="muted text-[11px] font-semibold">
            • {formatLibraryFileSize(file.fileSizeBytes, language)}
          </span>
        </span>
        <span className="mt-1 line-clamp-2 block break-words text-[14.5px] font-bold leading-snug">
          {file.title}
        </span>
        {(showBreadcrumbSubtitle ? libraryDownloadSubtitle(file) : file.description) && (
          <span className="muted mt-0.5 block truncate text-[11.5px]">
            {showBreadcrumbSubtitle ? libraryDownloadSubtitle(file) : file.description}
          </span>
        )}
      </span>
      <ChevronRight className="shrink-0 text-[#0284C7]" size={22} />
    </button>
  )

  return (
    <>
      <section className="min-w-0 space-y-4 sm:space-y-5">
        {/* LibraryTopHeader: back replaces the library icon below root,
            title/subtitle follow the active drill-down level. */}
        <div className="flex min-w-0 items-center gap-3">
          {selectedClass ? (
            <button
              aria-label={tr(language, 'Back', 'পেছনে')}
              className="ghost-btn grid h-11 w-11 shrink-0 place-items-center !rounded-[0.875rem] !p-0"
              onClick={navigateBack}
              type="button"
            >
              <ArrowLeft size={20} />
            </button>
          ) : (
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[0.875rem] bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-600/25">
              <BookOpen size={23} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="font-display line-clamp-2 break-words text-lg font-extrabold leading-tight sm:text-[22px]">
              {headerTitle}
            </h2>
            <p className="muted truncate text-[11.5px] font-semibold sm:text-[13px]">
              {headerSub}
            </p>
          </div>
          <button
            className="inline-flex shrink-0 items-center gap-2 rounded-[0.875rem] bg-emerald-500/12 px-3 py-2.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-500/30 transition hover:-translate-y-0.5 dark:text-emerald-300 sm:px-4 sm:text-sm"
            disabled={isRefreshing}
            onClick={refreshLibrary}
            type="button"
          >
            <RefreshCw
              className={isRefreshing || libraryQuery.isFetching ? 'animate-spin' : ''}
              size={16}
            />
            <span className="hidden sm:inline">{tr(language, 'Refresh', 'রিফ্রেশ')}</span>
          </button>
        </div>

        {/* LibraryBreadcrumbRow: Library > class > subject > chapter,
            each earlier chip jumps straight to that level. */}
        {selectedClass && (
          <nav
            aria-label={tr(language, 'Library', 'লাইব্রেরি')}
            className="-mx-2 flex min-w-0 snap-x items-center gap-1 overflow-x-auto scroll-px-2 px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <BreadcrumbChip
              active={false}
              label={tr(language, 'Library', 'লাইব্রেরি')}
              onClick={jumpToRoot}
            />
            <ChevronRight className="shrink-0 opacity-50" size={16} />
            <BreadcrumbChip
              active={!selectedSubject}
              label={selectedClass.title}
              onClick={() => {
                setSelectedSubjectId(null)
                setSelectedChapterId(null)
              }}
            />
            {selectedSubject && (
              <>
                <ChevronRight className="shrink-0 opacity-50" size={16} />
                <BreadcrumbChip
                  active={!selectedChapter}
                  label={selectedSubject.title}
                  onClick={() => setSelectedChapterId(null)}
                />
              </>
            )}
            {selectedChapter && (
              <>
                <ChevronRight className="shrink-0 opacity-50" size={16} />
                <BreadcrumbChip active label={selectedChapter.title} onClick={() => undefined} />
              </>
            )}
          </nav>
        )}

        {/* LibrarySearchBar: global across all levels, clear button. */}
        {showSearch && (
          <label className="surface flex min-w-0 items-center gap-3 rounded-2xl px-4 py-3 shadow-[0_10px_30px_rgb(15_23_42/0.06)] ring-emerald-500/40 transition duration-200 focus-within:ring-2 sm:px-5 sm:py-3.5">
            <Search className="shrink-0 text-emerald-500" size={20} />
            <input
              aria-label={tr(language, 'Search books, chapters...', 'বই, অধ্যায় বা পাঠ খুঁজুন...')}
              className="min-w-0 flex-1 bg-transparent text-sm font-semibold outline-none"
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tr(language, 'Search books, chapters...', 'বই, অধ্যায় বা পাঠ খুঁজুন...')}
              value={search}
            />
            {search.length > 0 && (
              <button
                aria-label="Clear search"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition hover:bg-slate-500/10"
                onClick={() => setSearch('')}
                type="button"
              >
                <X size={18} />
              </button>
            )}
          </label>
        )}

        {refreshError && classes.length > 0 && (
          <p className="rounded-2xl bg-rose-500/10 px-4 py-3 text-sm font-bold text-rose-500">
            {refreshError}
          </p>
        )}

        {libraryQuery.isLoading && !libraryQuery.data ? (
          <div className="surface rounded-[1.75rem] p-8 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-10">
            <div className="mx-auto h-9 w-9 animate-spin rounded-full border-[3px] border-emerald-500/25 border-t-emerald-500" />
            <p className="muted mt-4 text-sm font-semibold">
              {tr(language, 'Loading library...', 'লাইব্রেরি লোড হচ্ছে...')}
            </p>
          </div>
        ) : query ? (
          searchResults.length === 0 ? (
            <LibraryEmptyState
              actionLabel={tr(language, 'Clear Search', 'সার্চ মুছুন')}
              icon={<SearchX size={36} />}
              onAction={() => setSearch('')}
              subtitle={tr(
                language,
                `No matches for "${query}".`,
                `"${query}" নামে কোনো পাঠ পাওয়া যায়নি।`,
              )}
              title={tr(language, 'No Books Found', 'কোনো বই পাওয়া যায়নি')}
            />
          ) : (
            <div className="space-y-3">
              <h3 className="muted text-[13px] font-bold">
                {tr(
                  language,
                  `Results (${searchResults.length})`,
                  `ফলাফল (${toBengaliDigits(searchResults.length)})`,
                )}
              </h3>
              <div className="grid min-w-0 gap-3 sm:gap-4 md:grid-cols-2">
                {searchResults.map((file) => fileCard(file, true))}
              </div>
            </div>
          )
        ) : classes.length === 0 ? (
          <LibraryEmptyState
            actionLabel={tr(language, 'Try Again', 'আবার চেষ্টা করুন')}
            icon={<BookOpen size={36} />}
            onAction={refreshLibrary}
            subtitle={
              refreshError ??
              (libraryQuery.error instanceof Error
                ? libraryQuery.error.message
                : tr(
                    language,
                    'Uploaded books and chapters will appear here. Pull down to refresh.',
                    'নতুন বই ও অধ্যায় যুক্ত হলে এখানে দেখাবে। নিচে টেনে রিফ্রেশ করুন।',
                  ))
            }
            title={tr(language, 'Library is Empty', 'লাইব্রেরি এখনো খালি')}
          />
        ) : !selectedClass ? (
          <div className="space-y-3 sm:space-y-4">
            {/* LibraryHeroBanner counts (offline/saved excluded on web). */}
            <div className="overflow-hidden rounded-[1.5rem] border border-emerald-500/30 bg-gradient-to-br from-emerald-50 via-sky-50 to-teal-50 p-4 shadow-[0_12px_34px_rgb(6_95_70/0.10)] dark:from-[#072924] dark:via-[#0D2036] dark:to-[#071B26] sm:p-5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[0.9375rem] bg-gradient-to-br from-emerald-500 to-teal-600 text-white">
                  <BookOpen size={26} />
                </span>
                <div className="min-w-0">
                  <h3 className="font-display line-clamp-2 break-words text-[15px] font-extrabold leading-tight text-emerald-950 dark:text-white sm:text-lg">
                    {tr(language, 'Interactive Books', 'ইন্টারেক্টিভ বই')}
                  </h3>
                  <p className="truncate text-[11.5px] font-semibold text-emerald-700 dark:text-emerald-200 sm:text-[13px]">
                    {tr(
                      language,
                      `${classes.length} classes • ${allFiles.length} lessons`,
                      `${toBengaliDigits(classes.length)} শ্রেণী • ${toBengaliDigits(allFiles.length)} পাঠ`,
                    )}
                  </p>
                </div>
              </div>
            </div>
            <h3 className="pt-1 text-[15px] font-extrabold">
              {tr(language, 'Classes', 'শ্রেণীসমূহ')}
            </h3>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
              {classes.map((classGroup, classIndex) => {
                const accent = safeAccentColor(
                  classGroup.colorHex,
                  CLASS_PALETTE[classIndex % CLASS_PALETTE.length],
                )
                return (
                  <button
                    className="surface flex w-full min-w-0 items-center gap-3.5 rounded-[1.25rem] p-4 text-left shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.11)] active:translate-y-0 active:scale-[0.99] sm:p-5"
                    key={classGroup.id}
                    onClick={() => {
                      setSelectedClassId(classGroup.id)
                      setSelectedSubjectId(null)
                      setSelectedChapterId(null)
                      setSearch('')
                    }}
                    style={{ border: `1px solid ${accent}40` }}
                    type="button"
                  >
                    <span
                      className="grid h-[3.375rem] w-[3.375rem] shrink-0 place-items-center rounded-2xl text-white"
                      style={{
                        background: `linear-gradient(135deg, ${accent}, ${accent}B8)`,
                      }}
                    >
                      <GraduationCap size={28} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate text-base font-extrabold">
                          {classGroup.title}
                        </span>
                        {classGroup.badge && (
                          <span
                            className="shrink-0 rounded-lg px-1.5 py-0.5 text-[10px] font-bold"
                            style={{ background: `${accent}26`, color: accent }}
                          >
                            {classGroup.badge}
                          </span>
                        )}
                      </span>
                      {classGroup.subtitle && (
                        <span className="muted mt-0.5 block truncate text-xs">
                          {classGroup.subtitle}
                        </span>
                      )}
                      <span className="mt-1.5 flex flex-wrap gap-2">
                        <InfoPill
                          color={accent}
                          text={tr(
                            language,
                            `${classGroup.subjects.length} Subjects`,
                            `${toBengaliDigits(classGroup.subjects.length)} বিষয়`,
                          )}
                        />
                        <InfoPill
                          text={tr(
                            language,
                            `${libraryClassTotalFiles(classGroup)} Lessons`,
                            `${toBengaliDigits(libraryClassTotalFiles(classGroup))} পাঠ`,
                          )}
                        />
                      </span>
                    </span>
                    <ChevronRight className="shrink-0" size={24} style={{ color: accent }} />
                  </button>
                )
              })}
            </div>
          </div>
        ) : !selectedSubject ? (
          selectedClass.subjects.length === 0 ? (
            <LibraryEmptyState
              actionLabel={tr(language, 'Go Back', 'পেছনে যান')}
              icon={<Library size={36} />}
              onAction={navigateBack}
              subtitle={tr(
                language,
                'Subjects will appear here once added.',
                'নতুন বিষয় যুক্ত হলে এখানে দেখাবে।',
              )}
              title={tr(language, 'No Subjects Yet', 'কোনো বিষয় নেই')}
            />
          ) : (
            <div className="space-y-3">
              <h3 className="text-sm font-extrabold">
                {tr(
                  language,
                  `Subjects (${selectedClass.subjects.length})`,
                  `বিষয়সমূহ (${toBengaliDigits(selectedClass.subjects.length)})`,
                )}
              </h3>
              <div className="grid min-w-0 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
                {selectedClass.subjects.map((subject, subjectIndex) => {
                  const accent = safeAccentColor(
                    subject.colorHex,
                    CLASS_PALETTE[(subjectIndex + 1) % CLASS_PALETTE.length],
                  )
                  return (
                    <button
                      className="surface flex w-full min-w-0 items-center gap-3.5 rounded-[1.25rem] p-4 text-left shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.11)] active:translate-y-0 active:scale-[0.99]"
                      key={subject.id}
                      onClick={() => {
                        setSelectedSubjectId(subject.id)
                        setSelectedChapterId(null)
                        setSearch('')
                      }}
                      style={{ border: `1px solid ${accent}40` }}
                      type="button"
                    >
                      <span
                        className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-[0.875rem]"
                        style={{ background: `${accent}24`, color: accent }}
                      >
                        {subject.coverUrl ? (
                          <img
                            alt={subject.title}
                            className="h-full w-full object-cover"
                            loading="lazy"
                            src={subject.coverUrl}
                          />
                        ) : (
                          <Library size={28} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 break-words text-[15.5px] font-bold leading-snug">
                          {subject.title}
                        </span>
                        {subject.subtitle && (
                          <span className="muted mt-0.5 block truncate text-xs">
                            {subject.subtitle}
                          </span>
                        )}
                        <span className="mt-1.5 flex flex-wrap gap-2">
                          <InfoPill
                            color={accent}
                            text={tr(
                              language,
                              `${subject.chapters.length} Chapters`,
                              `${toBengaliDigits(subject.chapters.length)} অধ্যায়`,
                            )}
                          />
                          <InfoPill
                            text={tr(
                              language,
                              `${librarySubjectTotalFiles(subject)} Files`,
                              `${toBengaliDigits(librarySubjectTotalFiles(subject))} ফাইল`,
                            )}
                          />
                        </span>
                      </span>
                      <ChevronRight className="shrink-0" size={22} style={{ color: accent }} />
                    </button>
                  )
                })}
              </div>
            </div>
          )
        ) : !selectedChapter ? (
          selectedSubject.chapters.length === 0 ? (
            <LibraryEmptyState
              actionLabel={tr(language, 'Go Back', 'পেছনে যান')}
              icon={<BookOpen size={36} />}
              onAction={navigateBack}
              subtitle={tr(
                language,
                'Chapters will appear here once added.',
                'নতুন অধ্যায় যুক্ত হলে এখানে দেখাবে।',
              )}
              title={tr(language, 'No Chapters Yet', 'কোনো অধ্যায় নেই')}
            />
          ) : (
            <div className="space-y-3">
              <h3 className="text-sm font-extrabold">
                {tr(
                  language,
                  `Chapters (${selectedSubject.chapters.length})`,
                  `অধ্যায় (${toBengaliDigits(selectedSubject.chapters.length)})`,
                )}
              </h3>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                {selectedSubject.chapters.map((chapter) => (
                  <button
                    className="surface flex w-full min-w-0 items-center gap-3.5 rounded-[1.25rem] p-4 text-left shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.11)] active:translate-y-0 active:scale-[0.99] hover:border-sky-500/35"
                    key={chapter.id}
                    onClick={() => {
                      setSelectedChapterId(chapter.id)
                      setSearch('')
                    }}
                    type="button"
                  >
                    <span className="grid h-[2.875rem] w-[2.875rem] shrink-0 place-items-center rounded-[0.8125rem] bg-sky-500/12 font-display text-[17px] font-extrabold text-[#0284C7]">
                      {toBengaliDigits(Math.max(chapter.chapterNumber, 1))}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 break-words text-[14.5px] font-bold leading-snug">
                        {chapter.title}
                      </span>
                      <span className="mt-1.5 flex flex-wrap gap-2">
                        <InfoPill
                          color="#0284C7"
                          text={tr(
                            language,
                            `${chapter.files.length} Lessons`,
                            `${toBengaliDigits(chapter.files.length)} টি পাঠ`,
                          )}
                        />
                      </span>
                    </span>
                    <ChevronRight className="shrink-0 text-[#0284C7]" size={22} />
                  </button>
                ))}
              </div>
            </div>
          )
        ) : selectedChapter.files.length === 0 ? (
          <LibraryEmptyState
            actionLabel={tr(language, 'Go Back', 'পেছনে যান')}
            icon={<FileText size={36} />}
            onAction={navigateBack}
            subtitle={tr(
              language,
              'Interactive lessons will appear here once uploaded.',
              'নতুন পাঠ যুক্ত হলে এখানে দেখতে পাবেন।',
            )}
            title={tr(language, 'No Lessons Yet', 'কোনো পাঠ নেই')}
          />
        ) : (
          <div className="space-y-3">
            <h3 className="text-sm font-extrabold">
              {tr(
                language,
                `Lessons (${selectedChapter.files.length})`,
                `পাঠসমূহ (${toBengaliDigits(selectedChapter.files.length)})`,
              )}
            </h3>
            <div className="grid min-w-0 gap-3 sm:gap-4 md:grid-cols-2">
              {selectedChapter.files.map((file) => fileCard(file, false))}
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
