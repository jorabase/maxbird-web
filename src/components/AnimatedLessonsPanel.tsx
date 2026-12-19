import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bookmark, BookmarkCheck, CheckCircle2, PlayCircle, Sparkles } from 'lucide-react'
import { db } from '../lib/db'
import { fetchTopics, type TopicFullItem } from '../lib/lessons'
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
  programId,
  watermark,
}: AnimatedLessonsPanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState<TopicFullItem | null>(null)
  const [message, setMessage] = useState('')

  const topicsQuery = useQuery({
    queryKey: ['animated-lessons', chapterId, altChapterId],
    queryFn: async () => {
      let topics = await fetchTopics(chapterId).catch(() => [] as TopicFullItem[])
      if (!topics.length && altChapterId && altChapterId !== chapterId) {
        topics = await fetchTopics(altChapterId).catch(() => [] as TopicFullItem[])
      }
      return topics.filter((topic) => Boolean(firstVideo(topic)?.playback_url))
    },
  })
  const savedQuery = useQuery({
    queryKey: ['saved-items'],
    queryFn: () => db.savedItems.orderBy('timestamp').reverse().toArray(),
  })
  const completedQuery = useQuery({
    queryKey: ['animated-completed', programId, chapterId],
    queryFn: () => db.completedItems.toArray(),
  })

  const topics = topicsQuery.data ?? []
  const selectedVideo = selected ? firstVideo(selected) : undefined
  // Android AnimatedLessonPlayerScreen LaunchedEffect(activeVideoUrl)
  useEffect(() => {
    if (selectedVideo?.playback_url) {
      recordAnimatedVideoWatched(selectedVideo.playback_url)
      void queryClient.invalidateQueries({ queryKey: ['gamification-stats'] })
    }
  }, [queryClient, selectedVideo?.playback_url])
  const watchedCount = topics.filter((topic) => {
    const url = firstVideo(topic)?.playback_url
    return (completedQuery.data ?? []).some(
      (item) => item.itemId === topic.id || item.itemId === url,
    )
  }).length

  const saveTopic = async (topic: TopicFullItem) => {
    const video = firstVideo(topic)
    if (!video?.playback_url) return
    const id = `class_${topic.id || video.playback_url}`
    const existing = await db.savedItems.get(id)
    if (existing) {
      await db.savedItems.delete(id)
      setMessage(tr(language, 'Removed from saved items', 'আইটেমটি সংরক্ষণ থেকে মুছে ফেলা হয়েছে'))
    } else {
      await db.savedItems.put({
        id,
        type: 'CLASS',
        title: topic.name || tr(language, 'Animated lesson', 'অ্যানিমেটেড লেসন'),
        subtitle: [subjectTitle, chapterName].filter(Boolean).join(' • '),
        contentJson: JSON.stringify(topic),
        timestamp: Date.now(),
      })
      setMessage(tr(language, 'Item saved', 'আইটেমটি সংরক্ষিত হয়েছে'))
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
    ])
  }

  const markWatched = async (topic: TopicFullItem) => {
    const video = firstVideo(topic)
    const itemId = topic.id || video?.playback_url
    if (!itemId) return
    await db.completedItems.put({
      itemId,
      itemType: 'ANIMATED_LESSON',
      title: topic.name || tr(language, 'Animated lesson', 'অ্যানিমেটেড লেসন'),
      subjectId: subjectCode,
      programId,
      chapterId,
      completedAt: Date.now(),
    })
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['animated-completed'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
    ])
  }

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
            {watchedCount}/{topics.length} {tr(language, 'done', 'সম্পন্ন')} • {topics.length}{' '}
            {tr(language, 'videos', 'ভিডিও')}
          </span>
        )}
      </div>

      {message && (
        <p className="mt-5 rounded-2xl bg-sky-500/10 p-4 font-bold text-[#0369A1] dark:text-sky-300">
          {message}
        </p>
      )}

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
                autoPlay
                className="aspect-video w-full"
                controls
                onEnded={() => void markWatched(selected)}
                playsInline
                src={selectedVideo.playback_url}
              />
              {watermark && (
                <span className="pointer-events-none absolute bottom-14 right-4 rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/80">
                  {watermark}
                </span>
              )}
              <div className="bg-slate-950 p-5 text-white">
                <h5 className="font-display text-xl font-extrabold">
                  {selected.name || tr(language, 'Animated lesson', 'অ্যানিমেটেড লেসন')}
                </h5>
                {selected.description && <p className="mt-1 text-white/70">{selected.description}</p>}
              </div>
            </div>
          )}

          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {topics.map((topic, index) => {
              const video = firstVideo(topic)
              const saved = (savedQuery.data ?? []).some(
                (item) => item.id === `class_${topic.id || video?.playback_url}`,
              )
              const watched = (completedQuery.data ?? []).some(
                (item) => item.itemId === topic.id || item.itemId === video?.playback_url,
              ) || (video?.playback_url ? getWatchedAnimatedUrls().has(video.playback_url) : false)
              return (
                <article
                  className={`surface-2 overflow-hidden rounded-[1.5rem] transition hover:-translate-y-1 hover:shadow-xl ${
                    selected?.id === topic.id ? 'ring-2 ring-[#8B5CF6]' : ''
                  }`}
                  key={topic.id ?? `${topic.name}-${index}`}
                >
                  <button className="block w-full text-left" onClick={() => setSelected(topic)} type="button">
                    {video?.video_thumbnail_url ? (
                      <img alt="" className="aspect-video w-full object-cover" src={video.video_thumbnail_url} />
                    ) : (
                      <span className="grid aspect-video w-full place-items-center bg-gradient-to-br from-[#8B5CF6] to-[#0284C7] text-white">
                        <PlayCircle size={48} />
                      </span>
                    )}
                    <span className="block p-5">
                      <span className="flex items-start justify-between gap-3">
                        <span className="font-extrabold leading-snug">
                          {topic.no ? `${topic.no}. ` : `${index + 1}. `}
                          {topic.name || tr(language, `Video ${index + 1}`, `ভিডিও ${index + 1}`)}
                        </span>
                        {watched && <CheckCircle2 className="shrink-0 text-emerald-500" />}
                      </span>
                      {topic.description && (
                        <span className="muted mt-2 line-clamp-2 block text-sm">{topic.description}</span>
                      )}
                      {typeof topic.session?.progress === 'number' && (
                        <span className="mt-3 block h-2 overflow-hidden rounded-full bg-slate-500/15">
                          <span
                            className="block h-full rounded-full bg-gradient-to-r from-[#8B5CF6] to-[#10B981]"
                            style={{
                              width: `${Math.max(0, Math.min(100, topic.session.progress))}%`,
                            }}
                          />
                        </span>
                      )}
                    </span>
                  </button>
                  <div className="px-5 pb-5">
                    <button
                      className="ghost-btn inline-flex items-center gap-2 !px-4 !py-2 text-sm"
                      onClick={() => void saveTopic(topic)}
                      type="button"
                    >
                      {saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
                      {saved ? tr(language, 'Saved', 'সংরক্ষিত') : tr(language, 'Save class', 'ক্লাস সংরক্ষণ করুন')}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}
    </section>
  )
}
