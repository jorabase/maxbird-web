import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, BookOpen, CalendarClock, CheckCircle2, ChevronRight, LockKeyhole, PlayCircle, SlidersHorizontal, Sparkles } from 'lucide-react'
import {
  courseCommerceDetail,
  fetchAcademicPrograms,
  fetchAcademicSubjects,
  fetchCourseCommerceStatus,
  fetchPhaseWiseChapters,
  fetchProgramPhases,
  formatSyllabusBatchId,
  formatTakaBn,
  isCourseActivelyUnlocked,
  remainingTrialTimeText,
  resolveCourseAccessState,
  type AcademicChapter,
  type EnrolledProgram,
  type OtherProgram,
} from '../lib/courses'
import {
  fetchChapterLessons,
  isLessonExam,
  isLessonLiveClass,
  resolveLesson,
  type StudentLessonItem,
} from '../lib/lessons'
const LessonPlayer = lazy(() => import('../components/LessonPlayer'))
const PracticeQuizPanel = lazy(() => import('../components/PracticeQuizPanel'))
const CourseCommercePanel = lazy(() => import('../components/CourseCommercePanel'))
const CourseEnrollmentDetailsPanel = lazy(
  () => import('../components/CourseEnrollmentDetailsPanel'),
)
const SmartNotesPanel = lazy(() => import('../components/SmartNotesPanel'))
const ChapterExamPanel = lazy(() => import('../components/ChapterExamPanel'))
const AnimatedLessonsPanel = lazy(() => import('../components/AnimatedLessonsPanel'))
const LiveClassPanel = lazy(() => import('../components/LiveClassPanel'))
const ModelTestPanel = lazy(() => import('../components/ModelTestPanel'))
import {
  isLessonExamExact,
  isLessonLiveNow,
  lessonClassPositionLabel,
} from '../lib/liveClass'
import { isModelTestLesson, modelTestContextFromLesson, type ModelTestContext } from '../lib/modelTest'
import { tr, usePreferences } from '../lib/preferences'
import SubjectFilterDialog from '../components/SubjectFilterDialog'
import {
  effectiveSelectedSubjectCodes,
  fetchPrioritySubjects,
  saveSubjectFilter,
} from '../lib/subjectPriority'
import {
  chapterHash,
  courseHash,
  lessonHash,
  liveHash,
  modelTestHash,
  saveLessonOpenContext,
  subjectHash,
  type LessonOpenContext,
} from '../lib/deepLinks'

export interface CourseProfile {
  id?: string
  first_name?: string
  last_name?: string
  avatar?: string
  study_group?: string
  passing_year?: string
  class?: { code?: string; display?: string }
  school?: { id?: string; name?: string }
  user?: { phone?: string; email?: string }
}

type Program = EnrolledProgram | OtherProgram

function programTitle(program: Program): string {
  return program.title_bn?.trim() || 'MaxBird Course'
}

function accessLabel(state: string, language: 'bn' | 'en'): string {
  switch (state) {
    case 'ACTIVE':
      return tr(language, 'Unlocked', 'আনলকড')
    case 'ACCESS_REQUESTED':
      return tr(language, 'Access requested', 'অ্যাক্সেসের আবেদন করা হয়েছে')
    case 'APPROVED_TO_BUY':
      return tr(language, 'Approved to buy', 'কেনার অনুমোদন পেয়েছেন')
    case 'PAYMENT_PENDING':
      return tr(language, 'Payment pending', 'পেমেন্ট যাচাই চলছে')
    case 'PAYMENT_REJECTED':
      return tr(language, 'Payment rejected', 'পেমেন্ট বাতিল হয়েছে')
    case 'INSTALLMENT_OVERDUE':
      return tr(language, 'Installment overdue', 'কিস্তির মেয়াদ শেষ')
    default:
      return tr(language, 'Locked', 'লকড')
  }
}

export default function CoursesPage({
  profile,
  userId,
  canViewProfiles = false,
  routeContext = null,
  onRouteChange,
}: {
  profile?: CourseProfile
  userId: string
  canViewProfiles?: boolean
  routeContext?: LessonOpenContext | null
  onRouteChange?: (hash: string) => void
}) {
  const { language } = usePreferences()
  const [selectedProgram, setSelectedProgram] = useState<EnrolledProgram | null>(null)
  const [selectedPhaseId, setSelectedPhaseId] = useState<string>('')
  const [selectedSubjectCode, setSelectedSubjectCode] = useState<string>('')
  const [selectedChapter, setSelectedChapter] = useState<AcademicChapter | null>(null)
  const [selectedLesson, setSelectedLesson] = useState<StudentLessonItem | null>(null)
  const [showPracticeQuiz, setShowPracticeQuiz] = useState(false)
  const [showSmartNotes, setShowSmartNotes] = useState(false)
  const [showChapterExam, setShowChapterExam] = useState(false)
  const [showAnimatedLessons, setShowAnimatedLessons] = useState(false)
  const [commerceProgram, setCommerceProgram] = useState<EnrolledProgram | null>(null)
  const [showEnrollments, setShowEnrollments] = useState(false)
  const [modelTestDashboard, setModelTestDashboard] = useState<{
    programId: string; phaseId: string; subjectCode: string; subjectTitle: string; subjectColor?: string | null
  } | null>(null)
  const [modelTestDetail, setModelTestDetail] = useState<ModelTestContext | null>(null)
  const [dashboardClassLesson, setDashboardClassLesson] = useState<StudentLessonItem | null>(null)
  const [subjectSelectionOverride, setSubjectSelectionOverride] = useState<{ programId: string; codes: Set<string> } | null>(null)
  const [showSubjectFilter, setShowSubjectFilter] = useState(false)
  const [isSavingSubjectFilter, setIsSavingSubjectFilter] = useState(false)
  const appliedRouteNonceRef = useRef(0)

  const className = profile?.class?.code?.trim() ?? ''
  const batchId = formatSyllabusBatchId(className, profile?.passing_year, null)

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

  const phasesQuery = useQuery({
    queryKey: ['program-phases', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchProgramPhases(selectedProgram!.id),
  })

  const effectivePhaseId =
    selectedPhaseId ||
    phasesQuery.data?.find((phase) => phase.is_current === true)?.id ||
    phasesQuery.data?.[0]?.id ||
    ''

  const subjectsQuery = useQuery({
    queryKey: ['academic-subjects', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchAcademicSubjects(selectedProgram!.id, effectivePhaseId || null),
  })

  const prioritySubjectsQuery = useQuery({
    queryKey: ['priority-subjects', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchPrioritySubjects({ program: selectedProgram!, phaseId: effectivePhaseId || null }),
  })

  const selectedSubjectCodes =
    subjectSelectionOverride && subjectSelectionOverride.programId === selectedProgram?.id
      ? subjectSelectionOverride.codes
      : selectedProgram?.id && prioritySubjectsQuery.data
        ? effectiveSelectedSubjectCodes(selectedProgram.id, prioritySubjectsQuery.data)
        : new Set<string>()
  const chaptersQuery = useQuery({
    queryKey: [
      'phase-wise-chapters',
      selectedProgram?.id,
      effectivePhaseId,
      selectedSubjectCode,
    ],
    enabled: Boolean(selectedProgram?.id && effectivePhaseId && selectedSubjectCode),
    queryFn: () =>
      fetchPhaseWiseChapters(selectedProgram!.id, effectivePhaseId, selectedSubjectCode),
  })

  const selectedSubject = (subjectsQuery.data?.subjects ?? selectedProgram?.subjects ?? []).find(
    (subject) => subject.code === selectedSubjectCode,
  )

  const lessonsQuery = useQuery({
    queryKey: [
      'chapter-lessons',
      selectedProgram?.id,
      effectivePhaseId,
      selectedChapter?.id,
      selectedChapter?.chapter_id,
      selectedSubjectCode,
    ],
    enabled: Boolean(selectedProgram?.id && selectedChapter),
    queryFn: () =>
      fetchChapterLessons({
        chapterId: selectedChapter!.chapter_id || selectedChapter!.id,
        altChapterId: selectedChapter!.id,
        chapterName: selectedChapter!.chapter_name || selectedChapter!.name,
        subjectTitle: selectedSubject?.display_bn || selectedSubjectCode,
        programId: selectedProgram!.id,
        phaseId: effectivePhaseId || null,
        batchId: selectedChapter!.batch_id || batchId,
        otherChapterIds: (chaptersQuery.data ?? [])
          .filter((chapter) => chapter.id !== selectedChapter!.id)
          .flatMap((chapter) => [chapter.id, chapter.chapter_id ?? ''])
          .filter(Boolean),
        otherChapterNames: (chaptersQuery.data ?? [])
          .filter((chapter) => chapter.id !== selectedChapter!.id)
          .map((chapter) => chapter.chapter_name || chapter.name || '')
          .filter(Boolean),
      }),
  })

  const resolvedLessonQuery = useQuery({
    queryKey: [
      'resolved-lesson',
      selectedLesson?.id,
      selectedLesson?.content_id,
      selectedLesson?.live_class?.id,
      selectedChapter?.chapter_id,
      selectedChapter?.id,
    ],
    enabled: Boolean(
      selectedLesson &&
        !isModelTestLesson(selectedLesson) &&
        !isLessonExamExact(selectedLesson) &&
        !isLessonLiveNow(selectedLesson),
    ),
    queryFn: () =>
      resolveLesson(
        selectedLesson!,
        selectedChapter?.chapter_id || selectedChapter?.id || null,
      ),
  })

  const chapterExamLesson = [...(lessonsQuery.data ?? [])]
    .filter((lesson) => isLessonExam(lesson) && !isModelTestLesson(lesson))
    .sort((first, second) => {
      const live = (lesson: StudentLessonItem) =>
        lesson.content_type?.toLowerCase() === 'liveexam' ||
        lesson.content_type?.toLowerCase().includes('exam') === true ||
        lesson.class_type?.toLowerCase().includes('liveexam') === true ||
        lesson.type?.toLowerCase().includes('liveexam') === true ||
        isLessonExam(lesson)
          ? 1
          : 0
      return live(second) - live(first)
    })[0]
  const dashboardClassQuery = useQuery({
    queryKey: ['dashboard-class-lesson', dashboardClassLesson?.id, dashboardClassLesson?.content_id],
    enabled: Boolean(dashboardClassLesson && !isModelTestLesson(dashboardClassLesson) && !isLessonExamExact(dashboardClassLesson) && !isLessonLiveNow(dashboardClassLesson)),
    queryFn: () => resolveLesson(dashboardClassLesson!, null),
  })

  const { activePrograms, lockedPrograms } = useMemo(() => {
    const enrolled = programsQuery.data?.enrolled ?? []
    const other = programsQuery.data?.other ?? []
    const combined = [
      ...enrolled,
      ...other.filter((program) => !enrolled.some((item) => item.id === program.id)),
    ] as EnrolledProgram[]

    // CourseViewModel.fetchEnrolledPrograms(): only commerce-unlocked courses
    // are active; everything else stays in the locked/purchasable list.
    const active = combined.filter((program) =>
      isCourseActivelyUnlocked(commerceQuery.data, program.id, program.title_bn),
    )
    const activeIds = new Set(active.map((program) => program.id))
    const locked = combined.filter((program) => !activeIds.has(program.id))
    return { activePrograms: active, lockedPrograms: locked }
  }, [commerceQuery.data, programsQuery.data])

  useEffect(() => {
    if (!routeContext || routeContext.nonce === appliedRouteNonceRef.current) return
    if (programsQuery.isLoading || commerceQuery.isLoading) return
    appliedRouteNonceRef.current = routeContext.nonce
    const program =
      activePrograms.find((item) => item.id === routeContext.programId) ??
      (routeContext.lesson || routeContext.chapterId || routeContext.subjectCode ? activePrograms[0] : undefined)
    if (!program) return // locked/unknown course stays locked; never unlock by deep link
    setSelectedProgram(program)
    if (routeContext.phaseId) setSelectedPhaseId(routeContext.phaseId)
    if (routeContext.subjectCode) setSelectedSubjectCode(routeContext.subjectCode)
    const lesson = routeContext.lesson ?? null
    setModelTestDashboard(null)
    if (lesson && isModelTestLesson(lesson)) {
      setModelTestDetail(modelTestContextFromLesson(lesson, {
        programId: program.id,
        phaseId: routeContext.phaseId,
        subjectCode: routeContext.subjectCode,
        subjectTitle: routeContext.subjectTitle,
      }))
      setDashboardClassLesson(null)
      setSelectedLesson(null)
      if (routeContext.chapterId) {
        setSelectedChapter({
          id: routeContext.chapterId, chapter_id: routeContext.chapterId,
          chapter_name: routeContext.chapterName,
        })
      }
      return
    }
    setModelTestDetail(null)
    if (routeContext.chapterId) {
      setSelectedChapter({
        id: routeContext.chapterId, chapter_id: routeContext.chapterId,
        chapter_name: routeContext.chapterName,
      })
      setSelectedLesson(lesson)
      setDashboardClassLesson(null)
    } else if (lesson && isLessonExam(lesson)) {
      setSelectedChapter({
        id: lesson.chapter_id || lesson.live_class?.chapter_id || 'route-exam',
        chapter_id: lesson.chapter_id || lesson.live_class?.chapter_id || 'route-exam',
        chapter_name: routeContext.chapterName || lesson.chapter_name || lesson.live_class?.chapter_name || undefined,
      })
      if (!routeContext.subjectCode && (lesson.subject_id || lesson.live_class?.subject_id)) {
        setSelectedSubjectCode(lesson.subject_id || lesson.live_class?.subject_id || '')
      }
      setSelectedLesson(lesson)
      setDashboardClassLesson(null)
    } else if (lesson) {
      setSelectedChapter(null)
      setSelectedLesson(null)
      setDashboardClassLesson(lesson)
    } else {
      setSelectedChapter(null)
      setSelectedLesson(null)
      setDashboardClassLesson(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeContext, activePrograms, programsQuery.isLoading, commerceQuery.isLoading])

  const commercePanel = commerceProgram ? (
    <Suspense fallback={null}>
      <CourseCommercePanel
        classCode={profile?.class?.code}
        group={profile?.study_group}
        isFreeCourse={commerceProgram.is_free === true}
        onChanged={() => {
          void commerceQuery.refetch()
          void programsQuery.refetch()
        }}
        onClose={() => setCommerceProgram(null)}
        phone={profile?.user?.phone}
        programId={commerceProgram.id}
        programTitle={programTitle(commerceProgram)}
        snapshot={commerceQuery.data}
        studentName={
          [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
          tr(language, 'Student', 'শিক্ষার্থী')
        }
        userId={userId}
      />
    </Suspense>
  ) : null

  const routeChapterReal = selectedChapter
    ? chaptersQuery.data?.find(
        (chapter) => chapter.id === selectedChapter.id || chapter.chapter_id === selectedChapter.chapter_id,
      )
    : undefined
  const selectedChapterDisplayName =
    routeChapterReal?.chapter_name || routeChapterReal?.name || selectedChapter?.chapter_name || selectedChapter?.name

  if (!className) {
    return (
      <section className="surface rounded-[2rem] p-8 text-center">
        <BookOpen className="mx-auto text-[#0284C7]" size={36} />
        <h2 className="font-display mt-4 text-2xl font-extrabold">
          {tr(language, 'Complete your profile first', 'আগে আপনার প্রোফাইল সম্পূর্ণ করুন')}
        </h2>
        <p className="muted mx-auto mt-2 max-w-md">
          {tr(
            language,
            'Your class information is needed to load the correct courses.',
            'সঠিক কোর্স লোড করতে আপনার শ্রেণির তথ্য দরকার।',
          )}
        </p>
      </section>
    )
  }

  if (selectedProgram) {
    const allSubjects = subjectsQuery.data?.subjects ?? selectedProgram.subjects ?? []
    const subjects = selectedSubjectCodes.size
      ? allSubjects.filter((subject) => selectedSubjectCodes.has(subject.code ?? ''))
      : allSubjects
    const progressByCode = new Map(
      (subjectsQuery.data?.subjects_progress_bar ?? []).map((item) => [item.code, item]),
    )

    return (
      <section className="space-y-6">
        <button
          className="ghost-btn inline-flex items-center gap-2"
          onClick={() => {
            setSelectedProgram(null)
            setSelectedPhaseId('')
            setSelectedSubjectCode('')
            setSelectedChapter(null)
            setSelectedLesson(null)
            setShowPracticeQuiz(false)
            setModelTestDashboard(null)
            setModelTestDetail(null)
            setDashboardClassLesson(null)
            onRouteChange?.('#/courses')
          }}
          type="button"
        >
          <ArrowLeft size={18} />
          {tr(language, 'All courses', 'সব কোর্স')}
        </button>

        <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-7 text-white shadow-2xl shadow-sky-950/20 sm:p-10">
          {selectedProgram.banner_url && (
            <img
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-25"
              src={selectedProgram.banner_url}
            />
          )}
          <div className="relative">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-bold">
              <Sparkles size={16} />
              {accessLabel('ACTIVE', language)}
            </div>
            <h2 className="font-display max-w-3xl text-4xl font-extrabold leading-tight">
              {programTitle(selectedProgram)}
            </h2>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                className="inline-flex items-center gap-2 rounded-2xl bg-white/15 px-5 py-2.5 font-extrabold text-white backdrop-blur transition hover:bg-white/25"
                onClick={() => setShowSubjectFilter(true)}
                type="button"
              >
                <SlidersHorizontal size={18} /> {tr(language, 'Filter subjects', 'সাবজেক্ট সাজাও')}
              </button>
              {(() => {
                const detail = courseCommerceDetail(
                  commerceQuery.data,
                  selectedProgram.id,
                  selectedProgram.title_bn,
                  language,
                )
                if (detail.isTrialCurrentlyActive && detail.totalPrice > 0) {
                  return (
                    <button
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#4ADE80] px-5 py-2.5 font-extrabold text-[#064E3B] transition hover:brightness-105"
                      onClick={() => setCommerceProgram(selectedProgram)}
                      type="button"
                    >
                      {tr(
                        language,
                        `Buy Full Course (${formatTakaBn(detail.totalPrice, language)})`,
                        `পূর্ণ মেয়াদে কিনুন (${formatTakaBn(detail.totalPrice, language)})`,
                      )}
                    </button>
                  )
                }
                if (!detail.isTrialCurrentlyActive && detail.dueAmount > 0) {
                  const nextAmount =
                    detail.nextInstallmentAmount > 0
                      ? detail.nextInstallmentAmount
                      : detail.dueAmount
                  return detail.hasPendingInstallmentPayment ? (
                    <span className="inline-flex items-center gap-2 rounded-2xl bg-amber-400/25 px-5 py-2.5 font-extrabold text-amber-100">
                      {tr(
                        language,
                        `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
                        `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
                      )}
                    </span>
                  ) : (
                    <button
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#FBBF24] px-5 py-2.5 font-extrabold text-[#0F172A] transition hover:brightness-105"
                      onClick={() => setCommerceProgram(selectedProgram)}
                      type="button"
                    >
                      {tr(
                        language,
                        `Pay Next Installment (${formatTakaBn(nextAmount, language)})`,
                        `পরবর্তী কিস্তি দিন (${formatTakaBn(nextAmount, language)})`,
                      )}
                    </button>
                  )
                }
                return null
              })()}
            </div>
          </div>
        </div>

        {phasesQuery.data && phasesQuery.data.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {phasesQuery.data.map((phase) => (
              <button
                className={`shrink-0 rounded-full px-5 py-2.5 font-extrabold transition ${
                  effectivePhaseId === phase.id
                    ? 'bg-gradient-to-r from-[#0284C7] to-[#00B4D8] text-white shadow-lg shadow-sky-500/20'
                    : 'surface'
                }`}
                key={phase.id}
                onClick={() => {
                  setSelectedPhaseId(phase.id)
                  setSelectedSubjectCode('')
                  setSelectedChapter(null)
                  setSelectedLesson(null)
            setShowPracticeQuiz(false)
                  setShowSmartNotes(false)
                  setShowChapterExam(false)
                  setShowAnimatedLessons(false)
                }}
                type="button"
              >
                {phase.title || phase.id}
              </button>
            ))}
          </div>
        )}

        {subjectsQuery.isLoading && (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {tr(language, 'Loading subjects…', 'বিষয় লোড হচ্ছে…')}
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {subjects.map((subject) => {
            const progress = progressByCode.get(subject.code ?? '')
            const percentage = Math.max(0, Math.min(100, progress?.percentage ?? 0))
            return (
              <button
                className={`surface group rounded-[1.75rem] p-5 text-left shadow-sm transition hover:-translate-y-1 hover:shadow-xl ${
                  selectedSubjectCode === subject.code ? 'ring-2 ring-[#0284C7]' : ''
                }`}
                key={subject.code}
                onClick={() => {
                  if (!subject.code) return
                  const phases = phasesQuery.data ?? []
                  const isModelTestCourse =
                    phases.find((phase) => phase.id === effectivePhaseId)?.type?.toLowerCase() === 'modeltest' ||
                    phases.some((phase) => phase.type?.toLowerCase() === 'modeltest')
                  setSelectedSubjectCode(subject.code)
                  setModelTestDetail(null)
                  setDashboardClassLesson(null)
                  setModelTestDashboard(
                    isModelTestCourse
                      ? {
                          programId: selectedProgram.id,
                          phaseId: effectivePhaseId,
                          subjectCode: subject.code,
                          subjectTitle: subject.display_bn || subject.code,
                          subjectColor: subject.color_code,
                        }
                      : null,
                  )
                  setSelectedChapter(null)
                  setSelectedLesson(null)
            setShowPracticeQuiz(false)
                  setShowSmartNotes(false)
                  setShowChapterExam(false)
                  setShowAnimatedLessons(false)
                  onRouteChange?.(subjectHash(selectedProgram.id, subject.code))
                }}
                type="button"
              >
                <div className="flex items-start justify-between gap-4">
                  <span
                    className="grid h-12 w-12 place-items-center rounded-2xl text-white"
                    style={{ background: subject.color_code || '#0284C7' }}
                  >
                    <BookOpen size={22} />
                  </span>
                  <ChevronRight className="muted transition group-hover:translate-x-1" />
                </div>
                <h3 className="font-display mt-4 text-lg font-extrabold">
                  {subject.display_bn || subject.code}
                </h3>
                {progress && (
                  <>
                    <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-500/15">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#10B981]"
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                    <p className="muted mt-2 text-sm font-semibold">
                      {progress.completed_chapters ?? 0}/{progress.total_chapters ?? 0}{' '}
                      {tr(language, 'chapters', 'অধ্যায়')}
                    </p>
                  </>
                )}
              </button>
            )
          })}
        </div>

        {(modelTestDashboard || modelTestDetail) && !dashboardClassLesson && (
          <Suspense
            fallback={
              <div className="surface rounded-[2rem] p-8 text-center font-bold">
                {tr(language, 'Loading model test…', 'মডেল টেস্ট লোড হচ্ছে…')}
              </div>
            }
          >
            <ModelTestPanel
              dashboard={modelTestDashboard ?? undefined}
              detail={modelTestDetail ?? undefined}
              onClose={() => { setModelTestDashboard(null); setModelTestDetail(null) }}
              onOpenClassLesson={(lesson) => setDashboardClassLesson(lesson)}
              onShortcut={() => { setModelTestDashboard(null); setModelTestDetail(null) }}
            />
          </Suspense>
        )}

        {dashboardClassLesson && isModelTestLesson(dashboardClassLesson) && (
          <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading model test…', 'মডেল টেস্ট লোড হচ্ছে…')}</div>}>
            <ModelTestPanel detail={modelTestContextFromLesson(dashboardClassLesson, { programId: selectedProgram.id, phaseId: effectivePhaseId, subjectCode: selectedSubjectCode, subjectTitle: selectedSubject?.display_bn || selectedSubjectCode, subjectColor: selectedSubject?.color_code })} onClose={() => setDashboardClassLesson(null)} />
          </Suspense>
        )}
        {dashboardClassLesson && !isModelTestLesson(dashboardClassLesson) && isLessonExamExact(dashboardClassLesson) && (
          <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}</div>}>
            <ChapterExamPanel context={{ sessionId: dashboardClassLesson.session_id || dashboardClassLesson.content_id || '', lessonId: dashboardClassLesson.id, chapterId: dashboardClassLesson.chapter_id || dashboardClassLesson.live_class?.chapter_id || '', altChapterId: dashboardClassLesson.live_class?.chapter_id || dashboardClassLesson.chapter_id || '', chapterName: dashboardClassLesson.chapter_name || dashboardClassLesson.live_class?.chapter_name || '', subjectCode: dashboardClassLesson.subject_id || dashboardClassLesson.live_class?.subject_id || selectedSubjectCode, subjectTitle: dashboardClassLesson.subject_name || dashboardClassLesson.live_class?.subject_name || selectedSubject?.display_bn || selectedSubjectCode, examTitle: dashboardClassLesson.title || tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা'), classCode: profile?.class?.code, group: profile?.study_group, lesson: dashboardClassLesson, siblingLessons: lessonsQuery.data ?? [] }} programId={selectedProgram.id} />
          </Suspense>
        )}
        {dashboardClassLesson && !isModelTestLesson(dashboardClassLesson) && !isLessonExamExact(dashboardClassLesson) && isLessonLiveNow(dashboardClassLesson) && (
          <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading live class...', 'লাইভ ক্লাসের তথ্য লোড হচ্ছে...')}</div>}>
            <LiveClassPanel
              canViewProfiles={canViewProfiles}
              lesson={dashboardClassLesson}
              onClose={() => setDashboardClassLesson(null)}
              studentName={[profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || tr(language, 'Student', 'শিক্ষার্থী')}
              watermark={[profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.user?.phone || ''}
            />
          </Suspense>
        )}
        {dashboardClassLesson && !isModelTestLesson(dashboardClassLesson) && !isLessonExamExact(dashboardClassLesson) && !isLessonLiveNow(dashboardClassLesson) && dashboardClassQuery.isLoading && (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Preparing lesson…', 'লেসন প্রস্তুত হচ্ছে…')}</div>
        )}
        {dashboardClassLesson && !isModelTestLesson(dashboardClassLesson) && !isLessonExamExact(dashboardClassLesson) && !isLessonLiveNow(dashboardClassLesson) && dashboardClassQuery.isError && (
          <div className="surface rounded-[2rem] p-8 text-center font-bold text-rose-500">
            {dashboardClassQuery.error instanceof Error ? dashboardClassQuery.error.message : tr(language, 'Could not prepare this lesson', 'এই লেসন প্রস্তুত করা যায়নি')}
          </div>
        )}
        {dashboardClassLesson && !isModelTestLesson(dashboardClassLesson) && !isLessonExamExact(dashboardClassLesson) && !isLessonLiveNow(dashboardClassLesson) && dashboardClassQuery.data && (
          <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading player…', 'প্লেয়ার লোড হচ্ছে…')}</div>}>
            <LessonPlayer
              attachments={dashboardClassQuery.data.attachments}
              lesson={dashboardClassQuery.data.lesson}
              chapterId={dashboardClassLesson.chapter_id || dashboardClassLesson.live_class?.chapter_id}
              chapterName={dashboardClassLesson.chapter_name || dashboardClassLesson.live_class?.chapter_name}
              phaseId={effectivePhaseId}
              programId={selectedProgram.id}
              slideUrl={dashboardClassQuery.data.slideUrl}
              subjectCode={dashboardClassLesson.subject_id || dashboardClassLesson.live_class?.subject_id}
              topicVideos={dashboardClassQuery.data.topicVideos}
              videoUrl={dashboardClassQuery.data.videoUrl}
              watermark={[profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.user?.phone || ''}
            />
          </Suspense>
        )}

        {selectedSubjectCode && !modelTestDashboard && !modelTestDetail && (
          <div>
            <h3 className="font-display mb-4 text-2xl font-extrabold">
              {tr(language, 'Chapters', 'অধ্যায়সমূহ')}
            </h3>
            {chaptersQuery.isLoading && (
              <div className="surface rounded-[2rem] p-8 text-center font-bold">
                {tr(language, 'Loading chapters…', 'অধ্যায় লোড হচ্ছে…')}
              </div>
            )}
            {chaptersQuery.isError && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <p className="font-bold text-rose-500">
                  {chaptersQuery.error instanceof Error
                    ? chaptersQuery.error.message
                    : tr(language, 'Could not load chapters', 'অধ্যায় লোড করা যায়নি')}
                </p>
              </div>
            )}
            <div className="space-y-3">
              {chaptersQuery.data?.map((chapter, index) => (
                <button
                  className={`surface flex w-full items-center gap-4 rounded-[1.5rem] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg sm:p-5 ${
                    selectedChapter?.id === chapter.id ? 'ring-2 ring-[#0284C7]' : ''
                  }`}
                  key={chapter.id}
                  onClick={() => {
                    setSelectedChapter(chapter)
                    setSelectedLesson(null)
            setShowPracticeQuiz(false)
                    setShowSmartNotes(false)
                    setShowChapterExam(false)
                    setShowAnimatedLessons(false)
                    onRouteChange?.(chapterHash(selectedProgram.id, selectedSubjectCode, chapter.chapter_id || chapter.id))
                  }}
                  type="button"
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/12 font-display font-extrabold text-[#0284C7]">
                    {chapter.chapter_no ?? chapter.no ?? index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate font-extrabold">
                      {chapter.chapter_name || chapter.name || tr(language, 'Chapter', 'অধ্যায়')}
                    </h4>
                    <p className="muted text-sm">
                      {chapter.class_counter ?? 0} {tr(language, 'classes', 'ক্লাস')} •{' '}
                      {chapter.exam_counter ?? 0} {tr(language, 'exams', 'পরীক্ষা')}
                    </p>
                  </div>
                  <PlayCircle className="shrink-0 text-[#0284C7]" size={26} />
                </button>
              ))}
            </div>
          </div>
        )}

        {selectedChapter && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm font-extrabold uppercase tracking-wide text-[#0284C7]">
                  {selectedSubject?.display_bn || selectedSubjectCode}
                </p>
                <h3 className="font-display mt-1 text-2xl font-extrabold">
                  {selectedChapterDisplayName ||
                    tr(language, 'Chapter lessons', 'অধ্যায়ের লেসন')}
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="surface rounded-full px-4 py-2 text-sm font-extrabold">
                  {lessonsQuery.data?.length ?? 0} {tr(language, 'lessons', 'লেসন')}
                </span>
                <button
                  className="primary-btn !w-auto"
                  onClick={() => setShowPracticeQuiz((value) => !value)}
                  type="button"
                >
                  {showPracticeQuiz
                    ? tr(language, 'Hide practice quiz', 'প্র্যাকটিস কুইজ লুকান')
                    : tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}
                </button>
                <button
                  className="ghost-btn"
                  onClick={() => setShowSmartNotes((value) => !value)}
                  type="button"
                >
                  {showSmartNotes
                    ? tr(language, 'Hide smart notes', 'স্মার্ট নোট লুকান')
                    : tr(language, 'Smart Notes', 'স্মার্ট নোট')}
                </button>
                <button
                  className="ghost-btn"
                  onClick={() => setShowChapterExam((value) => !value)}
                  type="button"
                >
                  {showChapterExam
                    ? tr(language, 'Hide chapter exam', 'অধ্যায় পরীক্ষা লুকান')
                    : tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা')}
                </button>
                <button
                  className="ghost-btn"
                  onClick={() => setShowAnimatedLessons((value) => !value)}
                  type="button"
                >
                  {showAnimatedLessons
                    ? tr(language, 'Hide animated lessons', 'অ্যানিমেটেড লেসন লুকান')
                    : tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসন')}
                </button>
              </div>
            </div>

            {showPracticeQuiz && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading practice quiz…', 'প্র্যাকটিস কুইজ লোড হচ্ছে…')}
                  </div>
                }
              >
                <PracticeQuizPanel
                  chapterId={selectedChapter.chapter_id || selectedChapter.id}
                  classCode={profile?.class?.code}
                  group={profile?.study_group}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={selectedSubject?.display_bn || selectedSubjectCode}
                  targetChapterId={selectedChapter.chapter_id || selectedChapter.id}
                  targetChapterName={selectedChapter.chapter_name || selectedChapter.name}
                />
              </Suspense>
            )}

            {showSmartNotes && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading smart notes…', 'স্মার্ট নোট লোড হচ্ছে…')}
                  </div>
                }
              >
                <SmartNotesPanel
                  altChapterId={selectedChapter.id}
                  chapterId={selectedChapter.chapter_id || selectedChapter.id}
                  chapterName={selectedChapter.chapter_name || selectedChapter.name}
                  phaseId={effectivePhaseId || null}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={selectedSubject?.display_bn || selectedSubjectCode}
                />
              </Suspense>
            )}

            {showChapterExam && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}
                  </div>
                }
              >
                <ChapterExamPanel
                  context={{
                    sessionId:
                      chapterExamLesson?.session_id ||
                      chapterExamLesson?.content_id ||
                      '',
                    lessonId:
                      chapterExamLesson?.id || '',
                    chapterId: selectedChapter.chapter_id || selectedChapter.id,
                    altChapterId: selectedChapter.id,
                    chapterName: selectedChapter.chapter_name || selectedChapter.name || '',
                    subjectCode: selectedSubjectCode,
                    subjectTitle: selectedSubject?.display_bn || selectedSubjectCode,
                    examTitle:
                      chapterExamLesson?.title ||
                      selectedChapter.chapter_name ||
                      selectedChapter.name ||
                      tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা'),
                    classCode: profile?.class?.code,
                    group: profile?.study_group,
                    lesson: chapterExamLesson ?? null,
                    siblingLessons: lessonsQuery.data ?? [],
                  }}
                  programId={selectedProgram.id}
                />
              </Suspense>
            )}

            {showAnimatedLessons && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading animated lessons…', 'অ্যানিমেটেড লেসন লোড হচ্ছে…')}
                  </div>
                }
              >
                <AnimatedLessonsPanel
                  altChapterId={selectedChapter.id}
                  chapterId={selectedChapter.chapter_id || selectedChapter.id}
                  chapterName={selectedChapter.chapter_name || selectedChapter.name || ''}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={selectedSubject?.display_bn || selectedSubjectCode}
                  watermark={
                    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
                    profile?.user?.phone ||
                    ''
                  }
                />
              </Suspense>
            )}

            {lessonsQuery.isLoading && (
              <div className="surface rounded-[2rem] p-8 text-center font-bold">
                {tr(language, 'Loading lessons…', 'লেসন লোড হচ্ছে…')}
              </div>
            )}

            {!lessonsQuery.isLoading && lessonsQuery.data?.length === 0 && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <PlayCircle className="mx-auto text-[#0284C7]" size={36} />
                <p className="mt-3 font-extrabold">
                  {tr(
                    language,
                    'No lesson was returned for this chapter yet.',
                    'এই অধ্যায়ের জন্য এখনো কোনো লেসন পাওয়া যায়নি।',
                  )}
                </p>
              </div>
            )}

            <div className="grid gap-3 lg:grid-cols-2">
              {lessonsQuery.data?.map((lesson) => {
                const completed =
                  lesson.user_activity_state?.toUpperCase() === 'COMPLETED' ||
                  lesson.user_activity_state?.toUpperCase() === 'ATTENDED'
                const live = isLessonLiveNow(lesson)
                return (
                  <button
                    className={`surface group flex items-start gap-4 rounded-[1.5rem] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl sm:p-5 ${
                      selectedLesson?.id === lesson.id ? 'ring-2 ring-[#0284C7]' : ''
                    }`}
                    key={lesson.id || `${lesson.content_id}-${lesson.start_time}`}
                    onClick={() => {
                      setSelectedLesson(lesson)
                      const context = saveLessonOpenContext({
                        lesson, programId: selectedProgram.id, phaseId: effectivePhaseId,
                        subjectCode: selectedSubjectCode,
                        subjectTitle: selectedSubject?.display_bn || selectedSubjectCode,
                        chapterId: selectedChapter.chapter_id || selectedChapter.id,
                        chapterName: selectedChapter.chapter_name || selectedChapter.name || undefined,
                      })
                      onRouteChange?.(
                        isModelTestLesson(lesson)
                          ? modelTestHash({
                              modelTestId: lesson.content_id?.trim() || lesson.id,
                              lessonId: lesson.id, title: lesson.title || undefined,
                              userActivityState: lesson.user_activity_state || undefined,
                              startTime: lesson.start_time || undefined,
                              endTime: lesson.end_time || undefined,
                            })
                          : isLessonLiveNow(lesson) && !isLessonExamExact(lesson)
                            ? liveHash(
                                lesson.live_class?.id?.trim() || lesson.content_id?.trim() || lesson.id,
                                lesson.id, lesson.title || '', lesson.subject_name || '',
                              )
                            : lessonHash(context),
                      )
                    }}
                    type="button"
                  >
                    <span
                      className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white"
                      style={{ background: lesson.color_code || '#0284C7' }}
                    >
                      {completed ? <CheckCircle2 size={23} /> : <PlayCircle size={23} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-extrabold leading-snug">
                        {lesson.title || tr(language, 'Lesson', 'লেসন')}
                      </span>
                      <span className="muted mt-2 flex flex-wrap items-center gap-2 text-sm">
                        {live && (
                          <span className="rounded-full bg-rose-500/12 px-2.5 py-1 text-xs font-extrabold text-rose-600 dark:text-rose-300">
                            LIVE
                          </span>
                        )}
                        {isLessonExam(lesson) && (
                          <span className="rounded-full bg-amber-500/12 px-2.5 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300">
                            {tr(language, 'Exam / Quiz', 'পরীক্ষা / কুইজ')}
                          </span>
                        )}
                        {!isLessonExam(lesson) && isLessonLiveClass(lesson) && (
                          <span>{lessonClassPositionLabel(lesson, language)}</span>
                        )}
                        {lesson.start_time && (
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock size={15} />
                            {new Date(lesson.start_time).toLocaleString(
                              language === 'bn' ? 'bn-BD' : 'en-GB',
                              { timeZone: 'Asia/Dhaka' },
                            )}
                          </span>
                        )}
                      </span>
                    </span>
                    <ChevronRight className="muted mt-1 shrink-0 transition group-hover:translate-x-1" />
                  </button>
                )
              })}
            </div>

            {selectedLesson &&
              !isLessonExamExact(selectedLesson) &&
              isLessonLiveNow(selectedLesson) && (
                <Suspense
                  fallback={
                    <div className="surface rounded-[2rem] p-8 text-center font-bold">
                      {tr(language, 'Loading live class...', 'লাইভ ক্লাসের তথ্য লোড হচ্ছে...')}
                    </div>
                  }
                >
                  <LiveClassPanel
                    canViewProfiles={canViewProfiles}
                    lesson={selectedLesson}
                    onClose={() => setSelectedLesson(null)}
                    studentName={
                      [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
                      tr(language, 'Student', 'শিক্ষার্থী')
                    }
                    watermark={
                      [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
                      profile?.user?.phone ||
                      ''
                    }
                  />
                </Suspense>
              )}
            {selectedLesson && isModelTestLesson(selectedLesson) && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading model test…', 'মডেল টেস্ট লোড হচ্ছে…')}
                  </div>
                }
              >
                <ModelTestPanel
                  detail={modelTestContextFromLesson(selectedLesson, {
                    programId: selectedProgram.id,
                    phaseId: effectivePhaseId,
                    subjectCode: selectedSubjectCode,
                    subjectTitle: selectedSubject?.display_bn || selectedSubjectCode,
                    subjectColor: selectedSubject?.color_code,
                  })}
                  onClose={() => setSelectedLesson(null)}
                />
              </Suspense>
            )}
            {selectedLesson && isLessonExam(selectedLesson) && !isModelTestLesson(selectedLesson) && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}
                  </div>
                }
              >
                <ChapterExamPanel
                  context={{
                    sessionId: selectedLesson.session_id || selectedLesson.content_id || '',
                    lessonId: selectedLesson.id,
                    chapterId: selectedChapter.chapter_id || selectedChapter.id,
                    altChapterId: selectedChapter.id,
                    chapterName: selectedChapter.chapter_name || selectedChapter.name || '',
                    subjectCode: selectedSubjectCode,
                    subjectTitle: selectedSubject?.display_bn || selectedSubjectCode,
                    examTitle: selectedLesson.title || tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা'),
                    classCode: profile?.class?.code,
                    group: profile?.study_group,
                    lesson: selectedLesson,
                    siblingLessons: lessonsQuery.data ?? [],
                  }}
                  programId={selectedProgram.id}
                />
              </Suspense>
            )}
            {selectedLesson && !isModelTestLesson(selectedLesson) && !isLessonExamExact(selectedLesson) && !isLessonLiveNow(selectedLesson) && resolvedLessonQuery.isLoading && (
              <div className="surface rounded-[2rem] p-8 text-center font-bold">
                {tr(language, 'Preparing lesson…', 'লেসন প্রস্তুত হচ্ছে…')}
              </div>
            )}
            {selectedLesson && !isModelTestLesson(selectedLesson) && !isLessonExamExact(selectedLesson) && !isLessonLiveNow(selectedLesson) && resolvedLessonQuery.isError && (
              <div className="surface rounded-[2rem] p-8 text-center font-bold text-rose-500">
                {resolvedLessonQuery.error instanceof Error
                  ? resolvedLessonQuery.error.message
                  : tr(language, 'Could not prepare this lesson', 'এই লেসন প্রস্তুত করা যায়নি')}
              </div>
            )}
            {resolvedLessonQuery.data && selectedLesson && !isModelTestLesson(selectedLesson) && !isLessonExamExact(selectedLesson) && !isLessonLiveNow(selectedLesson) && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading player…', 'প্লেয়ার লোড হচ্ছে…')}
                  </div>
                }
              >
                <LessonPlayer
                attachments={resolvedLessonQuery.data.attachments}
                lesson={resolvedLessonQuery.data.lesson}
                chapterId={selectedChapter.chapter_id || selectedChapter.id}
                chapterName={selectedChapter.chapter_name || selectedChapter.name}
                phaseId={effectivePhaseId}
                programId={selectedProgram.id}
                slideUrl={resolvedLessonQuery.data.slideUrl}
                subjectCode={selectedSubjectCode}
                topicVideos={resolvedLessonQuery.data.topicVideos}
                videoUrl={resolvedLessonQuery.data.videoUrl}
                watermark={
                  [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
                  profile?.user?.phone ||
                  ''
                }
                />
              </Suspense>
            )}
          </div>
        )}
        {commercePanel}
        {showSubjectFilter && (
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
            subjects={prioritySubjectsQuery.data ?? allSubjects.map((subject) => ({
              code: subject.code ?? '', color_code: subject.color_code,
              display_bn: subject.display_bn, icon: subject.icon,
            }))}
          />
        )}
      </section>
    )
  }

  return (
    <section className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-3xl font-extrabold">
            {tr(language, 'My courses', 'আমার কোর্স')}
          </h2>
          <p className="muted mt-1">
            {profile?.class?.display || className}
            {batchId ? ` • ${batchId}` : ''}
          </p>
        </div>
        <button
          className="ghost-btn inline-flex items-center gap-2"
          onClick={() => setShowEnrollments(true)}
          type="button"
        >
          <BookOpen size={18} />
          {tr(language, 'Enrollments', 'কোর্স ভর্তি')}
        </button>
      </div>

      {(programsQuery.isLoading || commerceQuery.isLoading) && (
        <div className="surface rounded-[2rem] p-10 text-center font-bold">
          {tr(language, 'Loading courses…', 'কোর্স লোড হচ্ছে…')}
        </div>
      )}

      {programsQuery.isError && (
        <div className="surface rounded-[2rem] p-8 text-center">
          <p className="font-extrabold text-rose-500">
            {programsQuery.error instanceof Error
              ? programsQuery.error.message
              : tr(
                  language,
                  'Could not load course list. Please check your internet connection and try again.',
                  'কোর্স তালিকা লোড করা যায়নি। ইন্টারনেট সংযোগ যাচাই করে আবার চেষ্টা করুন।',
                )}
          </p>
          <button className="ghost-btn mt-5" onClick={() => programsQuery.refetch()} type="button">
            {tr(language, 'Try again', 'আবার চেষ্টা করুন')}
          </button>
        </div>
      )}

      {!programsQuery.isLoading && activePrograms.length === 0 && (
        <div className="surface rounded-[2rem] p-8 text-center">
          <LockKeyhole className="mx-auto text-[#0284C7]" size={36} />
          <h3 className="font-display mt-4 text-xl font-extrabold">
            {tr(language, 'No unlocked course yet', 'এখনো কোনো আনলকড কোর্স নেই')}
          </h3>
          <p className="muted mx-auto mt-2 max-w-md">
            {tr(
              language,
              'Courses approved or unlocked by admin will appear here.',
              'অ্যাডমিন অনুমোদন বা আনলক করলে কোর্স এখানে দেখা যাবে।',
            )}
          </p>
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {activePrograms.map((program) => {
          const detail = courseCommerceDetail(
            commerceQuery.data,
            program.id,
            program.title_bn,
            language,
          )
          const nextAmount =
            detail.nextInstallmentAmount > 0
              ? detail.nextInstallmentAmount
              : detail.dueAmount
          const remainingTrial = remainingTrialTimeText(detail.trialEndsAt, language)
          return (
            <article
              className="surface group overflow-hidden rounded-[2rem] shadow-sm transition hover:-translate-y-1 hover:shadow-2xl"
              key={program.id}
            >
              <button
                className="block w-full text-left"
                onClick={() => { setSelectedProgram(program); onRouteChange?.(courseHash(program.id)) }}
                type="button"
              >
                {program.banner_url ? (
                  <img alt="" className="h-44 w-full object-cover" src={program.banner_url} />
                ) : (
                  <div className="h-44 bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6]" />
                )}
                <div className="p-5 pb-0">
                  <span className="rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-extrabold text-emerald-600 dark:text-emerald-300">
                    {detail.isTrialCurrentlyActive
                      ? tr(language, 'Free Trial Active', 'ফ্রি ট্রায়াল চলমান')
                      : accessLabel('ACTIVE', language)}
                  </span>
                  {!detail.isTrialCurrentlyActive && detail.dueAmount > 0 && (
                    <span className="ml-2 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300">
                      {tr(language, 'Installment', 'কিস্তি চলমান')}
                    </span>
                  )}
                  {!detail.isTrialCurrentlyActive &&
                    detail.dueAmount <= 0 &&
                    detail.totalPrice > 0 && (
                      <span className="ml-2 rounded-full bg-sky-500/15 px-3 py-1 text-xs font-extrabold text-sky-600 dark:text-sky-300">
                        {tr(language, 'Paid in Full', 'পরিশোধিত')}
                      </span>
                    )}
                  <h3 className="font-display mt-3 text-xl font-extrabold leading-snug">
                    {programTitle(program)}
                  </h3>
                  <p className="muted mt-2 text-sm">
                    {program.subjects?.length ?? 0} {tr(language, 'subjects', 'বিষয়')}
                  </p>
                </div>
              </button>
              <div className="p-5 pt-4">
                {detail.isTrialCurrentlyActive ? (
                  <>
                    <p className="text-sm font-extrabold text-violet-600 dark:text-violet-300">
                      {remainingTrial
                        ? tr(
                            language,
                            `Free trial unlocked • ${remainingTrial}`,
                            `ফ্রি ট্রায়ালে আনলক আছে • ${remainingTrial}`,
                          )
                        : tr(language, 'Free trial unlocked', 'ফ্রি ট্রায়ালে আনলক আছে')}
                    </p>
                    {detail.totalPrice > 0 && (
                      <button
                        className="mt-3 w-full rounded-xl bg-[#4ADE80] px-3 py-2.5 font-extrabold text-[#064E3B] transition hover:brightness-105"
                        onClick={() => setCommerceProgram(program)}
                        type="button"
                      >
                        {tr(
                          language,
                          `Buy Full Course (${formatTakaBn(detail.totalPrice, language)})`,
                          `পূর্ণ মেয়াদে কিনুন (${formatTakaBn(detail.totalPrice, language)})`,
                        )}
                      </button>
                    )}
                  </>
                ) : detail.dueAmount > 0 ? (
                  <>
                    <div className="flex items-center justify-between gap-2 text-sm font-extrabold">
                      <span className="truncate text-emerald-600 dark:text-emerald-300">
                        {tr(
                          language,
                          `Paid: ${formatTakaBn(detail.paidAmount, language)} / ${formatTakaBn(detail.totalPrice, language)}`,
                          `পরিশোধিত: ${formatTakaBn(detail.paidAmount, language)} / ${formatTakaBn(detail.totalPrice, language)}`,
                        )}
                      </span>
                      <span className="shrink-0 text-rose-500 dark:text-rose-300">
                        {tr(
                          language,
                          `Due: ${formatTakaBn(detail.dueAmount, language)}`,
                          `বকেয়া: ${formatTakaBn(detail.dueAmount, language)}`,
                        )}
                      </span>
                    </div>
                    {detail.hasPendingInstallmentPayment ? (
                      <p className="mt-3 rounded-[10px] bg-amber-500/20 px-2.5 py-2 text-center text-xs font-extrabold text-amber-700 dark:text-amber-200">
                        {tr(
                          language,
                          `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
                          `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
                        )}
                      </p>
                    ) : (
                      <button
                        className="mt-3 w-full rounded-xl bg-[#FBBF24] px-3 py-2.5 font-extrabold text-[#0F172A] transition hover:brightness-105"
                        onClick={() => setCommerceProgram(program)}
                        type="button"
                      >
                        {tr(
                          language,
                          `Pay Next Installment (${formatTakaBn(nextAmount, language)})`,
                          `পরবর্তী কিস্তি দিন (${formatTakaBn(nextAmount, language)})`,
                        )}
                      </button>
                    )}
                  </>
                ) : null}
              </div>
            </article>
          )
        })}
      </div>

      {lockedPrograms.length > 0 && (
        <div>
          <h3 className="font-display mb-4 text-2xl font-extrabold">
            {tr(language, 'More courses', 'আরও কোর্স')}
          </h3>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {lockedPrograms.map((program) => {
              const state = resolveCourseAccessState(
                commerceQuery.data,
                program.id,
                program.title_bn,
              )
              return (
                <article
                  className="surface overflow-hidden rounded-[2rem] shadow-sm"
                  key={program.id}
                >
                  <div className="relative">
                    {program.banner_url ? (
                      <img
                        alt=""
                        className="h-44 w-full object-cover opacity-80"
                        src={program.banner_url}
                      />
                    ) : (
                      <div className="h-44 bg-gradient-to-br from-[#111C2D] to-[#1A283F]" />
                    )}
                    <span className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-black/45 text-white backdrop-blur">
                      <LockKeyhole size={19} />
                    </span>
                  </div>
                  <div className="p-5">
                    <span className="rounded-full bg-amber-500/12 px-3 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300">
                      {accessLabel(state, language)}
                    </span>
                    <h4 className="font-display mt-3 text-lg font-extrabold leading-snug">
                      {programTitle(program)}
                    </h4>
                    <button
                      className="primary-btn mt-4"
                      onClick={() => setCommerceProgram(program)}
                      type="button"
                    >
                      {state === 'LOCKED_BLURRED'
                        ? tr(language, 'Get course access', 'কোর্সে অ্যাক্সেস পান')
                        : state === 'ACCESS_REQUESTED'
                          ? tr(language, 'View request status', 'রিকোয়েস্টের অবস্থা দেখুন')
                          : state === 'PAYMENT_PENDING'
                            ? tr(language, 'View payment status', 'পেমেন্টের অবস্থা দেখুন')
                            : tr(language, 'Buy / pay installment', 'কিনুন / কিস্তি পরিশোধ করুন')}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}

      {commercePanel}

      {showEnrollments && (
        <Suspense fallback={null}>
          <CourseEnrollmentDetailsPanel
            batchId={batchId}
            className={className}
            group={profile?.study_group}
            vendor="BD"
            onChanged={() => {
              void commerceQuery.refetch()
              void programsQuery.refetch()
            }}
            onClose={() => setShowEnrollments(false)}
            phone={profile?.user?.phone}
            studentName={
              [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
              tr(language, 'Student', 'শিক্ষার্থী')
            }
            userId={userId}
          />
        </Suspense>
      )}
    </section>
  )
}
