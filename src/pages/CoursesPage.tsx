import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, BookOpen, CalendarClock, CheckCircle2, ChevronRight, Clapperboard, ClipboardList, LayoutGrid, ListChecks, LockKeyhole, NotebookTabs, PlayCircle, Radio, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import {
  courseCommerceDetail,
  fetchAcademicPrograms,
  fetchAcademicSubjects,
  fetchCourseCommerceStatus,
  fetchPhaseWiseChapters,
  fetchProgramChapters,
  fetchProgramPhases,
  formatSyllabusBatchId,
  formatTakaBn,
  isCourseActivelyUnlocked,
  remainingTrialTimeText,
  resolveCourseAccessState,
  toLocalizedDigits,
  type AcademicChapter,
  type EnrolledProgram,
  type OtherProgram,
  resolveCurrentPhase,
} from '../lib/courses'
import {
  examSessionId,
  fetchChapterLessons,
  isLessonExam,
  markLessonCompletedInCache,
  resolveLesson,
  type StudentLessonItem,
} from '../lib/lessons'
import { getCompletedLessonIds, markLessonCompleted } from '../lib/db'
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
  isLessonLiveNow,
  isLessonUpcoming,
  parseIsoToDhakaMillis,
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


type LessonFilterKey = 'all' | 'live' | 'upcoming' | 'recorded' | 'exams'
type ShortcutKey = 'quiz' | 'notes' | 'animated'

/**
 * ChapterLessonsScreen partition: exam = isLessonExam (model tests included),
 * live/upcoming/recorded only for non-exam lessons.
 */
function lessonFilterBucket(lesson: StudentLessonItem): Exclude<LessonFilterKey, 'all'> {
  if (isLessonExam(lesson)) return 'exams'
  if (isLessonLiveNow(lesson)) return 'live'
  if (isLessonUpcoming(lesson)) return 'upcoming'
  return 'recorded'
}

type LessonCardState =
  | 'exam-live' | 'exam-upcoming' | 'exam-done' | 'practice-exam'
  | 'live' | 'upcoming' | 'recorded-done' | 'recorded'

interface LessonCardMeta {
  state: LessonCardState
  badge: string
  action: string
  description: string
  color: string
  live: boolean
}

/**
 * ChapterLessonItemCard state system. Badge precedence:
 * exam-live > exam-upcoming > exam-done > practice-exam > live > upcoming >
 * recorded-done > recorded. Exact Android EN/BN labels and actions.
 */
function lessonCardMeta(
  lesson: StudentLessonItem,
  completed: boolean,
  language: 'bn' | 'en',
): LessonCardMeta {
  const exam = isLessonExam(lesson)
  const model = isModelTestLesson(lesson)
  const liveNow = isLessonLiveNow(lesson)
  const upcoming = isLessonUpcoming(lesson)
  const state: LessonCardState =
    exam && liveNow ? 'exam-live'
    : exam && upcoming ? 'exam-upcoming'
    : exam && completed ? 'exam-done'
    : exam ? 'practice-exam'
    : liveNow ? 'live'
    : upcoming ? 'upcoming'
    : completed ? 'recorded-done'
    : 'recorded'
  const table: Record<LessonCardState, Omit<LessonCardMeta, 'state' | 'live'>> = {
    'exam-live': {
      badge: tr(language, 'Live Exam', 'লাইভ এক্সাম'),
      action: tr(language, 'Take Exam', 'পরীক্ষা দিন'),
      description: model
        ? tr(language, 'Model test is live now. Join before time runs out.', 'মডেল টেস্ট এখন লাইভ। সময় শেষ হওয়ার আগেই অংশ নিন।')
        : tr(language, 'Live exam is running now. Join before time runs out.', 'লাইভ এক্সাম চলছে। সময় শেষ হওয়ার আগেই অংশ নিন।'),
      color: '#E11D48',
    },
    'exam-upcoming': {
      badge: tr(language, 'Upcoming Exam', 'আপকামিং এক্সাম'),
      action: tr(language, 'Upcoming', 'আপকামিং'),
      description: model
        ? tr(language, 'Model test is scheduled. Be ready at the start time.', 'মডেল টেস্ট নির্ধারিত আছে। শুরুর সময়ে প্রস্তুত থাকুন।')
        : tr(language, 'Exam is scheduled. Be ready at the start time.', 'এক্সাম নির্ধারিত আছে। শুরুর সময়ে প্রস্তুত থাকুন।'),
      color: '#F59E0B',
    },
    'exam-done': {
      badge: tr(language, 'Exam • Done', 'রেকর্ড এক্সাম • সম্পন্ন'),
      action: tr(language, 'Review', 'রিভিউ ও প্র্যাকটিস'),
      description: model
        ? tr(language, 'You completed this model test. Review your answers and practice again.', 'তুমি এই মডেল টেস্ট সম্পন্ন করেছো। উত্তর রিভিউ করে আবার প্র্যাকটিস করো।')
        : tr(language, 'You completed this exam. Review your answers and practice again.', 'তুমি এই এক্সাম সম্পন্ন করেছো। উত্তর রিভিউ করে আবার প্র্যাকটিস করো।'),
      color: '#10B981',
    },
    'practice-exam': {
      badge: tr(language, 'Practice Exam', 'রেকর্ড এক্সাম'),
      action: tr(language, 'Practice', 'অনুশীলন করুন'),
      description: model
        ? tr(language, 'Practice this model test anytime to check your preparation.', 'প্রস্তুতি যাচাই করতে যেকোনো সময় এই মডেল টেস্ট প্র্যাকটিস করো।')
        : tr(language, 'Practice this exam anytime to check your preparation.', 'প্রস্তুতি যাচাই করতে যেকোনো সময় এই এক্সাম প্র্যাকটিস করো।'),
      color: '#8B5CF6',
    },
    live: {
      badge: tr(language, 'Live Class', 'লাইভ ক্লাস'),
      action: tr(language, 'Join Live', 'লাইভে যোগ দিন'),
      description: tr(language, 'Class is live now. Join and learn with your teacher.', 'ক্লাস এখন লাইভ। যোগ দিয়ে শিক্ষকের সাথে শেখো।'),
      color: '#E11D48',
    },
    upcoming: {
      badge: tr(language, 'Upcoming', 'আপকামিং ক্লাস'),
      action: tr(language, 'Upcoming', 'আপকামিং ক্লাস'),
      description: tr(language, 'Class is scheduled. Join at the start time.', 'ক্লাস নির্ধারিত আছে। শুরুর সময়ে যোগ দাও।'),
      color: '#F59E0B',
    },
    'recorded-done': {
      badge: tr(language, 'Recorded • Done', 'রেকর্ড ক্লাস • সম্পন্ন'),
      action: tr(language, 'Watch', 'রেকর্ড • দেখুন'),
      description: tr(language, 'You completed this class. Watch again anytime to revise.', 'তুমি এই ক্লাস সম্পন্ন করেছো। রিভিশনের জন্য আবার দেখো।'),
      color: '#10B981',
    },
    recorded: {
      badge: tr(language, 'Recorded', 'রেকর্ড ক্লাস'),
      action: tr(language, 'Watch', 'রেকর্ড • দেখুন'),
      description: tr(language, 'Watch the recorded class anytime at your own pace.', 'নিজের গতিতে যেকোনো সময় রেকর্ড ক্লাসটি দেখো।'),
      color: '#0284C7',
    },
  }
  return { state, live: state === 'exam-live' || state === 'live', ...table[state] }
}

/** dd MMM yyyy hh:mm a in Asia/Dhaka from live_class.start_time || start_time. */
function formatLessonCardDate(lesson: StudentLessonItem, language: 'bn' | 'en'): string {
  const raw = lesson.live_class?.start_time || lesson.start_time
  if (!raw?.trim()) return ''
  const ms = parseIsoToDhakaMillis(raw) ?? Date.parse(raw)
  if (!Number.isFinite(ms)) return ''
  const parts = new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(ms))
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const hour = get('hour').padStart(2, '0')
  return `${get('day')} ${get('month')} ${get('year')} ${hour}:${get('minute')} ${get('dayPeriod')}`.trim()
}

function isLessonCompletedLocally(lesson: StudentLessonItem, completedIds: Set<string>): boolean {
  const server = lesson.user_activity_state?.toUpperCase()
  if (server === 'COMPLETED' || server === 'ATTENDED') return true
  return (
    completedIds.has(lesson.id) ||
    (lesson.content_id != null && completedIds.has(lesson.content_id)) ||
    (lesson.live_class?.id != null && completedIds.has(lesson.live_class.id))
  )
}

/** Opening a lesson renders exactly one destination: model > exam > live > player. */
function lessonRoute(lesson: StudentLessonItem | null): 'model' | 'exam' | 'live' | 'player' | null {
  if (!lesson) return null
  if (isModelTestLesson(lesson)) return 'model'
  if (isLessonExam(lesson)) return 'exam'
  if (isLessonLiveNow(lesson)) return 'live'
  return 'player'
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
  // ChapterFeatureShortcuts: exactly one shortcut panel open at a time.
  const [openShortcut, setOpenShortcut] = useState<ShortcutKey | null>(null)
  const [lessonFilter, setLessonFilter] = useState<LessonFilterKey>('all')
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set())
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

  // Program switch/back (and locked-program eviction) clears every
  // downstream selection: phase, subject, chapter, lesson, panels, model.
  const resetDownstream = () => {
    setSelectedPhaseId('')
    setSelectedSubjectCode('')
    setSelectedChapter(null)
    setSelectedLesson(null)
    setOpenShortcut(null)
    setLessonFilter('all')
    setModelTestDashboard(null)
    setModelTestDetail(null)
    setDashboardClassLesson(null)
    setShowSubjectFilter(false)
  }

  // Local completed ids (Room completed_items ∪ session set on Android).
  useEffect(() => {
    let cancelled = false
    void getCompletedLessonIds()
      .then((ids) => { if (!cancelled) setCompletedIds(ids) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [selectedChapter?.id])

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
    selectedPhaseId || resolveCurrentPhase(phasesQuery.data ?? [])?.id || ''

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
  // Phaseless programs load chapters via AcademicProgramChapters once the
  // phases query has settled with no phase; phased programs keep
  // PhaseWiseChapters. Never guess phaseless while phases are loading.
  const chaptersQuery = useQuery({
    queryKey: [
      'program-chapters',
      selectedProgram?.id,
      effectivePhaseId,
      selectedSubjectCode,
    ],
    enabled: Boolean(
      selectedProgram?.id &&
        selectedSubjectCode &&
        (effectivePhaseId || phasesQuery.isSuccess),
    ),
    queryFn: () =>
      effectivePhaseId
        ? fetchPhaseWiseChapters(selectedProgram!.id, effectivePhaseId, selectedSubjectCode)
        : fetchProgramChapters(selectedProgram!.id, selectedSubjectCode),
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
    enabled: lessonRoute(selectedLesson) === 'player',
    queryFn: () =>
      resolveLesson(
        selectedLesson!,
        selectedChapter?.chapter_id || selectedChapter?.id || null,
      ),
  })

  const allLessons = lessonsQuery.data ?? []
  const lessonCounts: Record<LessonFilterKey, number> = {
    all: allLessons.length,
    live: 0,
    upcoming: 0,
    recorded: 0,
    exams: 0,
  }
  for (const lesson of allLessons) lessonCounts[lessonFilterBucket(lesson)] += 1
  const filteredLessons =
    lessonFilter === 'all'
      ? allLessons
      : allLessons.filter((lesson) => lessonFilterBucket(lesson) === lessonFilter)
  const showChapterTools =
    !lessonsQuery.isLoading && !lessonsQuery.isError && allLessons.length > 0
  const selectedRoute = lessonRoute(selectedLesson)
  const dashboardRoute = lessonRoute(dashboardClassLesson)
  const filterSectionTitle: Record<LessonFilterKey, string> = {
    all: tr(language, 'All Lessons', 'সব লেসন'),
    live: tr(language, 'Live Classes', 'লাইভ ক্লাস'),
    upcoming: tr(language, 'Upcoming Classes', 'আপকামিং ক্লাস'),
    recorded: tr(language, 'Recorded Classes', 'রেকর্ড ক্লাস'),
    exams: tr(language, 'Exams', 'এক্সাম'),
  }
  const filterEmptyText: Record<LessonFilterKey, string> = {
    all: tr(language, 'No classes or lectures found in this chapter', 'এই অধ্যায়ে কোনো ক্লাস বা লেকচার পাওয়া যায়নি'),
    live: tr(language, 'No live class in this chapter right now', 'এই অধ্যায়ে এখন কোনো লাইভ ক্লাস নেই'),
    upcoming: tr(language, 'No upcoming class in this chapter', 'এই অধ্যায়ে কোনো আপকামিং ক্লাস নেই'),
    recorded: tr(language, 'No recorded class in this chapter', 'এই অধ্যায়ে কোনো রেকর্ড ক্লাস নেই'),
    exams: tr(language, 'No exam in this chapter', 'এই অধ্যায়ে কোনো এক্সাম নেই'),
  }
  const dashboardClassQuery = useQuery({
    queryKey: ['dashboard-class-lesson', dashboardClassLesson?.id, dashboardClassLesson?.content_id],
    enabled: dashboardRoute === 'player',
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

  // Locked safety: once commerce has loaded, a selected program that is no
  // longer actively unlocked loses its selection and all downstream state.
  useEffect(() => {
    if (!selectedProgram) return
    if (!programsQuery.isSuccess || !commerceQuery.isSuccess) return
    if (activePrograms.some((program) => program.id === selectedProgram.id)) return
    setSelectedProgram(null)
    resetDownstream()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProgram, activePrograms, programsQuery.isSuccess, commerceQuery.isSuccess])

  useEffect(() => {
    if (!routeContext || routeContext.nonce === appliedRouteNonceRef.current) return
    if (programsQuery.isLoading || commerceQuery.isLoading) return
    appliedRouteNonceRef.current = routeContext.nonce
    // No fallback to another course: a locked/unknown deep link stays locked.
    const program = activePrograms.find((item) => item.id === routeContext.programId)
    if (!program) return
    resetDownstream()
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
            resetDownstream()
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
                  resetDownstream()
                  setSelectedPhaseId(phase.id)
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

        {!subjectsQuery.isLoading && subjectsQuery.isError && (
          <div className="surface rounded-[2rem] p-8 text-center">
            <p className="font-bold text-rose-500">
              {subjectsQuery.error instanceof Error
                ? subjectsQuery.error.message
                : tr(language, 'Could not load subjects', 'বিষয় লোড করা যায়নি')}
            </p>
            <button
              className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
              onClick={() => void subjectsQuery.refetch()}
              type="button"
            >
              <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
            </button>
          </div>
        )}

        {!subjectsQuery.isLoading && !subjectsQuery.isError && subjects.length === 0 && (
          <div className="surface rounded-[2rem] p-8 text-center">
            <BookOpen className="mx-auto text-[#0284C7]" size={36} />
            <p className="mt-3 font-extrabold">
              {tr(language, 'No subjects found', 'কোনো বিষয় পাওয়া যায়নি')}
            </p>
            <button
              className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
              onClick={() => void subjectsQuery.refetch()}
              type="button"
            >
              <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
            </button>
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
            setOpenShortcut(null)
                  setLessonFilter('all')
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
              onOpenClassLesson={(lesson) => { setSelectedLesson(null); setDashboardClassLesson(lesson) }}
              onShortcut={() => { setModelTestDashboard(null); setModelTestDetail(null) }}
            />
          </Suspense>
        )}

        {dashboardClassLesson && dashboardRoute === 'model' && (
          <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading model test…', 'মডেল টেস্ট লোড হচ্ছে…')}</div>}>
            <ModelTestPanel detail={modelTestContextFromLesson(dashboardClassLesson, { programId: selectedProgram.id, phaseId: effectivePhaseId, subjectCode: selectedSubjectCode, subjectTitle: selectedSubject?.display_bn || selectedSubjectCode, subjectColor: selectedSubject?.color_code })} onClose={() => setDashboardClassLesson(null)} />
          </Suspense>
        )}
        {dashboardClassLesson && dashboardRoute === 'exam' && (
          <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}</div>}>
            <ChapterExamPanel context={{ sessionId: examSessionId(dashboardClassLesson), lessonId: dashboardClassLesson.id, chapterId: dashboardClassLesson.chapter_id || dashboardClassLesson.live_class?.chapter_id || '', altChapterId: dashboardClassLesson.live_class?.chapter_id || dashboardClassLesson.chapter_id || '', chapterName: dashboardClassLesson.chapter_name || dashboardClassLesson.live_class?.chapter_name || '', subjectCode: dashboardClassLesson.subject_id || dashboardClassLesson.live_class?.subject_id || selectedSubjectCode, subjectTitle: dashboardClassLesson.subject_name || dashboardClassLesson.live_class?.subject_name || selectedSubject?.display_bn || selectedSubjectCode, examTitle: dashboardClassLesson.title || tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা'), classCode: profile?.class?.code, group: profile?.study_group, lesson: dashboardClassLesson, siblingLessons: lessonsQuery.data ?? [] }} programId={selectedProgram.id} />
          </Suspense>
        )}
        {dashboardClassLesson && dashboardRoute === 'live' && (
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
        {dashboardClassLesson && dashboardRoute === 'player' && dashboardClassQuery.isLoading && (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Preparing lesson…', 'লেসন প্রস্তুত হচ্ছে…')}</div>
        )}
        {dashboardClassLesson && dashboardRoute === 'player' && dashboardClassQuery.isError && (
          <div className="surface rounded-[2rem] p-8 text-center font-bold text-rose-500">
            {dashboardClassQuery.error instanceof Error ? dashboardClassQuery.error.message : tr(language, 'Could not prepare this lesson', 'এই লেসন প্রস্তুত করা যায়নি')}
          </div>
        )}
        {dashboardClassLesson && dashboardRoute === 'player' && dashboardClassQuery.data && (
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
                <button
                  className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
                  onClick={() => void chaptersQuery.refetch()}
                  type="button"
                >
                  <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
              </div>
            )}
            {!chaptersQuery.isLoading && !chaptersQuery.isError && chaptersQuery.data?.length === 0 && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <BookOpen className="mx-auto text-[#0284C7]" size={36} />
                <p className="mt-3 font-extrabold">
                  {tr(language, 'No chapters found', 'কোনো অধ্যায় পাওয়া যায়নি')}
                </p>
                <button
                  className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
                  onClick={() => void chaptersQuery.refetch()}
                  type="button"
                >
                  <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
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
                    setDashboardClassLesson(null)
                    setModelTestDetail(null)
            setOpenShortcut(null)
                    setLessonFilter('all')
                    onRouteChange?.(chapterHash(selectedProgram.id, selectedSubjectCode, chapter.chapter_id || chapter.id))
                  }}
                  type="button"
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/12 font-display font-extrabold text-[#0284C7]">
                    {toLocalizedDigits(chapter.chapter_no ?? chapter.no ?? index + 1, language)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate font-extrabold">
                      {chapter.chapter_name || chapter.name || tr(language, 'Chapter', 'অধ্যায়')}
                    </h4>
                    <p className="muted text-sm">
                      {toLocalizedDigits(chapter.class_counter ?? 0, language)} {tr(language, 'classes', 'ক্লাস')} •{' '}
                      {toLocalizedDigits(chapter.exam_counter ?? 0, language)} {tr(language, 'exams', 'পরীক্ষা')}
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
            <div>
              <p className="text-sm font-extrabold uppercase tracking-wide text-[#0284C7]">
                {selectedSubject?.display_bn || selectedSubjectCode}
              </p>
              <h3 className="font-display mt-1 text-2xl font-extrabold">
                {selectedChapterDisplayName ||
                  tr(language, 'Chapter lessons', 'অধ্যায়ের লেসন')}
              </h3>
            </div>

            {/* ChapterFeatureShortcuts: exactly 3 equal cards, one panel open
                at a time. Hidden while lessons load or the chapter is empty. */}
            {showChapterTools && (
              <div className="grid grid-cols-3 gap-2 sm:gap-3">
                {(
                  [
                    {
                      key: 'quiz' as ShortcutKey,
                      color: '#10B981',
                      icon: ListChecks,
                      title: tr(language, 'Quiz & Exam', 'কুইজ এবং এক্সাম'),
                      subtitle: tr(language, 'Practice', 'অনুশীলন'),
                    },
                    {
                      key: 'notes' as ShortcutKey,
                      color: '#F59E0B',
                      icon: NotebookTabs,
                      title: tr(language, 'E-Book', 'ই-বুক'),
                      subtitle: tr(language, 'Notes', 'নোটস'),
                    },
                    {
                      key: 'animated' as ShortcutKey,
                      color: '#8B5CF6',
                      icon: Clapperboard,
                      title: tr(language, 'Animated', 'অ্যানিমেটেড'),
                      subtitle: tr(language, 'Lessons', 'লেসনস'),
                    },
                  ]
                ).map((shortcut) => {
                  const Icon = shortcut.icon
                  const active = openShortcut === shortcut.key
                  return (
                    <button
                      aria-expanded={active}
                      className="rounded-[1.25rem] p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg sm:p-5"
                      key={shortcut.key}
                      onClick={() =>
                        setOpenShortcut((value) => (value === shortcut.key ? null : shortcut.key))
                      }
                      style={
                        active
                          ? { background: shortcut.color, color: '#fff' }
                          : {
                              background: `${shortcut.color}14`,
                              border: `1px solid ${shortcut.color}40`,
                            }
                      }
                      type="button"
                    >
                      <span
                        className="grid h-10 w-10 place-items-center rounded-2xl text-white sm:h-12 sm:w-12"
                        style={{ background: active ? 'rgba(255,255,255,0.22)' : shortcut.color }}
                      >
                        <Icon size={22} />
                      </span>
                      <span className="mt-3 block text-[13px] font-extrabold leading-tight sm:text-base">
                        {shortcut.title}
                      </span>
                      <span
                        className={`mt-0.5 block text-xs font-bold sm:text-sm ${active ? 'text-white/85' : 'muted'}`}
                      >
                        {shortcut.subtitle}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {showChapterTools && openShortcut === 'quiz' && (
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

            {showChapterTools && openShortcut === 'notes' && (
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

            {showChapterTools && openShortcut === 'animated' && (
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

            {/* ChapterFilterTabs: All/Live/Upcoming/Recorded/Exams with counts. */}
            {showChapterTools && (
              <div>
                <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                  {(
                    [
                      { key: 'all' as LessonFilterKey, icon: LayoutGrid, label: tr(language, 'All', 'সব') },
                      { key: 'live' as LessonFilterKey, icon: Radio, label: tr(language, 'Live', 'লাইভ') },
                      { key: 'upcoming' as LessonFilterKey, icon: CalendarClock, label: tr(language, 'Upcoming', 'আপকামিং') },
                      { key: 'recorded' as LessonFilterKey, icon: PlayCircle, label: tr(language, 'Recorded', 'রেকর্ড') },
                      { key: 'exams' as LessonFilterKey, icon: ClipboardList, label: tr(language, 'Exams', 'এক্সাম') },
                    ]
                  ).map((tab) => {
                    const Icon = tab.icon
                    const active = lessonFilter === tab.key
                    return (
                      <button
                        aria-pressed={active}
                        className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-extrabold transition ${
                          active
                            ? 'bg-gradient-to-r from-[#0284C7] to-[#00B4D8] text-white shadow-lg shadow-sky-500/20'
                            : 'surface'
                        }`}
                        key={tab.key}
                        onClick={() => setLessonFilter(tab.key)}
                        type="button"
                      >
                        <Icon size={16} />
                        {tab.label}
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${
                            active ? 'bg-white/20 text-white' : 'bg-sky-500/12 text-[#0284C7]'
                          }`}
                        >
                          {toLocalizedDigits(lessonCounts[tab.key], language)}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <h4 className="font-display mt-4 text-xl font-extrabold">
                  {filterSectionTitle[lessonFilter]}{' '}
                  <span className="muted text-base font-bold">
                    ({toLocalizedDigits(lessonCounts[lessonFilter], language)})
                  </span>
                </h4>
              </div>
            )}

            {lessonsQuery.isLoading && (
              <div aria-hidden className="grid gap-3 lg:grid-cols-2">
                {[0, 1, 2, 3].map((index) => (
                  <div className="shimmer-box h-40 rounded-[1.5rem]" key={index} />
                ))}
              </div>
            )}

            {!lessonsQuery.isLoading && lessonsQuery.isError && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <p className="font-bold text-rose-500">
                  {lessonsQuery.error instanceof Error
                    ? lessonsQuery.error.message
                    : tr(language, 'Could not load lessons', 'লেসন লোড করা যায়নি')}
                </p>
                <button
                  className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
                  onClick={() => void lessonsQuery.refetch()}
                  type="button"
                >
                  <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
              </div>
            )}

            {!lessonsQuery.isLoading && !lessonsQuery.isError && allLessons.length === 0 && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <PlayCircle className="mx-auto text-[#0284C7]" size={36} />
                <p className="mt-3 font-extrabold">
                  {tr(
                    language,
                    'No classes or lectures found in this chapter',
                    'এই অধ্যায়ে কোনো ক্লাস বা লেকচার পাওয়া যায়নি',
                  )}
                </p>
                <button
                  className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
                  onClick={() => void lessonsQuery.refetch()}
                  type="button"
                >
                  <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
              </div>
            )}

            {showChapterTools && filteredLessons.length === 0 && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <PlayCircle className="mx-auto text-[#0284C7]" size={36} />
                <p className="mt-3 font-extrabold">{filterEmptyText[lessonFilter]}</p>
                <button
                  className="ghost-btn mx-auto mt-5"
                  onClick={() => setLessonFilter('all')}
                  type="button"
                >
                  {tr(language, 'View all', 'সব দেখুন')}
                </button>
              </div>
            )}

            <div className="grid gap-3 lg:grid-cols-2">
              {filteredLessons.map((lesson) => {
                const completed = isLessonCompletedLocally(lesson, completedIds)
                const meta = lessonCardMeta(lesson, completed, language)
                const dateText = formatLessonCardDate(lesson, language)
                const StateIcon =
                  meta.state === 'exam-live' || meta.state === 'practice-exam' || meta.state === 'exam-done'
                    ? ClipboardList
                    : meta.state === 'live'
                      ? Radio
                      : meta.state === 'upcoming' || meta.state === 'exam-upcoming'
                        ? CalendarClock
                        : PlayCircle
                return (
                  <button
                    className={`surface group w-full rounded-[1.5rem] p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl sm:p-5 ${
                      selectedLesson?.id === lesson.id ? 'ring-2 ring-[#0284C7]' : ''
                    }`}
                    key={lesson.id || `${lesson.content_id}-${lesson.start_time}`}
                    onClick={() => {
                      // Non-exam, non-model lessons are marked completed
                      // locally the moment they are opened.
                      if (!isLessonExam(lesson) && !isModelTestLesson(lesson)) {
                        void markLessonCompleted({
                          itemId: lesson.id,
                          title: lesson.title ?? '',
                          subjectId: selectedSubjectCode,
                          programId: selectedProgram.id,
                          chapterId: selectedChapter.chapter_id || selectedChapter.id,
                        }).catch(() => undefined)
                        markLessonCompletedInCache(lesson.id)
                        setCompletedIds((previous) => {
                          const next = new Set(previous)
                          next.add(lesson.id)
                          if (lesson.content_id) next.add(lesson.content_id)
                          if (lesson.live_class?.id) next.add(lesson.live_class.id)
                          return next
                        })
                      }
                      setDashboardClassLesson(null)
                      setModelTestDashboard(null)
                      setModelTestDetail(null)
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
                          : isLessonLiveNow(lesson) && !isLessonExam(lesson)
                            ? liveHash(
                                lesson.live_class?.id?.trim() || lesson.content_id?.trim() || lesson.id,
                                lesson.id, lesson.title || '', lesson.subject_name || '',
                              )
                            : lessonHash(context),
                      )
                    }}
                    style={{ borderColor: `${meta.color}59` }}
                    type="button"
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold"
                        style={{ background: `${meta.color}1F`, color: meta.color }}
                      >
                        {meta.live && (
                          <span
                            aria-hidden
                            className="h-2 w-2 animate-pulse rounded-full"
                            style={{ background: meta.color }}
                          />
                        )}
                        {meta.badge}
                      </span>
                      {completed && (
                        <CheckCircle2
                          aria-label={tr(language, 'Completed', 'সম্পন্ন')}
                          className="shrink-0 text-[#10B981]"
                          size={22}
                        />
                      )}
                    </span>
                    <span className="mt-3 flex items-start gap-3.5">
                      <span
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-white"
                        style={{ background: meta.color }}
                      >
                        <StateIcon size={23} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 font-extrabold leading-snug">
                          {lesson.title?.trim() || tr(language, 'Class Lecture', 'ক্লাস লেকচার')}
                        </span>
                        {dateText && (
                          <span className="muted mt-1.5 flex items-center gap-1.5 text-sm font-semibold">
                            <CalendarClock size={15} />
                            {dateText}
                          </span>
                        )}
                      </span>
                      <ChevronRight className="muted mt-1 shrink-0 transition group-hover:translate-x-1" />
                    </span>
                    <span
                      className="mt-4 flex items-center justify-between gap-3 rounded-2xl p-3"
                      style={{ background: `${meta.color}14` }}
                    >
                      <span className="muted min-w-0 flex-1 text-xs font-semibold leading-snug sm:text-sm">
                        {meta.description}
                      </span>
                      <span
                        className="shrink-0 rounded-full px-4 py-2 text-sm font-extrabold text-white"
                        style={{ background: meta.color }}
                      >
                        {meta.action}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Exactly one destination renders: model > exam > live > player. */}
            {selectedLesson && selectedRoute === 'model' && (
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
            {selectedLesson && selectedRoute === 'exam' && (
              <Suspense
                fallback={
                  <div className="surface rounded-[2rem] p-8 text-center font-bold">
                    {tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}
                  </div>
                }
              >
                <ChapterExamPanel
                  context={{
                    sessionId: examSessionId(selectedLesson),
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
                    siblingLessons: allLessons,
                  }}
                  programId={selectedProgram.id}
                />
              </Suspense>
            )}
            {selectedLesson && selectedRoute === 'live' && (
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
            {selectedLesson && selectedRoute === 'player' && resolvedLessonQuery.isLoading && (
              <div className="surface rounded-[2rem] p-8 text-center font-bold">
                {tr(language, 'Preparing lesson…', 'লেসন প্রস্তুত হচ্ছে…')}
              </div>
            )}
            {selectedLesson && selectedRoute === 'player' && resolvedLessonQuery.isError && (
              <div className="surface rounded-[2rem] p-8 text-center">
                <p className="font-bold text-rose-500">
                  {resolvedLessonQuery.error instanceof Error
                    ? resolvedLessonQuery.error.message
                    : tr(language, 'Could not prepare this lesson', 'এই লেসন প্রস্তুত করা যায়নি')}
                </p>
                <button
                  className="ghost-btn mx-auto mt-5 inline-flex items-center gap-2"
                  onClick={() => void resolvedLessonQuery.refetch()}
                  type="button"
                >
                  <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
              </div>
            )}
            {selectedLesson && selectedRoute === 'player' && resolvedLessonQuery.data && (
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
                onClick={() => { resetDownstream(); setSelectedProgram(program); onRouteChange?.(courseHash(program.id)) }}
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
