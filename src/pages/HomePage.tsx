import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Bell,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Library,
  PlayCircle,
  SlidersHorizontal,
  Sparkles,
  Trophy,
} from 'lucide-react'
import { shikhoApi } from '../lib/api'
import {
  fetchAcademicPrograms,
  fetchCourseCommerceStatus,
  fetchProgramPhases,
  formatSyllabusBatchId,
  isCourseActivelyUnlocked,
  type EnrolledProgram,
} from '../lib/courses'
import { db } from '../lib/db'
import {
  isLessonExam,
  isLessonLiveClass,
  type StudentLessonItem,
} from '../lib/lessons'
import {
  isLessonExamExact,
  isLessonLiveNow,
  lessonClassPositionLabel,
} from '../lib/liveClass'

import GamificationCard from '../components/GamificationCard'
import MonthlyRoutinePanel from '../components/MonthlyRoutinePanel'
import SubjectFilterDialog from '../components/SubjectFilterDialog'
import { isModelTestLesson } from '../lib/modelTest'
import {
  effectiveSelectedSubjectCodes,
  fetchPrioritySubjects,
  filterLessonsByPrioritySubjects,
  saveSubjectFilter,
} from '../lib/subjectPriority'
import { fetchWeeklyRoutine, sortRoutineLessons } from '../lib/routine'
import type { LessonOpenContext } from '../lib/deepLinks'
import { tr, usePreferences } from '../lib/preferences'
import { effectiveWallpaperPreset } from '../lib/wallpaper'
import type { CourseProfile } from './CoursesPage'

interface Notice {
  id: string
  title: string
  description: string
  image_url?: string | null
  action_url?: string | null
  action_button_text?: string | null
}

function programTitle(program?: EnrolledProgram | null): string {
  return program?.title_bn?.trim() || 'MaxBird Course'
}

function formatLessonTime(value: string | null | undefined, language: 'bn' | 'en'): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'Asia/Dhaka',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export default function HomePage({
  profile,
  userId,
  showRoutine = false,
  onOpenCourses,
  onOpenLibrary,
  onOpenLesson,
  onShowRoutineChange,
}: {
  profile?: CourseProfile
  userId: string
  canViewProfiles?: boolean
  showRoutine?: boolean
  onOpenCourses: () => void
  onOpenLibrary: () => void
  onOpenLesson: (context: Omit<LessonOpenContext, 'nonce'>) => void
  onShowRoutineChange: (show: boolean) => void
}) {
  const { language, headerWallpaper } = usePreferences()
  const [selectedProgramId, setSelectedProgramId] = useState('')
  const [subjectSelectionOverride, setSubjectSelectionOverride] = useState<{ programId: string; codes: Set<string> } | null>(null)
  const [showSubjectFilter, setShowSubjectFilter] = useState(false)
  const [isSavingSubjectFilter, setIsSavingSubjectFilter] = useState(false)
  const className = profile?.class?.code?.trim() ?? ''
  const batchId = formatSyllabusBatchId(className, profile?.passing_year, null)
  const displayName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ')

  const programsQuery = useQuery({
    queryKey: ['academic-programs', batchId, className, profile?.study_group],
    enabled: Boolean(className),
    queryFn: () =>
      fetchAcademicPrograms({
        batchId,
        className,
        group: profile?.study_group,
        vendor: 'BD',
      }),
  })
  const commerceQuery = useQuery({
    queryKey: ['course-commerce', profile?.user?.phone, userId],
    queryFn: () =>
      fetchCourseCommerceStatus({
        phone: profile?.user?.phone,
        userId,
      }),
  })
  const noticesQuery = useQuery({
    queryKey: ['app-notices'],
    queryFn: () =>
      shikhoApi.supabaseTable<Notice[]>(
        'app_notices',
        '?is_active=eq.true&order=priority.desc,created_at.desc',
      ),
  })
  const localQuery = useQuery({
    queryKey: ['home-local-progress'],
    queryFn: async () => {
      const [progress, completedCount, savedCount] = await Promise.all([
        db.videoPlaybackProgress.orderBy('lastWatchedTimestamp').reverse().limit(6).toArray(),
        db.completedItems.count(),
        db.savedItems.count(),
      ])
      return { progress, completedCount, savedCount }
    },
  })

  const { activePrograms, lockedCount } = useMemo(() => {
    const enrolled = programsQuery.data?.enrolled ?? []
    const other = programsQuery.data?.other ?? []
    const combined = [
      ...enrolled,
      ...other.filter((program) => !enrolled.some((item) => item.id === program.id)),
    ] as EnrolledProgram[]
    const active = combined.filter((program) =>
      isCourseActivelyUnlocked(commerceQuery.data, program.id, program.title_bn),
    )
    return { activePrograms: active, lockedCount: combined.length - active.length }
  }, [commerceQuery.data, programsQuery.data])

  const selectedProgram =
    activePrograms.find((program) => program.id === selectedProgramId) ?? activePrograms[0]
  const phasesQuery = useQuery({
    queryKey: ['program-phases', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchProgramPhases(selectedProgram!.id),
  })
  const effectivePhaseId =
    phasesQuery.data?.find((phase) => phase.is_current === true)?.id ??
    phasesQuery.data?.[0]?.id ??
    ''
  const prioritySubjectsQuery = useQuery({
    queryKey: ['priority-subjects', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchPrioritySubjects({ program: selectedProgram!, phaseId: effectivePhaseId || null }),
  })
  const courseSubjects = prioritySubjectsQuery.data ?? selectedProgram?.subjects?.map((subject) => ({
    code: subject.code ?? '', color_code: subject.color_code, display_bn: subject.display_bn, icon: subject.icon,
  })) ?? []
  const selectedSubjectCodes =
    subjectSelectionOverride && subjectSelectionOverride.programId === selectedProgram?.id
      ? subjectSelectionOverride.codes
      : selectedProgram?.id && prioritySubjectsQuery.data
        ? effectiveSelectedSubjectCodes(selectedProgram.id, prioritySubjectsQuery.data)
        : new Set<string>()
  const routineQuery = useQuery({
    queryKey: ['home-weekly-routine', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchWeeklyRoutine(selectedProgram!.id, effectivePhaseId || null),
  })
  const routineLessons = useMemo(() => {
    const filtered = filterLessonsByPrioritySubjects(
      routineQuery.data ?? [], selectedSubjectCodes, courseSubjects,
    )
    return sortRoutineLessons(filtered).slice(0, 6)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routineQuery.data, selectedSubjectCodes, prioritySubjectsQuery.data])

  const openExactLesson = (lesson: StudentLessonItem) => {
    onOpenLesson({
      lesson,
      programId: lesson.program_id || selectedProgram?.id,
      phaseId: lesson.phase_id || effectivePhaseId,
      subjectCode: lesson.subject_id || lesson.live_class?.subject_id || undefined,
      subjectTitle: lesson.subject_name || lesson.live_class?.subject_name || undefined,
      chapterId: lesson.chapter_id || lesson.live_class?.chapter_id || undefined,
      chapterName: lesson.chapter_name || lesson.live_class?.chapter_name || undefined,
    })
  }

  const continueItems = (localQuery.data?.progress ?? []).filter((item) => !item.isCompleted)

  return (
    <section className="space-y-7">
      <div
        className="relative overflow-hidden rounded-[2rem] p-7 text-white shadow-2xl shadow-sky-950/20 sm:p-10"
        style={{
          background:
            headerWallpaper.type === 'custom_image' && headerWallpaper.customUri
              ? `linear-gradient(rgba(2,6,23,${headerWallpaper.dimOpacity}), rgba(2,6,23,${headerWallpaper.dimOpacity})), url(${headerWallpaper.customUri}) center/cover`
              : `linear-gradient(135deg, ${effectiveWallpaperPreset(headerWallpaper.type).colors.join(', ')})`,
        }}
      >
        <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-white/15 blur-2xl" />
        <div className="absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-cyan-300/20 blur-3xl" />
        <div className="relative grid gap-8 lg:grid-cols-[1.35fr_.65fr] lg:items-end">
          <div>
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-bold">
              <Sparkles size={16} />
              {displayName
                ? tr(language, `Welcome back, ${displayName}`, `আবার স্বাগতম, ${displayName}`)
                : 'MaxBird Web'}
            </div>
            <h2 className="font-display text-4xl font-extrabold leading-tight sm:text-5xl">
              {tr(language, 'Your next lesson is waiting', 'আপনার পরের লেসন অপেক্ষা করছে')}
            </h2>
            <p className="mt-4 max-w-2xl text-white/85">
              {selectedProgram
                ? programTitle(selectedProgram)
                : tr(
                    language,
                    'Open your courses to continue learning, practice and grow every day.',
                    'প্রতিদিন শেখা চালিয়ে যেতে, প্র্যাকটিস করতে ও এগিয়ে যেতে আপনার কোর্স খুলুন।',
                  )}
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <button
                className="rounded-2xl bg-white px-6 py-3 font-extrabold text-[#0369A1] shadow-lg transition hover:-translate-y-0.5"
                onClick={onOpenCourses}
                type="button"
              >
                {tr(language, 'Open courses', 'কোর্স খুলুন')}
              </button>
              <button
                className="inline-flex items-center gap-2 rounded-2xl bg-white/15 px-6 py-3 font-extrabold text-white backdrop-blur transition hover:-translate-y-0.5 hover:bg-white/25"
                onClick={onOpenLibrary}
                type="button"
              >
                <Library size={19} />
                {tr(language, 'Open library', 'লাইব্রেরি খুলুন')}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-3xl bg-white/15 p-4 backdrop-blur">
              <BookOpen className="mx-auto" />
              <p className="font-display mt-2 text-2xl font-extrabold">{activePrograms.length}</p>
              <p className="text-xs font-bold text-white/75">{tr(language, 'Active courses', 'চালু কোর্স')}</p>
            </div>
            <div className="rounded-3xl bg-white/15 p-4 backdrop-blur">
              <CheckCircle2 className="mx-auto" />
              <p className="font-display mt-2 text-2xl font-extrabold">{localQuery.data?.completedCount ?? 0}</p>
              <p className="text-xs font-bold text-white/75">{tr(language, 'Completed', 'সম্পন্ন')}</p>
            </div>
            <div className="rounded-3xl bg-white/15 p-4 backdrop-blur">
              <Trophy className="mx-auto" />
              <p className="font-display mt-2 text-2xl font-extrabold">{localQuery.data?.savedCount ?? 0}</p>
              <p className="text-xs font-bold text-white/75">{tr(language, 'Saved', 'সংরক্ষিত')}</p>
            </div>
          </div>
        </div>
      </div>

      <GamificationCard />

      {activePrograms.length > 1 && (
        <label className="surface flex flex-wrap items-center gap-3 rounded-[1.5rem] p-4 shadow-sm">
          <span className="font-extrabold">{tr(language, 'Active course', 'চালু কোর্স')}</span>
          <select
            className="input !w-auto min-w-0 flex-1"
            onChange={(event) => setSelectedProgramId(event.target.value)}
            value={selectedProgram?.id ?? ''}
          >
            {activePrograms.map((program) => (
              <option key={program.id} value={program.id}>
                {programTitle(program)}
              </option>
            ))}
          </select>
        </label>
      )}

      {continueItems.length > 0 && (
        <div>
          <div className="mb-4 flex items-center justify-between gap-4">
            <h3 className="font-display text-2xl font-extrabold">
              {tr(language, 'Continue learning', 'শেখা চালিয়ে যান')}
            </h3>
            <button className="font-extrabold text-[#0284C7]" onClick={onOpenCourses} type="button">
              {tr(language, 'All courses', 'সব কোর্স')}
            </button>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {continueItems.map((item) => (
              <button
                className="surface group rounded-[1.75rem] p-5 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                key={item.videoKey}
                onClick={() => {
                  let lesson: StudentLessonItem | null = null
                  try { lesson = item.lessonJson ? (JSON.parse(item.lessonJson) as StudentLessonItem) : null } catch { lesson = null }
                  if (lesson?.id) {
                    onOpenLesson({
                      lesson,
                      programId: item.courseId || lesson.program_id || selectedProgram?.id,
                      phaseId: item.phaseId || lesson.phase_id || effectivePhaseId,
                      subjectCode: item.subjectCode || lesson.subject_id || lesson.live_class?.subject_id || undefined,
                      subjectTitle: item.subjectName || lesson.subject_name || undefined,
                      chapterId: item.chapterId || lesson.chapter_id || lesson.live_class?.chapter_id || undefined,
                      chapterName: item.chapterName || lesson.chapter_name || undefined,
                    })
                  } else if (item.lessonId) {
                    onOpenLesson({
                      lesson: { id: item.lessonId, title: item.title, subject_name: item.subjectName },
                      programId: item.courseId || selectedProgram?.id,
                      phaseId: item.phaseId || effectivePhaseId,
                      subjectCode: item.subjectCode || undefined,
                      chapterId: item.chapterId || undefined,
                      chapterName: item.chapterName || undefined,
                    })
                  } else onOpenCourses()
                }}
                type="button"
              >
                <span className="flex items-start gap-4">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/12 text-[#0284C7]">
                    <PlayCircle />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-extrabold">{item.title}</span>
                    {item.subjectName && <span className="muted mt-1 block text-sm">{item.subjectName}</span>}
                  </span>
                  <ChevronRight className="shrink-0 transition group-hover:translate-x-1" />
                </span>
                <span className="mt-5 block h-2 overflow-hidden rounded-full bg-slate-500/15">
                  <span
                    className="block h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#10B981]"
                    style={{ width: `${Math.min(100, Math.max(0, item.percentage))}%` }}
                  />
                </span>
                <span className="muted mt-2 block text-sm font-bold">
                  {Math.round(item.percentage)}% {tr(language, 'watched', 'দেখা হয়েছে')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
            <CalendarClock className="text-[#0284C7]" />
            {tr(language, 'Routine and upcoming classes', 'রুটিন ও আসন্ন ক্লাস')}
          </h3>
          <span className="flex flex-wrap items-center gap-2">
            {lockedCount > 0 && (
              <span className="rounded-full bg-amber-500/12 px-4 py-2 text-sm font-extrabold text-amber-700 dark:text-amber-300">
                {lockedCount} {tr(language, 'locked courses', 'লকড কোর্স')}
              </span>
            )}
            {selectedProgram && (
              <>
                <button className="ghost-btn inline-flex items-center gap-2" onClick={() => setShowSubjectFilter(true)} type="button">
                  <SlidersHorizontal size={17} /> {tr(language, 'Filter', 'ফিল্টার')}
                </button>
                <button className="primary-btn !w-auto" onClick={() => onShowRoutineChange(!showRoutine)} type="button">
                  {showRoutine ? tr(language, 'Hide full routine', 'পুরো রুটিন লুকান') : tr(language, 'Full routine', 'পুরো রুটিন')}
                </button>
              </>
            )}
          </span>
        </div>
        {showRoutine && selectedProgram && (
          <div className="mb-5">
            <MonthlyRoutinePanel
              courseSubjects={courseSubjects}
              onClose={() => onShowRoutineChange(false)}
              onOpenLesson={openExactLesson}
              phaseId={effectivePhaseId || null}
              programId={selectedProgram.id}
              selectedSubjectCodes={selectedSubjectCodes}
            />
          </div>
        )}
        {!selectedProgram ? (
          <div className="surface rounded-[2rem] p-8 text-center">
            <BookOpen className="mx-auto text-[#0284C7]" size={36} />
            <p className="mx-auto mt-4 max-w-xl font-bold">
              {programsQuery.isLoading || commerceQuery.isLoading
                ? tr(language, 'Loading your courses…', 'আপনার কোর্স লোড হচ্ছে…')
                : tr(
                    language,
                    'No active course is unlocked yet. Open Courses to request access or complete payment.',
                    'এখনো কোনো চালু কোর্স আনলক হয়নি। অ্যাক্সেসের আবেদন বা পেমেন্ট সম্পন্ন করতে কোর্স খুলুন।',
                  )}
            </p>
            <button className="primary-btn mx-auto mt-5 !w-auto px-7" onClick={onOpenCourses} type="button">
              {tr(language, 'View courses', 'কোর্স দেখুন')}
            </button>
          </div>
        ) : routineQuery.isLoading ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {tr(language, 'Loading routine…', 'রুটিন লোড হচ্ছে…')}
          </div>
        ) : routineLessons.length ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {routineLessons.map((lesson) => {
              const live = isLessonLiveNow(lesson) && !isLessonExamExact(lesson)
              return (
                <button
                  className="surface group rounded-[1.75rem] p-5 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                  key={lesson.id}
                  onClick={() => openExactLesson(lesson)}
                  type="button"
                >
                  <span className="flex items-center gap-2">
                    {live ? (
                      <span className="rounded-full bg-rose-500 px-3 py-1 text-xs font-extrabold text-white">LIVE</span>
                    ) : (
                      <span className="rounded-full bg-sky-500/12 px-3 py-1 text-xs font-extrabold text-[#0284C7]">
                        {isModelTestLesson(lesson)
                          ? tr(language, 'Model Test', 'মডেল টেস্ট')
                          : isLessonExam(lesson)
                            ? tr(language, 'Exam / Quiz', 'পরীক্ষা / কুইজ')
                          : isLessonLiveClass(lesson)
                            ? lessonClassPositionLabel(lesson, language)
                            : tr(language, 'Lesson', 'লেসন')}
                      </span>
                    )}
                    <span className="muted inline-flex items-center gap-1 text-xs font-bold">
                      <Clock3 size={14} />
                      {formatLessonTime(lesson.start_time, language)}
                    </span>
                  </span>
                  <span className="mt-4 line-clamp-2 block font-display text-lg font-extrabold leading-snug">
                    {lesson.title || tr(language, 'Untitled lesson', 'শিরোনামহীন লেসন')}
                  </span>
                  <span className="muted mt-2 block text-sm">
                    {[lesson.subject_name, lesson.chapter_name].filter(Boolean).join(' • ')}
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {tr(language, 'No upcoming class was returned for this course.', 'এই কোর্সের জন্য কোনো আসন্ন ক্লাস পাওয়া যায়নি।')}
          </div>
        )}
      </div>

      <div>
        <h3 className="font-display mb-4 inline-flex items-center gap-2 text-2xl font-extrabold">
          <Bell className="text-[#0284C7]" />
          {tr(language, 'Notices', 'নোটিশ')}
        </h3>
        {noticesQuery.isLoading ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {tr(language, 'Loading notices…', 'নোটিশ লোড হচ্ছে…')}
          </div>
        ) : noticesQuery.isError ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold text-rose-500">
            {noticesQuery.error instanceof Error
              ? noticesQuery.error.message
              : tr(language, 'Notices are unavailable', 'নোটিশ পাওয়া যাচ্ছে না')}
          </div>
        ) : noticesQuery.data?.length === 0 ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {tr(language, 'No active notices', 'কোনো সক্রিয় নোটিশ নেই')}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {noticesQuery.data?.map((notice) => (
              <article
                className="surface overflow-hidden rounded-[1.75rem] shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                key={notice.id}
              >
                {notice.image_url && <img alt="" className="h-40 w-full object-cover" src={notice.image_url} />}
                <div className="p-5">
                  <h4 className="font-display text-lg font-extrabold">{notice.title}</h4>
                  <p className="muted mt-2 line-clamp-3">{notice.description}</p>
                  {notice.action_url && (
                    <a
                      className="mt-4 inline-flex font-extrabold text-[#0284C7]"
                      href={notice.action_url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {notice.action_button_text || tr(language, 'View details', 'বিস্তারিত দেখুন')}
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
      {showSubjectFilter && selectedProgram && (
        <SubjectFilterDialog
          courseTitle={programTitle(selectedProgram)}
          isLoading={prioritySubjectsQuery.isLoading}
          isSaving={isSavingSubjectFilter}
          onDismiss={() => setShowSubjectFilter(false)}
          onSave={async (selected) => {
            setIsSavingSubjectFilter(true)
            try {
              await saveSubjectFilter(selectedProgram.id, selected)
              setSubjectSelectionOverride({ programId: selectedProgram.id, codes: selected })
              setShowSubjectFilter(false)
            } finally { setIsSavingSubjectFilter(false) }
          }}
          selectedSubjectCodes={selectedSubjectCodes}
          subjects={courseSubjects}
        />
      )}
    </section>
  )
}
