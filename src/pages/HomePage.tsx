import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  BadgeCheck,
  Bell,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  GraduationCap,
  Lock,
  LockOpen,
  Play,
  PlayCircle,
  CircleHelp,
  RefreshCw,
  School,
  SlidersHorizontal,
  Trophy,
  UserRound,
  X,
  Zap,
} from 'lucide-react'
import { shikhoApi } from '../lib/api'
import { formatAvatarUrl } from '../lib/avatar'
import {
  fetchAcademicPrograms,
  fetchCourseCommerceStatus,
  fetchProgramPhasesForHome,
  isCourseActivelyUnlocked,
  joinCoursesOnShikhoServerInBackground,
  type EnrolledProgram,
  resolveHomePhase,
} from '../lib/courses'
import { db } from '../lib/db'
import { ModalPortal } from '../components/ModalPortal'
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
import {
  clearActiveProgram,
  getActiveProgramId,
  getActiveProgramTitleBn,
  getSavedPhaseIdForProgram,
  saveActiveProgramFromHome,
  saveActiveProgramPhaseId,
} from '../lib/activeProgram'
import { effectiveAcademicBatchId, effectiveAcademicVendor } from '../lib/syllabus'
import type { LessonOpenContext } from '../lib/deepLinks'
import { tr, usePreferences } from '../lib/preferences'
import LiveHeaderBackground from '../components/LiveHeaderBackground'
import HomeNoticeCarousel from '../components/HomeNoticeCarousel'
import NoticePopupDialog from '../components/NoticePopupDialog'
import {
  markNoticePopupDismissed,
  parseNotices,
  popupNotices,
  safeNoticeUrl,
  shouldShowNoticePopup,
  type AppNotice,
} from '../lib/notices'
import type { CourseProfile } from './CoursesPage'

function programTitle(program?: EnrolledProgram | null): string {
  return program?.title_bn?.trim() || 'MaxBird Course'
}

/**
 * CourseSwitcherBottomSheet program badge. Precedence:
 * Free > Trial Ended > Enrolled > Free Trial > Program, from is_free and
 * enrollment_details (type / trial_end_date) as returned by the server.
 */
function programBadge(
  program: EnrolledProgram,
  language: 'bn' | 'en',
): { label: string; color: string } | null {
  // Matches Android CourseSwitcherBottomSheet.kt:
  // - Show Free when is_free or type === 'FREE'
  // - Show Enrolled when active and not trial
  // - Show Free Trial when active and trial
  // - Hide the red 'Trial Ended' pill instead of alarming unlocked students
  const details = program.enrollment_details
  const type = (details?.type ?? '').trim()
  const isActive = details?.is_active === true
  const isFree = program.is_free === true || type.toUpperCase() === 'FREE'
  const isTrial = type === 'FullApTrial' || type.toLowerCase().includes('trial') || (program.trial_enabled === true && !isFree)
  if (isFree) {
    return { label: tr(language, 'Free', 'সম্পূর্ণ ফ্রি'), color: '#10B981' }
  }
  if (isActive && !isTrial) {
    return { label: tr(language, 'Enrolled', 'ভর্তি হয়েছো'), color: '#10B981' }
  }
  const trialEnd = details?.trial_end_date ? Date.parse(details.trial_end_date) : Number.NaN
  const trialExpired = Number.isFinite(trialEnd) && trialEnd < Date.now()
  if (isActive && isTrial && !trialExpired) {
    return { label: tr(language, 'Free Trial', 'ফ্রি ট্রায়াল'), color: '#0284C7' }
  }
  if (isTrial && (trialExpired || !isActive)) {
    return null
  }
  if (details && !isTrial) {
    return { label: tr(language, 'Enrolled', 'ভর্তি হয়েছো'), color: '#10B981' }
  }
  return null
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

const BN_DIGITS = '০১২৩৪৫৬৭৮৯'
function digits(value: string | number, language: 'bn' | 'en'): string {
  const text = String(value)
  return language === 'bn' ? text.replace(/\d/g, (d) => BN_DIGITS[Number(d)]) : text
}
/** HomeHeaderComponent: Dhaka time-of-day greeting, exact hour bands. */
function dhakaGreeting(language: 'bn' | 'en'): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka', hour: 'numeric', hourCycle: 'h23',
  }).format(new Date()))
  if (hour >= 5 && hour <= 11) return tr(language, 'Good Morning,', 'শুভ সকাল,')
  if (hour >= 12 && hour <= 15) return tr(language, 'Good Afternoon,', 'শুভ দুপুর,')
  if (hour >= 16 && hour <= 17) return tr(language, 'Good Afternoon,', 'শুভ অপরাহ্ন,')
  if (hour >= 18 && hour <= 20) return tr(language, 'Good Evening,', 'শুভ সন্ধ্যা,')
  return tr(language, 'Hello,', 'হ্যালো,')
}
/** SyllabusUtils.formatClassDisplayName (exact mapping). */
function formatClassDisplayName(code: string | undefined, language: 'bn' | 'en'): string {
  const clean = code?.trim() ?? ''
  if (!clean) return ''
  const map: Record<string, [string, string]> = {
    C5: ['Class 5', 'পঞ্চম শ্রেণি'], C05: ['Class 5', 'পঞ্চম শ্রেণি'], 'CLASS 5': ['Class 5', 'পঞ্চম শ্রেণি'], '5': ['Class 5', 'পঞ্চম শ্রেণি'],
    C6: ['Class 6', 'ষষ্ঠ শ্রেণি'], C06: ['Class 6', 'ষষ্ঠ শ্রেণি'], 'CLASS 6': ['Class 6', 'ষষ্ঠ শ্রেণি'], '6': ['Class 6', 'ষষ্ঠ শ্রেণি'],
    C7: ['Class 7', 'সপ্তম শ্রেণি'], C07: ['Class 7', 'সপ্তম শ্রেণি'], 'CLASS 7': ['Class 7', 'সপ্তম শ্রেণি'], '7': ['Class 7', 'সপ্তম শ্রেণি'],
    C8: ['Class 8', 'অষ্টম শ্রেণি'], C08: ['Class 8', 'অষ্টম শ্রেণি'], 'CLASS 8': ['Class 8', 'অষ্টম শ্রেণি'], '8': ['Class 8', 'অষ্টম শ্রেণি'],
    C9: ['Class 9', 'নবম শ্রেণি'], C09: ['Class 9', 'নবম শ্রেণি'], 'CLASS 9': ['Class 9', 'নবম শ্রেণি'], '9': ['Class 9', 'নবম শ্রেণি'], IX: ['Class 9', 'নবম শ্রেণি'],
    C10: ['Class 10', 'দশম শ্রেণি'], 'CLASS 10': ['Class 10', 'দশম শ্রেণি'], '10': ['Class 10', 'দশম শ্রেণি'], X: ['Class 10', 'দশম শ্রেণি'],
    C11: ['Class 11', 'একাদশ শ্রেণি'], 'CLASS 11': ['Class 11', 'একাদশ শ্রেণি'], '11': ['Class 11', 'একাদশ শ্রেণি'], XI: ['Class 11', 'একাদশ শ্রেণি'],
    C12: ['Class 12', 'দ্বাদশ শ্রেণি'], 'CLASS 12': ['Class 12', 'দ্বাদশ শ্রেণি'], '12': ['Class 12', 'দ্বাদশ শ্রেণি'], XII: ['Class 12', 'দ্বাদশ শ্রেণি'],
    HSC: ['HSC', 'এইচএসসি'], SSC: ['SSC', 'এসএসসি'],
  }
  const hit = map[clean.toUpperCase()]
  return hit ? tr(language, hit[0], hit[1]) : clean
}
/** SyllabusUtils.formatStudyGroupDisplayName (no department suffix). */
function formatStudyGroupDisplayName(raw: string | undefined, language: 'bn' | 'en'): string {
  const clean = raw?.trim() ?? ''
  if (!clean) return ''
  const key = clean.toLowerCase()
  if (['science', 'science_group', 'sci', 'বিজ্ঞান', 'বিজ্ঞান বিভাগ'].includes(key)) return tr(language, 'Science', 'বিজ্ঞান')
  if (['humanities', 'humanities_group', 'arts', 'hum', 'মানবিক', 'মানবিক বিভাগ'].includes(key)) return tr(language, 'Humanities', 'মানবিক')
  if (['business_studies', 'businessstudies', 'business_studies_group', 'business', 'commerce', 'bus', 'bs', 'bba', 'ব্যবসায় শিক্ষা', 'ব্যবসায় শিক্ষা', 'ব্যবসায়', 'ব্যবসায়'].includes(key)) return tr(language, 'Business Studies', 'ব্যবসায় শিক্ষা')
  if (key === 'none' || key === 'null') return ''
  return clean
}
/** ShikhoPlayerManager.formatTime. */
function formatPlaybackTime(ms: number, language: 'bn' | 'en'): string {
  if (ms <= 0) return digits('00:00', language)
  const total = Math.floor(ms / 1000)
  const sec = total % 60
  const min = Math.floor(total / 60) % 60
  const hr = Math.floor(total / 3600)
  const pad = (n: number) => String(n).padStart(2, '0')
  return digits(hr > 0 ? `${pad(hr)}:${pad(min)}:${pad(sec)}` : `${pad(min)}:${pad(sec)}`, language)
}

export default function HomePage({
  profile,
  userId,
  showRoutine = false,
  onOpenCourses,
  onOpenLesson,
  onShowRoutineChange,
  onActiveProgramSwitch,
}: {
  profile?: CourseProfile
  userId: string
  canViewProfiles?: boolean
  showRoutine?: boolean
  onActiveProgramSwitch?: () => void
  onOpenCourses: () => void
  onOpenLibrary: () => void
  onOpenLesson: (context: Omit<LessonOpenContext, 'nonce'>) => void
  onShowRoutineChange: (show: boolean) => void
}) {
  const { language, headerWallpaper } = usePreferences()
  const [selectedProgramId, setSelectedProgramId] = useState(() => getActiveProgramId() ?? '')
  const [savedProgramTitleBn, setSavedProgramTitleBn] = useState(() => getActiveProgramTitleBn())
  const [subjectSelectionOverride, setSubjectSelectionOverride] = useState<{ programId: string; codes: Set<string> } | null>(null)
  const [showSubjectFilter, setShowSubjectFilter] = useState(false)
  const [isSavingSubjectFilter, setIsSavingSubjectFilter] = useState(false)
  const [showNoticePopup, setShowNoticePopup] = useState(false)
  const [showCourseSwitcher, setShowCourseSwitcher] = useState(false)
  const [featurePickerMode, setFeaturePickerMode] = useState<'practice_quiz' | 'animated_lessons' | null>(null)
  const [dismissedContinue, setDismissedContinue] = useState<{ key: string; ts: number }>(() => {
    try {
      return {
        key: localStorage.getItem('dismissed_continue_key') ?? '',
        ts: Number(localStorage.getItem('dismissed_continue_ts') ?? 0) || 0,
      }
    } catch { return { key: '', ts: 0 } }
  })
  const noticePopupCheckedRef = useRef(false)
  const queryClient = useQueryClient()
  const backgroundJoinAttemptedRef = useRef<Set<string>>(new Set())
  const className = profile?.class?.code?.trim() ?? ''
  const batchId = effectiveAcademicBatchId(className, profile?.passing_year)
  // HomeScreen displayName: first name, else full name, else Student;
  // literal Student/শিক্ষার্থী values are treated as missing.
  const fullName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim()
  const displayName =
    profile?.first_name?.trim() && !['শিক্ষার্থী', 'Student'].includes(profile.first_name.trim())
      ? profile.first_name.trim()
      : fullName && !['শিক্ষার্থী', 'Student'].includes(fullName)
        ? fullName
        : tr(language, 'Student', 'শিক্ষার্থী')
  const subtitle =
    [
      formatClassDisplayName(profile?.class?.code, language),
      formatStudyGroupDisplayName(profile?.study_group, language),
      profile?.school?.name?.trim() ?? '',
    ].filter(Boolean).join(' • ') || tr(language, 'Student', 'শিক্ষার্থী')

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
  const noticesQuery = useQuery({
    queryKey: ['app-notices'],
    queryFn: () =>
      shikhoApi.supabaseTable<unknown>(
        'app_notices',
        '?is_active=eq.true&order=priority.desc,created_at.desc',
      ),
  })
  const notices = useMemo(
    () => parseNotices(noticesQuery.data, language),
    [language, noticesQuery.data],
  )
  const noticePopups = useMemo(() => popupNotices(notices), [notices])

  // HomeViewModel.fetchAppNotices: decide the startup popup once, after the
  // first successful fetch of this mount (shouldShowPopup suppression rules).
  useEffect(() => {
    if (noticePopupCheckedRef.current || !noticesQuery.isSuccess) return
    noticePopupCheckedRef.current = true
    if (shouldShowNoticePopup(notices)) setShowNoticePopup(true)
  }, [notices, noticesQuery.isSuccess])

  // HomeScreen.handleNoticeAction: safe URLs only, opened in a new tab
  // (PDFs too on web; Android used its in-app PDF viewer).
  const openNoticeAction = (notice: AppNotice) => {
    const url = safeNoticeUrl(notice.actionUrl)
    if (url) window.open(url, '_blank', 'noopener,noreferrer')
  }
  const dismissNoticePopup = (dontShowAgainToday: boolean) => {
    markNoticePopupDismissed(notices, dontShowAgainToday)
    setShowNoticePopup(false)
  }

  const localQuery = useQuery({
    queryKey: ['home-local-progress'],
    queryFn: async () => ({
      progress: await db.videoPlaybackProgress.orderBy('lastWatchedTimestamp').reverse().toArray(),
    }),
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

  // CourseViewModel.fetchEnrolledPrograms background auto-join (Home is
  // where programs+commerce first load): admin-unlocked courses not yet
  // joined on the Shikho server are joined sequentially in the background;
  // raw enrolled ids count as joined. On a join, reload
  // programs/phases/subjects/chapters/lessons.
  useEffect(() => {
    if (!programsQuery.isSuccess || !commerceQuery.isSuccess) return
    const targets = activePrograms.filter(
      (program) => !backgroundJoinAttemptedRef.current.has(program.id),
    )
    if (!targets.length) return
    for (const program of targets) {
      backgroundJoinAttemptedRef.current.add(program.id)
    }
    void joinCoursesOnShikhoServerInBackground({
      programs: targets,
      rawEnrolledIds: (programsQuery.data?.enrolled ?? []).map(
        (program) => program.id,
      ),
      phone: profile?.user?.phone,
      userId,
      language,
    }).then((newlyJoined) => {
      if (!newlyJoined.length) return
      for (const queryKey of [
        ['academic-programs'],
        ['course-commerce'],
        ['program-phases'],
        ['academic-subjects'],
        ['priority-subjects'],
        ['program-chapters'],
        ['chapter-lessons'],
        ['home-weekly-routine'],
      ]) {
        void queryClient.invalidateQueries({ queryKey })
      }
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

  // HomeViewModel.fetchAcademicPrograms: saved id -> in-memory id ->
  // saved title_bn -> first unlocked program.
  const selectedProgram =
    activePrograms.find((program) => program.id === selectedProgramId) ??
    activePrograms.find(
      (program) => savedProgramTitleBn?.trim() && program.title_bn === savedProgramTitleBn,
    ) ??
    activePrograms[0]
  useEffect(() => {
    if (!programsQuery.isSuccess || !commerceQuery.isSuccess) return
    if (selectedProgram) {
      // Android re-saves the resolved active program (phase cleared only
      // when the program actually changed).
      saveActiveProgramFromHome(selectedProgram)
      if (savedProgramTitleBn !== (selectedProgram.title_bn ?? null)) {
        setSavedProgramTitleBn(selectedProgram.title_bn ?? null)
      }
    } else if (lockedCount > 0) {
      clearActiveProgram()
      setSavedProgramTitleBn(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programsQuery.isSuccess, commerceQuery.isSuccess, selectedProgram?.id, lockedCount])

  const phasesQuery = useQuery({
    queryKey: ['program-phases', 'home', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchProgramPhasesForHome(selectedProgram!.id),
  })
  const phasesSettled = phasesQuery.isSuccess || phasesQuery.isError
  const effectivePhaseId = resolveHomePhase(phasesQuery.data ?? [])?.id ?? ''
  // HomeViewModel.fetchWeeklyRoutine saves the resolved phase for the
  // active program once phases load.
  useEffect(() => {
    if (
      selectedProgram &&
      effectivePhaseId &&
      getActiveProgramId() === selectedProgram.id &&
      getSavedPhaseIdForProgram(selectedProgram.id) !== effectivePhaseId
    ) {
      saveActiveProgramPhaseId(effectivePhaseId)
    }
  }, [selectedProgram, effectivePhaseId])
  const prioritySubjectsQuery = useQuery({
    queryKey: ['priority-subjects', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id && phasesSettled),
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
    // Android resolves the phase first, then fetches lessons; firing with
    // a blank/stale phase cached an empty routine after a course switch.
    enabled: Boolean(selectedProgram?.id && phasesSettled),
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

  // VideoProgressManager.getLatestResumableLessonFlow: first (newest) item
  // with lessonId+title, >5s in, unfinished, not within last 10s, and not
  // dismissed at/after its lastWatchedTimestamp.
  const continueItem = (localQuery.data?.progress ?? []).find((item) => {
    const hasLessonId = Boolean(item.lessonId?.trim()) && item.lessonId !== 'null'
    const eligible =
      item.lastPositionMs > 5000 &&
      !item.isCompleted &&
      (item.totalDurationMs <= 0 || item.lastPositionMs < item.totalDurationMs - 10000)
    const dismissed =
      dismissedContinue.key === item.videoKey &&
      item.lastWatchedTimestamp <= dismissedContinue.ts
    return hasLessonId && Boolean(item.title?.trim()) && eligible && !dismissed
  })
  const dismissContinue = () => {
    if (!continueItem) return
    try {
      localStorage.setItem('dismissed_continue_key', continueItem.videoKey)
      localStorage.setItem('dismissed_continue_ts', String(continueItem.lastWatchedTimestamp))
    } catch { /* device-local only */ }
    setDismissedContinue({ key: continueItem.videoKey, ts: continueItem.lastWatchedTimestamp })
  }
  const resumeContinue = () => {
    const item = continueItem
    if (!item?.lessonId?.trim()) return
    let lesson: StudentLessonItem | null = null
    try { lesson = item.lessonJson ? (JSON.parse(item.lessonJson) as StudentLessonItem) : null } catch { lesson = null }
    // Android merges routine/cache/metadata; web's stored lessonJson is the
    // exact lesson object, with stored ids filling any gaps.
    const base: StudentLessonItem = lesson?.id
      ? lesson
      : { id: item.lessonId.trim(), title: item.title, subject_name: item.subjectName }
    onOpenLesson({
      lesson: {
        ...base,
        content_id: base.content_id || item.chapterId || undefined,
        chapter_id: base.chapter_id || item.chapterId || undefined,
        recording_url: base.recording_url || undefined,
      },
      programId: selectedProgram?.id,
      phaseId: item.phaseId || base.phase_id || effectivePhaseId,
      subjectCode: item.subjectCode || base.subject_id || base.live_class?.subject_id || undefined,
      subjectTitle: item.subjectName || base.subject_name || undefined,
      chapterId: item.chapterId || base.chapter_id || base.live_class?.chapter_id || undefined,
      chapterName: item.chapterName || base.chapter_name || undefined,
    })
  }
  // HomeBottomFeaturesSection totalScorePercent: mean of non-null phase %.
  const phases = phasesQuery.data ?? []
  const avgProgressPct = (() => {
    const valid = phases.map((phase) => phase.course_progress_percentage).filter((v): v is number => v != null)
    return valid.length ? Math.min(100, Math.max(0, Math.trunc(valid.reduce((a, b) => a + b, 0) / valid.length))) : 0
  })()
  const isPremium = activePrograms.length > 0

  const homeLoading = programsQuery.isLoading || commerceQuery.isLoading
  const homeError = programsQuery.isError && activePrograms.length === 0
  const continueProgress = continueItem
    ? continueItem.totalDurationMs > 0
      ? Math.min(0.99, Math.max(0.03, continueItem.lastPositionMs / continueItem.totalDurationMs))
      : continueItem.percentage > 0
        // Entity percentage is a 0..1 fraction; >1 tolerated for rows
        // written by earlier web builds that stored 0..100.
        ? Math.min(0.99, Math.max(0.03, continueItem.percentage > 1 ? continueItem.percentage / 100 : continueItem.percentage))
        : 0.12
    : 0
  const continuePercent = Math.min(99, Math.max(1, Math.round(continueProgress * 100)))
  const continueRemaining = continueItem
    ? continueItem.totalDurationMs > continueItem.lastPositionMs
      ? language === 'bn'
        ? `${digits(Math.max(1, Math.floor((continueItem.totalDurationMs - continueItem.lastPositionMs) / 60000)), language)} মি. বাকি`
        : `${Math.max(1, Math.floor((continueItem.totalDurationMs - continueItem.lastPositionMs) / 60000))}m left`
      : language === 'bn'
        ? `${formatPlaybackTime(continueItem.lastPositionMs, language)} থেকে শুরু`
        : `Resume at ${formatPlaybackTime(continueItem.lastPositionMs, language)}`
    : ''

  return (
    <section className="home5 space-y-5 sm:space-y-6 lg:space-y-7">
      {/* HomeHeaderComponent: live wallpaper, avatar, Dhaka greeting,
          verified subtitle, notification bell, course-switcher pill. */}
      <header className="home5-header relative overflow-hidden rounded-3xl text-white shadow-xl shadow-sky-950/20 ring-1 ring-white/10 sm:rounded-[1.75rem]">
        <LiveHeaderBackground config={headerWallpaper} />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/30" />
        <div className="relative p-4 pb-6 sm:p-6 sm:pb-7 lg:p-7 lg:pb-8">
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              aria-label={tr(language, 'Profile photo', 'প্রোফাইল ছবি')}
              className={`home5-avatar ${isPremium ? 'home5-avatar-premium' : ''}`}
              onClick={() => { window.location.hash = '#/settings' }}
              type="button"
            >
              <span className="home5-avatar-inner">
                {profile?.avatar ? (
                  <img decoding="async" alt="" className="h-full w-full object-cover" src={formatAvatarUrl(profile.avatar, displayName)} />
                ) : (
                  <span className="home5-avatar-fallback">{(displayName.trim()[0] ?? 'U').toUpperCase()}</span>
                )}
              </span>
              <span className={`home5-avatar-dot ${isPremium ? 'bg-amber-400' : 'bg-emerald-500'}`} />
            </button>
            <div className="min-w-0 flex-1">
              <h2 className="home5-greeting font-display flex min-w-0 items-center gap-2 text-lg font-extrabold leading-tight tracking-[-0.01em] sm:text-2xl lg:text-[28px]">
                <span className="truncate">{dhakaGreeting(language)} {displayName}</span>
                <span aria-hidden className="home5-wave shrink-0">👋</span>
              </h2>
              <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-snug text-white/90 sm:text-sm">
                <BadgeCheck className="shrink-0 text-sky-400" size={15} />
                <span className="truncate">{subtitle}</span>
              </p>
            </div>
            <button
              aria-label={tr(language, 'Notifications', 'নোটিফিকেশন')}
              className="home5-bell"
              onClick={() => document.getElementById('home5-notices')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              type="button"
            >
              <Bell size={19} />
              {notices.length > 0 && (
                <span className="home5-bell-badge">{digits(notices.length > 9 ? '9+' : notices.length, language)}</span>
              )}
            </button>
          </div>
          <button className="home5-switcher" onClick={() => setShowCourseSwitcher(true)} type="button">
            <span className="home5-switcher-icon"><GraduationCap size={17} /></span>
            <span className="min-w-0 flex-1 truncate text-left text-sm font-bold leading-snug sm:text-[15px]">
              {selectedProgram ? programTitle(selectedProgram) : tr(language, 'Select Course', 'কোর্স নির্বাচন করুন')}
            </span>
            <span className="home5-switcher-chip">
              {tr(language, 'Switch', 'পরিবর্তন')}
              <ChevronDown size={16} />
            </span>
          </button>
        </div>
      </header>

      {/* AccountCompletionBanner (exact Android condition + strings). */}
      {(displayName === 'শিক্ষার্থী' || displayName === 'Student' || !profile?.first_name?.trim()) && (
        <div className="home5-banner surface relative overflow-hidden rounded-3xl p-4 shadow-sm sm:p-5">
          <div className="relative flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <span className="home5-banner-icon"><UserRound size={24} /></span>
            <div className="min-w-0 flex-1">
              <h3 className="font-display text-base font-extrabold leading-snug sm:text-lg">{tr(language, 'Complete Profile', 'প্রোফাইল সম্পূর্ণ করুন')}</h3>
              <p className="muted mt-0.5 text-sm leading-relaxed">
                {tr(language, 'Add your name and institution for personalized routine & alerts.', 'সঠিক সিলেবাস ও রুটিন পেতে নাম ও প্রতিষ্ঠানের তথ্য যোগ করুন।')}
              </p>
            </div>
            <button className="primary-btn inline-flex w-full items-center justify-center gap-2 px-5 sm:!w-auto" onClick={() => { window.location.hash = '#/settings' }} type="button">
              {tr(language, 'Complete Now', 'এখনই করুন')} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {homeLoading ? (
        <div aria-hidden className="space-y-4">
          <div className="shimmer-box h-40 rounded-3xl sm:h-44" />
          <div className="grid gap-3.5 sm:grid-cols-2 sm:gap-4">
            <div className="shimmer-box h-32 rounded-3xl sm:h-36" />
            <div className="shimmer-box h-32 rounded-3xl sm:h-36" />
          </div>
        </div>
      ) : homeError ? (
        <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
          <h3 className="font-display text-lg font-extrabold leading-snug sm:text-xl">{tr(language, 'Unable to Load Courses', 'কোর্স লোড করা যায়নি')}</h3>
          <p className="muted mx-auto mt-2 max-w-md text-sm leading-relaxed">
            {tr(language, 'Check your internet connection and try again', 'ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন')}
          </p>
          <button
            className="primary-btn mx-auto mt-5 inline-flex !w-auto items-center gap-2 px-6"
            onClick={() => { void programsQuery.refetch(); void commerceQuery.refetch() }}
            type="button"
          >
            <RefreshCw size={17} /> {tr(language, 'Try Again', 'আবার চেষ্টা করুন')}
          </button>
        </div>
      ) : (
        <>
          {notices.length > 0 && (
            <div id="home5-notices" className="scroll-mt-24">
              <HomeNoticeCarousel notices={notices} onNoticeClick={openNoticeAction} />
            </div>
          )}

          {activePrograms.length === 0 && (
            <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-7">
              <LockOpen className="mx-auto text-[#0284C7]" size={34} />
              <h3 className="font-display mt-3 text-xl font-extrabold">{tr(language, 'No Active Courses', 'কোনো সক্রিয় কোর্স নেই')}</h3>
              <p className="muted mx-auto mt-2 max-w-lg text-sm leading-relaxed">
                {tr(language, 'Open the Courses tab to request access, start a free trial, or enroll in a course.', 'কোর্স ট্যাবে গিয়ে ফ্রি ট্রায়াল নিতে বা কোর্সে ভর্তি হয়ে ক্লাস শুরু করুন।')}
              </p>
              <button className="primary-btn mx-auto mt-5 inline-flex !w-auto items-center gap-2 px-6" onClick={onOpenCourses} type="button">
                <School size={18} /> {tr(language, 'Browse Courses', 'কোর্স দেখুন')}
              </button>
            </div>
          )}

          {/* ContinueLearningCard: single latest resumable lesson. */}
          {continueItem && (
            <article className="home5-continue transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 active:scale-[0.995] motion-reduce:transform-none motion-reduce:transition-none" data-testid="home_continue_learning_card">
              <button className="home5-continue-main" onClick={resumeContinue} type="button">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="home5-live-dot" />
                  <span className="text-[11px] font-extrabold uppercase leading-tight tracking-wide text-[#0284C7] dark:text-sky-400 sm:text-xs">
                    {tr(language, 'Continue Learning', 'পড়া চালিয়ে যান')}
                  </span>
                  {continueItem.subjectName?.trim() && (
                    <span className="home5-subject-pill">{continueItem.subjectName}</span>
                  )}
                </span>
                <span className="mt-3 flex items-center gap-3 sm:gap-4">
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-display text-base font-extrabold leading-snug sm:text-lg lg:text-xl">{continueItem.title}</span>
                    <span className="muted mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] font-semibold leading-snug sm:text-sm">
                      <Clock3 size={14} /> {continueRemaining}
                      <span aria-hidden>•</span>
                      <span className="font-extrabold text-[#0284C7] dark:text-sky-400">{digits(continuePercent, 'bn')}%</span>
                    </span>
                  </span>
                  <span className="home5-play" aria-label={tr(language, 'Resume Class', 'ক্লাস চালু করুন')}>
                    <Play className="translate-x-[2px]" fill="currentColor" size={26} />
                  </span>
                </span>
                <span className="home5-progress" role="progressbar" aria-valuenow={continuePercent} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${continueProgress * 100}%` }} />
                </span>
              </button>
              <button
                aria-label={tr(language, 'Dismiss', 'সরিয়ে দিন')}
                className="home5-dismiss"
                data-testid="home_continue_learning_dismiss"
                onClick={dismissContinue}
                type="button"
              >
                <X size={16} />
              </button>
            </article>
          )}
        </>
      )}

      <div>
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 sm:mb-4">
          <h3 className="font-display inline-flex min-w-0 items-center gap-2 text-lg font-extrabold leading-tight tracking-[-0.01em] sm:text-xl lg:text-2xl">
            <CalendarClock className="text-[#0284C7]" />
            {tr(language, 'Routine and upcoming classes', 'রুটিন ও আসন্ন ক্লাস')}
          </h3>
          <span className="flex flex-wrap items-center gap-2">
            {lockedCount > 0 && (
              <span className="inline-flex max-w-full items-center rounded-full bg-amber-500/12 px-3 py-1.5 text-center text-xs font-extrabold leading-tight text-amber-700 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300 sm:px-3.5 sm:text-[13px]">
                {lockedCount} {tr(language, 'locked courses', 'লকড কোর্স')}
              </span>
            )}
            {selectedProgram && (
              <>
                <button className="ghost-btn inline-flex min-h-10 items-center gap-2 rounded-full px-3.5 text-sm font-bold leading-none transition duration-200 hover:-translate-y-px hover:shadow-sm active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none" onClick={() => setShowSubjectFilter(true)} type="button">
                  <SlidersHorizontal size={17} /> {tr(language, 'Filter', 'ফিল্টার')}
                </button>
                <button className="primary-btn min-h-10 !w-auto rounded-full px-4 text-sm font-extrabold leading-none transition duration-200 hover:-translate-y-px hover:shadow-md active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none" onClick={() => onShowRoutineChange(!showRoutine)} type="button">
                  {showRoutine ? tr(language, 'Hide full routine', 'পুরো রুটিন লুকান') : tr(language, 'Full routine', 'পুরো রুটিন')}
                </button>
              </>
            )}
          </span>
        </div>
        {showRoutine && selectedProgram && (
          <div className="mb-5">
            <MonthlyRoutinePanel
              key={selectedProgram.id}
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
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8">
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
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
            {tr(language, 'Loading routine…', 'রুটিন লোড হচ্ছে…')}
          </div>
        ) : routineLessons.length ? (
          <div className="grid gap-3.5 sm:gap-4 md:grid-cols-2 xl:grid-cols-3 xl:gap-5">
            {routineLessons.map((lesson) => {
              const live = isLessonLiveNow(lesson) && !isLessonExamExact(lesson)
              return (
                <button
                  className="surface group min-w-0 rounded-[20px] p-4 text-left shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none sm:p-5"
                  key={lesson.id}
                  onClick={() => openExactLesson(lesson)}
                  type="button"
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    {live ? (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-rose-500 px-2.5 py-1 text-[11px] font-extrabold leading-none tracking-wide text-white shadow-sm">LIVE</span>
                    ) : (
                      <span className="inline-flex max-w-full items-center rounded-full bg-sky-500/12 px-2.5 py-1 text-center text-[11px] font-extrabold leading-tight text-[#0284C7] ring-1 ring-inset ring-sky-500/20 dark:text-sky-300">
                        {isModelTestLesson(lesson)
                          ? tr(language, 'Model Test', 'মডেল টেস্ট')
                          : isLessonExam(lesson)
                            ? tr(language, 'Exam / Quiz', 'পরীক্ষা / কুইজ')
                          : isLessonLiveClass(lesson)
                            ? lessonClassPositionLabel(lesson, language)
                            : tr(language, 'Lesson', 'লেসন')}
                      </span>
                    )}
                    <span className="muted inline-flex min-w-0 items-center gap-1 text-[11px] font-bold leading-tight sm:text-xs">
                      <Clock3 size={14} />
                      {formatLessonTime(lesson.start_time, language)}
                    </span>
                  </span>
                  <span className="mt-3.5 line-clamp-2 block font-display text-base font-extrabold leading-snug sm:text-[17px]">
                    {lesson.title || tr(language, 'Untitled lesson', 'শিরোনামহীন লেসন')}
                  </span>
                  <span className="muted mt-1.5 block line-clamp-2 text-[13px] leading-relaxed sm:text-sm">
                    {[lesson.subject_name, lesson.chapter_name].filter(Boolean).join(' • ')}
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="surface rounded-3xl p-6 text-center shadow-sm sm:p-8 font-bold">
            {tr(language, 'No upcoming class was returned for this course.', 'এই কোর্সের জন্য কোনো আসন্ন ক্লাস পাওয়া যায়নি।')}
          </div>
        )}
      </div>

      {/* CourseProgressSection + HomeBottomFeaturesSection (Android order:
          after WeeklyRoutineSection). */}
      {!homeLoading && !homeError && phases.length > 0 && (
        <section aria-label={tr(language, 'Course Progress', 'কোর্স প্রগ্রেস')}>
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 sm:mb-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="home5-section-icon home5-section-icon-green"><CheckCircle2 size={19} /></span>
              <div>
                <h3 className="font-display text-lg font-extrabold leading-snug sm:text-xl">{tr(language, 'Course Progress', 'কোর্স প্রগ্রেস')}</h3>
                <p className="muted mt-0.5 text-xs font-semibold leading-snug">{tr(language, 'Step-by-step syllabus progress', 'ধাপে ধাপে সিলেবাস অগ্রগতি')}</p>
              </div>
            </div>
            <span className="home5-done-pill">
              {language === 'bn'
                ? `${digits(phases.filter((phase) => phase.status?.toLowerCase() === 'completed' || ((phase.course_progress_percentage ?? 0) > 0 && phase.is_current !== true && phase.status?.toLowerCase() !== 'upcoming')).length, language)}/${digits(phases.length, language)} সম্পন্ন`
                : `${phases.filter((phase) => phase.status?.toLowerCase() === 'completed' || ((phase.course_progress_percentage ?? 0) > 0 && phase.is_current !== true && phase.status?.toLowerCase() !== 'upcoming')).length}/${phases.length} Done`}
            </span>
          </div>
          <ol className="home5-timeline">
            {phases.map((phase, index) => {
              const isCompleted =
                phase.status?.toLowerCase() === 'completed' ||
                ((phase.course_progress_percentage ?? 0) > 0 && phase.is_current !== true && phase.status?.toLowerCase() !== 'upcoming')
              const isActive = phase.is_current === true || phase.status?.toLowerCase() === 'active'
              const isUpcoming = phase.status?.toLowerCase() === 'upcoming' || (!isCompleted && !isActive)
              const pct = Math.min(100, Math.max(0, Math.round(phase.course_progress_percentage ?? 0)))
              const dateText = [phase.start_date, phase.end_date]
                .map((value) => {
                  if (!value) return ''
                  const date = new Date(value)
                  if (Number.isNaN(date.getTime())) return ''
                  const month = new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
                    timeZone: 'Asia/Dhaka', month: language === 'bn' ? 'long' : 'short',
                  }).format(date)
                  const year = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', year: '2-digit' }).format(date)
                  return `${month}'${digits(year, language)}`
                })
                .filter(Boolean)
                .join(' - ')
              return (
                <li className="home5-phase-row" key={phase.id}>
                  <span className="home5-phase-node-wrap">
                    <span className={`home5-phase-node ${isCompleted ? 'is-completed' : isActive ? 'is-active' : 'is-upcoming'}`}>
                      {isCompleted ? <Check size={17} /> : isActive ? <span className="home5-phase-core" /> : <Lock size={15} />}
                    </span>
                    {index < phases.length - 1 && <span className={`home5-phase-line ${isCompleted ? 'is-completed' : ''}`} />}
                  </span>
                  <button
                    className={`home5-phase-card transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.995] motion-reduce:transform-none motion-reduce:transition-none ${isUpcoming ? 'is-upcoming' : isActive ? 'is-active' : 'is-completed'}`}
                    onClick={onOpenCourses}
                    type="button"
                  >
                    <span className="min-w-0 flex-1 text-left">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="line-clamp-2 min-w-0 font-display text-[15px] font-extrabold leading-snug sm:text-base lg:text-lg">
                          {phase.title || tr(language, 'Quarter', 'কোয়ার্টার')}
                        </span>
                        <span className="home5-phase-badge">
                          {isCompleted
                            ? tr(language, 'Completed', 'পড়ানো শেষ')
                            : isActive
                              ? tr(language, 'Ongoing', 'চলছে')
                              : tr(language, 'Enrolled', 'ভর্তি হয়েছো')}
                        </span>
                      </span>
                      {dateText && <span className="home5-phase-date">{dateText}</span>}
                      {!isUpcoming && (
                        <span className="mt-3 flex items-center gap-3">
                          <span className="home5-phase-progress"><span style={{ width: `${pct}%` }} /></span>
                          <span className="shrink-0 font-display text-[15px] font-extrabold tabular-nums sm:text-base">{digits(pct, language)}%</span>
                        </span>
                      )}
                    </span>
                    <span className="home5-phase-chevron"><ChevronRight size={21} /></span>
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {!homeLoading && !homeError && (
        <section aria-label={tr(language, 'Features', 'ফিচারস')}>
          <h3 className="home5-features-title font-display">
            <span aria-hidden />
            {tr(language, 'Features', 'ফিচারস')}
          </h3>
          <div className="mt-3.5 grid gap-3.5 sm:mt-4 sm:grid-cols-2 sm:gap-4">
            <button className="home5-feature home5-feature-report text-left transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none" onClick={() => { window.location.hash = '#/report' }} type="button">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                <span className="home5-feature-medal"><Trophy size={15} /></span>
                <span className="font-extrabold">{tr(language, 'Total Score', 'মোট স্কোর')}</span>
              </span>
              <span className="font-display mt-4 block text-[32px] font-extrabold leading-none tabular-nums sm:mt-5 sm:text-4xl">{digits(avgProgressPct, language)}%</span>
              <span className="home5-score-bar"><span style={{ width: `${Math.max(avgProgressPct, avgProgressPct > 1 ? 6 : 0)}%` }} /></span>
              <span className="mt-5 flex items-center justify-between font-bold">
                {tr(language, 'Report Card', 'রিপোর্ট কার্ড')} <ChevronRight size={19} />
              </span>
            </button>
            <button className="home5-feature home5-feature-quiz text-left transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none" onClick={() => setFeaturePickerMode('practice_quiz')} type="button">
              <span className="flex min-w-0 items-center gap-3">
                <span className="home5-feature-icon"><CircleHelp size={25} /></span>
                <span className="home5-feature-bolt"><Zap fill="currentColor" size={18} /></span>
              </span>
              <span className="font-display mt-5 block text-lg font-extrabold leading-snug sm:mt-6 sm:text-xl">{tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}</span>
              <span className="mt-1 block text-[13px] font-medium leading-relaxed text-white/90 sm:text-sm">
                {tr(language, 'Chapter-wise MCQ practice', 'অধ্যায়ভিত্তিক কুইজ প্র্যাকটিস')}
              </span>
            </button>
          </div>
          <button className="home5-feature home5-feature-animated mt-3.5 w-full transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.995] motion-reduce:transform-none motion-reduce:transition-none sm:mt-4" onClick={() => setFeaturePickerMode('animated_lessons')} type="button">
            <span className="flex items-center gap-3 sm:gap-4">
              <span className="home5-formula">E=mc²</span>
              <span className="min-w-0 flex-1 text-left">
                <span className="font-display block text-lg font-extrabold leading-snug sm:text-xl">{tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসনস')}</span>
                <span className="mt-1 block text-[13px] font-medium leading-relaxed text-white/90 sm:text-sm">
                  {tr(language, 'Visual concept videos for every subject', 'সব বিষয়ের অ্যানিমেটেড ভিডিও')}
                </span>
              </span>
              <span className="home5-feature-play"><Play fill="currentColor" size={21} /></span>
            </span>
          </button>
        </section>
      )}

      {/* CourseSwitcherBottomSheet: exact title/subtitle, program badge
          precedence Free > Trial Ended > Enrolled > Free Trial > Program,
          radio always visible, Browse only in the empty state. */}
      {showCourseSwitcher && (
        <ModalPortal>
        <div className="home5-sheet-backdrop" role="presentation" onClick={() => setShowCourseSwitcher(false)}>
          <div
            aria-label={tr(language, 'Switch Course', 'কোর্স সুইচ করো')}
            aria-modal="true"
            className="home5-sheet surface"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="home5-sheet-handle" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-display text-lg font-extrabold leading-snug sm:text-xl">
                  {tr(language, 'Switch Course', 'কোর্স সুইচ করো')}
                </h3>
                <p className="muted mt-1 text-sm font-semibold">
                  {tr(language, 'Your unlocked & active courses:', 'তোমার সক্রিয় কোর্সসমূহ:')}
                </p>
              </div>
              <button
                aria-label={tr(language, 'Close', 'বন্ধ করুন')}
                className="ghost-btn shrink-0 !rounded-full !p-2"
                onClick={() => setShowCourseSwitcher(false)}
                type="button"
              >
                <X size={18} />
              </button>
            </div>
            {activePrograms.length === 0 ? (
              <div className="py-6 text-center">
                <GraduationCap className="mx-auto text-[#0284C7]" size={36} />
                <p className="mt-3 font-extrabold">
                  {tr(language, 'No active courses found', 'কোনো সক্রিয় কোর্স পাওয়া যায়নি')}
                </p>
                <p className="muted mx-auto mt-1 max-w-sm text-sm font-semibold">
                  {tr(
                    language,
                    'Browse courses to enroll or start a free trial.',
                    'ভর্তি হতে বা ফ্রি ট্রায়াল শুরু করতে কোর্স দেখুন।',
                  )}
                </p>
                <button
                  className="primary-btn mx-auto mt-5 inline-flex !w-auto items-center justify-center gap-2 px-6"
                  onClick={() => { setShowCourseSwitcher(false); onOpenCourses() }}
                  type="button"
                >
                  <School size={18} /> {tr(language, 'Browse Courses', 'কোর্স দেখুন')}
                </button>
              </div>
            ) : (
              <div className="mt-4 max-h-[60dvh] space-y-2 overflow-y-auto overscroll-contain px-0.5 py-0.5 pr-1 [scrollbar-width:thin]">
                {activePrograms.map((program) => {
                  const selected = program.id === selectedProgram?.id
                  const badge = programBadge(program, language)
                  return (
                    <button
                      aria-pressed={selected}
                      className={`home5-sheet-row transition duration-200 hover:-translate-y-px hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none ${selected ? 'is-active' : ''}`}
                      key={program.id}
                      onClick={() => {
                        // HomeViewModel.switchActiveCourse: save active
                        // program (old phase cleared on change), reset
                        // routine/subjects for the new course.
                        saveActiveProgramFromHome(program)
                        onActiveProgramSwitch?.()
                        setSavedProgramTitleBn(program.title_bn ?? null)
                        setSubjectSelectionOverride(null)
                        setSelectedProgramId(program.id)
                        setShowCourseSwitcher(false)
                      }}
                      type="button"
                    >
                      <span
                        aria-hidden
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                        style={{ borderColor: selected ? '#0284C7' : 'var(--border)' }}
                      >
                        {selected && <span className="h-3 w-3 rounded-full bg-[#0284C7]" />}
                      </span>
                      <GraduationCap className="shrink-0" size={19} />
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate text-[15px] font-bold leading-snug">{programTitle(program)}</span>
                        {badge && (
                          <span
                            className="mt-1.5 inline-flex max-w-full items-center rounded-full px-2.5 py-1 text-center text-[11px] font-extrabold leading-tight ring-1 ring-inset ring-current/20"
                            style={{ background: `${badge.color}1F`, color: badge.color }}
                          >
                            {badge.label}
                          </span>
                        )}
                      </span>
                      {selected && <CheckCircle2 className="shrink-0" size={19} />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
        </ModalPortal>
      )}

      {/* HomeFeatureSubjectPickerSheet: exact mode strings/subject rows.
          Selection opens that subject in Courses, where the chapter-level
          Practice Quiz / Animated Lessons panels live on web. */}
      {featurePickerMode && (
        <ModalPortal>
        <div className="home5-sheet-backdrop" role="presentation" onClick={() => setFeaturePickerMode(null)}>
          <div
            aria-label={featurePickerMode === 'practice_quiz' ? tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ') : tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসনস')}
            aria-modal="true"
            className="home5-sheet surface"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="home5-sheet-handle" />
            <div className="flex min-w-0 items-center gap-3">
              <span className={`home5-picker-icon ${featurePickerMode === 'practice_quiz' ? 'is-quiz' : ''}`}>
                {featurePickerMode === 'practice_quiz' ? <CircleHelp size={24} /> : <PlayCircle size={24} />}
              </span>
              <div className="min-w-0">
                <h3 className="font-display truncate text-lg font-extrabold leading-tight sm:text-xl">
                  {featurePickerMode === 'practice_quiz' ? tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ') : tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসনস')}
                </h3>
                <p className="muted truncate text-sm font-semibold">
                  {selectedProgram ? programTitle(selectedProgram) : tr(language, 'Choose a subject to continue', 'শুরু করতে একটি বিষয় বেছে নিন')}
                </p>
              </div>
            </div>
            <div className="mt-5 max-h-[55dvh] space-y-2 overflow-y-auto overscroll-contain px-0.5 py-0.5 pr-1 [scrollbar-width:thin]">
              {(prioritySubjectsQuery.isLoading && courseSubjects.length === 0) ? (
                <p className="muted py-8 text-center text-sm font-bold">{tr(language, 'Loading subjects...', 'বিষয়সমূহ লোড হচ্ছে...')}</p>
              ) : courseSubjects.length === 0 ? (
                <div className="py-6 text-center">
                  <p className="font-extrabold">{tr(language, 'No Subjects Found', 'কোনো বিষয় পাওয়া যায়নি')}</p>
                  <button
                    className="primary-btn mx-auto mt-4 inline-flex !w-auto items-center gap-2 px-5"
                    onClick={() => void prioritySubjectsQuery.refetch()}
                    type="button"
                  >
                    <RefreshCw size={16} /> {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
                  </button>
                </div>
              ) : (
                [...new Map(courseSubjects.map((subject) => [subject.code || subject.display_bn || '', subject])).values()].map((subject, index) => {
                  const code = subject.code || ''
                  const title = subject.display_bn || code || tr(language, 'Subject', 'বিষয়')
                  const color = subject.color_code || '#4F46E5'
                  return (
                    <button
                      className="home5-subject-row transition duration-200 hover:-translate-y-px hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]/60 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none"
                      key={`${code}_${index}`}
                      onClick={() => {
                        setFeaturePickerMode(null)
                        if (selectedProgram && code) {
                          window.location.hash = `#/courses/${encodeURIComponent(selectedProgram.id)}/subject/${encodeURIComponent(code)}`
                        } else onOpenCourses()
                      }}
                      style={{ borderColor: `${color}55` }}
                      type="button"
                    >
                      <span className="home5-subject-badge" style={{ background: `${color}26`, color }}>
                        {subject.icon ? <img decoding="async" alt="" className="h-6 w-6 object-contain" src={subject.icon} /> : <BookOpen size={21} />}
                      </span>
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate text-[15px] font-extrabold leading-snug">{title}</span>
                        <span className="muted mt-0.5 block truncate text-xs font-semibold leading-snug">
                          {featurePickerMode === 'practice_quiz'
                            ? tr(language, 'Chapter quizzes & tests', 'অধ্যায়ভিত্তিক কুইজ')
                            : tr(language, 'Animated concept videos', 'অ্যানিমেটেড ভিডিও')}
                        </span>
                      </span>
                      <span className="home5-subject-arrow" style={{ background: `${color}26`, color }}>
                        {featurePickerMode === 'practice_quiz' ? <ArrowRight size={17} /> : <Play fill="currentColor" size={16} />}
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {showNoticePopup && noticePopups.length > 0 && (
        <NoticePopupDialog
          notices={noticePopups}
          onDismiss={dismissNoticePopup}
          onNoticeActionClick={(notice) => {
            // Android: dismiss (not "don't show today"), then open the action.
            dismissNoticePopup(false)
            openNoticeAction(notice)
          }}
        />
      )}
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
