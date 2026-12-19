import { useEffect, useMemo, useRef, useState } from 'react'
import Hls from 'hls.js'
import { useQueryClient } from '@tanstack/react-query'
import {
  Bookmark,
  BookmarkCheck,
  FileText,
  Headphones,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
} from 'lucide-react'
import { db, markLessonCompleted } from '../lib/db'
import {
  attachmentDisplayTitle,
  attachmentUrl,
  lessonAllAttachments,
  lessonCandidateStreamUrls,
  lessonResolvedSlideUrl,
  markLessonCompletedInCache,
  teacherDisplayAvatar,
  teacherDisplayName,
  topicHasValidVideo,
  type LessonAttachmentItem,
  type StudentLessonItem,
  type TopicFullItem,
} from '../lib/lessons'
import { toLocalizedDigits } from '../lib/courses'
import { tr, usePreferences } from '../lib/preferences'
import { recordLessonActivity, recordSavedOrQuizActivity } from '../lib/gamification'
import { buildClassContentJson, isSavedItem, toggleSavedItem } from '../lib/savedItems'
import SlideViewerDialog, { type SlideViewerItem } from './SlideViewerDialog'
import AmbientAudioVisualizer from './AmbientAudioVisualizer'

interface LessonPlayerProps {
  lesson: StudentLessonItem
  videoUrl: string | null
  slideUrl: string | null
  attachments: LessonAttachmentItem[]
  topicVideos: TopicFullItem[]
  programId: string
  phaseId?: string | null
  subjectCode?: string | null
  chapterId?: string | null
  chapterName?: string | null
  watermark: string
}

const SPEEDS = [0.5, 0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5]

// ShikhoPlayerManager.formatTime: MM:SS / HH:MM:SS, localized digits.
function formatTime(seconds: number, language: 'bn' | 'en'): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return toLocalizedDigits('00:00', language)
  }
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const formatted =
    hours > 0
      ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return toLocalizedDigits(formatted, language)
}

function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const bitLength = bytes.length * 8
  const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6
  const buffer = new Uint8Array(paddedLength)
  buffer.set(bytes)
  buffer[bytes.length] = 0x80
  const view = new DataView(buffer.buffer)
  view.setUint32(paddedLength - 8, bitLength >>> 0, true)
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 2 ** 32), true)
  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  const constants = Array.from({ length: 64 }, (_, i) =>
    Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32),
  )
  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const leftRotate = (value: number, amount: number) =>
    (value << amount) | (value >>> (32 - amount))
  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = Array.from({ length: 16 }, (_, i) =>
      view.getUint32(offset + i * 4, true),
    )
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i += 1) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const sum = (a + f + constants[i] + words[g]) | 0
      a = d
      d = c
      c = b
      b = (b + leftRotate(sum, shifts[i])) | 0
    }
    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }
  return [a0, b0, c0, d0]
    .map((value) =>
      [0, 8, 16, 24]
        .map((shift) =>
          ((value >>> shift) & 0xff).toString(16).padStart(2, '0'),
        )
        .join(''),
    )
    .join('')
}

// VideoProgressManager.generateVideoKey
function generateVideoKey(
  lessonId: string | null | undefined,
  contentId: string | null | undefined,
  remoteUrl: string | null | undefined,
  title: string | null | undefined,
): string {
  const clean = (value?: string | null) => {
    const trimmed = value?.trim()
    return trimmed && trimmed !== 'null' ? trimmed : null
  }
  const cleanLessonId = clean(lessonId)
  if (cleanLessonId) return `lesson_${cleanLessonId}`
  const cleanContentId = clean(contentId)
  if (cleanContentId) return `content_${cleanContentId}`
  const cleanTitle = clean(title)
  const cleanUrl = clean(remoteUrl?.split('?')[0])
  if (cleanTitle && cleanUrl) return `vid_${md5Hex(`${cleanTitle}_${cleanUrl}`)}`
  if (cleanTitle) return `title_${md5Hex(cleanTitle)}`
  if (cleanUrl) return `url_${md5Hex(cleanUrl)}`
  return `hash_${md5Hex(`${title?.trim() ?? ''}_${remoteUrl?.trim() ?? ''}`)}`
}

// ShikhoPlayerManager.createMediaSource HLS detection.
function isHlsUrl(url: string): boolean {
  const cleanPath = url.split('?')[0].toLowerCase()
  const isExplicitProgressive =
    cleanPath.endsWith('.mp4') ||
    cleanPath.endsWith('.webm') ||
    cleanPath.endsWith('.mkv') ||
    cleanPath.endsWith('.mov')
  return (
    !isExplicitProgressive &&
    (cleanPath.endsWith('.m3u8') || url.toLowerCase().includes('.m3u8'))
  )
}

function cleanQualityHeight(rawHeight: number): number {
  if (rawHeight >= 120 && rawHeight <= 165) return 144
  if (rawHeight >= 220 && rawHeight <= 265) return 240
  if (rawHeight >= 340 && rawHeight <= 385) return 360
  if (rawHeight >= 460 && rawHeight <= 505) return 480
  if (rawHeight >= 520 && rawHeight <= 565) return 540
  if (rawHeight >= 700 && rawHeight <= 745) return 720
  if (rawHeight >= 1060 && rawHeight <= 1105) return 1080
  if (rawHeight >= 1400 && rawHeight <= 1485) return 1440
  return rawHeight
}

export default function LessonPlayer({
  lesson,
  videoUrl,
  slideUrl,
  attachments,
  topicVideos,
  phaseId,
  subjectCode,
  chapterId,
  chapterName,
  watermark,
}: LessonPlayerProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const lastSavedSecondRef = useRef(-1)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [levels, setLevels] = useState<Array<{ index: number; height?: number }>>([])
  const [selectedLevel, setSelectedLevel] = useState(-1)
  const [error, setError] = useState('')
  const [isSaved, setIsSaved] = useState(false)
  const [saveMessage, setSaveMessage] = useState('')
  const [audioOnly, setAudioOnly] = useState(false)
  const [muted, setMuted] = useState(false)
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
  const [activeSlideIndex, setActiveSlideIndex] = useState<number | null>(null)
  const [activeTopic, setActiveTopic] = useState<TopicFullItem | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null)
  const hasPlayedRef = useRef(false)
  // Android candidateStreams + currentStreamIndex + bypass-cache retry.
  const candidateStreams = useMemo(() => {
    const raw = lessonCandidateStreamUrls(lesson)
    const list = videoUrl && !raw.includes(videoUrl) ? [videoUrl, ...raw] : raw
    return [...new Set(list)]
  }, [lesson, videoUrl])
  const [streamIndex, setStreamIndex] = useState(0)
  const [retryNonce, setRetryNonce] = useState(0)
  const bypassedRef = useRef(false)
  const activeStreamUrl =
    candidateStreams[streamIndex] ?? candidateStreams[0] ?? videoUrl
  useEffect(() => {
    setStreamIndex(0)
    bypassedRef.current = false
  }, [lesson.id])
  useEffect(() => {
    bypassedRef.current = false
  }, [activeStreamUrl])
  const videoKey = generateVideoKey(
    lesson.id,
    lesson.content_id,
    activeStreamUrl,
    lesson.title,
  )
  const legacyVideoKey = lesson.content_id || lesson.live_class?.id || lesson.id

  useEffect(() => {
    const video = videoRef.current
    if (!video || !activeStreamUrl) return
    setError('')
    setLevels([])
    setSelectedLevel(-1)
    lastSavedSecondRef.current = -1
    let cancelled = false
    let hasAutoResumed = false

    const restoreProgress = async () => {
      const saved =
        (await db.videoPlaybackProgress.get(videoKey)) ??
        (legacyVideoKey !== videoKey
          ? await db.videoPlaybackProgress.get(legacyVideoKey)
          : undefined)
      if (cancelled || !saved || hasAutoResumed) return
      // ProgressInfo.isEligibleForResume + STATE_READY seek guards.
      const eligible =
        saved.lastPositionMs > 5000 &&
        (saved.totalDurationMs <= 0 ||
          saved.lastPositionMs < saved.totalDurationMs - 10000) &&
        !saved.isCompleted
      if (!eligible) return
      const targetMs = saved.lastPositionMs
      const durationMs = Math.round((video.duration || 0) * 1000)
      if (targetMs > 1000) {
        hasAutoResumed = true
        if (durationMs <= 0 || targetMs < durationMs - 3000) {
          if (Math.abs(video.currentTime * 1000 - targetMs) > 1500) {
            video.currentTime = targetMs / 1000
          }
        }
      }
    }
    const onLoadedMetadata = () => {
      setDuration(video.duration || 0)
      void restoreProgress()
    }
    const onCanPlay = () => {
      // Android playWhenReady = true; browsers may reject autoplay.
      void video.play().catch(() => undefined)
    }
    const onVideoError = () => {
      handleStreamError()
    }
    video.addEventListener('loadedmetadata', onLoadedMetadata)
    video.addEventListener('canplay', onCanPlay, { once: true })
    video.addEventListener('error', onVideoError)

    const handleStreamError = () => {
      if (cancelled) return
      if (streamIndex + 1 < candidateStreams.length) {
        setStreamIndex(streamIndex + 1)
        return
      }
      if (!bypassedRef.current && activeStreamUrl) {
        bypassedRef.current = true
        setRetryNonce((value) => value + 1)
        return
      }
      setError(
        tr(
          language,
          'The video could not be loaded. Please try again.',
          'ভিডিও লোড করা যায়নি। আবার চেষ্টা করুন।',
        ),
      )
    }

    if (isHlsUrl(activeStreamUrl) && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true })
      hlsRef.current = hls
      hls.loadSource(activeStreamUrl)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        // extractQualitiesFromTracks: distinct normalized heights,
        // descending; Auto is the -1 entry rendered first.
        const seen = new Set<number>()
        const extracted: Array<{ index: number; height?: number }> = []
        hls.levels.forEach((level, index) => {
          const shortSide =
            level.width > 0 && level.height > 0
              ? Math.min(level.width, level.height)
              : level.height
          if (!shortSide || shortSide <= 0) return
          const height = cleanQualityHeight(shortSide)
          if (seen.has(height)) return
          seen.add(height)
          extracted.push({ index, height })
        })
        extracted.sort((a, b) => (b.height ?? 0) - (a.height ?? 0))
        setLevels(extracted)
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad()
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError()
        else handleStreamError()
      })
    } else {
      video.src = activeStreamUrl
    }

    return () => {
      cancelled = true
      video.removeEventListener('loadedmetadata', onLoadedMetadata)
      video.removeEventListener('canplay', onCanPlay)
      video.removeEventListener('error', onVideoError)
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStreamUrl, candidateStreams.length, language, legacyVideoKey, retryNonce, streamIndex, videoKey])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  // Android LessonDetailPlayerScreen LaunchedEffect(lesson.id)
  useEffect(() => { if (lesson?.id) recordLessonActivity() }, [lesson?.id])

  // Android LessonDetailPlayerScreen: savedDao.isItemSaved(lesson.id)
  useEffect(() => {
    let cancelled = false
    void isSavedItem(lesson.id).then((saved) => {
      if (!cancelled) setIsSaved(saved)
    })
    return () => {
      cancelled = true
    }
  }, [lesson.id])

  useEffect(
    () => () => {
      void audioContextRef.current?.close().catch(() => undefined)
      audioContextRef.current = null
      mediaSourceRef.current = null
    },
    [],
  )

  const saveProgress = async () => {
    const video = videoRef.current
    if (!video) return
    const totalDurationMs = Math.round((video.duration || duration || 0) * 1000)
    const lastPositionMs = Math.round(video.currentTime * 1000)
    // Caller saves only when position > 2000ms; manager ignores < 2000ms.
    if (lastPositionMs <= 2000) return
    const isCompleted =
      totalDurationMs > 0 &&
      (lastPositionMs >= totalDurationMs * 0.8 ||
        totalDurationMs - lastPositionMs < 15000)
    const subjectNameForSave =
      lesson.subject_name ?? lesson.live_class?.subject_name ?? null
    const titleForSave =
      lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার')
    await db.videoPlaybackProgress.put({
      videoKey,
      lessonId: lesson.id,
      title: titleForSave,
      subjectName: subjectNameForSave,
      // Android saveCurrentProgress courseId = lesson.phase_id.
      courseId: lesson.phase_id ?? null,
      phaseId: phaseId ?? lesson.phase_id ?? null,
      subjectCode: subjectCode ?? lesson.subject_id ?? lesson.live_class?.subject_id ?? null,
      chapterId: chapterId ?? lesson.chapter_id ?? lesson.live_class?.chapter_id ?? null,
      chapterName: chapterName ?? lesson.chapter_name ?? lesson.live_class?.chapter_name ?? null,
      lessonJson: JSON.stringify(lesson),
      lastPositionMs,
      totalDurationMs,
      // Web Home/Courses consumers read percentage as 0..100 (Android
      // Room stores a 0..1 fraction; see report).
      percentage:
        totalDurationMs > 0
          ? Math.min(100, Math.max(0, (lastPositionMs / totalDurationMs) * 100))
          : 0,
      isCompleted,
      lastWatchedTimestamp: Date.now(),
    })
    if (isCompleted && lesson.id?.trim()) {
      await markLessonCompleted({
        itemId: lesson.id,
        itemType: 'LESSON',
        title: titleForSave,
        subjectId: subjectNameForSave ?? '',
        programId: lesson.phase_id ?? '',
        chapterId: lesson.chapter_id ?? lesson.live_class?.chapter_id ?? '',
        completedAt: Date.now(),
      })
      markLessonCompletedInCache(lesson.id)
    }
  }

  // Periodic save every 2s while playing + save on unmount (Android
  // 500ms loop tick%4 and dispose save).
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      void saveProgress()
    }, 2000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, videoKey])
  const saveProgressRef = useRef(saveProgress)
  saveProgressRef.current = saveProgress
  useEffect(
    () => () => {
      void saveProgressRef.current()
    },
    [],
  )

  // Attach a WebAudio analyser only from a user play gesture and only when
  // the media is same-origin or HLS/MSE (blob:) — createMediaElementSource
  // on cross-origin media without CORS would silence playback, so those
  // streams keep the ambient fallback animation and untouched audio.
  const initAnalyser = () => {
    const video = videoRef.current
    if (!video || mediaSourceRef.current) {
      void audioContextRef.current?.resume().catch(() => undefined)
      return
    }
    const src = video.currentSrc || videoUrl || ''
    const safeSource =
      src.startsWith('blob:') ||
      (() => {
        try {
          return new URL(src, window.location.href).origin === window.location.origin
        } catch {
          return false
        }
      })()
    if (!safeSource) return
    try {
      const context = new AudioContext()
      const source = context.createMediaElementSource(video)
      const node = context.createAnalyser()
      node.fftSize = 256
      node.smoothingTimeConstant = 0.78
      source.connect(node)
      node.connect(context.destination)
      audioContextRef.current = context
      mediaSourceRef.current = source
      setAnalyser(node)
      void context.resume().catch(() => undefined)
    } catch {
      // Analyser unavailable: audio keeps playing normally, bars fall back.
      audioContextRef.current = null
      mediaSourceRef.current = null
      setAnalyser(null)
    }
  }

  const togglePlay = async () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      initAnalyser()
      hasPlayedRef.current = true
      await video.play()
    } else video.pause()
  }

  const toggleMute = () => {
    const video = videoRef.current
    if (!video) return
    video.muted = !video.muted
    setMuted(video.muted)
  }

  const seekBy = (seconds: number) => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = Math.max(
      0,
      Math.min(video.duration || Number.MAX_SAFE_INTEGER, video.currentTime + seconds),
    )
  }

  const teacher = lesson.live_class?.teacher ?? lesson.live_class?.instructor
  const teacherName = teacher ? teacherDisplayName(teacher, language) : ''
  const teacherAvatar = teacherDisplayAvatar(teacher)
  const subjectName = lesson.subject_name ?? lesson.live_class?.subject_name ?? ''

  const slideItems = useMemo<SlideViewerItem[]>(() => {
    // LessonDocumentsSection: allAttachments, primary = first PDF-like
    // else first, extras after; fallback resolved slide when none.
    const all = lessonAllAttachments(lesson, language)
    const source = all.length ? all : attachments
    const pdfLike = (attachment: LessonAttachmentItem) =>
      attachment.file_type?.toLowerCase() === 'pdf' ||
      attachmentUrl(attachment)?.toLowerCase().includes('.pdf') === true
    const primary = source.find(pdfLike) ?? source[0]
    const ordered = primary
      ? [
          primary,
          ...source.filter(
            (attachment) => attachmentUrl(attachment) !== attachmentUrl(primary),
          ),
        ]
      : []
    const items = ordered.flatMap((attachment) => {
      const url = attachmentUrl(attachment)
      return url?.trim()
        ? [{ url, title: attachmentDisplayTitle(attachment, language) }]
        : []
    })
    if (!items.length) {
      const fallback = slideUrl ?? lessonResolvedSlideUrl(lesson)
      if (fallback?.trim()) {
        items.push({
          url: fallback,
          title: tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)'),
        })
      }
    }
    return items
  }, [attachments, language, lesson, slideUrl])

  // Android LessonDetailHeader onToggleSave: id = lesson.id, TYPE_CLASS.
  const toggleSaveClass = async () => {
    if (!lesson.id) return
    const nowSaved = await toggleSavedItem({
      id: lesson.id,
      type: 'CLASS',
      title: lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার'),
      subtitle:
        [subjectName, lesson.chapter_name]
          .filter((part): part is string => Boolean(part?.trim()))
          .join(' • ') || null,
      contentJson: buildClassContentJson({
        lessonId: lesson.id,
        streamUrl: activeStreamUrl,
        teacherName: teacherName || null,
        chapterName: lesson.chapter_name ?? null,
        subjectName,
      }),
      timestamp: Date.now(),
    })
    setIsSaved(nowSaved)
    if (nowSaved) recordSavedOrQuizActivity()
    setSaveMessage(
      nowSaved
        ? tr(language, 'Class saved', 'ক্লাসটি সফলভাবে সংরক্ষিত হয়েছে')
        : tr(language, 'Removed from saved', 'সংরক্ষণ থেকে সরানো হয়েছে'),
    )
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
      queryClient.invalidateQueries({ queryKey: ['gamification-stats'] }),
    ])
  }

  const openSlide = (index: number) => {
    // Android pauses the player while the slide viewer is open.
    videoRef.current?.pause()
    setActiveSlideIndex(index)
  }

  return (
    <div className="space-y-5">
      <div
        className="group relative overflow-hidden rounded-[2rem] bg-black shadow-2xl shadow-sky-950/25"
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key.toLowerCase() === 'k') {
            event.preventDefault()
            void togglePlay()
          } else if (event.key === 'ArrowLeft' || event.key.toLowerCase() === 'j') seekBy(-10)
          else if (event.key === 'ArrowRight' || event.key.toLowerCase() === 'l') seekBy(10)
          else if (event.key.toLowerCase() === 'f') {
            void containerRef.current?.requestFullscreen()
          }
        }}
        ref={containerRef}
        tabIndex={0}
      >
        {activeStreamUrl ? (
          <video
            className="aspect-video w-full bg-black"
            controls={false}
            onEnded={() => {
              setPlaying(false)
              void saveProgress()
            }}
            onPause={() => {
              setPlaying(false)
              void saveProgress()
            }}
            muted={muted}
            onPlay={() => {
              hasPlayedRef.current = true
              setPlaying(true)
            }}
            onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
            onTimeUpdate={(event) => {
              setCurrentTime(event.currentTarget.currentTime)
            }}
            playsInline
            ref={videoRef}
          />
        ) : (
          <div className="grid aspect-video place-items-center p-8 text-center text-white">
            <div>
              <p className="font-display text-2xl font-extrabold">
                {tr(language, 'Video is not available yet', 'ভিডিও এখনো পাওয়া যায়নি')}
              </p>
              <p className="mt-2 text-white/70">
                {tr(
                  language,
                  'The server did not return a playable recording for this lesson.',
                  'সার্ভার এই লেসনের জন্য চালানোর মতো রেকর্ডিং দেয়নি।',
                )}
              </p>
            </div>
          </div>
        )}

        {audioOnly && activeStreamUrl && (
          <AmbientAudioVisualizer
            analyser={analyser}
            isMuted={muted}
            isPlaying={playing}
            onExitAudioMode={() => setAudioOnly(false)}
            onToggleMute={toggleMute}
            onTogglePlayPause={() => void togglePlay()}
            subjectName={subjectName}
            title={lesson.title || tr(language, 'Recorded Class', 'রেকর্ডকৃত ক্লাস')}
          />
        )}

        {watermark && (
          <div className="pointer-events-none absolute right-4 top-4 z-20 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80 backdrop-blur">
            {watermark}
          </div>
        )}

        {activeStreamUrl && (
          <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-4 pt-12 text-white transition sm:opacity-0 sm:group-hover:opacity-100">
            <input
              aria-label={tr(language, 'Seek', 'ভিডিওর অবস্থান')}
              className="w-full accent-[#38BDF8]"
              max={duration || 0}
              min={0}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (videoRef.current) videoRef.current.currentTime = value
                setCurrentTime(value)
              }}
              step={0.1}
              type="range"
              value={Math.min(currentTime, duration || currentTime)}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                aria-label={playing ? 'Pause' : 'Play'}
                className="grid h-10 w-10 place-items-center rounded-full bg-white text-slate-950"
                onClick={() => void togglePlay()}
                type="button"
              >
                {playing ? <Pause size={19} /> : <Play className="ml-0.5" size={19} />}
              </button>
              <button
                aria-label="Back 10 seconds"
                className="grid h-10 w-10 place-items-center rounded-full bg-white/15"
                onClick={() => seekBy(-10)}
                type="button"
              >
                <RotateCcw size={18} />
              </button>
              <button
                aria-label="Forward 10 seconds"
                className="grid h-10 w-10 place-items-center rounded-full bg-white/15"
                onClick={() => seekBy(10)}
                type="button"
              >
                <RotateCw size={18} />
              </button>
              <span className="text-sm font-bold">
                {formatTime(currentTime, language)} / {formatTime(duration, language)}
              </span>
              <span className="flex-1" />
              <select
                aria-label={tr(language, 'Playback speed', 'প্লেব্যাক স্পিড')}
                className="rounded-full bg-white/15 px-3 py-2 text-sm font-bold outline-none"
                onChange={(event) => setSpeed(Number(event.target.value))}
                value={speed}
              >
                {SPEEDS.map((value) => (
                  <option className="text-slate-950" key={value} value={value}>
                    {value}×
                  </option>
                ))}
              </select>
              <input
                aria-label={tr(language, 'Playback speed slider', 'প্লেব্যাক স্পিড স্লাইডার')}
                className="w-20 accent-[#38BDF8]"
                max={3}
                min={0.25}
                onChange={(event) => setSpeed(Number(event.target.value))}
                step={0.05}
                type="range"
                value={speed}
              />
              <span className="text-xs font-bold">
                {toLocalizedDigits(speed.toFixed(2), language)}×
              </span>
              {levels.length > 0 && (
                <select
                  aria-label={tr(language, 'Video quality', 'ভিডিও কোয়ালিটি')}
                  className="rounded-full bg-white/15 px-3 py-2 text-sm font-bold outline-none"
                  onChange={(event) => {
                    const level = Number(event.target.value)
                    setSelectedLevel(level)
                    if (hlsRef.current) hlsRef.current.currentLevel = level
                  }}
                  value={selectedLevel}
                >
                  <option className="text-slate-950" value={-1}>
                    {tr(language, 'Auto', 'অটো (Auto)')}
                  </option>
                  {levels.map((level) => (
                    <option className="text-slate-950" key={level.index} value={level.index}>
                      {level.height ? `${level.height}p` : `Quality ${level.index + 1}`}
                    </option>
                  ))}
                </select>
              )}
              <button
                aria-label={tr(language, 'Audio mode', 'অডিও মোড')}
                aria-pressed={audioOnly}
                className={`grid h-10 w-10 place-items-center rounded-full ${audioOnly ? 'bg-[#0284C7] text-white' : 'bg-white/15'}`}
                onClick={() => {
                  if (!audioOnly && hasPlayedRef.current) initAnalyser()
                  setAudioOnly((current) => !current)
                }}
                type="button"
              >
                <Headphones size={18} />
              </button>
              <button
                aria-label="Fullscreen"
                className="grid h-10 w-10 place-items-center rounded-full bg-white/15"
                onClick={() => void containerRef.current?.requestFullscreen()}
                type="button"
              >
                <Maximize size={18} />
              </button>
            </div>
          </div>
        )}
      </div>

      {error && <p className="font-bold text-rose-500">{error}</p>}

      <div className="surface rounded-[2rem] p-6 shadow-sm">
        <p className="text-sm font-extrabold uppercase tracking-wide text-[#0284C7]">
          {subjectName}
          {lesson.chapter_name ? ` • ${lesson.chapter_name}` : ''}
        </p>
        <div className="mt-2 flex items-start gap-3">
          <h3 className="font-display min-w-0 flex-1 text-2xl font-extrabold leading-snug">
            {lesson.title ?? tr(language, 'Lesson', 'লেসন')}
          </h3>
          <button
            aria-label={isSaved ? tr(language, 'Remove bookmark', 'সংরক্ষণ থেকে সরান') : tr(language, 'Save class', 'ক্লাস সংরক্ষণ করুন')}
            aria-pressed={isSaved}
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition ${isSaved ? 'bg-amber-500/15 text-amber-500' : 'bg-sky-500/10 text-[#0284C7] hover:bg-sky-500/15'}`}
            onClick={() => void toggleSaveClass()}
            type="button"
          >
            {isSaved ? <BookmarkCheck size={21} /> : <Bookmark size={21} />}
          </button>
        </div>
        {saveMessage && (
          <p className="mt-3 rounded-2xl bg-sky-500/10 px-4 py-2 text-sm font-bold text-[#0369A1] dark:text-sky-300">
            {saveMessage}
          </p>
        )}
        {teacherName && (
          <div className="mt-5 flex items-center gap-3">
            {teacherAvatar ? (
              <img alt="" className="h-12 w-12 rounded-full object-cover" src={teacherAvatar} />
            ) : (
              <span className="grid h-12 w-12 place-items-center rounded-full bg-sky-500/15 font-display font-extrabold text-[#0284C7]">
                {teacherName.slice(0, 1)}
              </span>
            )}
            <div>
              <p className="font-extrabold">{teacherName}</p>
              {teacher?.university_degree?.length ? (
                <p className="muted text-sm">
                  {teacher.university_degree.join(', ')}
                </p>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {slideItems.length > 0 && (
        <div className="surface rounded-[2rem] p-6 shadow-sm">
          <h4 className="font-display text-xl font-extrabold">
            {tr(language, 'Lecture slides and attachments', 'লেকচার স্লাইড ও অ্যাটাচমেন্ট')}
          </h4>
          <div className="mt-4 space-y-3">
            {slideItems.map((item, index) => (
              <button
                className="flex w-full items-center gap-3 rounded-2xl bg-sky-500/10 p-4 text-left font-bold transition hover:bg-sky-500/15"
                key={`${item.url}-${index}`}
                onClick={() => openSlide(index)}
                type="button"
              >
                <FileText className="shrink-0 text-[#0284C7]" />
                <span className="min-w-0 flex-1 truncate">
                  {item.title || tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {topicVideos.some(topicHasValidVideo) && (
        <div>
          <h4 className="font-display mb-4 text-xl font-extrabold">
            {tr(language, 'Animated topic lessons', 'অ্যানিমেটেড টপিক লেসন')} (
            {toLocalizedDigits(
              topicVideos.filter(topicHasValidVideo).length,
              language,
            )}
            )
          </h4>
          {activeTopic &&
            (() => {
              const video = activeTopic.videos?.data?.find((item) =>
                item.playback_url?.trim(),
              )
              return video?.playback_url ? (
                <div className="mb-4 overflow-hidden rounded-[1.5rem] bg-black">
                  <TopicVideoPlayer url={video.playback_url} />
                  <p className="p-4 font-extrabold text-white">
                    {activeTopic.name ??
                      tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন')}
                  </p>
                </div>
              ) : null
            })()}
          <div className="grid gap-4 sm:grid-cols-2">
            {topicVideos.filter(topicHasValidVideo).map((topic, index) => {
              const video = topic.videos?.data?.find((item) =>
                item.playback_url?.trim(),
              )
              return (
                <article
                  className="surface overflow-hidden rounded-[1.5rem] shadow-sm"
                  key={topic.id ?? index}
                >
                  {video?.video_thumbnail_url?.[0] && (
                    <img
                      alt=""
                      className="h-40 w-full object-cover"
                      src={video.video_thumbnail_url[0]}
                    />
                  )}
                  <div className="p-4">
                    <h5 className="font-extrabold">
                      {topic.no != null
                        ? `${toLocalizedDigits(topic.no, language)}. `
                        : ''}
                      {topic.name ??
                        tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন')}
                    </h5>
                    {topic.description && (
                      <p className="muted mt-1 text-sm">{topic.description}</p>
                    )}
                    {video?.playback_url && (
                      <button
                        className="mt-3 inline-flex items-center gap-2 font-extrabold text-[#0284C7]"
                        onClick={() => setActiveTopic(topic)}
                        type="button"
                      >
                        <Play size={17} />
                        {tr(language, 'Watch animated lesson', 'অ্যানিমেটেড লেসন দেখুন')}
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}
      {activeSlideIndex !== null && slideItems.length > 0 && (
        <SlideViewerDialog
          initialIndex={activeSlideIndex}
          items={slideItems}
          onClose={() => setActiveSlideIndex(null)}
          onIndexChange={setActiveSlideIndex}
          title={tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)')}
          watermark={watermark}
        />
      )}
    </div>
  )
}

function TopicVideoPlayer({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    let hls: Hls | null = null
    if (isHlsUrl(url) && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true })
      hls.loadSource(url)
      hls.attachMedia(video)
    } else {
      video.src = url
    }
    void video.play().catch(() => undefined)
    return () => {
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  }, [url])
  return <video className="aspect-video w-full" controls playsInline ref={ref} />
}
