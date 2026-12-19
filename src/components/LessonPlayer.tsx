import { useEffect, useRef, useState } from 'react'
import Hls from 'hls.js'
import { FileText, Maximize, Pause, Play, RotateCcw, RotateCw } from 'lucide-react'
import { db } from '../lib/db'
import {
  attachmentUrl,
  type LessonAttachmentItem,
  type StudentLessonItem,
  type TopicFullItem,
} from '../lib/lessons'
import { tr, usePreferences } from '../lib/preferences'
import { recordLessonActivity } from '../lib/gamification'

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

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`
}

export default function LessonPlayer({
  lesson,
  videoUrl,
  slideUrl,
  attachments,
  topicVideos,
  programId,
  phaseId,
  subjectCode,
  chapterId,
  chapterName,
  watermark,
}: LessonPlayerProps) {
  const { language } = usePreferences()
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
  const videoKey = lesson.content_id || lesson.live_class?.id || lesson.id

  useEffect(() => {
    const video = videoRef.current
    if (!video || !videoUrl) return
    setError('')
    setLevels([])
    setSelectedLevel(-1)
    lastSavedSecondRef.current = -1

    const restoreProgress = async () => {
      const saved = await db.videoPlaybackProgress.get(videoKey)
      if (
        saved &&
        saved.lastPositionMs > 0 &&
        (!saved.totalDurationMs || saved.lastPositionMs < saved.totalDurationMs - 5000)
      ) {
        video.currentTime = saved.lastPositionMs / 1000
      }
    }
    const onLoadedMetadata = () => {
      setDuration(video.duration || 0)
      void restoreProgress()
    }
    video.addEventListener('loadedmetadata', onLoadedMetadata)

    if (videoUrl.includes('.m3u8') && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true })
      hlsRef.current = hls
      hls.loadSource(videoUrl)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setLevels(hls.levels.map((level, index) => ({ index, height: level.height })))
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad()
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError()
        else {
          setError(
            tr(
              language,
              'The video could not be loaded. Please try again.',
              'ভিডিও লোড করা যায়নি। আবার চেষ্টা করুন।',
            ),
          )
        }
      })
    } else {
      video.src = videoUrl
    }

    return () => {
      video.removeEventListener('loadedmetadata', onLoadedMetadata)
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
  }, [language, videoKey, videoUrl])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  // Android LessonDetailPlayerScreen LaunchedEffect(lesson.id)
  useEffect(() => { if (lesson?.id) recordLessonActivity() }, [lesson?.id])

  const saveProgress = async (completed = false) => {
    const video = videoRef.current
    if (!video) return
    const totalDurationMs = Math.round((video.duration || duration || 0) * 1000)
    const lastPositionMs = Math.round(video.currentTime * 1000)
    await db.videoPlaybackProgress.put({
      videoKey,
      lessonId: lesson.id,
      title: lesson.title || 'MaxBird Lesson',
      subjectName: lesson.subject_name ?? lesson.live_class?.subject_name ?? null,
      courseId: programId,
      phaseId: phaseId ?? lesson.phase_id ?? null,
      subjectCode: subjectCode ?? lesson.subject_id ?? lesson.live_class?.subject_id ?? null,
      chapterId: chapterId ?? lesson.chapter_id ?? lesson.live_class?.chapter_id ?? null,
      chapterName: chapterName ?? lesson.chapter_name ?? lesson.live_class?.chapter_name ?? null,
      lessonJson: JSON.stringify(lesson),
      lastPositionMs,
      totalDurationMs,
      percentage:
        totalDurationMs > 0
          ? Math.min(100, Math.round((lastPositionMs / totalDurationMs) * 100))
          : 0,
      isCompleted: completed,
      lastWatchedTimestamp: Date.now(),
    })
  }

  const togglePlay = async () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) await video.play()
    else video.pause()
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
  const teacherName =
    teacher?.name || [teacher?.first_name, teacher?.last_name].filter(Boolean).join(' ')
  const teacherAvatar = teacher?.marketing_avatar || teacher?.avatar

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
        {videoUrl ? (
          <video
            className="aspect-video w-full bg-black"
            controls={false}
            onEnded={() => {
              setPlaying(false)
              void saveProgress(true)
            }}
            onPause={() => {
              setPlaying(false)
              void saveProgress(false)
            }}
            onPlay={() => setPlaying(true)}
            onTimeUpdate={(event) => {
              const video = event.currentTarget
              setCurrentTime(video.currentTime)
              const second = Math.floor(video.currentTime)
              if (second !== lastSavedSecondRef.current && second % 5 === 0) {
                lastSavedSecondRef.current = second
                void saveProgress(false)
              }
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

        {watermark && (
          <div className="pointer-events-none absolute right-4 top-4 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80 backdrop-blur">
            {watermark}
          </div>
        )}

        {videoUrl && (
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-4 pt-12 text-white transition sm:opacity-0 sm:group-hover:opacity-100">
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
                {formatTime(currentTime)} / {formatTime(duration)}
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
              {levels.length > 1 && (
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
                    Auto
                  </option>
                  {levels.map((level) => (
                    <option className="text-slate-950" key={level.index} value={level.index}>
                      {level.height ? `${level.height}p` : `Quality ${level.index + 1}`}
                    </option>
                  ))}
                </select>
              )}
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
          {lesson.subject_name || lesson.live_class?.subject_name || ''}
          {lesson.chapter_name ? ` • ${lesson.chapter_name}` : ''}
        </p>
        <h3 className="font-display mt-2 text-2xl font-extrabold leading-snug">
          {lesson.title || tr(language, 'Lesson', 'লেসন')}
        </h3>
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
              {teacher?.university_degree && (
                <p className="muted text-sm">{teacher.university_degree}</p>
              )}
            </div>
          </div>
        )}
      </div>

      {(slideUrl || attachments.length > 0) && (
        <div className="surface rounded-[2rem] p-6 shadow-sm">
          <h4 className="font-display text-xl font-extrabold">
            {tr(language, 'Lecture slides and attachments', 'লেকচার স্লাইড ও অ্যাটাচমেন্ট')}
          </h4>
          <div className="mt-4 space-y-3">
            {attachments.map((attachment, index) => {
              const url = attachmentUrl(attachment)
              if (!url) return null
              return (
                <a
                  className="flex items-center gap-3 rounded-2xl bg-sky-500/10 p-4 font-bold transition hover:bg-sky-500/15"
                  href={url}
                  key={`${url}-${index}`}
                  rel="noreferrer"
                  target="_blank"
                >
                  <FileText className="shrink-0 text-[#0284C7]" />
                  <span className="min-w-0 flex-1 truncate">
                    {attachment.title ||
                      attachment.name ||
                      tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)')}
                  </span>
                </a>
              )
            })}
            {slideUrl && !attachments.some((item) => attachmentUrl(item) === slideUrl) && (
              <a
                className="flex items-center gap-3 rounded-2xl bg-sky-500/10 p-4 font-bold transition hover:bg-sky-500/15"
                href={slideUrl}
                rel="noreferrer"
                target="_blank"
              >
                <FileText className="shrink-0 text-[#0284C7]" />
                {tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)')}
              </a>
            )}
          </div>
        </div>
      )}

      {topicVideos.length > 0 && (
        <div>
          <h4 className="font-display mb-4 text-xl font-extrabold">
            {tr(language, 'Animated topic lessons', 'অ্যানিমেটেড টপিক লেসন')}
          </h4>
          <div className="grid gap-4 sm:grid-cols-2">
            {topicVideos.map((topic) => {
              const video = topic.videos?.data?.find((item) => item.playback_url)
              return (
                <article
                  className="surface overflow-hidden rounded-[1.5rem] shadow-sm"
                  key={topic.id}
                >
                  {video?.video_thumbnail_url && (
                    <img
                      alt=""
                      className="h-40 w-full object-cover"
                      src={video.video_thumbnail_url}
                    />
                  )}
                  <div className="p-4">
                    <h5 className="font-extrabold">{topic.name}</h5>
                    {topic.description && (
                      <p className="muted mt-1 text-sm">{topic.description}</p>
                    )}
                    {video?.playback_url && (
                      <a
                        className="mt-3 inline-flex items-center gap-2 font-extrabold text-[#0284C7]"
                        href={video.playback_url}
                        rel="noreferrer"
                        target="_blank"
                      >
                        <Play size={17} />
                        {tr(language, 'Watch animated lesson', 'অ্যানিমেটেড লেসন দেখুন')}
                      </a>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
