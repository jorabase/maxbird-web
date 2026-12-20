import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Hls from 'hls.js'
import {
  CheckCircle2,
  Clapperboard,
  Maximize,
  Play,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  SkipBack,
  SkipForward,
  TvMinimalPlay,
} from 'lucide-react'
import { db } from '../lib/db'
import { toLocalizedDigits } from '../lib/courses'
import {
  fetchTopicsWithMasterRetry,
  topicHasValidVideo,
  type TopicFullItem,
} from '../lib/lessons'
import { tr, usePreferences } from '../lib/preferences'
import { getWatchedAnimatedUrls, recordAnimatedVideoWatched } from '../lib/gamification'

interface AnimatedLessonsPanelProps {
  chapterId: string
  altChapterId?: string | null
  chapterName: string
  subjectTitle: string
  subjectCode: string
  programId: string
  watermark: string
}

function firstVideo(topic: TopicFullItem) {
  return topic.videos?.data?.find((video) => video.playback_url?.trim())
}

// Android AnimatedLessonPlayerScreen.formatTime: mm:ss, always Bengali digits.
function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSec / 60)
  const seconds = totalSec % 60
  const pad = (value: number) => (value < 10 ? `0${value}` : `${value}`)
  return toLocalizedDigits(`${pad(minutes)}:${pad(seconds)}`, 'bn')
}

// PlaybackSpeedDialog presets (exact).
const SPEED_PRESETS = [0.5, 0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5]

export default function AnimatedLessonsPanel({
  chapterId,
  altChapterId,
  chapterName,
  subjectTitle,
  subjectCode,
  watermark,
}: AnimatedLessonsPanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<TopicFullItem | null>(null)
  const [autoPlay, setAutoPlay] = useState(true)
  const [countdown, setCountdown] = useState(-1)
  const [isEnded, setIsEnded] = useState(false)
  const [playbackError, setPlaybackError] = useState<string | null>(null)
  const [resumeText, setResumeText] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [speed, setSpeed] = useState(1)
  const videoRef = useRef<HTMLVideoElement>(null)
  const playerBoxRef = useRef<HTMLDivElement>(null)

  const topicsQuery = useQuery({
    queryKey: ['animated-lessons', chapterId, altChapterId, chapterName, subjectCode, language],
    queryFn: async () => {
      // CourseViewModel.getTopics master-chapter retry when no valid
      // video topics; alt ID is only a web caller fallback afterwards.
      let topics = await fetchTopicsWithMasterRetry({
        chapterId,
        chapterName,
        subjectCode,
        language,
      })
      if (
        !topics.some(topicHasValidVideo) &&
        altChapterId &&
        altChapterId !== chapterId
      ) {
        const alt = await fetchTopicsWithMasterRetry({
          chapterId: altChapterId,
          chapterName,
          subjectCode,
          language,
        })
        if (alt.some(topicHasValidVideo)) topics = alt
      }
      // AnimatedLessonListScreen: filter out items without valid playback URL.
      return topics.filter(topicHasValidVideo)
    },
  })
  const [watchedUrls, setWatchedUrls] = useState<Set<string>>(() =>
    getWatchedAnimatedUrls(),
  )

  const topics = topicsQuery.data ?? []

  // Android: watchedUrls = remember(topicsList) { getWatchedAnimatedUrls() }
  useEffect(() => {
    if (topicsQuery.data) setWatchedUrls(getWatchedAnimatedUrls())
  }, [topicsQuery.data])

  const selectedVideo = selected ? firstVideo(selected) : undefined
  const selectedUrl = selectedVideo?.playback_url
  // Player entry title fallback differs from list card fallback ("Video N").
  const selectedTitle = selected
    ? (selected.name ??
      tr(
        language,
        `Animated Lesson ${topics.indexOf(selected) + 1}`,
        `অ্যানিমেটেড লেসন ${toLocalizedDigits(topics.indexOf(selected) + 1, 'bn')}`,
      ))
    : ''

  // Android LaunchedEffect(activeVideoUrl): record watched when video starts.
  useEffect(() => {
    if (selectedUrl?.trim()) {
      recordAnimatedVideoWatched(selectedUrl)
      setWatchedUrls(getWatchedAnimatedUrls())
      void queryClient.invalidateQueries({ queryKey: ['gamification-stats'] })
    }
  }, [queryClient, selectedUrl])

  const watchedCount = topics.filter((topic) => {
    const url = firstVideo(topic)?.playback_url
    return url ? watchedUrls.has(url) : false
  }).length
  // Android currentPlaylistIndex: by URL first, then title, coerced >= 0.
  const selectedIndex = selected
    ? (() => {
        const byUrl = topics.findIndex(
          (topic) => firstVideo(topic)?.playback_url === selectedUrl,
        )
        if (byUrl >= 0) return byUrl
        return Math.max(
          0,
          topics.findIndex((topic) => topic.name === selected.name),
        )
      })()
    : -1
  const prevTopic = selectedIndex > 0 ? topics[selectedIndex - 1] : null
  const nextTopic =
    selectedIndex >= 0 && selectedIndex < topics.length - 1
      ? topics[selectedIndex + 1]
      : null

  // Android switchToVideo: same URL while not ended is a no-op; otherwise
  // reset position/ended/countdown/resume before switching in place.
  const switchToVideo = useCallback(
    (topic: TopicFullItem) => {
      const url = firstVideo(topic)?.playback_url
      if (!url?.trim()) return
      if (url === selectedUrl && !isEnded) return
      setIsEnded(false)
      setCountdown(-1)
      setResumeText(null)
      setPlaybackError(null)
      setSelected(topic)
      if (url === selectedUrl) setReloadKey((key) => key + 1)
    },
    [isEnded, selectedUrl],
  )

  // HLS playback + resume (duration > 10s, saved > 3s and
  // < duration - 5s) + 1s periodic save (pos > 2s, < duration - 4s).
  // Android key: generateVideoKey(null, activeVideoUrl, activeTitle)
  // => content_<activeVideoUrl> (positional-arg quirk preserved).
  useEffect(() => {
    const video = videoRef.current
    const url = selectedUrl
    if (!video || !url) return
    setCountdown(-1)
    setIsEnded(false)
    setPlaybackError(null)
    let hls: Hls | null = null
    const cleanPath = url.split('?')[0].toLowerCase()
    const progressive = ['.mp4', '.webm', '.mkv', '.mov'].some((ext) =>
      cleanPath.endsWith(ext),
    )
    const isHls =
      !progressive &&
      (cleanPath.endsWith('.m3u8') || url.toLowerCase().includes('.m3u8'))
    const fail = (detail?: string) =>
      setPlaybackError(
        tr(
          language,
          `Failed to load video: ${detail || 'Check your internet connection'}`,
          `ভিডিও লোড হতে সমস্যা হয়েছে: ${detail || 'নেটওয়ার্ক কানেকশন পরীক্ষা করুন'}`,
        ),
      )
    if (isHls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) fail(data.details)
      })
      hls.loadSource(url)
      hls.attachMedia(video)
    } else {
      video.src = url
    }
    video.playbackRate = speed
    let resumed = false
    const onMetadata = async () => {
      if (resumed) return
      resumed = true
      const durationMs = Math.round((video.duration || 0) * 1000)
      if (durationMs <= 10000) return
      const saved = await db.videoPlaybackProgress.get(`content_${url.trim()}`)
      if (
        saved &&
        saved.lastPositionMs > 3000 &&
        saved.lastPositionMs < durationMs - 5000
      ) {
        video.currentTime = saved.lastPositionMs / 1000
        setResumeText(
          tr(
            language,
            `Resumed from ${formatTime(saved.lastPositionMs)}`,
            `পূর্বের অবস্থান (${formatTime(saved.lastPositionMs)}) থেকে শুরু হয়েছে`,
          ),
        )
      }
    }
    const onError = () => fail(video.error?.message || undefined)
    video.addEventListener('loadedmetadata', onMetadata)
    video.addEventListener('error', onError)
    void video.play().catch(() => undefined)
    const timer = window.setInterval(() => {
      const positionMs = Math.round(video.currentTime * 1000)
      const durationMs = Math.round((video.duration || 0) * 1000)
      if (positionMs > 2000 && durationMs > 0 && positionMs < durationMs - 4000) {
        void db.videoPlaybackProgress.put({
          videoKey: `content_${url.trim()}`,
          lessonId: selected?.id ?? null,
          title: selectedTitle || tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন'),
          subjectName: subjectTitle,
          courseId: null,
          phaseId: null,
          subjectCode,
          chapterId,
          chapterName,
          lessonJson: null,
          lastPositionMs: positionMs,
          totalDurationMs: durationMs,
          percentage: Math.min(1, Math.max(0, positionMs / durationMs)), // entity: 0..1 fraction
          // VideoProgressManager.saveProgress completion rule.
          isCompleted:
            positionMs >= durationMs * 0.8 || durationMs - positionMs < 15000,
          lastWatchedTimestamp: Date.now(),
        })
      }
    }, 1000)
    return () => {
      window.clearInterval(timer)
      video.removeEventListener('loadedmetadata', onMetadata)
      video.removeEventListener('error', onError)
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUrl, reloadKey])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  // Resume banner auto-dismisses after 4s (Android).
  useEffect(() => {
    if (!resumeText) return
    const timer = window.setTimeout(() => setResumeText(null), 4000)
    return () => window.clearTimeout(timer)
  }, [resumeText])

  // Android LaunchedEffect(isVideoEnded, isAutoPlayEnabled, nextEntry):
  // 5-second countdown, then switch; cancelling disables auto-play.
  useEffect(() => {
    if (!isEnded || !autoPlay || !nextTopic) {
      setCountdown(-1)
      return
    }
    setCountdown(5)
    let remaining = 5
    const timer = window.setInterval(() => {
      remaining -= 1
      setCountdown(remaining)
      if (remaining <= 0) {
        window.clearInterval(timer)
        switchToVideo(nextTopic)
      }
    }, 1000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEnded, autoPlay, nextTopic])

  const handleEnded = () => {
    // Android STATE_ENDED records watched again; its saveProgress(0) is a
    // no-op (positionMs < 2000 early return), so progress is NOT reset.
    if (selectedUrl) {
      recordAnimatedVideoWatched(selectedUrl)
      setWatchedUrls(getWatchedAnimatedUrls())
      void queryClient.invalidateQueries({ queryKey: ['gamification-stats'] })
    }
    setIsEnded(true)
  }

  const replay = () => {
    const video = videoRef.current
    setIsEnded(false)
    setCountdown(-1)
    if (video) {
      video.currentTime = 0
      void video.play().catch(() => undefined)
    }
  }

  const adjustSpeed = (delta: number) =>
    setSpeed((current) =>
      Math.round(Math.min(3, Math.max(0.25, current + delta)) * 100) / 100,
    )

  return (
    <section className="mb3-panel surface rounded-[2rem] p-5 shadow-sm sm:p-8">
      {/* AnimatedLessonListScreen top bar */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="font-display truncate text-xl font-extrabold sm:text-2xl">
            {chapterName.trim()
              ? chapterName
              : tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসন')}
          </h4>
          <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-[#8B5CF6]">
            <TvMinimalPlay size={15} />
            {tr(language, 'Animated Playlist', 'অ্যানিমেটেড প্লেলিস্ট')}
          </p>
        </div>
        {topics.length > 0 && (
          <span className="mb3-chip inline-flex items-center gap-1.5 rounded-xl border border-purple-500/35 bg-purple-500/10 px-3 py-1.5 text-xs font-extrabold text-purple-700 dark:text-purple-300">
            <TvMinimalPlay size={14} />
            {tr(
              language,
              `${topics.length} Videos`,
              `${toLocalizedDigits(topics.length, language)}টি ভিডিও`,
            )}
          </span>
        )}
      </div>

      {topicsQuery.isLoading ? (
        <div className="flex flex-col items-center px-6 py-14 text-center">
          <span className="h-11 w-11 animate-spin rounded-full border-[3.5px] border-[#8B5CF6]/25 border-t-[#8B5CF6]" />
          <p className="muted mt-4 text-sm font-medium">
            {tr(language, 'Loading animated lessons...', 'অ্যানিমেটেড লেসন লোড হচ্ছে...')}
          </p>
        </div>
      ) : topicsQuery.isError || topics.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-12 text-center">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-[#8B5CF6]/10 text-[#8B5CF6]">
            <TvMinimalPlay size={32} />
          </span>
          <p className="mt-4 max-w-md font-semibold">
            {topicsQuery.isError
              ? tr(
                  language,
                  `Failed to load lessons: ${
                    topicsQuery.error instanceof Error
                      ? topicsQuery.error.message
                      : 'Network error'
                  }`,
                  `লেসন লোড করতে সমস্যা হয়েছে: ${
                    topicsQuery.error instanceof Error
                      ? topicsQuery.error.message
                      : 'নেটওয়ার্ক এরর'
                  }`,
                )
              : tr(
                  language,
                  'No animated lessons found in this chapter',
                  'এই অধ্যায়ে কোনো অ্যানিমেটেড লেসন পাওয়া যায়নি',
                )}
          </p>
          <button
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 py-2 font-bold text-white transition hover:brightness-110 active:scale-[0.98]"
            onClick={() => void topicsQuery.refetch()}
            type="button"
          >
            <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
          </button>
        </div>
      ) : (
        <>
          {/* Gamified Chapter Quest Summary Banner */}
          <div className="mb3-card mb3-hero-card mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[1.25rem] border border-[#8B5CF6]/35 bg-gradient-to-br from-[#0F172A] to-[#1E1B4B] p-4 text-white">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[0.875rem] border border-[#8B5CF6]/60 bg-[#8B5CF6]/25">
                <Clapperboard size={22} />
              </span>
              <span className="min-w-0">
                <span className="block font-extrabold">
                  {tr(
                    language,
                    `Playlist: ${topics.length} Videos`,
                    `ভিডিও প্লেলিস্ট: ${toLocalizedDigits(topics.length, language)}টি`,
                  )}
                </span>
                <span className="block text-xs text-slate-300">
                  {tr(
                    language,
                    'Play any video to watch them back-to-back',
                    'একটি প্লে করলে সব ভিডিও পরপর দেখতে পারবেন',
                  )}
                </span>
              </span>
            </div>
            {watchedCount > 0 && (
              <span className="rounded-[0.625rem] border border-emerald-400/50 bg-emerald-500/20 px-2 py-1 text-xs font-bold text-emerald-300">
                {tr(
                  language,
                  `${watchedCount}/${topics.length} Done`,
                  `${toLocalizedDigits(watchedCount, language)}/${toLocalizedDigits(topics.length, language)} সম্পন্ন`,
                )}
              </span>
            )}
          </div>

          {selected && selectedUrl && (
            <div
              className="mb3-player-frame relative mt-6 overflow-hidden rounded-[1.75rem] bg-black shadow-xl"
              ref={playerBoxRef}
            >
              <div className="relative">
                <video
                  className="aspect-video w-full"
                  controls
                  onEnded={handleEnded}
                  onPlay={() => {
                    setIsEnded(false)
                    setCountdown(-1)
                  }}
                  playsInline
                  ref={videoRef}
                />
                {watermark && !isEnded && (
                  <span className="pointer-events-none absolute bottom-14 right-4 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80">
                    {watermark}
                  </span>
                )}
                {resumeText && !isEnded && (
                  <div className="absolute left-1/2 top-3 flex max-w-[94%] -translate-x-1/2 items-center gap-3 rounded-full bg-black/70 px-4 py-1.5 text-xs font-semibold text-white">
                    <span className="min-w-0 truncate">{resumeText}</span>
                    <button
                      className="font-bold text-violet-300"
                      onClick={() => {
                        if (videoRef.current) videoRef.current.currentTime = 0
                        setResumeText(null)
                      }}
                      type="button"
                    >
                      {tr(language, 'From start', 'শুরু থেকে')}
                    </button>
                  </div>
                )}
                {playbackError && (
                  <div className="absolute inset-0 grid place-items-center bg-black/80 p-6 text-center text-white">
                    <div>
                      <p className="font-bold">{playbackError}</p>
                      <button
                        className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 py-2 text-sm font-bold transition hover:brightness-110"
                        onClick={() => setReloadKey((key) => key + 1)}
                        type="button"
                      >
                        <RefreshCw size={15} />{' '}
                        {tr(language, 'Try Again', 'পুনরায় চেষ্টা করুন')}
                      </button>
                    </div>
                  </div>
                )}
                {isEnded && (
                  <div className="absolute inset-0 grid place-items-center bg-[#070D19]/95 p-4 text-center text-white">
                    <div className="max-w-full">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/70 bg-emerald-500/20 px-3 py-1 text-xs font-extrabold text-emerald-100">
                        <CheckCircle2 className="text-emerald-300" size={16} />
                        {tr(language, 'Lesson Completed! 🎉', 'লেসন সম্পন্ন হয়েছে! 🎉')}
                      </span>
                      {nextTopic ? (
                        <>
                          <p className="mt-3 text-sm font-semibold text-white/85">
                            {countdown > 0 && autoPlay
                              ? tr(
                                  language,
                                  `Next lesson in ${toLocalizedDigits(countdown, 'bn')}s...`,
                                  `পরবর্তী লেসন শুরু হচ্ছে ${toLocalizedDigits(countdown, 'bn')} সেকেন্ডে...`,
                                )
                              : tr(language, 'Up Next:', 'পরবর্তী লেসন:')}
                          </p>
                          <p className="mt-1 truncate font-extrabold">
                            {nextTopic.name ??
                              tr(
                                language,
                                `Animated Lesson ${selectedIndex + 2}`,
                                `অ্যানিমেটেড লেসন ${toLocalizedDigits(selectedIndex + 2, 'bn')}`,
                              )}
                          </p>
                          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                            <button
                              className="inline-flex items-center gap-1.5 rounded-xl border border-white/40 px-3 py-2 text-xs font-bold"
                              onClick={replay}
                              type="button"
                            >
                              <RotateCcw size={16} />{' '}
                              {tr(language, 'Replay', 'পুনরায় দেখুন')}
                            </button>
                            <button
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-3.5 py-2 text-xs font-bold"
                              onClick={() => switchToVideo(nextTopic)}
                              type="button"
                            >
                              <Play size={18} />{' '}
                              {tr(language, 'Play Next', 'পরবর্তী ভিডিও')}
                            </button>
                            {countdown > 0 && autoPlay ? (
                              <button
                                className="px-2 py-2 text-xs font-bold text-red-400"
                                onClick={() => {
                                  setCountdown(-1)
                                  setAutoPlay(false)
                                }}
                                type="button"
                              >
                                {tr(language, 'Cancel', 'থামান')}
                              </button>
                            ) : (
                              topics.length > 1 && (
                                <a
                                  className="inline-flex items-center gap-1 rounded-xl border border-violet-400 px-3 py-2 text-xs font-bold text-violet-300"
                                  href="#animated-playlist"
                                >
                                  {tr(language, 'All Videos', 'সব ভিডিও')}
                                </a>
                              )
                            )}
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="mt-3 truncate font-bold">{selectedTitle}</p>
                          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                            <button
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 py-2 text-sm font-bold"
                              onClick={replay}
                              type="button"
                            >
                              <RotateCcw size={18} />{' '}
                              {tr(language, 'Replay', 'পুনরায় দেখুন')}
                            </button>
                            {topics.length > 1 && (
                              <a
                                className="inline-flex items-center gap-1.5 rounded-xl border border-violet-400 px-4 py-2 text-sm font-bold text-violet-300"
                                href="#animated-playlist"
                              >
                                {tr(language, 'Pick Video', 'অন্য ভিডিও')}
                              </a>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div className="bg-slate-950 p-5 text-white">
                <p className="text-xs font-semibold text-violet-300">
                  {topics.length > 1
                    ? tr(
                        language,
                        `Lesson ${toLocalizedDigits(selectedIndex + 1, 'bn')}/${toLocalizedDigits(topics.length, 'bn')}`,
                        `লেসন ${toLocalizedDigits(selectedIndex + 1, 'bn')}/${toLocalizedDigits(topics.length, 'bn')}`,
                      )
                    : tr(language, 'Animated Class', 'অ্যানিমেটেড ক্লাস')}
                </p>
                <h5 className="font-display mt-1 text-xl font-extrabold">
                  {selectedTitle}
                </h5>
                {selected.description && (
                  <p className="mt-1 text-white/70">{selected.description}</p>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    className="mb3-btn ghost-btn inline-flex items-center gap-1 !px-3 !py-1.5 text-sm disabled:opacity-40"
                    disabled={!prevTopic}
                    onClick={() => prevTopic && switchToVideo(prevTopic)}
                    type="button"
                  >
                    <SkipBack size={15} /> {tr(language, 'Previous', 'পূর্ববর্তী')}
                  </button>
                  <button
                    className="mb3-btn ghost-btn inline-flex items-center gap-1 !px-3 !py-1.5 text-sm disabled:opacity-40"
                    disabled={!nextTopic}
                    onClick={() => nextTopic && switchToVideo(nextTopic)}
                    type="button"
                  >
                    {tr(language, 'Next', 'পরবর্তী')} <SkipForward size={15} />
                  </button>
                  <button
                    className={`mb3-chip mb3-chip-btn inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-bold ${
                      autoPlay
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                        : 'border-white/20 bg-white/10 text-slate-400'
                    }`}
                    onClick={() => setAutoPlay(!autoPlay)}
                    type="button"
                  >
                    {autoPlay
                      ? tr(language, 'Auto-play On', 'অটো-প্লে অন')
                      : tr(language, 'Auto-play Off', 'অটো-প্লে অফ')}
                  </button>
                  <span className="inline-flex items-center gap-1">
                    <button
                      aria-label="-0.10"
                      className="rounded-full bg-white/10 px-2 py-1.5 text-xs font-bold"
                      onClick={() => adjustSpeed(-0.1)}
                      type="button"
                    >
                      -0.10
                    </button>
                    <button
                      aria-label="-0.05"
                      className="rounded-full bg-white/10 px-2 py-1.5 text-xs font-bold"
                      onClick={() => adjustSpeed(-0.05)}
                      type="button"
                    >
                      -0.05
                    </button>
                    <select
                      aria-label={tr(language, 'Playback speed', 'প্লেব্যাক স্পিড')}
                      className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-bold text-white"
                      onChange={(event) => setSpeed(Number(event.target.value))}
                      value={SPEED_PRESETS.includes(speed) ? speed : ''}
                    >
                      {!SPEED_PRESETS.includes(speed) && (
                        <option className="text-slate-950" value="">
                          {speed.toFixed(2)}x
                        </option>
                      )}
                      {SPEED_PRESETS.map((value) => (
                        <option className="text-slate-950" key={value} value={value}>
                          {value}x
                        </option>
                      ))}
                    </select>
                    <button
                      aria-label="+0.05"
                      className="rounded-full bg-white/10 px-2 py-1.5 text-xs font-bold"
                      onClick={() => adjustSpeed(0.05)}
                      type="button"
                    >
                      +0.05
                    </button>
                    <button
                      aria-label="+0.10"
                      className="rounded-full bg-white/10 px-2 py-1.5 text-xs font-bold"
                      onClick={() => adjustSpeed(0.1)}
                      type="button"
                    >
                      +0.10
                    </button>
                  </span>
                  <button
                    className="ghost-btn inline-flex items-center gap-1 !px-3 !py-1.5 text-sm"
                    onClick={() => {
                      void playerBoxRef.current
                        ?.requestFullscreen()
                        .catch(() => undefined)
                    }}
                    type="button"
                  >
                    <Maximize size={15} /> {tr(language, 'Fullscreen', 'ফুলস্ক্রিন')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {selected && topics.length > 1 && (
            <div
              className="mt-7 flex items-center justify-between gap-3"
              id="animated-playlist"
            >
              <h5 className="font-display text-lg font-extrabold">
                {tr(language, 'Up Next Videos', 'অন্যান্য ভিডিও')}
              </h5>
              <span className="muted text-sm font-semibold">
                {tr(
                  language,
                  `${topics.length} total`,
                  `মোট ${toLocalizedDigits(topics.length, language)}টি`,
                )}
              </span>
            </div>
          )}

          <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {topics.map((topic, index) => {
              const video = firstVideo(topic)
              const watched = video?.playback_url
                ? watchedUrls.has(video.playback_url)
                : false
              const isCurrent = selected !== null && index === selectedIndex
              // Android serialNo is always Bengali digits, even in English.
              const serialNo = toLocalizedDigits(topic.no ?? index + 1, 'bn')
              const title =
                topic.name ??
                tr(
                  language,
                  `Video ${index + 1}`,
                  `ভিডিও ${toLocalizedDigits(index + 1, language)}`,
                )
              return (
                <article
                  className={`surface-2 overflow-hidden rounded-[1.125rem] border shadow-sm transition hover:-translate-y-1 hover:shadow-xl ${
                    watched
                      ? 'border-emerald-500/45'
                      : 'border-slate-500/15'
                  } ${isCurrent ? 'ring-2 ring-[#8B5CF6]' : ''}`}
                  key={`${topic.id ?? title}_${index}`}
                >
                  <button
                    className="block w-full text-left"
                    onClick={() => switchToVideo(topic)}
                    type="button"
                  >
                    <span className="relative block aspect-video w-full overflow-hidden bg-slate-800">
                      <span className="absolute inset-0 grid place-items-center bg-gradient-to-br from-[#8B5CF6] to-[#0284C7] text-white">
                        <PlayCircle size={48} />
                      </span>
                      {video?.video_thumbnail_url?.[0] && (
                        <img
                          alt={title}
                          className="absolute inset-0 h-full w-full object-cover"
                          loading="lazy"
                          onError={(event) => {
                            event.currentTarget.style.display = 'none'
                          }}
                          src={video.video_thumbnail_url[0]}
                        />
                      )}
                      <span className="absolute inset-0 bg-gradient-to-b from-transparent to-black/60" />
                      <span className="absolute left-0 top-0 rounded-br-xl rounded-tl-[1.125rem] bg-[#8B5CF6] px-3 py-1 text-xs font-extrabold text-white">
                        {tr(language, `Lesson ${serialNo}`, `লেসন ${serialNo}`)}
                      </span>
                      <span className="absolute right-2.5 top-2.5 flex gap-1.5">
                        {isCurrent && (
                          <span className="rounded-[0.625rem] bg-[#8B5CF6]/90 px-2 py-0.5 text-[11px] font-bold text-white">
                            {tr(language, 'Now Playing', 'এখন চলছে')}
                          </span>
                        )}
                        {watched && (
                          <span className="rounded-[0.625rem] bg-emerald-500/90 px-2 py-0.5 text-[11px] font-bold text-white">
                            {tr(language, 'Watched ✓', 'দেখা হয়েছে ✓')}
                          </span>
                        )}
                      </span>
                      <span className="absolute left-1/2 top-1/2 grid h-[50px] w-[50px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white/90 bg-[#8B5CF6]/85 text-white">
                        <Play size={30} />
                      </span>
                    </span>
                    <span className="block p-4">
                      <span className="line-clamp-2 font-extrabold leading-snug">
                        {title}
                      </span>
                      {topic.description?.trim() && (
                        <span className="muted mt-1 line-clamp-2 block text-sm">
                          {topic.description}
                        </span>
                      )}
                    </span>
                  </button>
                </article>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
