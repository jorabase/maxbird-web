import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import Hls from 'hls.js'
import { CheckCircle2, PlayCircle, SkipBack, SkipForward, Sparkles } from 'lucide-react'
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
  const [speed, setSpeed] = useState(1)
  const videoRef = useRef<HTMLVideoElement>(null)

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
      return topics.filter(topicHasValidVideo)
    },
  })
  const [watchedUrls, setWatchedUrls] = useState<Set<string>>(() =>
    getWatchedAnimatedUrls(),
  )

  const topics = topicsQuery.data ?? []
  const selectedVideo = selected ? firstVideo(selected) : undefined
  // Android AnimatedLessonPlayerScreen LaunchedEffect(activeVideoUrl)
  useEffect(() => {
    if (selectedVideo?.playback_url) {
      recordAnimatedVideoWatched(selectedVideo.playback_url)
      setWatchedUrls(getWatchedAnimatedUrls())
      void queryClient.invalidateQueries({ queryKey: ['gamification-stats'] })
    }
  }, [queryClient, selectedVideo?.playback_url])
  const watchedCount = topics.filter((topic) => {
    const url = firstVideo(topic)?.playback_url
    return url ? watchedUrls.has(url) : false
  }).length
  const selectedIndex = selected
    ? topics.findIndex((topic) => topic === selected || topic.id === selected.id)
    : -1
  const prevTopic = selectedIndex > 0 ? topics[selectedIndex - 1] : null
  const nextTopic =
    selectedIndex >= 0 && selectedIndex < topics.length - 1
      ? topics[selectedIndex + 1]
      : null

  // HLS playback + resume (duration > 10s, saved > 3s and
  // < duration - 5s) + 1s periodic save (pos > 2s, < duration - 4s).
  // Android key: generateVideoKey(null, activeVideoUrl, activeTitle)
  // => content_<activeVideoUrl> (positional-arg quirk preserved).
  useEffect(() => {
    const video = videoRef.current
    const url = selectedVideo?.playback_url
    if (!video || !url) return
    setCountdown(-1)
    let hls: Hls | null = null
    const cleanPath = url.split('?')[0].toLowerCase()
    const progressive = ['.mp4', '.webm', '.mkv', '.mov'].some((ext) =>
      cleanPath.endsWith(ext),
    )
    const isHls =
      !progressive &&
      (cleanPath.endsWith('.m3u8') || url.toLowerCase().includes('.m3u8'))
    if (isHls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true })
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
      }
    }
    video.addEventListener('loadedmetadata', onMetadata)
    void video.play().catch(() => undefined)
    const timer = window.setInterval(() => {
      const positionMs = Math.round(video.currentTime * 1000)
      const durationMs = Math.round((video.duration || 0) * 1000)
      if (positionMs > 2000 && durationMs > 0 && positionMs < durationMs - 4000) {
        void db.videoPlaybackProgress.put({
          videoKey: `content_${url.trim()}`,
          lessonId: selected?.id ?? null,
          title: selected?.name ?? tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন'),
          subjectName: subjectTitle,
          courseId: null,
          phaseId: null,
          subjectCode,
          chapterId,
          chapterName,
          lessonJson: null,
          lastPositionMs: positionMs,
          totalDurationMs: durationMs,
          percentage: Math.min(100, (positionMs / durationMs) * 100),
          isCompleted: false,
          lastWatchedTimestamp: Date.now(),
        })
      }
    }, 1000)
    return () => {
      window.clearInterval(timer)
      video.removeEventListener('loadedmetadata', onMetadata)
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVideo?.playback_url])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  // 5-second auto-play countdown to next playlist entry.
  useEffect(() => {
    if (countdown < 0) return
    if (countdown === 0) {
      if (autoPlay && nextTopic) setSelected(nextTopic)
      setCountdown(-1)
      return
    }
    const timer = window.setTimeout(() => setCountdown(countdown - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [autoPlay, countdown, nextTopic])

  return (
    <section className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h4 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
            <Sparkles className="text-[#8B5CF6]" />
            {tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসন')}
          </h4>
          <p className="muted mt-1">{[subjectTitle, chapterName].filter(Boolean).join(' • ')}</p>
        </div>
        {topics.length > 0 && (
          <span className="rounded-full bg-purple-500/10 px-4 py-2 text-sm font-extrabold text-purple-700 dark:text-purple-300">
            {toLocalizedDigits(watchedCount, language)}/
            {toLocalizedDigits(topics.length, language)}{' '}
            {tr(language, 'done', 'সম্পন্ন')} •{' '}
            {toLocalizedDigits(topics.length, language)}{' '}
            {tr(language, 'videos', 'ভিডিও')}
          </span>
        )}
      </div>

      {topicsQuery.isLoading ? (
        <p className="muted mt-8 text-center font-bold">
          {tr(language, 'Loading animated lessons…', 'অ্যানিমেটেড লেসন লোড হচ্ছে…')}
        </p>
      ) : topicsQuery.isError ? (
        <p className="mt-8 text-center font-bold text-rose-500">
          {topicsQuery.error instanceof Error
            ? topicsQuery.error.message
            : tr(language, 'Failed to load animated lessons', 'অ্যানিমেটেড লেসন লোড করা যায়নি')}
        </p>
      ) : topics.length === 0 ? (
        <div className="mt-8 text-center">
          <PlayCircle className="mx-auto text-[#8B5CF6]" size={38} />
          <p className="mt-3 font-bold">
            {tr(
              language,
              'No animated lessons found in this chapter',
              'এই অধ্যায়ে কোনো অ্যানিমেটেড লেসন পাওয়া যায়নি',
            )}
          </p>
        </div>
      ) : (
        <>
          {selected && selectedVideo?.playback_url && (
            <div className="relative mt-6 overflow-hidden rounded-[1.75rem] bg-black shadow-xl">
              <video
                className="aspect-video w-full"
                controls
                onEnded={() => {
                  if (selectedVideo.playback_url) {
                    recordAnimatedVideoWatched(selectedVideo.playback_url)
                    setWatchedUrls(getWatchedAnimatedUrls())
                  }
                  if (autoPlay && nextTopic) setCountdown(5)
                }}
                playsInline
                ref={videoRef}
              />
              {watermark && (
                <span className="pointer-events-none absolute bottom-14 right-4 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80">
                  {watermark}
                </span>
              )}
              <div className="bg-slate-950 p-5 text-white">
                <h5 className="font-display text-xl font-extrabold">
                  {selected.name ?? tr(language, 'Animated lesson', 'অ্যানিমেটেড লেসন')}
                </h5>
                {selected.description && <p className="mt-1 text-white/70">{selected.description}</p>}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <button
                    className="ghost-btn inline-flex items-center gap-1 !px-3 !py-1.5 text-sm disabled:opacity-40"
                    disabled={!prevTopic}
                    onClick={() => prevTopic && setSelected(prevTopic)}
                    type="button"
                  >
                    <SkipBack size={15} /> {tr(language, 'Previous', 'আগেরটি')}
                  </button>
                  <button
                    className="ghost-btn inline-flex items-center gap-1 !px-3 !py-1.5 text-sm disabled:opacity-40"
                    disabled={!nextTopic}
                    onClick={() => nextTopic && setSelected(nextTopic)}
                    type="button"
                  >
                    {tr(language, 'Next', 'পরেরটি')} <SkipForward size={15} />
                  </button>
                  <button
                    className="ghost-btn !px-3 !py-1.5 text-sm"
                    onClick={() => {
                      setAutoPlay(!autoPlay)
                      if (autoPlay) setCountdown(-1)
                    }}
                    type="button"
                  >
                    {autoPlay
                      ? tr(language, 'Auto-play On', 'অটো-প্লে অন')
                      : tr(language, 'Auto-play Off', 'অটো-প্লে অফ')}
                  </button>
                  <select
                    aria-label={tr(language, 'Playback speed', 'প্লেব্যাক স্পিড')}
                    className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-bold text-white"
                    onChange={(event) => setSpeed(Number(event.target.value))}
                    value={speed}
                  >
                    {[0.5, 0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5].map(
                      (value) => (
                        <option className="text-slate-950" key={value} value={value}>
                          {toLocalizedDigits(value, language)}×
                        </option>
                      ),
                    )}
                  </select>
                  {countdown > 0 && autoPlay && nextTopic && (
                    <span className="text-sm font-bold text-emerald-300">
                      {tr(
                        language,
                        `Next in ${countdown}s`,
                        `${toLocalizedDigits(countdown, language)} সেকেন্ডে পরেরটি`,
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {topics.map((topic, index) => {
              const video = firstVideo(topic)
              const watched = video?.playback_url
                ? watchedUrls.has(video.playback_url)
                : false
              return (
                <article
                  className={`surface-2 overflow-hidden rounded-[1.5rem] transition hover:-translate-y-1 hover:shadow-xl ${
                    selected?.id === topic.id ? 'ring-2 ring-[#8B5CF6]' : ''
                  }`}
                  key={topic.id ?? `${topic.name}-${index}`}
                >
                  <button className="block w-full text-left" onClick={() => setSelected(topic)} type="button">
                    {video?.video_thumbnail_url?.[0] ? (
                      <img alt="" className="aspect-video w-full object-cover" src={video.video_thumbnail_url[0]} />
                    ) : (
                      <span className="grid aspect-video w-full place-items-center bg-gradient-to-br from-[#8B5CF6] to-[#0284C7] text-white">
                        <PlayCircle size={48} />
                      </span>
                    )}
                    <span className="block p-5">
                      <span className="flex items-start justify-between gap-3">
                        <span className="font-extrabold leading-snug">
                          {toLocalizedDigits(topic.no ?? index + 1, language)}.{' '}
                          {topic.name ??
                            tr(
                              language,
                              `Video ${index + 1}`,
                              `ভিডিও ${toLocalizedDigits(index + 1, language)}`,
                            )}
                        </span>
                        {watched && <CheckCircle2 className="shrink-0 text-emerald-500" />}
                      </span>
                      {topic.description && (
                        <span className="muted mt-2 line-clamp-2 block text-sm">{topic.description}</span>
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
