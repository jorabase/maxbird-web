import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, BadgeCheck, BookOpen, CheckCircle2, ChevronRight, CircleCheck, ClipboardList, Clock, Compass, Gift, Inbox, LayoutGrid, LockKeyhole, PlayCircle, RefreshCw, SlidersHorizontal, Sparkles, Tv } from 'lucide-react'
import {
  academicChapterAltId,
  academicChapterEffectiveName,
  academicChapterPrimaryId,
  courseCommerceDetail,
  ensureCourseJoinedOnShikhoServer,
  fetchAcademicPrograms,
  fetchAcademicSubjects,
  fetchCourseCommerceStatus,
  fetchPhaseWiseChapters,
  fetchProgramChapters,
  fetchProgramPhases,
  formatTakaBn,
  getSavedShikhoServerJoinedIds,
  isCourseActivelyUnlocked,
  joinCoursesOnShikhoServerInBackground,
  remainingTrialTimeText,
  resolveCourseAccessState,
  toLocalizedDigits,
  type AcademicChapter,
  type EnrolledProgram,
  type OtherProgram,
  resolveCurrentPhase,
} from '../lib/courses'
import { effectiveAcademicBatchId, effectiveAcademicVendor } from '../lib/syllabus'
import {
  getActiveProgramBatchId,
  getActiveProgramId,
  saveActiveProgramPhaseId,
} from '../lib/activeProgram'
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
const ChapterSlidesPanel = lazy(() => import('../components/ChapterSlidesPanel'))
const ChapterExamPanel = lazy(() => import('../components/ChapterExamPanel'))
const AnimatedLessonsPanel = lazy(() => import('../components/AnimatedLessonsPanel'))
const LiveClassPanel = lazy(() => import('../components/LiveClassPanel'))
const ModelTestPanel = lazy(() => import('../components/ModelTestPanel'))
import {
  isExamLive,
  isExamUpcoming,
  isLessonExamExact,
  isLessonLiveExam,
  isLessonLiveNow,
  isLessonModelTest,
  isLessonRecorded,
  isLessonRecordingProcessing,
  isLessonUpcoming,
  parseIsoToDhakaMillis,
} from '../lib/liveClass'
import {
  ChapterCard,
  CourseFeatureShortcuts,
  SubjectGridCard,
  type CourseShortcutKey,
} from '../components/SubjectChapterCards'
import {
  classTypeBadgeStyle,
  colorWithAlpha,
  formatLessonTitle,
  subjectChapterColor,
  subjectProgressFor,
} from '../lib/subjectChapter'
import { isModelTestLesson, modelTestContextFromLesson, type ModelTestContext } from '../lib/modelTest'
import { tr, usePreferences } from '../lib/preferences'
import { PanelLoadingSkeleton } from '../components/ShellFoundation'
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


/**
 * CourseSubjectsScreen.ShikhoServerEnrollmentSection: joined badge with a
 * Sync (resync) pill, otherwise the Activate Free Access button. Shown on
 * both active and locked course cards; trial days from the program's
 * trial_duration, defaulting to 3 exactly like Android.
 */
function ShikhoServerEnrollmentSection({
  program,
  isJoined,
  isJoining,
  language,
  onJoin,
}: {
  program: Program
  isJoined: boolean
  isJoining: boolean
  language: 'bn' | 'en'
  onJoin: () => void
}) {
  const isFreeCourse = program.is_free === true
  const trialDays =
    program.trial_duration != null && program.trial_duration > 0
      ? program.trial_duration
      : 3
  if (isJoined) {
    return (
      <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-emerald-400/50 bg-emerald-950/65 px-3 py-2 shadow-sm">
        <span className="flex min-w-0 items-center gap-2">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-500/25 text-emerald-300">
            <BadgeCheck size={14} />
          </span>
          <span className="min-w-0 text-xs font-bold leading-snug text-emerald-50 [overflow-wrap:anywhere]">
            {isFreeCourse
              ? tr(language, 'Free Access Active', 'ফ্রি ক্লাস অ্যাক্সেস সক্রিয়')
              : tr(
                  language,
                  `${trialDays}-Day Free Access Active`,
                  `${toLocalizedDigits(trialDays, language)} দিনের ফ্রি অ্যাক্সেস সক্রিয়`,
                )}
          </span>
        </span>
        <button
          aria-label={tr(language, 'Resync', 'পুনরায় সিঙ্ক')}
          className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full border border-white/35 bg-white/15 px-2.5 py-1 text-[11px] font-bold leading-none text-white transition duration-200 hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 active:scale-[0.97] disabled:opacity-60"
          disabled={isJoining}
          onClick={onJoin}
          type="button"
        >
          <RefreshCw className={isJoining ? 'animate-spin' : ''} size={13} />
          {!isJoining && tr(language, 'Sync', 'সিঙ্ক')}
        </button>
      </div>
    )
  }
  return (
    <button
      className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-sky-400/60 bg-slate-950/80 px-3.5 py-2.5 text-center text-[13px] font-extrabold leading-snug text-white shadow-sm transition duration-200 ease-out hover:-translate-y-px hover:shadow-md hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] disabled:opacity-70 motion-reduce:transform-none"
      disabled={isJoining}
      onClick={onJoin}
      type="button"
    >
      {isJoining ? (
        <>
          <RefreshCw className="animate-spin text-sky-400" size={17} />
          {tr(language, 'Activating free access...', 'ফ্রি অ্যাক্সেস চালু হচ্ছে...')}
        </>
      ) : (
        <>
          {isFreeCourse ? (
            <Sparkles className="text-emerald-400" size={18} />
          ) : (
            <Gift className="text-amber-400" size={18} />
          )}
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {isFreeCourse
              ? tr(language, 'Activate Free Access', 'ফ্রি ক্লাস অ্যাক্সেস চালু করুন')
              : tr(
                  language,
                  `Activate ${trialDays}-Day Free Access`,
                  `${toLocalizedDigits(trialDays, language)} দিনের ফ্রি অ্যাক্সেস চালু করুন`,
                )}
          </span>
        </>
      )}
    </button>
  )
}

type LessonFilterKey = 'all' | 'live' | 'upcoming' | 'recorded' | 'exams'
type ShortcutKey = CourseShortcutKey

/**
 * ChapterLessonsScreen partition: exams = isExam; live/upcoming/recorded
 * are the non-exam lessons matching isLiveNow/isUpcoming/isRecorded. A
 * non-exam lesson matching none of them appears under All only.
 */
function lessonFilterBucket(
  lesson: StudentLessonItem,
): Exclude<LessonFilterKey, 'all'> | null {
  if (isLessonExamExact(lesson)) return 'exams'
  if (isLessonLiveNow(lesson)) return 'live'
  if (isLessonUpcoming(lesson)) return 'upcoming'
  if (isLessonRecorded(lesson)) return 'recorded'
  return null
}

type LessonCardState =
  | 'exam-live' | 'exam-upcoming' | 'exam-done' | 'practice-exam'
  | 'live' | 'upcoming' | 'recorded-done' | 'recorded'

interface LessonCardMeta {
  state: LessonCardState
  badge: string
  action: string
  description: string
  /** typeTagColor */
  color: string
  /** typeTagBg base color (rendered at its Android alpha) */
  tagBase: string
  tagAlpha: number
  /** cardBorderColor base + alpha */
  borderBase: string
  borderAlpha: number
  live: boolean
}

/**
 * ChapterLessonItemCard state system, exact precedence and colors:
 * exam branch (isLiveExam || isExam || isModelTest) first — exam-live >
 * exam-upcoming > exam-done > practice-exam — then live > upcoming >
 * recorded-done > recorded. Bottom-bar description follows Android's
 * model-test / exam / live / recording-processing / upcoming / recorded
 * order. No locked/free badge: Android's card does not render one.
 */
function lessonCardMeta(
  lesson: StudentLessonItem,
  completed: boolean,
  language: 'bn' | 'en',
): LessonCardMeta {
  const model = isLessonModelTest(lesson)
  const liveExam = isLessonLiveExam(lesson)
  const exam = isLessonExamExact(lesson)
  const liveNow = isLessonLiveNow(lesson)
  const upcoming = isLessonUpcoming(lesson)
  const state: LessonCardState =
    liveExam || exam || model
      ? isExamLive(lesson)
        ? 'exam-live'
        : isExamUpcoming(lesson)
          ? 'exam-upcoming'
          : completed
            ? 'exam-done'
            : 'practice-exam'
      : liveNow
        ? 'live'
        : upcoming
          ? 'upcoming'
          : completed
            ? 'recorded-done'
            : 'recorded'
  const table: Record<
    LessonCardState,
    Omit<LessonCardMeta, 'state' | 'live' | 'description'>
  > = {
    'exam-live': {
      badge: tr(language, 'Live Exam', 'লাইভ এক্সাম'),
      action: tr(language, 'Take Exam', 'পরীক্ষা দিন'),
      color: '#EA580C', tagBase: '#EA580C', tagAlpha: 0.18,
      borderBase: '#EA580C', borderAlpha: 0.6,
    },
    'exam-upcoming': {
      badge: tr(language, 'Upcoming Exam', 'আপকামিং এক্সাম'),
      action: tr(language, 'Upcoming', 'আপকামিং'),
      color: '#7C3AED', tagBase: '#7C3AED', tagAlpha: 0.15,
      borderBase: '#7C3AED', borderAlpha: 0.45,
    },
    'exam-done': {
      badge: tr(language, 'Exam • Done', 'রেকর্ড এক্সাম • সম্পন্ন'),
      action: tr(language, 'Review', 'রিভিউ ও প্র্যাকটিস'),
      color: '#059669', tagBase: '#10B981', tagAlpha: 0.15,
      borderBase: '#10B981', borderAlpha: 0.35,
    },
    'practice-exam': {
      badge: tr(language, 'Practice Exam', 'রেকর্ড এক্সাম'),
      action: tr(language, 'Practice', 'অনুশীলন করুন'),
      color: '#D97706', tagBase: '#F59E0B', tagAlpha: 0.15,
      borderBase: '#F59E0B', borderAlpha: 0.45,
    },
    live: {
      badge: tr(language, 'Live Class', 'লাইভ ক্লাস'),
      action: tr(language, 'Join Live', 'লাইভে যোগ দিন'),
      color: '#DC2626', tagBase: '#EF4444', tagAlpha: 0.18,
      borderBase: '#EF4444', borderAlpha: 0.6,
    },
    upcoming: {
      badge: tr(language, 'Upcoming', 'আপকামিং ক্লাস'),
      action: tr(language, 'Upcoming', 'আপকামিং ক্লাস'),
      color: '#0284C7', tagBase: '#0284C7', tagAlpha: 0.15,
      borderBase: '#0284C7', borderAlpha: 0.35,
    },
    'recorded-done': {
      badge: tr(language, 'Recorded • Done', 'রেকর্ড ক্লাস • সম্পন্ন'),
      action: tr(language, 'Watch', 'রেকর্ড • দেখুন'),
      color: '#059669', tagBase: '#10B981', tagAlpha: 0.15,
      borderBase: '#10B981', borderAlpha: 0.35,
    },
    recorded: {
      badge: tr(language, 'Recorded', 'রেকর্ড ক্লাস'),
      action: tr(language, 'Watch', 'রেকর্ড • দেখুন'),
      color: '#2563EB', tagBase: '#3B82F6', tagAlpha: 0.15,
      borderBase: '#3B82F6', borderAlpha: 0.3,
    },
  }
  const modelType = lesson.model_test?.type
  const description = model
    ? modelType?.trim()
      ? tr(
          language,
          `${modelType} Model Test • Full Evaluation`,
          `${modelType} মডেল টেস্ট • পূর্ণাঙ্গ মূল্যায়ন`,
        )
      : tr(language, 'Full Model Test & Ranking', 'পূর্ণাঙ্গ মডেল টেস্ট ও র‍্যাংকিং')
    : liveExam || exam
      ? tr(language, 'Chapter exam & evaluation', 'অধ্যায় পরীক্ষা ও মূল্যায়ন')
      : liveNow
        ? tr(language, 'Live with teacher & classmates', 'সরাসরি শিক্ষক ও সহপাঠীদের সাথে')
        : isLessonRecordingProcessing(lesson)
          ? tr(language, 'Live ended • Preparing recording', 'লাইভ শেষ • রেকর্ড প্রস্তুত হচ্ছে')
          : upcoming
            ? tr(language, 'Starts at scheduled time', 'নির্ধারিত সময়ে ক্লাস শুরু হবে')
            : isLessonRecorded(lesson)
              ? tr(language, 'Recorded video & lecture sheet', 'রেকর্ড ভিডিও ও লেকচার শিট')
              : tr(language, 'Class & study materials', 'ক্লাস ও স্টাডি মেটেরিয়াল')
  return { state, live: liveNow, description, ...table[state] }
}

/**
 * ChapterLessonItemCard.formatChapterLessonDate: "dd MMM yyyy, hh:mm a"
 * in Asia/Dhaka from live_class.start_time || start_time, digits localized;
 * unparseable input is shown raw, as in Android.
 */
function formatLessonCardDate(lesson: StudentLessonItem, language: 'bn' | 'en'): string {
  const raw = lesson.live_class?.start_time || lesson.start_time
  if (!raw?.trim()) return ''
  const ms = parseIsoToDhakaMillis(raw) ?? Date.parse(raw)
  if (!Number.isFinite(ms)) return raw
  const parts = new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-US', {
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
  return toLocalizedDigits(
    `${get('day')} ${get('month')} ${get('year')}, ${hour}:${get('minute')} ${get('dayPeriod')}`.trim(),
    language,
  )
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
  // Fahim: course set in Home switch opens directly everywhere. Back to
  // list sets this so auto-open does not immediately reopen it.
  const [browsingCourseList, setBrowsingCourseList] = useState(false)
  const [selectedPhaseId, setSelectedPhaseId] = useState<string>('')
  const [selectedSubjectCode, setSelectedSubjectCode] = useState<string>('')
  // CourseViewModel.selectedSubjectTitle/Color: kept from the tap so a
  // phase switch (which reloads subjects/chapters) does not lose them.
  const [selectedSubjectTitle, setSelectedSubjectTitle] = useState<string>('')
  const [selectedSubjectColorCode, setSelectedSubjectColorCode] =
    useState<string | null>(null)
  const [selectedChapter, setSelectedChapter] = useState<AcademicChapter | null>(null)
  const [selectedLesson, setSelectedLesson] = useState<StudentLessonItem | null>(null)
  // ChapterFeatureShortcuts: exactly one shortcut panel open at a time.
  const [openShortcut, setOpenShortcut] = useState<ShortcutKey | null>(null)
  // CourseFeatureShortcuts (SubjectChaptersScreen): subject-level quiz /
  // e-book / animated, exactly one panel open at a time.
  const [subjectShortcut, setSubjectShortcut] = useState<ShortcutKey | null>(null)
  const [animatedChapter, setAnimatedChapter] = useState<AcademicChapter | null>(null)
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
  const queryClient = useQueryClient()
  const [joiningProgramId, setJoiningProgramId] = useState<string | null>(null)
  const [shikhoJoinedIds, setShikhoJoinedIds] = useState<Set<string>>(() =>
    getSavedShikhoServerJoinedIds(profile?.user?.phone),
  )
  const [joinMessage, setJoinMessage] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const backgroundJoinAttemptedRef = useRef<Set<string>>(new Set())

  // After a Shikho-server join the server-side enrolment changed, so
  // programs/phases/subjects/chapters/lessons must reload (Android
  // CourseRepository.clearCache() + fetchEnrolledPrograms()).
  const invalidateAfterShikhoJoin = () => {
    for (const queryKey of [
      ['academic-programs'],
      ['course-commerce'],
      ['program-phases'],
      ['academic-subjects'],
      ['priority-subjects'],
      ['program-chapters'],
      ['chapter-lessons'],
    ]) {
      void queryClient.invalidateQueries({ queryKey })
    }
  }

  // CourseViewModel.openCourse background join for one opened course.
  const backgroundJoinCourse = (program: Program) => {
    if (getSavedShikhoServerJoinedIds(profile?.user?.phone).has(program.id)) return
    void joinCoursesOnShikhoServerInBackground({
      programs: [program],
      phone: profile?.user?.phone,
      userId,
      language,
    }).then((newlyJoined) => {
      if (!newlyJoined.length) return
      setShikhoJoinedIds(getSavedShikhoServerJoinedIds(profile?.user?.phone))
      invalidateAfterShikhoJoin()
    })
  }

  // CourseViewModel.joinCourseOnShikhoServer (manual Activate/Sync).
  const manualJoinCourse = (program: Program) => {
    if (joiningProgramId) return
    const title = program.title_bn || tr(language, 'Course', 'কোর্স')
    const isFree = program.is_free === true
    setJoiningProgramId(program.id)
    setJoinMessage(null)
    void (async () => {
      try {
        await ensureCourseJoinedOnShikhoServer({
          programId: program.id,
          isFreeCourse: isFree,
          userId,
          phone: profile?.user?.phone,
          language,
        })
        setShikhoJoinedIds(getSavedShikhoServerJoinedIds(profile?.user?.phone))
        setJoinMessage({
          kind: 'success',
          text: isFree
            ? tr(
                language,
                `✅ '${title}' added on main server! Tap 'Get Course Access' to activate it in the app via admin.`,
                `✅ '${title}' মূল সার্ভারে যুক্ত হয়েছে! এবার কোর্সটি আমাদের অ্যাপে চালু করতে 'কোর্সে এক্সেস পান' বাটনে ক্লিক করে অ্যাডমিন থেকে এক্সেস নিন।`,
              )
            : tr(
                language,
                `✅ 3-day free trial for '${title}' added! Tap 'Get Course Access' to purchase via admin.`,
                `✅ '${title}' কোর্সে মূল সার্ভারের ৩ দিনের ফ্রি ট্রায়াল যুক্ত হয়েছে! এবার কোর্সটি চালু করতে 'কোর্সে এক্সেস পান' বাটনে ক্লিক করে অ্যাডমিন থেকে কিনুন।`,
              ),
        })
      } catch (error) {
        setJoinMessage({
          kind: 'error',
          text:
            error instanceof Error && error.message
              ? error.message
              : tr(
                  language,
                  'Already added or could not enroll on main server',
                  'মূল সার্ভারে ইতিমধ্যে যুক্ত আছে অথবা যুক্ত করা যায়নি',
                ),
        })
      } finally {
        setJoiningProgramId(null)
        invalidateAfterShikhoJoin()
      }
    })()
  }

  // Program switch/back (and locked-program eviction) clears every
  // downstream selection: phase, subject, chapter, lesson, panels, model.
  const resetDownstream = () => {
    setSelectedPhaseId('')
    setSelectedSubjectCode('')
    setSelectedSubjectTitle('')
    setSelectedSubjectColorCode(null)
    setSelectedChapter(null)
    setSelectedLesson(null)
    setOpenShortcut(null)
    setSubjectShortcut(null)
    setAnimatedChapter(null)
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
  const batchId = effectiveAcademicBatchId(className, profile?.passing_year)

  const programsQuery = useQuery({
    queryKey: ['academic-programs', batchId, className, profile?.study_group],
    enabled: Boolean(className),
    queryFn: () =>
      fetchAcademicPrograms({
        batchId,
        className,
        group: profile?.study_group,
        vendor: effectiveAcademicVendor(),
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
    queryKey: ['program-phases', 'courses', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchProgramPhases(selectedProgram!.id),
  })

  // A selected phase that no longer exists falls through Android's
  // resolution tiers instead of sticking; a phaseless program (phases
  // loaded, none returned) stays phaseless.
  const effectivePhaseId = phasesQuery.data?.length
    ? (resolveCurrentPhase(phasesQuery.data, selectedPhaseId || null)?.id ?? '')
    : phasesQuery.isSuccess
      ? ''
      : selectedPhaseId

  const subjectsQuery = useQuery({
    queryKey: ['academic-subjects', selectedProgram?.id, effectivePhaseId],
    // Android resolves the phase before fetching subjects; don't fire a
    // phaseless request first and then refetch when phases arrive.
    enabled: Boolean(
      selectedProgram?.id &&
        (selectedPhaseId || phasesQuery.isSuccess || phasesQuery.isError),
    ),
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
        (effectivePhaseId || phasesQuery.isSuccess || phasesQuery.isError),
    ),
    queryFn: () =>
      effectivePhaseId
        ? fetchPhaseWiseChapters(selectedProgram!.id, effectivePhaseId, selectedSubjectCode)
        : fetchProgramChapters(selectedProgram!.id, selectedSubjectCode),
  })

  const selectedSubject = (subjectsQuery.data?.subjects ?? selectedProgram?.subjects ?? []).find(
    (subject) => subject.code === selectedSubjectCode,
  )

  // Android matchingChapter: the real chapter from the chapters list,
  // matched by id OR chapter_id. A hash-route round-trip only carries one
  // id (no alt id/name), so lessons must be fetched for the real chapter,
  // never the synthetic route chapter.
  const effectiveChapter = selectedChapter
    ? ((chaptersQuery.data ?? []).find(
        (chapter) =>
          chapter.id === selectedChapter.id ||
          (chapter.chapter_id != null &&
            chapter.chapter_id === selectedChapter.id),
      ) ?? selectedChapter)
    : null

  // Lessons batch for THIS course only: enrollment batch, else the
  // selected phase's batch, else the saved active-program batch only when
  // the selected program IS the home-active program. Never another
  // course's batch and never the syllabus batch.
  const selectedPhase = (phasesQuery.data ?? []).find(
    (phase) => phase.id === effectivePhaseId,
  )
  const lessonsBatchId =
    selectedProgram?.enrollment_details?.batch_id ||
    selectedPhase?.batch_id ||
    (selectedProgram && getActiveProgramId() === selectedProgram.id
      ? getActiveProgramBatchId()
      : null) ||
    null

  const lessonsQuery = useQuery({
    queryKey: [
      'chapter-lessons',
      selectedProgram?.id,
      effectivePhaseId,
      effectiveChapter?.id,
      effectiveChapter?.chapter_id,
      selectedSubjectCode,
      lessonsBatchId,
      language,
    ],
    // Wait for phases to settle so the phase batch above is resolved
    // before the first lessons fetch (no wrong-batch empty result cached).
    enabled: Boolean(
      selectedProgram?.id &&
        effectiveChapter &&
        (phasesQuery.isSuccess || phasesQuery.isError),
    ),
    queryFn: () =>
      fetchChapterLessons({
        chapterId: academicChapterPrimaryId(effectiveChapter!),
        altChapterId: academicChapterAltId(effectiveChapter!),
        chapterName: academicChapterEffectiveName(effectiveChapter!, language),
        subjectTitle: selectedSubjectTitle || selectedSubject?.display_bn || '',
        programId: selectedProgram!.id,
        phaseId: effectivePhaseId || null,
        batchId: lessonsBatchId,
        otherChapterIds: (chaptersQuery.data ?? [])
          .filter(
            (chapter) =>
              ![chapter.id, chapter.chapter_id].some(
                (id) =>
                  id &&
                  [effectiveChapter!.id, effectiveChapter!.chapter_id].includes(id),
              ),
          )
          .flatMap((chapter) => [chapter.id, chapter.chapter_id ?? ''])
          .filter(Boolean),
        otherChapterNames: (chaptersQuery.data ?? [])
          .filter(
            (chapter) =>
              ![chapter.id, chapter.chapter_id].some(
                (id) =>
                  id &&
                  [effectiveChapter!.id, effectiveChapter!.chapter_id].includes(id),
              ),
          )
          .map((chapter) => academicChapterEffectiveName(chapter, language))
          .filter(Boolean),
      }),
  })

  const resolvedLessonQuery = useQuery({
    queryKey: [
      'resolved-lesson',
      selectedLesson?.id,
      selectedLesson?.content_id,
      selectedLesson?.live_class?.id,
      effectiveChapter?.chapter_id,
      effectiveChapter?.id,
    ],
    enabled: lessonRoute(selectedLesson) === 'player',
    queryFn: () =>
      resolveLesson(
        selectedLesson!,
        effectiveChapter ? academicChapterPrimaryId(effectiveChapter) : null,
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
  for (const lesson of allLessons) {
    const bucket = lessonFilterBucket(lesson)
    if (bucket) lessonCounts[bucket] += 1
  }
  const filteredLessons =
    lessonFilter === 'all'
      ? allLessons
      : allLessons.filter((lesson) => lessonFilterBucket(lesson) === lessonFilter)
  const showChapterTools =
    !selectedLesson &&
    !lessonsQuery.isLoading && !lessonsQuery.isError && allLessons.length > 0
  const selectedRoute = lessonRoute(selectedLesson)
  const dashboardRoute = lessonRoute(dashboardClassLesson)
  const filterSectionTitle: Record<LessonFilterKey, string> = {
    all: tr(
      language,
      `All (${lessonCounts.all})`,
      `সকল ক্লাস ও পরীক্ষা (${toLocalizedDigits(lessonCounts.all, language)}টি)`,
    ),
    live: tr(
      language,
      `Live (${lessonCounts.live})`,
      `লাইভ ক্লাস (${toLocalizedDigits(lessonCounts.live, language)}টি)`,
    ),
    upcoming: tr(
      language,
      `Upcoming (${lessonCounts.upcoming})`,
      `আপকামিং ক্লাস (${toLocalizedDigits(lessonCounts.upcoming, language)}টি)`,
    ),
    recorded: tr(
      language,
      `Recorded (${lessonCounts.recorded})`,
      `রেকর্ড লেকচার (${toLocalizedDigits(lessonCounts.recorded, language)}টি)`,
    ),
    exams: tr(
      language,
      `Exams (${lessonCounts.exams})`,
      `পরীক্ষা ও টেস্ট (${toLocalizedDigits(lessonCounts.exams, language)}টি)`,
    ),
  }
  const filterEmptyText: Record<LessonFilterKey, string> = {
    all: tr(language, 'No classes or exams found', 'কোনো ক্লাস বা পরীক্ষা পাওয়া যায়নি'),
    live: tr(language, 'No live classes right now', 'বর্তমানে কোনো লাইভ ক্লাস চলছে না'),
    upcoming: tr(language, 'No upcoming classes in this chapter', 'এই অধ্যায়ে কোনো আপকামিং ক্লাস নেই'),
    recorded: tr(language, 'No recorded classes in this chapter', 'এই অধ্যায়ে কোনো রেকর্ড ক্লাস নেই'),
    exams: tr(language, 'No exams in this chapter', 'এই অধ্যায়ে কোনো পরীক্ষা নেই'),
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

  // Saved active program (Home course switch, SessionManager
  // active_program_id) opens directly in Courses tab subjects view.
  // Explicit route/deep-link and user browsing the list take precedence.
  useEffect(() => {
    if (selectedProgram || browsingCourseList) return
    if (routeContext?.programId) return
    if (!programsQuery.isSuccess || !commerceQuery.isSuccess) return
    const savedId = getActiveProgramId()
    if (!savedId) return
    const saved = activePrograms.find((program) => program.id === savedId)
    if (saved) setSelectedProgram(saved)
  }, [selectedProgram, browsingCourseList, routeContext, programsQuery.isSuccess, commerceQuery.isSuccess, activePrograms])

  // CourseViewModel.fetchEnrolledPrograms: once programs + commerce are
  // loaded, admin-unlocked courses not yet joined on the Shikho server are
  // joined sequentially in the background (raw enrolled ids count as
  // joined). Attempted once per mount per program; failures are swallowed
  // and the manual Activate/Sync section remains available.
  useEffect(() => {
    if (!programsQuery.isSuccess || !commerceQuery.isSuccess) return
    const rawEnrolledIds = (programsQuery.data?.enrolled ?? []).map(
      (program) => program.id,
    )
    const targets = activePrograms.filter(
      (program) => !backgroundJoinAttemptedRef.current.has(program.id),
    )
    if (!targets.length) {
      // Still mark raw enrolled ids so the Activate/Sync state is right.
      void joinCoursesOnShikhoServerInBackground({
        programs: [],
        rawEnrolledIds,
        phone: profile?.user?.phone,
        userId,
        language,
      }).then(() =>
        setShikhoJoinedIds(getSavedShikhoServerJoinedIds(profile?.user?.phone)),
      )
      return
    }
    for (const program of targets) {
      backgroundJoinAttemptedRef.current.add(program.id)
    }
    void joinCoursesOnShikhoServerInBackground({
      programs: targets,
      rawEnrolledIds,
      phone: profile?.user?.phone,
      userId,
      language,
    }).then((newlyJoined) => {
      setShikhoJoinedIds(getSavedShikhoServerJoinedIds(profile?.user?.phone))
      if (newlyJoined.length) invalidateAfterShikhoJoin()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activePrograms,
    programsQuery.isSuccess,
    programsQuery.data,
    commerceQuery.isSuccess,
    profile?.user?.phone,
    userId,
  ])

  useEffect(() => {
    if (!routeContext || routeContext.nonce === appliedRouteNonceRef.current) return
    if (programsQuery.isLoading || commerceQuery.isLoading) return
    // Self-generated hash (chapter/subject/course/lesson click, or a back
    // step we already applied in state): it matches the current selection
    // exactly, so applying it would resetDownstream and overwrite the real
    // chapter (alt id/name) and phase with the hash's partial context.
    const routeLessonId = routeContext.lesson?.id
    const selfGenerated =
      Boolean(selectedProgram) &&
      routeContext.programId === selectedProgram!.id &&
      (routeContext.subjectCode ?? '') === selectedSubjectCode &&
      (routeContext.chapterId
        ? Boolean(selectedChapter) &&
          (selectedChapter!.id === routeContext.chapterId ||
            selectedChapter!.chapter_id === routeContext.chapterId)
        : !selectedChapter) &&
      (routeLessonId
        ? selectedLesson?.id === routeLessonId ||
          dashboardClassLesson?.id === routeLessonId ||
          Boolean(modelTestDetail)
        : !selectedLesson && !dashboardClassLesson && !modelTestDetail)
    if (selfGenerated) {
      appliedRouteNonceRef.current = routeContext.nonce
      return
    }
    appliedRouteNonceRef.current = routeContext.nonce
    // No fallback to another course: a locked/unknown deep link stays locked.
    const program = activePrograms.find((item) => item.id === routeContext.programId)
    if (!program) return
    // Deep-link course selection is a course open: background-join it on
    // the Shikho server like Android openCourse.
    backgroundJoinCourse(program)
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
  }, [
    routeContext,
    activePrograms,
    programsQuery.isLoading,
    commerceQuery.isLoading,
    selectedProgram,
    selectedSubjectCode,
    selectedChapter,
    selectedLesson,
    dashboardClassLesson,
    modelTestDetail,
  ])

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

  const selectedChapterDisplayName = effectiveChapter
    ? academicChapterEffectiveName(effectiveChapter, language)
    : undefined

  if (!className) {
    return (
      <section className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
        <BookOpen className="mx-auto text-[#0284C7]" size={36} />
        <h2 className="font-display mt-4 text-xl font-extrabold leading-tight sm:text-2xl">
          {tr(language, 'Complete your profile first', 'আগে আপনার প্রোফাইল সম্পূর্ণ করুন')}
        </h2>
        <p className="muted mx-auto mt-2 max-w-md text-sm leading-relaxed sm:text-[15px]">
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

    // Android navigation: subjects -> subject chapters -> chapter lessons
    // are separate screens that replace each other, never one long page
    // with chapters dumped below the subjects grid.
    const inModelView = Boolean(modelTestDashboard || modelTestDetail)
    const inDashboardLessonView = Boolean(dashboardClassLesson)
    const inChapterView = Boolean(selectedChapter) && !inModelView && !inDashboardLessonView
    const inSubjectView =
      Boolean(selectedSubjectCode) && !inChapterView && !inModelView && !inDashboardLessonView
    const inSubjectsView = !inSubjectView && !inChapterView && !inModelView && !inDashboardLessonView
    const subjectTitle =
      (selectedSubject?.display_bn ?? selectedSubjectTitle) ||
      tr(language, 'Chapters', 'অধ্যায়সমূহ')
    const subjectColor = subjectChapterColor(
      selectedSubject?.color_code ?? selectedSubjectColorCode,
    )
    const backToSubjects = () => {
      setSelectedSubjectCode('')
      setSelectedSubjectTitle('')
      setSelectedSubjectColorCode(null)
      setSelectedChapter(null)
      setSelectedLesson(null)
      setOpenShortcut(null)
      setSubjectShortcut(null)
      setAnimatedChapter(null)
      setModelTestDashboard(null)
      setModelTestDetail(null)
      setDashboardClassLesson(null)
      setLessonFilter('all')
      onRouteChange?.(courseHash(selectedProgram.id))
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
    const backToChapters = () => {
      setSelectedChapter(null)
      setSelectedLesson(null)
      setOpenShortcut(null)
      setLessonFilter('all')
      if (selectedSubjectCode) {
        onRouteChange?.(subjectHash(selectedProgram.id, selectedSubjectCode))
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }

    return (
      <section className="space-y-5 sm:space-y-6">
        {inSubjectsView && (
        <>
        <button
          className="ghost-btn inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm font-bold leading-none transition duration-200 hover:-translate-y-px hover:shadow-sm active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none"
          onClick={() => {
            setBrowsingCourseList(true)
            setSelectedProgram(null)
            resetDownstream()
            onRouteChange?.('#/courses')
          }}
          type="button"
        >
          <ArrowLeft size={18} />
          {tr(language, 'All courses', 'সব কোর্স')}
        </button>

        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-4 text-white shadow-lg shadow-sky-950/20 ring-1 ring-white/10 sm:rounded-[1.75rem] sm:p-6 lg:p-7">
          {selectedProgram.banner_url && (
            <img
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-20"
              src={selectedProgram.banner_url}
            />
          )}
          <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-[#0369A1]/85 via-[#0284C7]/70 to-transparent" />
          <div className="relative">
            <div className="mb-3 inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold leading-tight ring-1 ring-inset ring-white/25 backdrop-blur sm:text-[13px]">
              <Sparkles size={16} />
              {accessLabel('ACTIVE', language)}
            </div>
            <h2 className="font-display max-w-2xl text-xl font-extrabold leading-snug tracking-[-0.01em] [overflow-wrap:anywhere] sm:text-2xl lg:text-[28px]">
              {programTitle(selectedProgram)}
            </h2>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-bold leading-tight sm:text-xs">
              {(Array.isArray(selectedProgram.classes) ? selectedProgram.classes : selectedProgram.classes ? [selectedProgram.classes] : []).map((cls) => (
                <span className="inline-flex max-w-full items-center rounded-full bg-white/20 px-2.5 py-1 text-center leading-tight ring-1 ring-inset ring-white/20 backdrop-blur [overflow-wrap:anywhere]" key={cls}>{cls}</span>
              ))}
              {selectedProgram.enrollment_details?.type && (
                <span className="inline-flex max-w-full items-center rounded-full bg-white/20 px-2.5 py-1 text-center leading-tight ring-1 ring-inset ring-white/20 backdrop-blur [overflow-wrap:anywhere]">{selectedProgram.enrollment_details.type}</span>
              )}
              {(selectedProgram.subjects?.length ?? 0) > 0 && (
                <span className="inline-flex max-w-full items-center rounded-full bg-white/20 px-2.5 py-1 text-center leading-tight ring-1 ring-inset ring-white/20 backdrop-blur [overflow-wrap:anywhere]">{tr(language, `${selectedProgram.subjects!.length} subjects`, `${toLocalizedDigits(selectedProgram.subjects!.length, language)}টি বিষয়`)}</span>
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2 sm:mt-5">
              <button
                className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-2xl bg-white/15 px-4 py-2.5 text-center text-sm font-extrabold leading-snug text-white ring-1 ring-inset ring-white/20 backdrop-blur transition duration-200 hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 active:scale-[0.98] sm:px-5 sm:text-[15px]"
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
                      className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-2xl bg-[#4ADE80] px-4 py-2.5 text-center text-sm font-extrabold leading-snug text-[#064E3B] shadow-sm transition duration-200 hover:-translate-y-px hover:shadow-md hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 active:translate-y-0 active:scale-[0.98] sm:px-5 sm:text-[15px] motion-reduce:transform-none"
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
                    <span className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-2xl bg-amber-400/25 px-4 py-2.5 text-center text-sm font-extrabold leading-snug text-amber-100 ring-1 ring-inset ring-amber-300/30 sm:px-5 sm:text-[15px] [overflow-wrap:anywhere]">
                      {tr(
                        language,
                        `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
                        `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
                      )}
                    </span>
                  ) : (
                    <button
                      className="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-2xl bg-[#FBBF24] px-4 py-2.5 text-center text-sm font-extrabold leading-snug text-[#0F172A] shadow-sm transition duration-200 hover:-translate-y-px hover:shadow-md hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 active:translate-y-0 active:scale-[0.98] sm:px-5 sm:text-[15px] motion-reduce:transform-none"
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

        {/* CourseSubjectsDetailView header: Subjects + count + Switch. */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-display truncate text-base font-extrabold leading-tight sm:text-lg">
              {tr(language, 'Subjects', 'বিষয়সমূহ')}
            </h3>
            {subjects.length > 0 && (
              <p className="muted mt-0.5 truncate text-xs font-medium leading-snug">
                {tr(
                  language,
                  `${subjects.length} subjects`,
                  `মোট ${toLocalizedDigits(subjects.length, language)}টি বিষয়`,
                )}
              </p>
            )}
          </div>
          <button
            className="ghost-btn inline-flex min-h-9 shrink-0 items-center justify-center rounded-full px-3.5 text-xs font-bold leading-none transition active:scale-[0.97]"
            onClick={() => {
              setBrowsingCourseList(true)
              setSelectedProgram(null)
              resetDownstream()
              onRouteChange?.('#/courses')
            }}
            type="button"
          >
            {tr(language, 'Switch', 'অন্য কোর্স')}
          </button>
        </div>

        {subjectsQuery.isLoading && (
          <div
            aria-busy="true"
            aria-label={tr(language, 'Loading subjects…', 'বিষয় লোড হচ্ছে…')}
            className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 lg:gap-5 xl:grid-cols-4"
            role="status"
          >
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div className="shimmer-box h-[148px] rounded-[20px] sm:h-40" key={index} />
            ))}
          </div>
        )}

        {!subjectsQuery.isLoading && subjectsQuery.isError && subjects.length === 0 && (
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
            <BookOpen aria-hidden className="mx-auto text-rose-500" size={48} />
            <p className="mx-auto mt-3 max-w-md text-sm font-semibold leading-relaxed [overflow-wrap:anywhere]">
              {subjectsQuery.error instanceof Error
                ? subjectsQuery.error.message
                : tr(language, 'No subjects found', 'বিষয় পাওয়া যায়নি')}
            </p>
            <button
              className="ghost-btn mx-auto mt-4 inline-flex items-center gap-2"
              onClick={() => void subjectsQuery.refetch()}
              type="button"
            >
              <RefreshCw size={16} /> {tr(language, 'Retry', 'আবার চেষ্টা করুন')}
            </button>
          </div>
        )}

        {!subjectsQuery.isLoading && !subjectsQuery.isError && subjects.length === 0 && (
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
            <Inbox aria-hidden className="muted mx-auto opacity-50" size={48} />
            <p className="mt-2.5 text-[15px] font-bold leading-snug">
              {allSubjects.length > 0
                ? tr(language, 'No subjects selected', 'কোনো বিষয় নির্বাচন করা হয়নি')
                : tr(language, 'No subjects in this course', 'এই কোর্সে কোনো বিষয় নেই')}
            </p>
          </div>
        )}

        {subjects.length > 0 && (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 lg:gap-5 xl:grid-cols-4">
            {subjects.map((subject, index) => (
              <SubjectGridCard
                key={subject.code ?? subject.display_bn ?? index}
                language={language}
                onClick={() => {
                  if (!subject.code) return
                  const phases = phasesQuery.data ?? []
                  const isModelTestCourse =
                    phases.find((phase) => phase.id === effectivePhaseId)?.type?.toLowerCase() === 'modeltest' ||
                    phases.some((phase) => phase.type?.toLowerCase() === 'modeltest')
                  setSelectedSubjectCode(subject.code)
                  // Android passes display_bn ?: "" and color_code ?: "#0072EC".
                  setSelectedSubjectTitle(subject.display_bn ?? '')
                  setSelectedSubjectColorCode(subject.color_code ?? '#0072EC')
                  setModelTestDetail(null)
                  setDashboardClassLesson(null)
                  setModelTestDashboard(
                    isModelTestCourse
                      ? {
                          programId: selectedProgram.id,
                          phaseId: effectivePhaseId,
                          subjectCode: subject.code,
                          subjectTitle: subject.display_bn ?? '',
                          subjectColor: subject.color_code ?? '#0072EC',
                        }
                      : null,
                  )
                  setSelectedChapter(null)
                  setSelectedLesson(null)
                  setOpenShortcut(null)
                  setSubjectShortcut(null)
                  setAnimatedChapter(null)
                  setLessonFilter('all')
                  onRouteChange?.(subjectHash(selectedProgram.id, subject.code))
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                progress={subjectProgressFor(
                  subject.code,
                  subjectsQuery.data?.subjects_progress_bar,
                )}
                selected={selectedSubjectCode === subject.code && Boolean(subject.code)}
                subject={subject}
              />
            ))}
          </div>
        )}

        </>
        )}

        {(modelTestDashboard || modelTestDetail) && !dashboardClassLesson && (
          <Suspense
            fallback={
              <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                {tr(language, 'Loading model test…', 'মডেল টেস্ট লোড হচ্ছে…')}
              </div>
            }
          >
            <ModelTestPanel
              dashboard={modelTestDashboard ?? undefined}
              detail={modelTestDetail ?? undefined}
              onClose={() => {
                // Android: model_test_subject is pushed from the subjects
                // grid, so back pops to that same course's subjects — it
                // must not fall through to the subject chapters view
                // (selectedSubjectCode still set) of another phase/context.
                if (modelTestDashboard) {
                  // Restore the exact phase the subject was opened from,
                  // so subjects/chapters never mix phases of the course.
                  if (modelTestDashboard.phaseId) setSelectedPhaseId(modelTestDashboard.phaseId)
                  backToSubjects()
                }
                else setModelTestDetail(null)
              }}
              onOpenClassLesson={(lesson) => { setSelectedLesson(null); setDashboardClassLesson(lesson) }}
              onShortcut={(kind) => {
                if (modelTestDashboard?.phaseId) setSelectedPhaseId(modelTestDashboard.phaseId)
                setModelTestDashboard(null)
                setModelTestDetail(null)
                setSubjectShortcut(kind === 'smart-notes' ? 'notes' : kind)
              }}
            />
          </Suspense>
        )}

        {inDashboardLessonView && (
          <button
            className="ghost-btn inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm font-bold leading-none transition duration-200 hover:-translate-y-px hover:shadow-sm active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none"
            onClick={() => setDashboardClassLesson(null)}
            type="button"
          >
            <ArrowLeft size={18} />
            {tr(language, 'Back', 'ফিরুন')}
          </button>
        )}
        {dashboardClassLesson && dashboardRoute === 'model' && (
          <Suspense fallback={<PanelLoadingSkeleton />}>
            <ModelTestPanel detail={modelTestContextFromLesson(dashboardClassLesson, { programId: selectedProgram.id, phaseId: effectivePhaseId, subjectCode: selectedSubjectCode, subjectTitle: selectedSubjectTitle || selectedSubject?.display_bn || '', subjectColor: selectedSubject?.color_code ?? selectedSubjectColorCode ?? '#0072EC' })} onClose={() => setDashboardClassLesson(null)} />
          </Suspense>
        )}
        {dashboardClassLesson && dashboardRoute === 'exam' && (
          <Suspense fallback={<PanelLoadingSkeleton />}>
            <ChapterExamPanel context={{ sessionId: examSessionId(dashboardClassLesson), lessonId: dashboardClassLesson.id, chapterId: dashboardClassLesson.chapter_id || dashboardClassLesson.live_class?.chapter_id || '', altChapterId: dashboardClassLesson.live_class?.chapter_id || dashboardClassLesson.chapter_id || '', chapterName: dashboardClassLesson.chapter_name || dashboardClassLesson.live_class?.chapter_name || '', subjectCode: dashboardClassLesson.subject_id || dashboardClassLesson.live_class?.subject_id || selectedSubjectCode, subjectTitle: dashboardClassLesson.subject_name || dashboardClassLesson.live_class?.subject_name || selectedSubject?.display_bn || selectedSubjectCode, examTitle: formatLessonTitle(dashboardClassLesson.title ?? tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা'), language), classCode: profile?.class?.code, group: profile?.study_group, lesson: dashboardClassLesson, siblingLessons: lessonsQuery.data ?? [] }} programId={selectedProgram.id} />
          </Suspense>
        )}
        {dashboardClassLesson && dashboardRoute === 'live' && (
          <Suspense fallback={<PanelLoadingSkeleton />}>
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
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">{tr(language, 'Preparing lesson…', 'লেসন প্রস্তুত হচ্ছে…')}</div>
        )}
        {dashboardClassLesson && dashboardRoute === 'player' && dashboardClassQuery.isError && (
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold text-rose-500">
            {dashboardClassQuery.error instanceof Error ? dashboardClassQuery.error.message : tr(language, 'Could not prepare this lesson', 'এই লেসন প্রস্তুত করা যায়নি')}
          </div>
        )}
        {dashboardClassLesson && dashboardRoute === 'player' && dashboardClassQuery.data && (
          <Suspense fallback={<PanelLoadingSkeleton />}>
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
              onBack={() => setDashboardClassLesson(null)}
              onRefreshLesson={() => void dashboardClassQuery.refetch()}
            />
          </Suspense>
        )}

        {inSubjectView && (
          <div className="space-y-4">
            {/* SubjectChaptersScreen top bar: back, subject dot, title,
                then phase/quarter tabs inside the subject screen. */}
            <div className="surface sticky top-2 z-20 rounded-[20px] px-2.5 py-2.5 shadow-md shadow-slate-950/5 sm:px-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  aria-label={tr(language, 'Back to subjects', 'বিষয়সমূহে ফিরুন')}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition duration-200 hover:bg-slate-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 active:scale-95"
                  onClick={backToSubjects}
                  type="button"
                >
                  <ArrowLeft size={20} />
                </button>
                <span
                  aria-hidden
                  className="h-3 w-3 shrink-0 rounded-full"
                  style={{ background: subjectColor }}
                />
                <h3 className="font-display min-w-0 flex-1 truncate text-base font-extrabold leading-tight sm:text-lg">
                  {subjectTitle}
                </h3>
                {(chaptersQuery.data?.length ?? 0) > 0 && (
                  <span
                    className="inline-flex max-w-[42%] shrink-0 items-center rounded-full px-2.5 py-1 text-center text-[11px] font-bold leading-tight [overflow-wrap:anywhere] sm:max-w-none"
                    style={{
                      background: colorWithAlpha(subjectColor, 0.12),
                      color: subjectColor,
                    }}
                  >
                    {tr(
                      language,
                      `${chaptersQuery.data?.length} chapters`,
                      `${toLocalizedDigits(chaptersQuery.data?.length ?? 0, language)}টি অধ্যায়`,
                    )}
                  </span>
                )}
              </div>
              {phasesQuery.data && phasesQuery.data.length > 1 && (
                <div
                  aria-label={tr(language, 'Phases', 'কোয়ার্টার')}
                  className="mt-2.5 flex gap-2 overflow-x-auto overscroll-x-contain px-1 py-1 [scroll-padding-inline:4px] [scrollbar-width:none] [-webkit-overflow-scrolling:touch] [&::-webkit-scrollbar]:hidden"
                  role="tablist"
                >
                  {phasesQuery.data.map((phase) => {
                    const isSelected = effectivePhaseId === phase.id
                    return (
                      <button
                        aria-selected={isSelected}
                        className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-[7px] text-xs leading-none shadow-sm transition duration-200 hover:-translate-y-px hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 focus-visible:ring-offset-1 active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none ${
                          isSelected ? 'font-bold text-white' : 'font-medium'
                        }`}
                        key={phase.id}
                        onClick={() => {
                          setSelectedPhaseId(phase.id)
                          if (getActiveProgramId() === selectedProgram.id) {
                            saveActiveProgramPhaseId(phase.id)
                          }
                          setSelectedChapter(null)
                          setSelectedLesson(null)
                          setOpenShortcut(null)
                          setSubjectShortcut(null)
                          setAnimatedChapter(null)
                          setDashboardClassLesson(null)
                          setModelTestDashboard(null)
                          setModelTestDetail(null)
                          setLessonFilter('all')
                        }}
                        role="tab"
                        style={
                          isSelected
                            ? { background: subjectColor, borderColor: subjectColor }
                            : undefined
                        }
                        type="button"
                      >
                        {isSelected && (
                          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-white" />
                        )}
                        {phase.title ?? ''}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* CourseFeatureShortcuts: Quiz & Exam / E-Book / Animated at
                subject level, one panel open at a time. */}
            <CourseFeatureShortcuts
              language={language}
              onSelect={(key) => {
                setSubjectShortcut((value) => (value === key ? null : key))
                setAnimatedChapter(null)
              }}
              selected={subjectShortcut}
              withSubtitles={false}
            />

            {subjectShortcut === 'quiz' && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading practice quiz…', 'প্র্যাকটিস কুইজ লোড হচ্ছে…')}
                  </div>
                }
              >
                <PracticeQuizPanel
                  chapterId=""
                  classCode={profile?.class?.code}
                  group={profile?.study_group}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={
                    (selectedSubject?.display_bn ?? selectedSubjectTitle) ||
                    selectedSubjectCode
                  }
                  onBack={() => setSubjectShortcut(null)}
                  onDone={() => setSubjectShortcut(null)}
                  userName={[profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null}
                  userClass={profile?.class?.display ?? profile?.class?.code ?? null}
                  userAvatar={profile?.avatar ?? null}
                />
              </Suspense>
            )}

            {subjectShortcut === 'notes' && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading smart notes…', 'স্মার্ট নোট লোড হচ্ছে…')}
                  </div>
                }
              >
                <SmartNotesPanel
                  chapterId=""
                  phaseId={effectivePhaseId || null}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={
                    (selectedSubject?.display_bn ?? selectedSubjectTitle) ||
                    selectedSubjectCode
                  }
                />
              </Suspense>
            )}

            {subjectShortcut === 'animated' && !animatedChapter && (
              <div className="surface overflow-hidden rounded-[20px] shadow-sm">
                <div className="border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
                  <p className="truncate text-[15px] font-extrabold leading-snug">
                    {(selectedSubject?.display_bn ?? selectedSubjectTitle) ||
                      tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসন')}
                  </p>
                  <p className="muted mt-0.5 truncate text-[13px] font-medium leading-snug">
                    {(chaptersQuery.data?.length ?? 0) > 0
                      ? tr(
                          language,
                          `${chaptersQuery.data?.length} Chapters`,
                          `মোট ${toLocalizedDigits(chaptersQuery.data?.length ?? 0, language)} টি অধ্যায়`,
                        )
                      : tr(language, 'Select a chapter', 'অধ্যায় নির্বাচন করুন')}
                  </p>
                </div>
                {chaptersQuery.isLoading ? (
                  <p className="muted p-6 text-center text-sm font-semibold" role="status">
                    {tr(language, 'Loading chapters...', 'অধ্যায়সমূহ লোড হচ্ছে...')}
                  </p>
                ) : (chaptersQuery.data?.length ?? 0) === 0 ? (
                  <p className="muted p-6 text-center text-sm font-semibold">
                    {tr(
                      language,
                      'No chapters found for this subject',
                      'এই বিষয়ের কোনো অধ্যায় পাওয়া যায়নি',
                    )}
                  </p>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {chaptersQuery.data?.map((chapter, index) => {
                      const rawNo = chapter.chapter_no ?? chapter.no
                      const serialText =
                        typeof rawNo === 'number'
                          ? tr(
                              language,
                              `Chapter ${Math.trunc(rawNo)}`,
                              `অধ্যায় ${toLocalizedDigits(Math.trunc(rawNo), language)}`,
                            )
                          : typeof rawNo === 'string' && rawNo.trim()
                            ? tr(
                                language,
                                `Chapter ${rawNo}`,
                                `অধ্যায় ${toLocalizedDigits(rawNo, language)}`,
                              )
                            : tr(
                                language,
                                `Chapter ${index}`,
                                `অধ্যায় ${toLocalizedDigits(index, language)}`,
                              )
                      return (
                        <li key={`${chapter.chapter_id ?? chapter.id}_${index}`}>
                          <button
                            className="group flex w-full min-w-0 items-center justify-between gap-3 px-4 py-3.5 text-left transition duration-200 hover:bg-slate-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8B5CF6]/60 active:bg-slate-500/10 active:scale-[0.995] sm:px-5 sm:py-4"
                            onClick={() => setAnimatedChapter(chapter)}
                            type="button"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-[15px] font-bold leading-snug [display:-webkit-box] sm:text-base [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
                                {academicChapterEffectiveName(chapter, language)}
                              </span>
                              <span className="muted mt-1 block text-[13px] font-medium leading-snug">
                                {serialText}
                              </span>
                            </span>
                            <span
                              aria-hidden
                              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#E0E7FF] text-[#3B4FE4] shadow-sm transition duration-200 group-hover:scale-105"
                            >
                              <PlayCircle size={20} />
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}

            {subjectShortcut === 'animated' && animatedChapter && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading animated lessons…', 'অ্যানিমেটেড লেসন লোড হচ্ছে…')}
                  </div>
                }
              >
                <AnimatedLessonsPanel
                  altChapterId={animatedChapter.id}
                  chapterId={
                    animatedChapter.chapter_id?.trim()
                      ? animatedChapter.chapter_id
                      : animatedChapter.id
                  }
                  chapterName={academicChapterEffectiveName(animatedChapter, language)}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={
                    (selectedSubject?.display_bn ?? selectedSubjectTitle) ||
                    selectedSubjectCode
                  }
                  watermark={
                    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
                    profile?.user?.phone ||
                    ''
                  }
                />
              </Suspense>
            )}

            {!subjectShortcut && (
            <>
            {/* Section header: Chapters (N) + active phase pill. */}
            <div className="flex min-w-0 items-center justify-between gap-2 pt-1">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  aria-hidden
                  className="grid shrink-0 place-items-center rounded-lg p-[5px]"
                  style={{
                    background: colorWithAlpha(
                      subjectChapterColor(
                        selectedSubject?.color_code ?? selectedSubjectColorCode,
                      ),
                      0.14,
                    ),
                    color: subjectChapterColor(
                      selectedSubject?.color_code ?? selectedSubjectColorCode,
                    ),
                  }}
                >
                  <Compass size={16} />
                </span>
                <h4 className="min-w-0 truncate text-[15px] font-extrabold leading-tight sm:text-base">
                  {tr(
                    language,
                    `Chapters (${chaptersQuery.data?.length ?? 0})`,
                    `অধ্যায়সমূহ (${toLocalizedDigits(chaptersQuery.data?.length ?? 0, language)}টি)`,
                  )}
                </h4>
              </div>
              {(() => {
                const activePhaseTitle =
                  phasesQuery.data?.find((phase) => phase.id === effectivePhaseId)
                    ?.title ?? ''
                if (!activePhaseTitle.trim()) return null
                const phaseColor = subjectChapterColor(
                  selectedSubject?.color_code ?? selectedSubjectColorCode,
                )
                return (
                  <span
                    className="inline-flex max-w-[45%] shrink-0 items-center rounded-full px-2.5 py-1 text-center text-[11px] font-bold leading-tight [overflow-wrap:anywhere]"
                    style={{
                      background: colorWithAlpha(phaseColor, 0.12),
                      color: phaseColor,
                    }}
                  >
                    {activePhaseTitle}
                  </span>
                )
              })()}
            </div>

            {chaptersQuery.isLoading && (
              <div
                aria-busy="true"
                aria-label={tr(language, 'Loading chapters…', 'অধ্যায় লোড হচ্ছে…')}
                className="grid gap-3 sm:gap-3.5 lg:grid-cols-2 lg:gap-4"
                role="status"
              >
                {[0, 1, 2, 3].map((index) => (
                  <div className="shimmer-box h-[92px] rounded-[20px]" key={index} />
                ))}
              </div>
            )}

            {!chaptersQuery.isLoading &&
              chaptersQuery.isError &&
              (chaptersQuery.data?.length ?? 0) === 0 && (
                <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
                  <BookOpen aria-hidden className="mx-auto text-rose-500" size={32} />
                  <p className="mx-auto mt-4 max-w-md text-[15px] font-semibold leading-relaxed [overflow-wrap:anywhere]">
                    {chaptersQuery.error instanceof Error && chaptersQuery.error.message
                      ? tr(
                          language,
                          `Failed to load chapters: ${chaptersQuery.error.message}`,
                          `অধ্যায় লোড করতে সমস্যা হয়েছে: ${chaptersQuery.error.message}`,
                        )
                      : tr(language, 'No chapters found', 'অধ্যায় পাওয়া যায়নি')}
                  </p>
                  <button
                    className="mx-auto mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-extrabold leading-none text-white shadow-sm transition duration-200 hover:-translate-y-px hover:shadow-md hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.98] motion-reduce:transform-none"
                    onClick={() => void chaptersQuery.refetch()}
                    style={{
                      background: subjectChapterColor(
                        selectedSubject?.color_code ?? selectedSubjectColorCode,
                      ),
                    }}
                    type="button"
                  >
                    <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                  </button>
                </div>
              )}

            {!chaptersQuery.isLoading &&
              !chaptersQuery.isError &&
              chaptersQuery.data?.length === 0 && (
                <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
                  <Inbox aria-hidden className="muted mx-auto opacity-50" size={44} />
                  <p className="muted mt-2.5 text-sm font-medium">
                    {tr(language, 'No chapters in this phase', 'এই কোয়ার্টারে কোনো অধ্যায় নেই')}
                  </p>
                </div>
              )}

            {(chaptersQuery.data?.length ?? 0) > 0 && (
              <div className="grid gap-3 sm:grid-cols-2 sm:gap-3.5 lg:gap-4">
                {chaptersQuery.data?.map((chapter) => (
                  <ChapterCard
                    chapter={chapter}
                    key={chapter.id?.trim() ? chapter.id : (chapter.chapter_id ?? academicChapterEffectiveName(chapter, language))}
                    language={language}
                    onClick={() => {
                      setSelectedChapter(chapter)
                      setSelectedLesson(null)
                      setDashboardClassLesson(null)
                      setModelTestDetail(null)
                      setOpenShortcut(null)
                      setSubjectShortcut(null)
                      setAnimatedChapter(null)
                      setLessonFilter('all')
                      window.scrollTo({ top: 0, behavior: 'smooth' })
                      onRouteChange?.(
                        chapterHash(
                          selectedProgram.id,
                          selectedSubjectCode,
                          academicChapterPrimaryId(chapter),
                        ),
                      )
                    }}
                    selected={
                      Boolean(selectedChapter) &&
                      academicChapterPrimaryId(selectedChapter!) ===
                        academicChapterPrimaryId(chapter)
                    }
                    subjectColorCode={
                      selectedSubject?.color_code ?? selectedSubjectColorCode
                    }
                  />
                ))}
              </div>
            )}
            </>
            )}
          </div>
        )}

        {inChapterView && selectedChapter && (
          <div className="space-y-4 sm:space-y-5">
            {/* ChapterLessonsScreen header: back, chapter name, subject
                below in the subject color. */}
            <div className="surface sticky top-2 z-20 flex min-w-0 items-center gap-2 rounded-[20px] px-2.5 py-2.5 shadow-md shadow-slate-950/5 sm:px-3.5">
              <button
                aria-label={tr(language, 'Back to chapters', 'অধ্যায়সমূহে ফিরুন')}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition duration-200 hover:bg-slate-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 active:scale-95"
                onClick={selectedLesson ? () => setSelectedLesson(null) : backToChapters}
                type="button"
              >
                <ArrowLeft size={20} />
              </button>
              <div className="min-w-0 flex-1">
              <h3 className="font-display truncate text-base font-extrabold leading-tight sm:text-lg lg:text-xl">
                {selectedChapterDisplayName?.trim()
                  ? selectedChapterDisplayName
                  : tr(language, 'Lessons', 'ক্লাস ও পরীক্ষা')}
              </h3>
              {(selectedSubject?.display_bn ?? selectedSubjectTitle).trim() && (
                <p
                  className="mt-0.5 truncate text-xs font-semibold leading-snug"
                  style={{
                    color: subjectChapterColor(
                      selectedSubject?.color_code ?? selectedSubjectColorCode,
                    ),
                  }}
                >
                  {selectedSubject?.display_bn ?? selectedSubjectTitle}
                </p>
              )}
              </div>
            </div>

            {/* ChapterFeatureShortcuts: exactly 3 equal cards with
                subtitles, one panel open at a time. Hidden while lessons
                load or the chapter is empty. */}
            {showChapterTools && (
              <CourseFeatureShortcuts
                language={language}
                onSelect={(key) =>
                  setOpenShortcut((value) => (value === key ? null : key))
                }
                selected={openShortcut}
                withSubtitles
              />
            )}

            {showChapterTools && !selectedLesson && (
              <Suspense fallback={null}>
                <ChapterSlidesPanel
                  altChapterId={academicChapterAltId(effectiveChapter!)}
                  chapterId={academicChapterPrimaryId(effectiveChapter!)}
                  chapterName={academicChapterEffectiveName(effectiveChapter!, language)}
                  lessons={allLessons}
                  phaseId={effectivePhaseId || null}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={selectedSubject?.display_bn || selectedSubjectCode}
                />
              </Suspense>
            )}

            {showChapterTools && openShortcut === 'quiz' && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading practice quiz…', 'প্র্যাকটিস কুইজ লোড হচ্ছে…')}
                  </div>
                }
              >
                <PracticeQuizPanel
                  chapterId={academicChapterPrimaryId(effectiveChapter!)}
                  classCode={profile?.class?.code}
                  group={profile?.study_group}
                  programId={selectedProgram.id}
                  subjectCode={selectedSubjectCode}
                  subjectTitle={selectedSubject?.display_bn || selectedSubjectCode}
                  targetChapterId={academicChapterPrimaryId(effectiveChapter!)}
                  targetChapterName={academicChapterEffectiveName(effectiveChapter!, language)}
                  onBack={() => setOpenShortcut(null)}
                  onDone={() => setOpenShortcut(null)}
                  userName={[profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || null}
                  userClass={profile?.class?.display ?? profile?.class?.code ?? null}
                  userAvatar={profile?.avatar ?? null}
                />
              </Suspense>
            )}

            {showChapterTools && openShortcut === 'notes' && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading smart notes…', 'স্মার্ট নোট লোড হচ্ছে…')}
                  </div>
                }
              >
                <SmartNotesPanel
                  altChapterId={academicChapterAltId(effectiveChapter!)}
                  chapterId={academicChapterPrimaryId(effectiveChapter!)}
                  chapterName={academicChapterEffectiveName(effectiveChapter!, language)}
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
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading animated lessons…', 'অ্যানিমেটেড লেসন লোড হচ্ছে…')}
                  </div>
                }
              >
                <AnimatedLessonsPanel
                  altChapterId={effectiveChapter!.id}
                  chapterId={
                    effectiveChapter!.chapter_id?.trim()
                      ? effectiveChapter!.chapter_id
                      : effectiveChapter!.id
                  }
                  chapterName={academicChapterEffectiveName(effectiveChapter!, language)}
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

            {/* ChapterFilterTabs: All/Live/Upcoming/Recorded/Exams with
                counts and per-tab accent colors (All = subject color). */}
            {showChapterTools && (
              <div>
                <div
                  aria-label={tr(language, 'Lesson filters', 'ক্লাস ফিল্টার')}
                  className="-mx-1 flex gap-2 overflow-x-auto overscroll-x-contain px-1 py-1.5 [scrollbar-width:none] [-webkit-overflow-scrolling:touch] [&::-webkit-scrollbar]:hidden"
                  role="tablist"
                >
                  {(
                    [
                      {
                        key: 'all' as LessonFilterKey,
                        icon: LayoutGrid,
                        label: tr(language, 'All', 'সব'),
                        accent: subjectChapterColor(
                          selectedSubject?.color_code ?? selectedSubjectColorCode,
                        ),
                      },
                      { key: 'live' as LessonFilterKey, icon: Tv, label: tr(language, 'Live', 'চলছে'), accent: '#EF4444' },
                      { key: 'upcoming' as LessonFilterKey, icon: Clock, label: tr(language, 'Upcoming', 'আপকামিং'), accent: '#0284C7' },
                      { key: 'recorded' as LessonFilterKey, icon: PlayCircle, label: tr(language, 'Recorded', 'রেকর্ড'), accent: '#3B82F6' },
                      { key: 'exams' as LessonFilterKey, icon: ClipboardList, label: tr(language, 'Exams', 'পরীক্ষা'), accent: '#F59E0B' },
                    ]
                  ).map((tab) => {
                    const Icon = tab.icon
                    const active = lessonFilter === tab.key
                    return (
                      <button
                        aria-selected={active}
                        className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-[12.5px] leading-none shadow-sm transition duration-200 hover:-translate-y-px hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none ${
                          active ? 'font-bold text-white' : 'surface font-medium'
                        }`}
                        key={tab.key}
                        onClick={() => setLessonFilter(tab.key)}
                        role="tab"
                        style={active ? { background: tab.accent } : undefined}
                        type="button"
                      >
                        <Icon aria-hidden size={15} />
                        <span className="whitespace-nowrap">{tab.label}</span>
                        <span
                          className="inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-extrabold leading-none tabular-nums"
                          style={
                            active
                              ? { background: 'rgb(255 255 255 / 0.25)', color: '#fff' }
                              : {
                                  background: colorWithAlpha(tab.accent, 0.12),
                                  color: tab.accent,
                                }
                          }
                        >
                          {toLocalizedDigits(lessonCounts[tab.key], language)}
                        </span>
                      </button>
                    )
                  })}
                </div>
                <h4 className="mt-3 truncate text-[15px] font-extrabold leading-tight sm:text-base">
                  {filterSectionTitle[lessonFilter]}
                </h4>
              </div>
            )}

            {!selectedLesson &&
              (lessonsQuery.isLoading ||
                (!phasesQuery.isSuccess && !phasesQuery.isError)) && (
              <div
                aria-busy="true"
                aria-label={tr(language, 'Loading lessons…', 'লেসন লোড হচ্ছে…')}
                className="grid gap-3 sm:gap-3.5 lg:grid-cols-2 lg:gap-4"
                role="status"
              >
                {[0, 1, 2, 3].map((index) => (
                  <div className="shimmer-box h-40 rounded-[20px]" key={index} />
                ))}
              </div>
            )}

            {/* ChapterLessonsScreen empty state: technical error text is
                replaced by the plain no-classes message. */}
            {!selectedLesson &&
              !lessonsQuery.isLoading &&
              (phasesQuery.isSuccess || phasesQuery.isError) &&
              allLessons.length === 0 && (
              <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-rose-500/10 text-rose-500">
                  <PlayCircle aria-hidden size={32} />
                </span>
                <p className="mx-auto mt-4 max-w-md text-[15px] font-semibold leading-relaxed [overflow-wrap:anywhere]">
                  {(() => {
                    const errorMsg =
                      lessonsQuery.error instanceof Error
                        ? lessonsQuery.error.message
                        : ''
                    return !errorMsg.trim() ||
                      errorMsg.includes('আইডি') ||
                      errorMsg.includes('http') ||
                      errorMsg.includes('HTTP') ||
                      errorMsg.includes('এরর') ||
                      errorMsg.includes('Error')
                      ? tr(
                          language,
                          'No classes or lectures found in this chapter',
                          'এই অধ্যায়ে কোনো ক্লাস বা লেকচার পাওয়া যায়নি',
                        )
                      : errorMsg
                  })()}
                </p>
                <button
                  className="mx-auto mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-extrabold leading-none text-white shadow-sm transition duration-200 hover:-translate-y-px hover:shadow-md hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.98] motion-reduce:transform-none"
                  onClick={() => void lessonsQuery.refetch()}
                  style={{
                    background: subjectChapterColor(
                      selectedSubject?.color_code ?? selectedSubjectColorCode,
                    ),
                  }}
                  type="button"
                >
                  <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                </button>
              </div>
            )}

            {showChapterTools && filteredLessons.length === 0 && (
              <div className="rounded-[20px] bg-slate-500/10 px-5 py-8 text-center ring-1 ring-inset ring-slate-500/10 sm:px-6">
                <p className="muted text-[13.5px] font-medium leading-relaxed">{filterEmptyText[lessonFilter]}</p>
              </div>
            )}

            {!selectedLesson && (
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-3.5 lg:gap-4">
              {filteredLessons.map((lesson) => {
                const completed = isLessonCompletedLocally(lesson, completedIds)
                const meta = lessonCardMeta(lesson, completed, language)
                const classTypeBadge = classTypeBadgeStyle(lesson, language)
                const dateText = formatLessonCardDate(lesson, language)
                const StateIcon =
                  meta.state === 'exam-live' || meta.state === 'practice-exam'
                    ? ClipboardList
                    : meta.state === 'exam-done' || meta.state === 'recorded-done'
                      ? CircleCheck
                      : meta.state === 'live'
                        ? Tv
                        : meta.state === 'upcoming' || meta.state === 'exam-upcoming'
                          ? Clock
                          : PlayCircle
                return (
                  <button
                    aria-pressed={false}
                    className="surface group w-full min-w-0 rounded-[20px] p-3.5 text-left shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none sm:p-4"
                    key={lesson.id || `${lesson.content_id}-${lesson.start_time}`}
                    onClick={() => {
                      // Non-exam, non-model lessons are marked completed
                      // locally the moment they are opened.
                      if (!isLessonExam(lesson) && !isModelTestLesson(lesson)) {
                        void markLessonCompleted({
                          itemId: lesson.id,
                          title: lesson.title ?? '',
                          subjectId: lesson.subject_id ?? '',
                          programId: selectedProgram.id,
                          chapterId: lesson.chapter_id ?? '',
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
                        subjectTitle: selectedSubjectTitle || selectedSubject?.display_bn || '',
                        chapterId: academicChapterPrimaryId(effectiveChapter!),
                        chapterName: academicChapterEffectiveName(effectiveChapter!, language),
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
                    style={{
                      borderColor: colorWithAlpha(meta.borderBase, meta.borderAlpha),
                      borderWidth: meta.live ? 1.5 : 1,
                      boxShadow: undefined,
                      // @ts-expect-error CSS custom property for the focus ring color.
                      '--tw-ring-color': colorWithAlpha(meta.color, 0.55),
                    }}
                    type="button"
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span
                          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-1 text-[10.5px] font-extrabold leading-none ring-1 ring-inset ring-current/15"
                          style={{
                            background: colorWithAlpha(meta.tagBase, meta.tagAlpha),
                            color: meta.color,
                          }}
                        >
                          {meta.live && (
                            <span
                              aria-hidden
                              className="h-[7px] w-[7px] animate-pulse rounded-full"
                              style={{ background: meta.color }}
                            />
                          )}
                          {meta.badge}
                        </span>
                        {classTypeBadge.label !== meta.badge && (
                          <span
                            className="inline-flex min-w-0 max-w-full items-center rounded-full px-2 py-1 text-center text-[10px] font-bold leading-tight ring-1 ring-inset ring-current/15 [overflow-wrap:anywhere]"
                            style={{
                              background: classTypeBadge.backgroundColor,
                              color: classTypeBadge.textColor,
                            }}
                          >
                            {classTypeBadge.label}
                          </span>
                        )}
                      </span>
                      {completed && (
                        <CheckCircle2
                          aria-label={tr(language, 'Completed', 'সম্পন্ন')}
                          className="shrink-0 text-[#10B981]"
                          size={18}
                        />
                      )}
                    </span>
                    <span className="mt-3 flex items-center gap-3">
                      <span
                        aria-hidden
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl shadow-sm transition duration-200 group-hover:scale-[1.04] sm:h-12 sm:w-12"
                        style={{
                          background: colorWithAlpha(meta.tagBase, meta.tagAlpha),
                          color: meta.color,
                        }}
                      >
                        <StateIcon size={24} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-bold leading-snug [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
                          {formatLessonTitle(lesson.title, language)}
                        </span>
                        {dateText && (
                          <span className="muted mt-1.5 flex min-w-0 items-center gap-1 text-[11.5px] font-medium leading-snug">
                            <Clock aria-hidden className="shrink-0 opacity-70" size={12} />
                            <span className="truncate">{dateText}</span>
                          </span>
                        )}
                      </span>
                    </span>
                    <span
                      className="mt-3 flex items-center justify-between gap-2.5 rounded-xl px-3 py-2"
                      style={{ background: colorWithAlpha(meta.tagBase, 0.5) }}
                    >
                      <span className="muted min-w-0 flex-1 line-clamp-2 text-[11px] font-medium leading-snug">
                        {meta.description}
                      </span>
                      <span
                        className="inline-flex shrink-0 items-center gap-[3px] whitespace-nowrap rounded-full bg-white/35 px-2 py-1 text-xs font-extrabold leading-none dark:bg-black/15"
                        style={{ color: meta.color }}
                      >
                        {meta.action}
                        <ChevronRight
                          aria-hidden
                          className="transition group-hover:translate-x-0.5"
                          size={16}
                        />
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
            )}

            {/* Exactly one destination renders: model > exam > live > player. */}
            {selectedLesson && selectedRoute === 'model' && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading model test…', 'মডেল টেস্ট লোড হচ্ছে…')}
                  </div>
                }
              >
                <ModelTestPanel
                  detail={modelTestContextFromLesson(selectedLesson, {
                    programId: selectedProgram.id,
                    phaseId: effectivePhaseId,
                    subjectCode: selectedSubjectCode,
                    subjectTitle: selectedSubjectTitle || selectedSubject?.display_bn || '',
                    subjectColor: selectedSubject?.color_code ?? selectedSubjectColorCode ?? '#0072EC',
                  })}
                  onClose={() => setSelectedLesson(null)}
                />
              </Suspense>
            )}
            {selectedLesson && selectedRoute === 'exam' && (
              <Suspense
                fallback={
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}
                  </div>
                }
              >
                <ChapterExamPanel
                  context={{
                    sessionId: examSessionId(selectedLesson),
                    lessonId: selectedLesson.id,
                    chapterId: academicChapterPrimaryId(effectiveChapter!),
                    altChapterId: effectiveChapter!.id,
                    chapterName: academicChapterEffectiveName(effectiveChapter!, language),
                    subjectCode: selectedSubjectCode,
                    subjectTitle: selectedSubjectTitle || selectedSubject?.display_bn || '',
                    examTitle: formatLessonTitle(selectedLesson.title ?? tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা'), language),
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
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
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
              <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                {tr(language, 'Preparing lesson…', 'লেসন প্রস্তুত হচ্ছে…')}
              </div>
            )}
            {selectedLesson && selectedRoute === 'player' && resolvedLessonQuery.isError && (
              <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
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
                  <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
                    {tr(language, 'Loading player…', 'প্লেয়ার লোড হচ্ছে…')}
                  </div>
                }
              >
                <LessonPlayer
                  attachments={resolvedLessonQuery.data.attachments}
                  lesson={resolvedLessonQuery.data.lesson}
                  chapterId={academicChapterPrimaryId(effectiveChapter!)}
                  chapterName={academicChapterEffectiveName(effectiveChapter!, language)}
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
                  onBack={() => setSelectedLesson(null)}
                  onRefreshLesson={() => void resolvedLessonQuery.refetch()}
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
    <section className="space-y-6 sm:space-y-7 lg:space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-3">
        <div>
          <h2 className="font-display text-[22px] font-extrabold leading-tight tracking-[-0.01em] sm:text-2xl lg:text-[28px]">
            {tr(language, 'My courses', 'আমার কোর্স')}
          </h2>
          <p className="muted mt-1 text-sm font-medium leading-snug">
            {profile?.class?.display || className}
            {batchId ? ` • ${batchId}` : ''}
          </p>
        </div>
        <button
          className="ghost-btn inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm font-bold leading-none transition duration-200 hover:-translate-y-px hover:shadow-sm active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none"
          onClick={() => setShowEnrollments(true)}
          type="button"
        >
          <BookOpen size={18} />
          {tr(language, 'Enrollments', 'কোর্স ভর্তি')}
        </button>
      </div>

      {joinMessage && (
        <div
          className={`rounded-2xl px-4 py-3 text-sm font-bold leading-relaxed shadow-sm ring-1 ring-inset ring-current/10 [overflow-wrap:anywhere] ${
            joinMessage.kind === 'success'
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
          }`}
          role="status"
        >
          {joinMessage.text}
        </div>
      )}

      {(programsQuery.isLoading || commerceQuery.isLoading) && (
        <div className="surface rounded-3xl p-8 text-center font-bold shadow-sm sm:p-10">
          {tr(language, 'Loading courses…', 'কোর্স লোড হচ্ছে…')}
        </div>
      )}

      {programsQuery.isError && (
        <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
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
        <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
          <LockKeyhole className="mx-auto text-[#0284C7]" size={36} />
          <h3 className="font-display mt-4 text-lg font-extrabold leading-snug sm:text-xl">
            {tr(language, 'No unlocked course yet', 'এখনো কোনো আনলকড কোর্স নেই')}
          </h3>
          <p className="muted mx-auto mt-2 max-w-md text-sm leading-relaxed sm:text-[15px]">
            {tr(
              language,
              'Courses approved or unlocked by admin will appear here.',
              'অ্যাডমিন অনুমোদন বা আনলক করলে কোর্স এখানে দেখা যাবে।',
            )}
          </p>
        </div>
      )}

      <div className="grid gap-4 sm:gap-5 md:grid-cols-2 xl:grid-cols-3">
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
              className="surface group min-w-0 overflow-hidden rounded-3xl shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-xl focus-within:shadow-xl active:scale-[0.995] motion-reduce:transform-none motion-reduce:transition-none"
              key={program.id}
            >
              <button
                className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0284C7]/70 active:opacity-95"
                onClick={() => { backgroundJoinCourse(program); resetDownstream(); setSelectedProgram(program); onRouteChange?.(courseHash(program.id)) }}
                type="button"
              >
                {program.banner_url ? (
                  <img decoding="async" alt="" className="h-40 w-full object-cover object-center transition duration-500 ease-out group-hover:scale-[1.02] motion-reduce:transform-none sm:h-44" src={program.banner_url} />
                ) : (
                  <div className="h-40 bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] sm:h-44" />
                )}
                <div className="p-4 pb-0 sm:p-5 sm:pb-0">
                  <span className="inline-flex max-w-full items-center rounded-full bg-emerald-500/12 px-2.5 py-1 text-center text-[11px] font-extrabold leading-tight text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-300 sm:text-xs">
                    {detail.isTrialCurrentlyActive
                      ? tr(language, 'Free Trial Active', 'ফ্রি ট্রায়াল চলমান')
                      : accessLabel('ACTIVE', language)}
                  </span>
                  {!detail.isTrialCurrentlyActive && detail.dueAmount > 0 && (
                    <span className="ml-1.5 mt-1.5 inline-flex max-w-full items-center rounded-full bg-amber-500/15 px-2.5 py-1 text-center text-[11px] font-extrabold leading-tight text-amber-700 ring-1 ring-inset ring-amber-500/35 dark:text-amber-300 sm:ml-2 sm:mt-0 sm:text-xs">
                      {tr(language, 'Installment', 'কিস্তি চলমান')}
                    </span>
                  )}
                  {!detail.isTrialCurrentlyActive &&
                    detail.dueAmount <= 0 &&
                    detail.totalPrice > 0 && (
                      <span className="ml-1.5 mt-1.5 inline-flex max-w-full items-center rounded-full bg-sky-500/15 px-2.5 py-1 text-center text-[11px] font-extrabold leading-tight text-sky-700 ring-1 ring-inset ring-sky-500/35 dark:text-sky-300 sm:ml-2 sm:mt-0 sm:text-xs">
                        {tr(language, 'Paid in Full', 'পরিশোধিত')}
                      </span>
                    )}
                  <h3 className="font-display mt-3 line-clamp-3 text-lg font-extrabold leading-snug [overflow-wrap:anywhere] sm:text-xl">
                    {programTitle(program)}
                  </h3>
                  <p className="muted mt-2 text-[13px] font-semibold leading-snug sm:text-sm">
                    {program.subjects?.length ?? 0} {tr(language, 'subjects', 'বিষয়')}
                  </p>
                </div>
              </button>
              <div className="p-4 pt-3.5 sm:p-5 sm:pt-4">
                {detail.isTrialCurrentlyActive ? (
                  <>
                    <p className="rounded-xl bg-violet-500/10 px-3 py-2 text-[13px] font-extrabold leading-snug text-violet-700 ring-1 ring-inset ring-violet-500/20 dark:text-violet-300 sm:text-sm">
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
                        className="mt-3 min-h-11 w-full rounded-2xl bg-[#4ADE80] px-3 py-2.5 text-center text-sm font-extrabold leading-snug text-[#064E3B] shadow-sm transition duration-200 hover:-translate-y-px hover:shadow-md hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none sm:text-[15px]"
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
                    <div className="flex flex-col gap-1.5 rounded-xl bg-slate-500/[0.07] px-3 py-2.5 text-[13px] font-extrabold leading-snug ring-1 ring-inset ring-slate-500/10 sm:flex-row sm:items-center sm:justify-between sm:gap-2 sm:text-sm">
                      <span className="min-w-0 break-words text-emerald-600 dark:text-emerald-300">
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
                      <p className="mt-3 rounded-xl bg-amber-500/20 px-3 py-2.5 text-center text-xs font-extrabold leading-relaxed text-amber-700 ring-1 ring-inset ring-amber-500/25 [overflow-wrap:anywhere] dark:text-amber-200">
                        {tr(
                          language,
                          `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
                          `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
                        )}
                      </p>
                    ) : (
                      <button
                        className="mt-3 min-h-11 w-full rounded-2xl bg-[#FBBF24] px-3 py-2.5 text-center text-sm font-extrabold leading-snug text-[#0F172A] shadow-sm transition duration-200 hover:-translate-y-px hover:shadow-md hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none sm:text-[15px]"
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
                <ShikhoServerEnrollmentSection
                  isJoined={shikhoJoinedIds.has(program.id)}
                  isJoining={joiningProgramId === program.id}
                  language={language}
                  onJoin={() => manualJoinCourse(program)}
                  program={program}
                />
              </div>
            </article>
          )
        })}
      </div>

      {lockedPrograms.length > 0 && (
        <div>
          <h3 className="font-display mb-3.5 text-lg font-extrabold leading-tight sm:mb-4 sm:text-xl lg:text-2xl">
            {tr(language, 'More courses', 'আরও কোর্স')}
          </h3>
          <div className="grid gap-4 sm:gap-5 md:grid-cols-2 xl:grid-cols-3">
            {lockedPrograms.map((program) => {
              const state = resolveCourseAccessState(
                commerceQuery.data,
                program.id,
                program.title_bn,
              )
              return (
                <article
                  className="surface min-w-0 overflow-hidden rounded-3xl shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg focus-within:shadow-lg motion-reduce:transform-none"
                  key={program.id}
                >
                  <div className="relative">
                    {program.banner_url ? (
                      <img
                        alt=""
                        className="h-40 w-full object-cover object-center opacity-80 saturate-[0.85] sm:h-44"
                        src={program.banner_url}
                      />
                    ) : (
                      <div className="h-40 bg-gradient-to-br from-[#111C2D] to-[#1A283F] sm:h-44" />
                    )}
                    <span className="absolute right-3.5 top-3.5 grid h-10 w-10 place-items-center rounded-full bg-black/50 text-white shadow-md ring-1 ring-white/25 backdrop-blur sm:right-4 sm:top-4">
                      <LockKeyhole size={19} />
                    </span>
                  </div>
                  <div className="p-4 sm:p-5">
                    <span className="inline-flex max-w-full items-center rounded-full bg-amber-500/12 px-2.5 py-1 text-center text-[11px] font-extrabold leading-tight text-amber-700 ring-1 ring-inset ring-amber-500/30 dark:text-amber-300 sm:text-xs">
                      {accessLabel(state, language)}
                    </span>
                    <h4 className="font-display mt-3 line-clamp-3 text-base font-extrabold leading-snug [overflow-wrap:anywhere] sm:text-lg">
                      {programTitle(program)}
                    </h4>
                    <button
                      className="primary-btn mt-4 min-h-11 text-center text-sm leading-snug transition duration-200 hover:-translate-y-px hover:shadow-md active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none sm:text-[15px]"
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
                    <ShikhoServerEnrollmentSection
                      isJoined={shikhoJoinedIds.has(program.id)}
                      isJoining={joiningProgramId === program.id}
                      language={language}
                      onJoin={() => manualJoinCourse(program)}
                      program={program}
                    />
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
            vendor={effectiveAcademicVendor()}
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
