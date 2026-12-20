// Practice Quiz flow ported screen-for-screen from MaxBirdN:
import { ModalPortal } from './ModalPortal'
// PracticeQuizChapterSelectionScreen -> PracticeQuizCountSelectionScreen
// (+ Quiz Summary bottom sheet) -> PracticeQuizPlayerScreen ->
// PracticeQuizResultScreen -> PracticeQuizFeedbackScreen. Each stage
// replaces the previous view like Android navigation; nothing stacks.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  Check,
  CheckCircle2,
  CircleHelp,
  Clock3,
  Eye,
  Lightbulb,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Trophy,
  User,
  X,
  XCircle,
} from 'lucide-react'
import { db } from '../lib/db'
import { tr, usePreferences, type AppLanguage } from '../lib/preferences'
import {
  checkPracticeQuizAccess,
  createSavedQuestion,
  fetchMcqSessionFeedback,
  fetchQuizResultSummary,
  fetchSubjectChaptersWithQuestionCounts,
  quizBadgeImageUrl,
  startPracticeQuizSession,
  submitPracticeQuizSession,
  type PracticeQuizSessionItem,
  type QuestionAnswerPayload,
  type QuizResultSummaryPayload,
} from '../lib/quiz'
import {
  cleanOptionText,
  indexToBengaliLetter,
  isAnswerCorrect,
  normalizeToOptionIndex,
  resolveCorrectOptionIndex,
  toBengaliLetter,
} from '../lib/mcqAnswer'
import QuizRichContent, { QuizImageCard } from './QuizRichContent'

interface PracticeQuizPanelProps {
  subjectCode: string
  subjectTitle: string
  classCode?: string | null
  group?: string | null
  targetChapterId?: string | null
  targetChapterName?: string | null
  programId: string
  chapterId: string
  // Android result screen reads these from SessionManager; the web panel
  // only shows the profile strip when the caller supplies them.
  userName?: string | null
  userClass?: string | null
  userAvatar?: string | null
  // Android onBack (chapter screen / leaving the player) and feedback
  // onDone ("Back to Home"). Without them the panel resets to chapter
  // selection, since it is embedded in the course page.
  onBack?: () => void
  onDone?: () => void
}

type Stage = 'chapters' | 'count' | 'player' | 'result' | 'feedback'
type FeedbackFilter = 'ALL' | 'CORRECT' | 'INCORRECT' | 'UNANSWERED'

const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯'

// Android toBengaliDigits -> formatLocalizedDigits: digits follow language.
function digits(language: AppLanguage, value: number | string): string {
  const text = String(value)
  return language === 'bn' ? text.replace(/\d/g, (digit) => BENGALI_DIGITS[Number(digit)]) : text
}

function alpha(hexColor: string, hexAlpha: string): string {
  return `${hexColor}${hexAlpha}`
}

function formatTimer(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

// Android formatSecondsToBengaliTime: local elapsed in 1..maxReasonable
// wins; then server seconds, with ms (>10000) and per-question division
// guards. maxReasonable = max(totalQuestions,10)*90.
function effectiveResultSeconds(
  serverSeconds: number,
  localElapsedSeconds: number,
  totalQuestions: number,
): number {
  const maxReasonableSec = Math.max(totalQuestions, 10) * 90
  if (localElapsedSeconds >= 1 && localElapsedSeconds <= maxReasonableSec) {
    return localElapsedSeconds
  }
  if (serverSeconds <= 0) return Math.max(0, localElapsedSeconds)
  if (serverSeconds > 10000) return Math.max(1, Math.floor(serverSeconds / 1000))
  if (serverSeconds > maxReasonableSec) {
    const divided = Math.floor(serverSeconds / Math.max(totalQuestions, 2))
    return divided >= 5 && divided <= maxReasonableSec
      ? divided
      : Math.min(Math.floor(serverSeconds), maxReasonableSec)
  }
  return Math.floor(serverSeconds)
}

function formatResultTime(
  language: AppLanguage,
  serverSeconds: number,
  localElapsedSeconds: number,
  totalQuestions: number,
): string {
  const effective = effectiveResultSeconds(serverSeconds, localElapsedSeconds, totalQuestions)
  if (effective <= 0) return tr(language, '00:00 min', '০০:০০ মি.')
  return tr(
    language,
    `${formatTimer(effective)} min`,
    `${digits(language, formatTimer(effective))} মি.`,
  )
}

function ScreenHeader({
  title,
  subtitle,
  progress,
  subjectColor,
  onBack,
  right,
}: {
  title: string
  subtitle?: string
  progress?: number
  subjectColor: string
  onBack?: () => void
  right?: ReactNode
}) {
  return (
    <div className="mb3-header surface overflow-hidden rounded-t-[1.75rem] border-x-0 border-t-0 shadow-sm">
      <div className="flex items-center gap-1 px-2 py-1.5 sm:px-3">
        {onBack ? (
          <button
            aria-label="Back"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition hover:bg-slate-500/10"
            onClick={onBack}
            type="button"
          >
            <ArrowLeft size={21} />
          </button>
        ) : (
          <span className="w-2 shrink-0" />
        )}
        <div className="min-w-0 flex-1 py-1">
          <h3 className="truncate text-[17px] font-bold leading-tight">{title}</h3>
          {subtitle && <p className="muted truncate text-xs leading-tight">{subtitle}</p>}
        </div>
        {right}
      </div>
      {progress != null && (
        <div className="h-[3px] w-full bg-slate-500/15">
          <div
            className="h-full transition-all duration-500"
            style={{ width: `${progress * 100}%`, background: subjectColor }}
          />
        </div>
      )}
    </div>
  )
}

function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="mb3-card mb3-sticky-bar surface sticky bottom-3 z-20 mt-4 rounded-[1.25rem] p-3 shadow-xl sm:bottom-4">
      {children}
    </div>
  )
}

function PrimaryButton({
  children,
  color,
  disabled,
  onClick,
  className = '',
}: {
  children: ReactNode
  color: string
  disabled?: boolean
  onClick: () => void
  className?: string
}) {
  return (
    <button
      className={`mb3-btn flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] px-5 text-[15px] font-bold text-white shadow-lg transition enabled:hover:-translate-y-0.5 enabled:active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-500/20 disabled:text-slate-500 disabled:shadow-none dark:disabled:text-slate-400 ${className}`}
      disabled={disabled}
      onClick={onClick}
      style={disabled ? undefined : { background: color, boxShadow: `0 12px 28px ${alpha(color, '40')}` }}
      type="button"
    >
      {children}
    </button>
  )
}

function DialogShell({
  children,
  onDismiss,
  labelledBy,
}: {
  children: ReactNode
  onDismiss: () => void
  labelledBy: string
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDismiss])
  return (
    <ModalPortal>
    <div
      aria-labelledby={labelledBy}
      aria-modal="true"
      className="fixed inset-0 z-[80] grid place-items-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onDismiss}
      role="dialog"
    >
      <div
        className="mb3-card surface w-full max-w-md rounded-[1.5rem] p-6 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
    </ModalPortal>
  )
}

export default function PracticeQuizPanel({
  subjectCode,
  subjectTitle,
  classCode,
  group,
  targetChapterId,
  targetChapterName,
  programId,
  chapterId,
  userName,
  userClass,
  userAvatar,
  onBack,
  onDone,
}: PracticeQuizPanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [stage, setStage] = useState<Stage>('chapters')
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(new Set())
  const [showAllChapters, setShowAllChapters] = useState(false)
  const [questionCount, setQuestionCount] = useState(10)
  const [showSummarySheet, setShowSummarySheet] = useState(false)
  const [session, setSession] = useState<PracticeQuizSessionItem | null>(null)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [remainingSeconds, setRemainingSeconds] = useState(0)
  const [starting, setStarting] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [showExitDialog, setShowExitDialog] = useState(false)
  const [showSubmitDialog, setShowSubmitDialog] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<QuizResultSummaryPayload | null>(null)
  const [resultLoading, setResultLoading] = useState(false)
  const [resultError, setResultError] = useState('')
  const [feedback, setFeedback] = useState<PracticeQuizSessionItem | null>(null)
  const [feedbackLoading, setFeedbackLoading] = useState(false)
  const [feedbackError, setFeedbackError] = useState('')
  const [feedbackFilter, setFeedbackFilter] = useState<FeedbackFilter>('ALL')
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set())
  const [bookmarkMessage, setBookmarkMessage] = useState('')
  const quizStartRef = useRef(0)
  const questionStartRef = useRef(0)
  const timestampsRef = useRef<Record<string, { start: string; submit: string }>>({})
  const saveTimerRef = useRef<number | null>(null)
  const submittedRef = useRef(false)
  const initialDurationRef = useRef(0)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [badgeImageFailed, setBadgeImageFailed] = useState(false)
  const panelRef = useRef<HTMLElement | null>(null)
  const d = (value: number | string) => digits(language, value)

  // Android screens replace each other from the top.
  useEffect(() => {
    panelRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
  }, [stage])

  // Summary sheet dismisses like Android's ModalBottomSheet.
  useEffect(() => {
    if (!showSummarySheet) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !starting) setShowSummarySheet(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showSummarySheet, starting])

  // Snackbar auto-dismiss (player + feedback bookmark messages).
  useEffect(() => {
    if (!bookmarkMessage) return
    const timer = window.setTimeout(() => setBookmarkMessage(''), 2600)
    return () => window.clearTimeout(timer)
  }, [bookmarkMessage])

  useEffect(() => {
    if (stage !== 'feedback' && stage !== 'player') return
    void db.savedItems
      .where('type')
      .equals('QUESTION')
      .toArray()
      .then((items) => setBookmarkedIds(new Set(items.map((item) => item.id))))
      .catch(() => undefined)
  }, [stage])

  const hierarchyQuery = useQuery({
    queryKey: ['quiz-hierarchy', subjectCode, subjectTitle, classCode, group],
    queryFn: async () => {
      const [hierarchy, limits] = await Promise.all([
        fetchSubjectChaptersWithQuestionCounts({
          subjectCode,
          subjectTitle,
          classCode,
          group,
        }),
        checkPracticeQuizAccess(),
      ])
      return { ...hierarchy, limits }
    },
  })

  const subjectColor = useMemo(() => {
    const raw = hierarchyQuery.data?.subject?.color_code?.trim() ?? ''
    return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#0072EC'
  }, [hierarchyQuery.data?.subject?.color_code])
  const subjectIcon = hierarchyQuery.data?.subject?.icon?.trim() || null

  const toggleBookmark = async (questionId: string) => {
    const isBookmarked = bookmarkedIds.has(questionId)
    if (isBookmarked) {
      setBookmarkedIds((current) => {
        const next = new Set(current)
        next.delete(questionId)
        return next
      })
      setBookmarkMessage(tr(language, 'Bookmark removed', 'বুকমার্ক সরানো হয়েছে'))
      await db.savedItems.delete(questionId).catch(() => undefined)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
        queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
      ])
      return
    }
    setBookmarkedIds((current) => new Set(current).add(questionId))
    setBookmarkMessage(tr(language, 'Question saved', 'প্রশ্নটি সংরক্ষণ করা হয়েছে'))
    const feedbackQuestion = feedback?.questions?.find((item) => item.id === questionId)
    const originalQuestion = session?.questions?.find((item) => item.id === questionId)
    const answer = feedback?.question_answer?.find((item) => item.id === questionId)
    const chapterName =
      feedbackQuestion?.chapter?.name || originalQuestion?.chapter?.name || targetChapterName || null
    const userGivenAns =
      answers[questionId] || answer?.given_ans || feedbackQuestion?.given_ans || originalQuestion?.given_ans || ''
    const explanation =
      (feedbackQuestion?.solution?.trim() ? feedbackQuestion.solution : feedbackQuestion?.description) ||
      (originalQuestion?.solution?.trim() ? originalQuestion.solution : originalQuestion?.description) ||
      ''
    const bookmarkOptions = (feedbackQuestion?.mcq_options?.length
      ? feedbackQuestion.mcq_options
      : originalQuestion?.mcq_options) ?? []
    const resolvedCorrectIndex = resolveCorrectOptionIndex({
      directCorrectOption: feedbackQuestion?.correct_option || originalQuestion?.correct_option,
      ansCorrectOption: answer?.correct_ans,
      solutionText: explanation,
      optionsDescriptions: bookmarkOptions.map((option) => option.description),
      userSelectedOptionIndex: normalizeToOptionIndex(userGivenAns),
      isUserMarkedCorrectByServer: answer?.is_correct,
    })
    await db.savedItems
      .put({
        id: questionId,
        type: 'QUESTION',
        title: feedbackQuestion?.title?.trim() || originalQuestion?.title?.trim() || tr(language, 'Question', 'প্রশ্ন'),
        subtitle: [subjectTitle, chapterName].filter(Boolean).join(' • '),
        contentJson: JSON.stringify({
          options: bookmarkOptions.map((option) => ({
            no: option.no ?? '',
            description: option.description ?? '',
          })),
          correctOption:
            resolvedCorrectIndex != null ? indexToBengaliLetter(resolvedCorrectIndex) : '',
          userGivenAns,
          explanation,
          chapterName,
        }),
        timestamp: Date.now(),
      })
      .catch(() => undefined)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
    ])
    if (session?.id) await createSavedQuestion(session.id, questionId).catch(() => false)
  }

  const matchedChapter = useMemo(() => {
    const chapters = hierarchyQuery.data?.chapters ?? []
    const cleanTargetId = targetChapterId?.trim() || null
    const cleanTargetName = targetChapterName?.trim() || null
    if (!cleanTargetId && !cleanTargetName) return null
    // Android PracticeQuizViewModel.normalizeBengali (chapter-name variant).
    const normalizeBengali = (value?: string | null): string => {
      if (!value?.trim()) return ''
      return value
        .replaceAll('য়', 'y')
        .replaceAll('য়', 'y')
        .replaceAll('১ম', '1')
        .replaceAll('২য়', '2')
        .replaceAll('৩য়', '3')
        .replaceAll('৪র্থ', '4')
        .replaceAll('৫ম', '5')
        .replaceAll('৬ষ্ঠ', '6')
        .replaceAll('৭ম', '7')
        .replaceAll('৮ম', '8')
        .replaceAll('৯ম', '9')
        .replaceAll('১০ম', '10')
        .replaceAll('অধ্যায়', '')
        .replaceAll('অধ্যায়', '')
        .replace(/[^a-zA-Z0-9\p{L}]/gu, '')
        .toLowerCase()
        .trim()
    }
    const normTargetName = normalizeBengali(cleanTargetName)
    return (
      chapters.find((chapter) => {
        const normChapterName = normalizeBengali(chapter.name)
        return (
          (cleanTargetId != null &&
            (chapter.id === cleanTargetId ||
              chapter.id.includes(cleanTargetId) ||
              cleanTargetId.includes(chapter.id))) ||
          (cleanTargetName != null &&
            Boolean(normChapterName) &&
            Boolean(normTargetName) &&
            (normChapterName.includes(normTargetName) || normTargetName.includes(normChapterName)))
        )
      }) ??
      (cleanTargetId
        ? {
            id: cleanTargetId,
            name: cleanTargetName || tr(language, 'Chapter', 'অধ্যায়'),
            should_render: true,
            total_active_questions: null,
          }
        : null)
    )
  }, [hierarchyQuery.data?.chapters, language, targetChapterId, targetChapterName])

  const visibleChapters = useMemo(() => {
    if (matchedChapter && !showAllChapters) return [matchedChapter]
    return hierarchyQuery.data?.chapters ?? []
  }, [hierarchyQuery.data?.chapters, matchedChapter, showAllChapters])

  const isSingleChapterMode = Boolean(matchedChapter && !showAllChapters)

  useEffect(() => {
    if (!hierarchyQuery.data) return
    if (matchedChapter && !showAllChapters) {
      setSelectedChapterIds(new Set([matchedChapter.id]))
    } else {
      setSelectedChapterIds(
        new Set((hierarchyQuery.data.chapters ?? []).map((chapter) => chapter.id)),
      )
    }
  }, [hierarchyQuery.data, matchedChapter, showAllChapters])

  const buildPayload = (
    nextAnswers: Record<string, string>,
  ): QuestionAnswerPayload[] => {
    const now = Date.now()
    const fallbackSubmit = new Date(now).toISOString()
    const fallbackStart = new Date(
      Math.max(quizStartRef.current, now - 4000),
    ).toISOString()
    return Object.entries(nextAnswers)
      .filter(([, answer]) => answer.trim())
      .map(([id, given_ans]) => ({
        id,
        given_ans,
        start_time: timestampsRef.current[id]?.start ?? fallbackStart,
        submit_time: timestampsRef.current[id]?.submit ?? fallbackSubmit,
      }))
  }

  // Android resetQuizFlow + navigate back to chapter selection.
  const resetQuizFlow = () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    timestampsRef.current = {}
    quizStartRef.current = 0
    questionStartRef.current = 0
    setElapsedSeconds(0)
    setRemainingSeconds(0)
    setShowExitDialog(false)
    setShowSubmitDialog(false)
    setShowSummarySheet(false)
    setSession(null)
    setResult(null)
    setResultError('')
    setFeedback(null)
    setFeedbackError('')
    setFeedbackFilter('ALL')
    setAnswers({})
    setCurrentIndex(0)
    setError('')
    submittedRef.current = false
    setStage('chapters')
  }

  // Android PracticeQuizViewModel.loadQuizResult: if the summary shows
  // 0 correct / 0 incorrect despite answered questions, wait 1s and retry
  // once (keep the retry only if it has counts or a spent time), then mark
  // the session completed as QUIZ.
  const loadResultSummary = async (sessionId: string) => {
    let summary = await fetchQuizResultSummary(sessionId)
    if (
      Object.keys(answers).length > 0 &&
      (summary.total_correct ?? 0) === 0 &&
      (summary.total_incorrect ?? 0) === 0
    ) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000))
      try {
        const retry = await fetchQuizResultSummary(sessionId)
        if (
          (retry.total_correct ?? 0) > 0 ||
          (retry.total_incorrect ?? 0) > 0 ||
          retry.total_spent_time != null
        ) {
          summary = retry
        }
      } catch {
        // Android keeps the first summary if retry fails.
      }
    }
    // Local completion marking must never fail the result flow (Android
    // marks after the summary loads; a storage error is not a submit error).
    await db.completedItems
      .put({
        itemId: sessionId,
        itemType: 'QUIZ',
        title: targetChapterName || tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ'),
        subjectId: subjectCode,
        programId,
        chapterId,
        completedAt: Date.now(),
      })
      .catch(() => undefined)
    return summary
  }

  const finishQuiz = async (isTimeout = false) => {
    if (!session || submittedRef.current) return
    submittedRef.current = true
    // Android submitFinalQuiz elapsed: min(timer elapsed, clock elapsed),
    // each coerced to at least 1s.
    const elapsedByTimer = Math.max(1, initialDurationRef.current - remainingSeconds)
    const elapsedByClock =
      quizStartRef.current > 0
        ? Math.max(1, Math.floor((Date.now() - quizStartRef.current) / 1000))
        : elapsedByTimer
    setElapsedSeconds(Math.max(1, Math.min(elapsedByTimer, elapsedByClock)))
    setSubmitting(true)
    setError('')
    try {
      const payload = buildPayload(answers)
      await submitPracticeQuizSession({
        sessionId: session.id,
        isFinal: true,
        isTimeout,
        questionAnswers: payload.length ? payload : null,
      })
      await new Promise((resolve) => window.setTimeout(resolve, 800))
      const summary = await loadResultSummary(session.id)
      setBadgeImageFailed(false)
      setResult(summary)
      setResultError('')
      setShowSubmitDialog(false)
      setStage('result')
    } catch (caught) {
      submittedRef.current = false
      setError(
        caught instanceof Error && caught.message !== 'Failed to process submission'
          ? caught.message
          : caught instanceof Error
            ? tr(
                language,
                'Failed to process submission',
                'সাবমিশন প্রক্রিয়াকরণে সমস্যা হয়েছে',
              )
            : tr(language, 'Failed to submit', 'সাবমিট করতে সমস্যা হয়েছে'),
      )
    } finally {
      setSubmitting(false)
    }
  }

  // Android "View Result Directly" / result screen loadQuizResult.
  const loadResultDirectly = async () => {
    if (!session) return
    setShowSubmitDialog(false)
    setResultLoading(true)
    setResultError('')
    setStage('result')
    try {
      setBadgeImageFailed(false)
      setResult(await loadResultSummary(session.id))
      setResultError('')
    } catch {
      // Android loadQuizResult error string (raw server message not shown).
      setResultError(
        tr(
          language,
          'Could not load result. Please try again.',
          'ফলাফল লোড করা যায়নি। পুনরায় চেষ্টা করুন।',
        ),
      )
    } finally {
      setResultLoading(false)
    }
  }

  useEffect(() => {
    if (stage !== 'player' || submittedRef.current) return
    if (remainingSeconds <= 0) {
      void finishQuiz(true)
      return
    }
    const timer = window.setTimeout(
      () => setRemainingSeconds((value) => Math.max(0, value - 1)),
      1000,
    )
    return () => window.clearTimeout(timer)
    // finishQuiz intentionally reads the latest answers/session for timeout submit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remainingSeconds, stage])

  const startQuiz = async () => {
    if (!selectedChapterIds.size) {
      setError(
        tr(
          language,
          'Please select at least one chapter',
          'অনুগ্রহ করে অন্তত একটি অধ্যায় সিলেক্ট করুন',
        ),
      )
      return
    }
    setStarting(true)
    setError('')
    try {
      const nextSession = await startPracticeQuizSession({
        subjectIds: subjectCode.trim() ? [subjectCode] : null,
        chapterIds: [...selectedChapterIds],
        totalCount: questionCount,
      })
      const duration = (nextSession.questions?.length ?? questionCount) * 60
      initialDurationRef.current = duration
      quizStartRef.current = Date.now()
      questionStartRef.current = Date.now()
      timestampsRef.current = {}
      submittedRef.current = false
      setSession(nextSession)
      setCurrentIndex(0)
      setAnswers({})
      setRemainingSeconds(duration)
      setResult(null)
      setFeedback(null)
      setShowSummarySheet(false)
      setStage('player')
    } catch (caught) {
      setShowSummarySheet(false)
      setError(
        caught instanceof Error && caught.message === 'Could not start quiz session'
          ? tr(
              language,
              'Could not start quiz session',
              'কুইজ সেশন শুরু করা সম্ভব হয়নি',
            )
          : caught instanceof Error
            ? caught.message
            : tr(
              language,
              'Failed to start quiz. Please try again.',
              'কুইজ শুরু করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।',
            ),
      )
    } finally {
      setStarting(false)
    }
  }

  const selectOption = (questionId: string, optionNo: string) => {
    const now = Date.now()
    timestampsRef.current[questionId] = {
      start:
        timestampsRef.current[questionId]?.start ??
        new Date(questionStartRef.current || now - 3000).toISOString(),
      submit: new Date(now).toISOString(),
    }
    const nextAnswers = { ...answers, [questionId]: optionNo }
    setAnswers(nextAnswers)
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      if (!session) return
      const payload = buildPayload(nextAnswers)
      void submitPracticeQuizSession({
        sessionId: session.id,
        isFinal: false,
        isTimeout: false,
        questionAnswers: payload.length ? payload : null,
      }).catch(() => undefined)
    }, 400)
  }

  const loadFeedback = async () => {
    if (!session) return
    // Android navigates to the feedback screen, which shows its own
    // loading / error states while loadQuizFeedback runs.
    setStage('feedback')
    setFeedbackLoading(true)
    setFeedbackError('')
    setError('')
    try {
      const raw = await fetchMcqSessionFeedback(session.id)
      const originalById = new Map(
        (session.questions ?? []).map((question) => [question.id, question]),
      )
      // Android: empty feedback questions fall back to in-memory questions.
      const mergedQuestions = raw.questions?.length
        ? raw.questions.map((question, index) => {
            const original = originalById.get(question.id) ?? session.questions?.[index]
            return {
              ...question,
              title: question.title?.trim() ? question.title : original?.title,
              description: question.description?.trim()
                ? question.description
                : original?.description,
              solution:
                question.solution?.trim() ||
                question.description?.trim() ||
                original?.solution ||
                original?.description,
              question_no:
                question.question_no?.trim() || original?.question_no || String(index + 1),
              source: question.source?.trim() ? question.source : original?.source,
              chapter: question.chapter ?? original?.chapter,
              given_ans:
                question.given_ans?.trim() || answers[question.id] || original?.given_ans,
              mcq_options: question.mcq_options?.length
                ? question.mcq_options
                : original?.mcq_options,
            }
          })
        : (session.questions ?? [])
      // Android: ensure question_answer entries for local answers.
      const qaById = new Map((raw.question_answer ?? []).map((item) => [item.id ?? '', item]))
      for (const [questionId, givenAns] of Object.entries(answers)) {
        const existing = qaById.get(questionId)
        if (!existing) {
          qaById.set(questionId, { id: questionId, given_ans: givenAns, is_submitted: true })
        } else if (!existing.given_ans?.trim() && givenAns.trim()) {
          qaById.set(questionId, { ...existing, given_ans: givenAns })
        }
      }
      setFeedback({ ...raw, questions: mergedQuestions, question_answer: [...qaById.values()] })
    } catch (caught) {
      // Android: fall back to the in-memory session when it has questions.
      if (session.questions?.length) {
        setFeedback(session)
      } else {
        setFeedbackError(
          caught instanceof Error
            ? caught.message
            : tr(language, 'Failed to load', 'লোড করা যায়নি'),
        )
      }
    } finally {
      setFeedbackLoading(false)
    }
  }

  const snackbar = bookmarkMessage ? (
    <div
      aria-live="polite"
      className="fixed bottom-6 left-1/2 z-[85] -translate-x-1/2 rounded-full bg-slate-900 px-5 py-3 text-sm font-bold text-white shadow-2xl dark:bg-white dark:text-slate-900"
      role="status"
    >
      {bookmarkMessage}
    </div>
  ) : null

  // ---------- PracticeQuizPlayerScreen ----------
  if (stage === 'player' && session) {
    const questions = session.questions ?? []
    const totalCount = questions.length || questionCount
    const question = questions[currentIndex]
    const answeredCount = Object.keys(answers).length
    const isUrgent = remainingSeconds >= 1 && remainingSeconds <= 60
    const timerColor = isUrgent ? '#EF4444' : '#10B981'
    const isFirst = currentIndex === 0
    const isLast = currentIndex >= questions.length - 1
    const goTo = (index: number) => {
      questionStartRef.current = Date.now()
      setCurrentIndex(Math.max(0, Math.min(questions.length - 1, index)))
      panelRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
    }
    const marks = question?.allocated_marks
      ? Number.parseInt(question.allocated_marks, 10)
      : NaN
    return (
      <section
        className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl"
        onKeyDown={(event) => {
          if (showExitDialog || showSubmitDialog) return
          if (event.key === 'ArrowRight' && !isLast) goTo(currentIndex + 1)
          if (event.key === 'ArrowLeft' && !isFirst) goTo(currentIndex - 1)
        }}
        ref={panelRef}
      >
        <div className="mb3-header surface border-x-0 border-t-0 shadow-sm">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <button
              aria-label="Exit Quiz"
              className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full transition hover:bg-slate-500/10"
              onClick={() => setShowExitDialog(true)}
              type="button"
            >
              <X size={21} />
            </button>
            <span
              aria-live="off"
              className={`mb3-chip inline-flex items-center gap-1.5 rounded-full border-[1.5px] px-3.5 py-1.5 text-[15px] font-bold tabular-nums ${isUrgent ? 'animate-pulse' : ''}`}
              style={{
                color: timerColor,
                borderColor: alpha(timerColor, '99'),
                background: alpha(timerColor, '1f'),
              }}
            >
              <Clock3 size={16} />
              {d(formatTimer(remainingSeconds))}
            </span>
            <button
              className="h-[38px] shrink-0 rounded-xl px-3.5 text-[13px] font-bold text-white transition hover:-translate-y-0.5 active:scale-[0.98]"
              onClick={() => setShowSubmitDialog(true)}
              style={{ background: subjectColor }}
              type="button"
            >
              {tr(language, 'Submit', 'সাবমিট')}
            </button>
          </div>

          <div className="flex gap-2 overflow-x-auto px-3 py-2 [scrollbar-width:thin]">
            {questions.map((item, index) => {
              const isCurrent = index === currentIndex
              const isAnswered = Boolean(answers[item.id])
              return (
                <button
                  aria-current={isCurrent ? 'true' : undefined}
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[13px] transition hover:-translate-y-0.5 ${
                    isCurrent || isAnswered
                      ? 'font-bold text-white'
                      : 'muted border border-slate-500/25 bg-slate-500/10 font-medium'
                  }`}
                  key={item.id}
                  onClick={() => goTo(index)}
                  style={
                    isCurrent
                      ? { background: subjectColor }
                      : isAnswered
                        ? { background: '#10B981' }
                        : undefined
                  }
                  type="button"
                >
                  {d(index + 1)}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pb-2">
            <p className="text-xs font-semibold" style={{ color: subjectColor }}>
              {tr(
                language,
                `Answered: ${d(answeredCount)}/${d(totalCount)}`,
                `উত্তর দেওয়া হয়েছে: ${d(answeredCount)}/${d(totalCount)}`,
              )}
            </p>
            <div className="muted flex items-center gap-2.5 text-[10px]">
              {(
                [
                  ['#10B981', tr(language, 'Done', 'পূরণ')],
                  [subjectColor, tr(language, 'Current', 'বর্তমান')],
                  ['#94A3B8', tr(language, 'Left', 'বাকি')],
                ] as Array<[string, string]>
              ).map(([color, label]) => (
                <span className="inline-flex items-center gap-1" key={label}>
                  <span className="h-[7px] w-[7px] rounded-full" style={{ background: color }} />
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl p-4 sm:p-5">
          {question ? (
            <div className="flex flex-col gap-4" key={question.id}>
              <div className="mb3-card surface rounded-[18px] p-[18px] shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="rounded-lg px-2 py-1 text-xs font-bold"
                    style={{ color: subjectColor, background: alpha(subjectColor, '1f') }}
                  >
                    {tr(
                      language,
                      `Question ${d(currentIndex + 1)}/${d(totalCount)}`,
                      `প্রশ্ন ${d(currentIndex + 1)}/${d(totalCount)}`,
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {Number.isFinite(marks) && (
                      <span className="muted text-xs">
                        {tr(language, `Marks: ${marks}`, `মান: ${d(marks)}`)}
                      </span>
                    )}
                    <button
                      aria-label={
                        bookmarkedIds.has(question.id)
                          ? tr(language, 'Remove Bookmark', 'বুকমার্ক সরান')
                          : tr(language, 'Bookmark', 'বুকমার্ক করুন')
                      }
                      aria-pressed={bookmarkedIds.has(question.id)}
                      className="grid h-10 w-10 place-items-center rounded-full transition hover:bg-slate-500/10"
                      onClick={() => void toggleBookmark(question.id)}
                      type="button"
                    >
                      <Bookmark
                        className={bookmarkedIds.has(question.id) ? 'fill-[#F59E0B] text-[#F59E0B]' : 'muted'}
                        size={20}
                      />
                    </button>
                  </span>
                </div>
                <div className="mt-3 text-base font-bold leading-6">
                  <QuizRichContent
                    maxImageHeightClass="max-h-[220px]"
                    text={question.title?.trim() ? question.title : question.description}
                  />
                </div>
              </div>

              <p className="muted text-sm font-semibold">
                {tr(language, 'Select the correct answer:', 'সঠিক উত্তরটি নির্বাচন করুন:')}
              </p>

              <div className="grid gap-3 lg:grid-cols-2">
                {(question.mcq_options ?? []).map((option, optIdx) => {
                  const optNo = option.no || String.fromCharCode(65 + optIdx)
                  const selectedAnswer = answers[question.id]
                  const isSelected =
                    selectedAnswer != null &&
                    (selectedAnswer === optNo ||
                      isAnswerCorrect(selectedAnswer, optNo) ||
                      normalizeToOptionIndex(selectedAnswer) === optIdx)
                  return (
                    <button
                      aria-pressed={isSelected}
                      className="mb3-option surface flex items-center gap-3.5 rounded-[14px] px-4 py-3.5 text-left shadow-sm transition hover:-translate-y-0.5"
                      key={`${optNo}-${optIdx}`}
                      onClick={() => selectOption(question.id, optNo)}
                      style={
                        isSelected
                          ? {
                              border: `2px solid ${subjectColor}`,
                              background: alpha(subjectColor, '14'),
                            }
                          : undefined
                      }
                      type="button"
                    >
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border text-sm font-bold transition ${
                          isSelected ? 'text-white' : 'bg-slate-500/10'
                        }`}
                        style={
                          isSelected
                            ? { background: subjectColor, borderColor: subjectColor }
                            : { borderColor: 'rgb(100 116 139 / 0.35)' }
                        }
                      >
                        {toBengaliLetter(option.no) || indexToBengaliLetter(optIdx)}
                      </span>
                      <span
                        className={`min-w-0 flex-1 text-[15px] leading-[22px] ${isSelected ? 'font-semibold' : ''}`}
                      >
                        <QuizRichContent
                          maxImageHeightClass="max-h-[140px]"
                          text={cleanOptionText(option.description)}
                        />
                      </span>
                      {isSelected && (
                        <Check className="shrink-0" size={20} style={{ color: subjectColor }} />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="grid place-items-center py-16">
              <Loader2 className="animate-spin" size={36} style={{ color: subjectColor }} />
            </div>
          )}

          {error && !showSubmitDialog && (
            <p className="mt-4 rounded-xl bg-rose-500/10 p-3.5 text-sm font-semibold text-rose-600 dark:text-rose-300">
              {error}
            </p>
          )}

          <BottomBar>
            <div className="flex gap-3">
              <button
                className="ghost-btn flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                disabled={isFirst}
                onClick={() => goTo(currentIndex - 1)}
                type="button"
              >
                <ArrowLeft size={16} />
                {tr(language, 'Previous', 'পূর্ববর্তী')}
              </button>
              {isLast ? (
                <button
                  className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#10B981] text-sm font-bold text-white shadow-lg shadow-emerald-500/25 transition hover:-translate-y-0.5 active:scale-[0.99]"
                  onClick={() => setShowSubmitDialog(true)}
                  type="button"
                >
                  <Send size={16} />
                  {tr(language, 'Submit', 'জমা দিন')}
                </button>
              ) : (
                <button
                  className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-bold text-white transition hover:-translate-y-0.5 active:scale-[0.99]"
                  onClick={() => goTo(currentIndex + 1)}
                  style={{ background: subjectColor }}
                  type="button"
                >
                  {tr(language, 'Next', 'পরবর্তী')}
                  <ArrowRight size={16} />
                </button>
              )}
            </div>
          </BottomBar>
        </div>

        {showExitDialog && (
          <DialogShell labelledBy="quiz-exit-title" onDismiss={() => setShowExitDialog(false)}>
            <h4 className="text-lg font-bold" id="quiz-exit-title">
              {tr(language, 'Leave Quiz?', 'কুইজ ছেড়ে যাবেন?')}
            </h4>
            <p className="muted mt-2 text-sm leading-5">
              {tr(
                language,
                "Your progress will be saved, but results won't be calculated until submitted. Are you sure?",
                'আপনি কুইজ ছেড়ে গেলে অগ্রগতি সংরক্ষিত থাকবে, তবে ফলাফল হিসাব করা হবে না। আপনি কি নিশ্চিত?',
              )}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl px-4 py-2.5 text-sm font-bold transition hover:bg-slate-500/10"
                onClick={() => setShowExitDialog(false)}
                type="button"
              >
                {tr(language, 'Stay', 'কুইজে থাকুন')}
              </button>
              <button
                className="rounded-xl px-4 py-2.5 text-sm font-bold text-rose-600 transition hover:bg-rose-500/10 dark:text-rose-300"
                onClick={() => {
                  resetQuizFlow()
                  onBack?.()
                }}
                type="button"
              >
                {tr(language, 'Leave', 'বেরিয়ে যান')}
              </button>
            </div>
          </DialogShell>
        )}

        {showSubmitDialog && (
          <DialogShell
            labelledBy="quiz-submit-title"
            onDismiss={() => {
              if (!submitting) setShowSubmitDialog(false)
            }}
          >
            <div className="flex flex-col items-center text-center">
              <AlertTriangle size={36} style={{ color: subjectColor }} />
              <h4 className="mt-2 text-lg font-bold" id="quiz-submit-title">
                {tr(language, 'Submit Quiz?', 'কুইজ সাবমিট করবেন?')}
              </h4>
              <p className="mt-2 text-sm">
                {tr(
                  language,
                  `You answered ${d(answeredCount)} out of ${d(totalCount)} questions.`,
                  `মোট ${d(totalCount)}টি প্রশ্নের মধ্যে ${d(answeredCount)}টির উত্তর দেওয়া হয়েছে।`,
                )}
              </p>
              {answeredCount < totalCount && (
                <p className="mt-1.5 text-[13px] font-semibold text-[#EF4444]">
                  {tr(
                    language,
                    `${d(totalCount - answeredCount)} questions are still unanswered!`,
                    `বাকি ${d(totalCount - answeredCount)}টি প্রশ্ন এখনও উত্তরহীন!`,
                  )}
                </p>
              )}
              {error && (
                <div className="mt-3 w-full rounded-lg bg-rose-500/10 p-2.5">
                  <p className="text-xs font-semibold text-rose-600 dark:text-rose-300">{error}</p>
                  <button
                    className="mt-1.5 text-sm font-bold"
                    onClick={() => void loadResultDirectly()}
                    style={{ color: subjectColor }}
                    type="button"
                  >
                    {tr(language, 'View Result Directly', 'সরাসরি ফলাফল দেখুন')}
                  </button>
                </div>
              )}
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              {!submitting && (
                <button
                  className="rounded-xl px-4 py-2.5 text-sm font-bold transition hover:bg-slate-500/10"
                  onClick={() => setShowSubmitDialog(false)}
                  type="button"
                >
                  {tr(language, 'Review', 'আরও দেখুন')}
                </button>
              )}
              <button
                className="inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold text-white transition enabled:hover:-translate-y-0.5 disabled:opacity-60"
                disabled={submitting}
                onClick={() => void finishQuiz(false)}
                style={{ background: subjectColor }}
                type="button"
              >
                {submitting ? (
                  <>
                    <Loader2 className="animate-spin" size={18} />
                    {tr(language, 'Submitting...', 'সাবমিট হচ্ছে...')}
                  </>
                ) : error ? (
                  tr(language, 'Try Again', 'পুনরায় চেষ্টা করুন')
                ) : (
                  tr(language, 'Yes, Submit', 'হ্যাঁ, সাবমিট করুন')
                )}
              </button>
            </div>
          </DialogShell>
        )}
        {snackbar}
      </section>
    )
  }

  // ---------- PracticeQuizResultScreen (dark navy, both themes) ----------
  if (stage === 'result') {
    // Android: questionsCount>0 ? questionsCount : totalQuestionsCount
    // (session question count, else the selected count).
    const total =
      (result?.total_questions ?? 0) > 0
        ? (result?.total_questions as number)
        : session?.questions?.length || questionCount
    const correct = result?.total_correct ?? 0
    const incorrect = result?.total_incorrect ?? 0
    const badgeUrl = quizBadgeImageUrl(result)
    const subjectDetail = result?.subject_results?.[0]
    const detailCorrect = subjectDetail?.total_correct ?? 0
    const detailTotal = Math.max(subjectDetail?.total_questions ?? 0, 1)
    const detailPct = Math.min(1, Math.max(0, detailCorrect / detailTotal))
    return (
      <section
        className="overflow-hidden rounded-[1.75rem] bg-[#0B132B] text-white shadow-xl"
        ref={panelRef}
      >
        <div className="flex items-center gap-3 px-3 py-2.5">
          <button
            aria-label="Back"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"
            onClick={resetQuizFlow}
            type="button"
          >
            <ArrowLeft size={21} />
          </button>
          <h3 className="text-lg font-bold">{tr(language, 'Quiz Result', 'কুইজ ফলাফল')}</h3>
        </div>

        {resultLoading ? (
          <div className="flex flex-col items-center px-6 py-20 text-center">
            <Loader2 className="animate-spin text-[#38BDF8]" size={48} />
            <p className="mt-4 text-[15px] font-medium text-white/80">
              {tr(language, 'Preparing result...', 'ফলাফল প্রস্তুত হচ্ছে...')}
            </p>
          </div>
        ) : resultError && !result ? (
          <div className="flex flex-col items-center px-8 py-20 text-center">
            <p className="text-[15px] text-white/80">{resultError}</p>
            <button
              className="mt-4 rounded-xl bg-[#38BDF8] px-5 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5"
              onClick={() => void loadResultDirectly()}
              type="button"
            >
              {tr(language, 'Try Again', 'পুনরায় চেষ্টা করুন')}
            </button>
          </div>
        ) : result ? (
          <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-[18px] px-5 pb-8 pt-3">
            {(
              <div className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-[#1C2541]/70 p-3.5">
                <span className="grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full border-[1.5px] border-[#38BDF8] bg-[#38BDF8]/20">
                  {userAvatar?.trim() ? (
                    <img decoding="async" alt="" className="h-full w-full object-cover" src={userAvatar} />
                  ) : (
                    <User className="text-[#38BDF8]" size={24} />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-bold">
                    {userName?.trim() || tr(language, 'Student', 'শিক্ষার্থী')}
                  </span>
                  <span className="block truncate text-xs text-white/65">{userClass?.trim() || ''}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#38BDF8]/15 px-2 py-1 text-[11px] font-bold text-[#38BDF8]">
                  <Sparkles size={13} />
                  {tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}
                </span>
              </div>
            )}

            <div className="w-full rounded-3xl bg-gradient-to-r from-[#38BDF8] to-[#818CF8] p-[1.5px] shadow-lg">
              <div className="flex flex-col items-center rounded-[calc(1.5rem-1.5px)] bg-[#1C2541] px-5 py-6 text-center">
                {badgeUrl && !badgeImageFailed ? (
                  <img
                    alt=""
                    className="h-[110px] w-[110px] rounded-full object-contain"
                    onError={() => setBadgeImageFailed(true)}
                    src={badgeUrl}
                  />
                ) : (
                  <span className="grid h-[90px] w-[90px] place-items-center rounded-full border-2 border-[#F59E0B] bg-[#F59E0B]/15">
                    <Trophy className="text-[#F59E0B]" size={48} />
                  </span>
                )}
                <h4 className="mt-3.5 text-xl font-bold">
                  {result.badge || tr(language, 'Quiz Completed!', 'কুইজ সম্পন্ন!')}
                </h4>
                <span className="mt-2 rounded-xl border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-4 py-1.5 text-lg font-extrabold text-[#38BDF8]">
                  {tr(
                    language,
                    `Score: ${d(correct)}/${d(total)}`,
                    `স্কোর: ${d(correct)}/${d(total)}`,
                  )}
                </span>
              </div>
            </div>

            <div className="flex w-full items-center justify-evenly rounded-[18px] border border-white/[0.08] bg-[#1C2541] py-4">
              {(
                [
                  {
                    icon: <CheckCircle2 className="text-[#10B981]" size={22} />,
                    title: tr(language, 'Correct', 'সঠিক'),
                    value: tr(language, `${correct}`, `${d(correct)}টি`),
                  },
                  {
                    icon: <XCircle className="text-[#EF4444]" size={22} />,
                    title: tr(language, 'Wrong', 'ভুল'),
                    value: tr(language, `${incorrect}`, `${d(incorrect)}টি`),
                  },
                  {
                    icon: <Clock3 className="text-[#38BDF8]" size={22} />,
                    title: tr(language, 'Time Spent', 'সময় লেগেছে'),
                    value: formatResultTime(
                      language,
                      result.total_spent_time ?? 0,
                      elapsedSeconds,
                      total,
                    ),
                  },
                ] as const
              ).map((stat, index) => (
                <div className="flex items-center" key={stat.title}>
                  {index > 0 && <span className="mr-0 h-9 w-px bg-white/10 sm:mr-10" />}
                  <div className="flex flex-col items-center gap-1 px-2 text-center sm:px-6">
                    {stat.icon}
                    <span className="text-[15px] font-bold">{stat.value}</span>
                    <span className="text-[11px] text-white/65">{stat.title}</span>
                  </div>
                </div>
              ))}
            </div>

            {subjectDetail && (
              <div className="w-full rounded-[18px] border border-white/[0.08] bg-[#1C2541] p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="min-w-0 flex-1 truncate pr-2 text-[15px] font-bold">
                    {language === 'bn'
                      ? subjectDetail.title_bn || subjectDetail.title || subjectTitle
                      : subjectDetail.title || subjectDetail.title_bn || subjectTitle}
                  </p>
                  <span className="shrink-0 rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-2 py-[3px] text-xs font-bold text-[#F59E0B]">
                    {tr(
                      language,
                      `Skill: ${subjectDetail.proficiency ?? tr(language, 'Improving', 'অগ্রসরমান')}`,
                      `দক্ষতা: ${subjectDetail.proficiency ?? tr(language, 'Improving', 'অগ্রসরমান')}`,
                    )}
                  </span>
                </div>
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-white/15">
                  {detailPct > 0 && (
                    <div
                      className="h-full rounded-full bg-[#10B981] transition-all duration-700"
                      style={{ width: `${Math.max(detailPct, 0.04) * 100}%` }}
                    />
                  )}
                </div>
                <p className="mt-1.5 text-xs text-white/70">
                  {tr(
                    language,
                    `Accuracy: ${Math.floor(detailPct * 100)}%`,
                    `সঠিকতা: ${d(Math.floor(detailPct * 100))}%`,
                  )}
                </p>
              </div>
            )}

            <div className="flex w-full flex-col gap-3 pt-2">
              <button
                className="flex h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-[#0072EC] text-[15px] font-bold text-white shadow-lg shadow-[#0072EC]/30 transition hover:-translate-y-0.5 active:scale-[0.99]"
                onClick={() => void loadFeedback()}
                type="button"
              >
                <Eye size={20} />
                {tr(language, 'View Solutions', 'সলিউশন দেখুন')}
              </button>
              <button
                className="flex h-[50px] w-full items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-white/30 text-[15px] font-bold text-white transition hover:bg-white/10 active:scale-[0.99]"
                onClick={resetQuizFlow}
                type="button"
              >
                <RefreshCw size={18} />
                {tr(language, 'Try Again', 'আবার চেষ্টা করুন')}
              </button>
            </div>
          </div>
        ) : null}
      </section>
    )
  }

  // ---------- PracticeQuizFeedbackScreen ----------
  if (stage === 'feedback') {
    const answerById = new Map(
      (feedback?.question_answer ?? []).map((answer) => [answer.id, answer]),
    )
    // Android PracticeQuizFeedbackScreen evaluated-question logic.
    const originalById = new Map((session?.questions ?? []).map((item) => [item.id, item]))
    const evaluated = (feedback?.questions ?? []).map((question, index) => {
      const original = originalById.get(question.id) ?? session?.questions?.[index]
      const answer = answerById.get(question.id)
      const options = question.mcq_options?.length ? question.mcq_options : (original?.mcq_options ?? [])
      const given =
        (answer?.given_ans?.trim() ? answer.given_ans : null) ||
        (question.given_ans?.trim() ? question.given_ans : null) ||
        (answers[question.id]?.trim() ? answers[question.id] : null) ||
        (original?.given_ans?.trim() ? original.given_ans : null) ||
        ''
      const explanation =
        (question.solution?.trim() ? question.solution : null) ||
        (question.description?.trim() ? question.description : null) ||
        (original?.solution?.trim() ? original.solution : null) ||
        (original?.description?.trim() ? original.description : null) ||
        undefined
      const rawCorrect =
        (question.correct_option?.trim() ? question.correct_option : null) ||
        (answer?.correct_ans?.trim() ? answer.correct_ans : null) ||
        (original?.correct_option?.trim() ? original.correct_option : null)
      const userIndex = given.trim()
        ? (normalizeToOptionIndex(given) ??
          (() => {
            const found = options.findIndex(
              (option) => option.no?.toLowerCase() === given.toLowerCase(),
            )
            return found >= 0 ? found : null
          })())
        : null
      const correctIndex = resolveCorrectOptionIndex({
        directCorrectOption: rawCorrect,
        ansCorrectOption: answer?.correct_ans,
        solutionText: explanation,
        optionsDescriptions: options.map((option) => option.description),
        userSelectedOptionIndex: userIndex,
        isUserMarkedCorrectByServer: answer?.is_correct,
      })
      const correctBengali = correctIndex != null ? indexToBengaliLetter(correctIndex) : ''
      const userBengali =
        userIndex != null ? indexToBengaliLetter(userIndex) : toBengaliLetter(given)
      const isAnswered = Boolean(given.trim())
      const isCorrect =
        isAnswered &&
        (answer?.is_correct === true ||
          (answer?.is_correct !== false &&
            ((userIndex != null && userIndex === correctIndex) ||
              isAnswerCorrect(given, correctBengali))))
      const parsedNumber = Number.parseInt(question.question_no ?? '', 10)
      const total = feedback?.questions?.length ?? 0
      const originalNumber =
        Number.isFinite(parsedNumber) && parsedNumber >= 1 && parsedNumber <= total + 5
          ? parsedNumber
          : index + 1
      const correctOptionText =
        correctIndex != null
          ? cleanOptionText(options[correctIndex]?.description).trim() || null
          : null
      return {
        question,
        options,
        given,
        userIndex,
        correctIndex,
        correctBengali,
        userBengali,
        isAnswered,
        isCorrect,
        originalNumber,
        explanation,
        correctOptionText,
        chapterName: question.chapter?.name?.trim() || original?.chapter?.name?.trim() || null,
        sourceTag: question.source?.trim() || original?.source?.trim() || null,
        solutionImageUrl:
          question.solution_img?.trim() || original?.solution_img?.trim() || null,
        title: question.title?.trim() || original?.title?.trim() || '',
      }
    })
    const totalCount = evaluated.length
    const correctCount = evaluated.filter((item) => item.isCorrect).length
    const incorrectCount = evaluated.filter((item) => item.isAnswered && !item.isCorrect).length
    const unansweredCount = evaluated.filter((item) => !item.isAnswered).length
    const filtered = evaluated.filter((item) => {
      if (feedbackFilter === 'CORRECT') return item.isCorrect
      if (feedbackFilter === 'INCORRECT') return item.isAnswered && !item.isCorrect
      if (feedbackFilter === 'UNANSWERED') return !item.isAnswered
      return true
    })

    return (
      <section className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl" ref={panelRef}>
        <ScreenHeader
          onBack={() => setStage('result')}
          right={
            <button
              aria-label={tr(language, 'Refresh', 'রিফ্রেশ')}
              className="muted grid h-10 w-10 shrink-0 place-items-center rounded-full transition hover:bg-slate-500/10"
              onClick={() => void loadFeedback()}
              type="button"
            >
              <RefreshCw className={feedbackLoading ? 'animate-spin' : ''} size={20} />
            </button>
          }
          subjectColor="#0072EC"
          title={tr(language, 'Solutions', 'সলিউশন')}
        />

        <div className="mx-auto w-full max-w-3xl p-4 sm:p-5">
          {feedbackLoading ? (
            <div className="flex flex-col items-center py-20 text-center">
              <Loader2 className="animate-spin text-[#0072EC]" size={44} />
              <p className="muted mt-4 text-sm font-medium">
                {tr(language, 'Loading solutions...', 'সমাধান লোড হচ্ছে...')}
              </p>
            </div>
          ) : feedbackError && evaluated.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-20 text-center">
              <p className="text-[15px] font-semibold">{feedbackError}</p>
              <button
                className="mt-4 rounded-xl bg-[#0072EC] px-5 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5"
                onClick={() => void loadFeedback()}
                type="button"
              >
                {tr(language, 'Try Again', 'পুনরায় চেষ্টা করুন')}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="surface rounded-[18px] p-4 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-[15px] font-bold">
                    {tr(
                      language,
                      `Summary (${totalCount})`,
                      `সারসংক্ষেপ (${d(totalCount)}টি)`,
                    )}
                  </h4>
                  {totalCount > 0 && (
                    <span className="rounded-lg bg-[#0072EC]/10 px-2 py-1 text-[11.5px] font-bold text-[#0072EC] dark:text-sky-300">
                      {tr(
                        language,
                        `Accuracy: ${Math.floor((correctCount / totalCount) * 100)}%`,
                        `সঠিকতা: ${d(Math.floor((correctCount / totalCount) * 100))}%`,
                      )}
                    </span>
                  )}
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        icon: <CheckCircle2 size={15} />,
                        label: tr(
                          language,
                          `${correctCount} Right`,
                          `${d(correctCount)}টি সঠিক`,
                        ),
                        className:
                          'bg-emerald-500/[0.12] text-emerald-700 dark:bg-emerald-900/55 dark:text-emerald-300',
                      },
                      {
                        icon: <XCircle size={15} />,
                        label: tr(
                          language,
                          `${incorrectCount} Wrong`,
                          `${d(incorrectCount)}টি ভুল`,
                        ),
                        className:
                          'bg-rose-500/[0.12] text-rose-700 dark:bg-rose-900/55 dark:text-rose-300',
                      },
                      {
                        icon: <CircleHelp size={15} />,
                        label: tr(
                          language,
                          `${unansweredCount} Skipped`,
                          `${d(unansweredCount)}টি বাকি`,
                        ),
                        className: 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
                      },
                    ] as const
                  ).map((pill) => (
                    <span
                      className={`flex items-center justify-center gap-1 rounded-[10px] px-1.5 py-2 text-center text-[11px] font-bold ${pill.className}`}
                      key={pill.label}
                    >
                      {pill.icon}
                      {pill.label}
                    </span>
                  ))}
                </div>

                <div className="mt-3.5 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
                  {(
                    [
                      ['ALL', tr(language, `All (${totalCount})`, `সব (${d(totalCount)})`)],
                      [
                        'CORRECT',
                        tr(language, `Correct (${correctCount})`, `সঠিক (${d(correctCount)})`),
                      ],
                      [
                        'INCORRECT',
                        tr(language, `Wrong (${incorrectCount})`, `ভুল (${d(incorrectCount)})`),
                      ],
                      [
                        'UNANSWERED',
                        tr(
                          language,
                          `Skipped (${unansweredCount})`,
                          `উত্তরহীন (${d(unansweredCount)})`,
                        ),
                      ],
                    ] as Array<[FeedbackFilter, string]>
                  ).map(([filter, label]) => (
                    <button
                      aria-pressed={feedbackFilter === filter}
                      className={`shrink-0 rounded-full px-3.5 py-[7px] text-xs transition hover:-translate-y-0.5 ${
                        feedbackFilter === filter
                          ? 'bg-[#0072EC] font-bold text-white shadow-md shadow-[#0072EC]/25'
                          : 'border border-slate-500/25 bg-slate-500/[0.08] font-medium'
                      }`}
                      key={filter}
                      onClick={() => setFeedbackFilter(filter)}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {filtered.length > 1 && (
                  <>
                    <div className="mt-3 border-t border-slate-500/15" />
                    <div className="mt-2.5 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
                      {filtered.map((item) => (
                        <button
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border text-xs font-bold transition hover:-translate-y-0.5 ${
                            item.isCorrect
                              ? 'border-emerald-500 bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-200'
                              : item.isAnswered
                                ? 'border-rose-500 bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-200'
                                : 'muted border-slate-500/30 bg-slate-500/10'
                          }`}
                          key={item.question.id}
                          onClick={() =>
                            document
                              .getElementById(`quiz-feedback-${item.question.id}`)
                              ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
                          }
                          type="button"
                        >
                          {d(item.originalNumber)}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {filtered.length === 0 ? (
                <div className="surface flex flex-col items-center rounded-2xl p-8 text-center shadow-sm">
                  <CheckCircle2 className="text-[#10B981]" size={40} />
                  <p className="mt-2.5 text-[15px] font-semibold">
                    {tr(language, 'No questions in this category', 'এই ক্যাটাগরিতে কোনো প্রশ্ন নেই')}
                  </p>
                </div>
              ) : (
                filtered.map((item) => {
                  const statusLabel = !item.isAnswered
                    ? tr(language, 'Skipped', 'উত্তরহীন')
                    : item.isCorrect
                      ? tr(language, 'Correct', 'সঠিক উত্তর')
                      : tr(language, 'Wrong', 'ভুল উত্তর')
                  const statusClass = !item.isAnswered
                    ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    : item.isCorrect
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/55 dark:text-emerald-300'
                      : 'bg-rose-100 text-rose-700 dark:bg-rose-900/55 dark:text-rose-300'
                  const bannerClass = !item.isAnswered
                    ? 'border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    : item.isCorrect
                      ? 'border-emerald-500 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/55 dark:text-emerald-200'
                      : 'border-rose-500 bg-rose-100 text-rose-800 dark:bg-rose-900/55 dark:text-rose-200'
                  const fallbackExplanation = `${tr(language, 'Correct Answer', 'সঠিক উত্তর')}: (${item.correctBengali})${
                    item.correctOptionText ? ` — ${item.correctOptionText}` : ''
                  }`
                  return (
                    <article
                      className="surface scroll-mt-4 rounded-[18px] p-4 shadow-sm"
                      id={`quiz-feedback-${item.question.id}`}
                      key={item.question.id}
                      style={{
                        borderColor: item.isCorrect
                          ? 'rgb(16 185 129 / 0.35)'
                          : item.isAnswered
                            ? 'rgb(239 68 68 / 0.35)'
                            : undefined,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-[#0072EC]/[0.12] px-2.5 py-[5px] text-[12.5px] font-bold text-[#0072EC] dark:text-sky-300">
                            {tr(
                              language,
                              `Q${item.originalNumber}`,
                              `প্রশ্ন ${d(item.originalNumber)}`,
                            )}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${statusClass}`}
                          >
                            {!item.isAnswered ? (
                              <CircleHelp size={13} />
                            ) : item.isCorrect ? (
                              <CheckCircle2 size={13} />
                            ) : (
                              <XCircle size={13} />
                            )}
                            {statusLabel}
                          </span>
                          {item.sourceTag && (
                            <span className="muted max-w-[140px] truncate rounded-md bg-slate-500/10 px-1.5 py-[3px] text-[10.5px] font-medium">
                              {item.sourceTag}
                            </span>
                          )}
                        </div>
                        <button
                          aria-label="Bookmark Question"
                          aria-pressed={bookmarkedIds.has(item.question.id)}
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-full transition hover:bg-slate-500/10"
                          onClick={() => void toggleBookmark(item.question.id)}
                          type="button"
                        >
                          <Bookmark
                            className={
                              bookmarkedIds.has(item.question.id)
                                ? 'fill-[#F59E0B] text-[#F59E0B]'
                                : 'muted'
                            }
                            size={21}
                          />
                        </button>
                      </div>

                      {item.chapterName && (
                        <p className="muted mt-1.5 flex items-center gap-1 text-[11.5px]">
                          <BookOpen className="shrink-0" size={13} />
                          <span className="truncate">{item.chapterName}</span>
                        </p>
                      )}

                      <div className="mt-3 rounded-xl border border-slate-500/20 bg-slate-500/[0.07] p-3.5">
                        <p className="flex items-center gap-1.5 text-xs font-bold text-[#0072EC] dark:text-sky-300">
                          <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-[#0072EC]/[0.14] text-[11px]">
                            ?
                          </span>
                          {tr(language, 'Question:', 'প্রশ্ন:')}
                        </p>
                        <div className="mt-1.5 text-[15.5px] font-bold leading-[23px]">
                          {item.title ? (
                            <QuizRichContent maxImageHeightClass="max-h-[230px]" text={item.title} />
                          ) : (
                            <span className="muted font-semibold">
                              {tr(
                                language,
                                `Question #${d(item.originalNumber)} (See options & solution below)`,
                                `প্রশ্ন নং ${d(item.originalNumber)} (নিচের অপশন ও সমাধান দেখুন)`,
                              )}
                            </span>
                          )}
                        </div>
                      </div>

                      <p
                        className={`mt-3 rounded-[10px] border px-3 py-[9px] text-[13px] font-bold ${bannerClass}`}
                      >
                        {!item.isAnswered
                          ? tr(
                              language,
                              `Skipped • Correct Answer: (${item.correctBengali})`,
                              `উত্তর দেওয়া হয়নি • সঠিক উত্তর: (${item.correctBengali})`,
                            )
                          : item.isCorrect
                            ? tr(
                                language,
                                `Your answer is correct: (${item.userBengali})`,
                                `তোমার উত্তর সঠিক: (${item.userBengali})`,
                              )
                            : tr(
                                language,
                                `Your Answer: (${item.userBengali}) • Correct: (${item.correctBengali})`,
                                `তোমার উত্তর: (${item.userBengali}) • সঠিক উত্তর: (${item.correctBengali})`,
                              )}
                      </p>

                      <div className="mt-3 flex flex-col gap-2">
                        {item.options.map((option, optIdx) => {
                          const isUserSelection =
                            item.isAnswered &&
                            (item.userIndex === optIdx || isAnswerCorrect(item.given, option.no))
                          const isCorrectOption =
                            item.correctIndex === optIdx ||
                            isAnswerCorrect(item.correctBengali, option.no)
                          const rowClass = isCorrectOption
                            ? 'border-emerald-500 bg-emerald-100 dark:bg-emerald-900/[0.42] dark:border-emerald-400'
                            : isUserSelection
                              ? 'border-rose-500 bg-rose-100 dark:bg-rose-900/[0.42] dark:border-rose-400'
                              : 'border-slate-500/20'
                          const badgeClass = isCorrectOption
                            ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                            : isUserSelection
                              ? 'bg-rose-600/15 text-rose-700 dark:text-rose-300'
                              : 'muted bg-slate-500/10'
                          return (
                            <div
                              className={`flex items-center gap-3 rounded-xl border px-3.5 py-[11px] ${isCorrectOption || isUserSelection ? 'border-[1.5px]' : ''} ${rowClass}`}
                              key={`${option.no ?? optIdx}-${optIdx}`}
                            >
                              <span
                                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold ${badgeClass}`}
                              >
                                {toBengaliLetter(option.no) || indexToBengaliLetter(optIdx)}
                              </span>
                              <span
                                className={`min-w-0 flex-1 text-sm leading-5 ${isCorrectOption || isUserSelection ? 'font-semibold' : ''}`}
                              >
                                <QuizRichContent
                                  maxImageHeightClass="max-h-[140px]"
                                  text={cleanOptionText(option.description)}
                                />
                              </span>
                              {isCorrectOption && isUserSelection ? (
                                <span className="shrink-0 rounded-md bg-[#10B981] px-[7px] py-[3px] text-[10px] font-bold text-white">
                                  {tr(language, 'Your Correct', 'তোমার সঠিক')}
                                </span>
                              ) : isCorrectOption ? (
                                <span className="shrink-0 rounded-md bg-[#10B981] px-[7px] py-[3px] text-[10px] font-bold text-white">
                                  {tr(language, 'Correct', 'সঠিক উত্তর')}
                                </span>
                              ) : isUserSelection ? (
                                <span className="shrink-0 rounded-md bg-[#EF4444] px-[7px] py-[3px] text-[10px] font-bold text-white">
                                  {tr(language, 'Your Wrong', 'তোমার ভুল')}
                                </span>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>

                      <div className="mt-3 rounded-xl border border-[#F59E0B]/[0.28] bg-[#F59E0B]/[0.08] p-[13px]">
                        <p className="flex items-center gap-1.5 text-[13px] font-bold text-[#D97706] dark:text-amber-300">
                          <Lightbulb size={16} />
                          {tr(language, 'Explanation', 'ব্যাখ্যা ও সমাধান')}
                        </p>
                        <div className="mt-1.5 text-[13.5px] leading-5">
                          <QuizRichContent
                            maxImageHeightClass="max-h-[210px]"
                            text={item.explanation?.trim() ? item.explanation : fallbackExplanation}
                          />
                        </div>
                        {item.solutionImageUrl && (
                          <div className="mt-2">
                            <QuizImageCard
                              altText={tr(language, 'Solution Image', 'সমাধান চিত্র')}
                              imageUrl={item.solutionImageUrl}
                              maxHeightClass="max-h-[220px]"
                            />
                          </div>
                        )}
                      </div>
                    </article>
                  )
                })
              )}
            </div>
          )}

          <BottomBar>
            <PrimaryButton
              color="#0072EC"
              onClick={() => {
                if (onDone) onDone()
                else resetQuizFlow()
              }}
            >
              {tr(language, 'Back to Home', 'হোমে ফিরে যান')}
            </PrimaryButton>
          </BottomBar>
        </div>
        {snackbar}
      </section>
    )
  }

  const limits = hierarchyQuery.data?.limits
  const allChapters = hierarchyQuery.data?.chapters ?? []
  const selectedChapterNames = allChapters
    .filter((chapter) => selectedChapterIds.has(chapter.id))
    .map((chapter) => chapter.name)
    .filter((name): name is string => Boolean(name?.trim()))
  // Single-chapter mode: the matched chapter may not be in the hierarchy list.
  if (isSingleChapterMode && matchedChapter?.name && selectedChapterNames.length === 0) {
    selectedChapterNames.push(matchedChapter.name)
  }

  // ---------- PracticeQuizCountSelectionScreen ----------
  if (stage === 'count') {
    return (
      <section className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl" ref={panelRef}>
        <ScreenHeader
          onBack={() => {
            setError('')
            setStage('chapters')
          }}
          progress={0.66}
          subjectColor={subjectColor}
          subtitle={tr(language, 'Step 2/3 • Question Count', 'ধাপ ২/৩ • প্রশ্নের সংখ্যা')}
          title={tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}
        />
        <div className="mx-auto w-full max-w-3xl p-5">
          <h4 className="text-xl font-bold">
            {tr(language, 'Choose Question Count', 'প্রশ্নের সংখ্যা বাছাই করুন')}
          </h4>
          <p className="muted mt-2 text-[13px] leading-[18px]">
            {tr(
              language,
              'Each question allows 1 minute. Pick your preferred set size.',
              'প্রতিটি প্রশ্নের জন্য ১ মিনিট সময় থাকবে। সুবিধামতো সংখ্যা বেছে নিন।',
            )}
          </p>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {(
              [
                {
                  count: 10,
                  title: tr(language, '10 Questions • 10 min', '১০টি প্রশ্ন • ১০ মি.'),
                  subtitle: tr(
                    language,
                    'Great for quick revision and warm-up',
                    'দ্রুত রিভিশন ও প্র্যাকটিসের জন্য সেরা',
                  ),
                },
                {
                  count: 20,
                  title: tr(language, '20 Questions • 20 min', '২০টি প্রশ্ন • ২০ মি.'),
                  subtitle: tr(
                    language,
                    'Best for deep practice and self-assessment',
                    'গভীর প্রস্তুতি ও আত্মমূল্যায়নের জন্য',
                  ),
                },
              ] as const
            ).map((option) => {
              const isSelected = questionCount === option.count
              return (
                <button
                  aria-pressed={isSelected}
                  className="surface flex items-center gap-4 rounded-[18px] p-[18px] text-left shadow-sm transition hover:-translate-y-0.5"
                  key={option.count}
                  onClick={() => setQuestionCount(option.count)}
                  style={
                    isSelected
                      ? {
                          border: `2px solid ${subjectColor}`,
                          background: alpha(subjectColor, '14'),
                        }
                      : undefined
                  }
                  type="button"
                >
                  <span
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition"
                    style={{
                      borderColor: isSelected ? subjectColor : 'rgb(100 116 139 / 0.45)',
                      background: isSelected ? subjectColor : 'transparent',
                    }}
                  >
                    {isSelected && <span className="h-2 w-2 rounded-full bg-white" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className="block text-[17px] font-bold"
                      style={isSelected ? { color: subjectColor } : undefined}
                    >
                      {option.title}
                    </span>
                    <span className="muted mt-1 block text-[13px] leading-[18px]">
                      {option.subtitle}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          {error && (
            <p className="mt-4 rounded-xl bg-rose-500/10 p-3.5 text-[13px] font-semibold text-rose-600 dark:text-rose-300">
              {error}
            </p>
          )}

          <BottomBar>
            <PrimaryButton color={subjectColor} onClick={() => setShowSummarySheet(true)}>
              {tr(language, 'View Summary', 'সামারি দেখুন')}
            </PrimaryButton>
          </BottomBar>
        </div>

        {showSummarySheet && (
          <ModalPortal>
          <div
            aria-labelledby="quiz-summary-title"
            aria-modal="true"
            className="fixed inset-0 z-[80] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
            onClick={() => {
              if (!starting) setShowSummarySheet(false)
            }}
            role="dialog"
          >
            <div
              className="surface max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-5 pb-6 shadow-2xl sm:rounded-3xl"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#F59E0B]/15">
                  <Lightbulb className="text-[#D97706]" size={22} />
                </span>
                <h4 className="flex-1 text-lg font-bold" id="quiz-summary-title">
                  {tr(language, 'Quiz Summary', 'কুইজ সামারি')}
                </h4>
                <button
                  aria-label={tr(language, 'Close', 'বন্ধ করুন')}
                  className="muted grid h-9 w-9 place-items-center rounded-full transition hover:bg-slate-500/10"
                  disabled={starting}
                  onClick={() => setShowSummarySheet(false)}
                  type="button"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div
                  className="rounded-2xl border p-3.5 text-center"
                  style={{
                    background: alpha(subjectColor, '14'),
                    borderColor: alpha(subjectColor, '33'),
                  }}
                >
                  <ListChecks className="mx-auto" size={24} style={{ color: subjectColor }} />
                  <p className="mt-1.5 text-[15px] font-bold">
                    {tr(
                      language,
                      `${questionCount} Questions`,
                      `${d(questionCount)} টি প্রশ্ন`,
                    )}
                  </p>
                  <p className="muted text-[11px]">{tr(language, 'Total Questions', 'মোট প্রশ্ন')}</p>
                </div>
                <div className="rounded-2xl border border-[#10B981]/20 bg-[#10B981]/[0.08] p-3.5 text-center">
                  <Clock3 className="mx-auto text-[#10B981]" size={24} />
                  <p className="mt-1.5 text-[15px] font-bold">
                    {tr(language, `${questionCount} min`, `${d(questionCount)} মিনিট`)}
                  </p>
                  <p className="muted text-[11px]">{tr(language, 'Time Limit', 'বরাদ্দ সময়')}</p>
                </div>
              </div>

              <div className="mt-4 rounded-2xl border border-slate-500/20 bg-slate-500/[0.07] p-4">
                <div className="flex items-center gap-3">
                  <span
                    className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg"
                    style={{ background: alpha(subjectColor, '26') }}
                  >
                    {subjectIcon ? (
                      <img decoding="async" alt="" className="h-5 w-5 object-contain" src={subjectIcon} />
                    ) : (
                      <BookOpen size={20} style={{ color: subjectColor }} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold">
                      {subjectTitle?.trim() ||
                        tr(language, 'Selected Subject', 'নির্বাচিত বিষয়')}
                    </span>
                    <span className="block text-xs font-medium" style={{ color: subjectColor }}>
                      {tr(
                        language,
                        `Chapters: ${d(selectedChapterIds.size)} selected`,
                        `অধ্যায়: ${d(selectedChapterIds.size)}টি নির্বাচিত`,
                      )}
                    </span>
                  </span>
                </div>
                {selectedChapterNames.length > 0 && (
                  <p className="muted mt-2.5 line-clamp-2 text-xs leading-[17px]">
                    {selectedChapterNames.slice(0, 4).join(', ')}
                    {selectedChapterNames.length > 4
                      ? tr(
                          language,
                          ` and ${d(selectedChapterNames.length - 4)} more`,
                          ` এবং আরও ${d(selectedChapterNames.length - 4)}টি`,
                        )
                      : ''}
                  </p>
                )}
              </div>

              {limits?.has_limit === true && (
                <p className="muted mt-4 text-center text-[11px]">
                  {tr(
                    language,
                    `Today's quizzes: ${d(limits.used_today ?? 0)}/${d(limits.limit_per_day ?? 3)}`,
                    `আজকের প্র্যাকটিস: ${d(limits.used_today ?? 0)}/${d(limits.limit_per_day ?? 3)} বার`,
                  )}
                </p>
              )}

              <div className="mt-4">
                <PrimaryButton
                  color={subjectColor}
                  disabled={starting}
                  onClick={() => void startQuiz()}
                >
                  {starting ? (
                    <>
                      <Loader2 className="animate-spin" size={22} />
                      {tr(language, 'Preparing quiz...', 'কুইজ প্রস্তুত হচ্ছে...')}
                    </>
                  ) : (
                    <>
                      <Play className="fill-white" size={20} />
                      {tr(language, 'Start Quiz', 'কুইজ শুরু করুন')}
                    </>
                  )}
                </PrimaryButton>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </section>
    )
  }

  // ---------- PracticeQuizChapterSelectionScreen ----------
  const totalActiveQuestions =
    hierarchyQuery.data?.subject?.total_active_questions ??
    allChapters.reduce((sum, chapter) => sum + (chapter.total_active_questions ?? 0), 0)
  const areAllChaptersSelected =
    allChapters.length > 0 && allChapters.every((chapter) => selectedChapterIds.has(chapter.id))
  const chaptersEnabled = selectedChapterIds.size > 0

  return (
    <section className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl" ref={panelRef}>
      <ScreenHeader
        onBack={onBack}
        progress={0.33}
        right={
          <span
            className="mr-1 shrink-0 whitespace-nowrap rounded-xl border px-2.5 py-1 text-xs font-bold"
            style={{
              color: subjectColor,
              borderColor: alpha(subjectColor, '4d'),
              background: alpha(subjectColor, '1f'),
            }}
          >
            {tr(
              language,
              `${d(selectedChapterIds.size)} Selected`,
              `${d(selectedChapterIds.size)}টি নির্বাচিত`,
            )}
          </span>
        }
        subjectColor={subjectColor}
        subtitle={tr(language, 'Step 1/3 • Select Chapters', 'ধাপ ১/৩ • অধ্যায় নির্বাচন')}
        title={tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}
      />

      <div className="mx-auto w-full max-w-3xl p-4 sm:p-5">
        {hierarchyQuery.isLoading ? (
          <div className="flex flex-col items-center py-20 text-center">
            <Loader2 className="animate-spin" size={44} style={{ color: subjectColor }} />
            <p className="muted mt-4 text-sm font-medium">
              {tr(language, 'Loading chapters...', 'অধ্যায়সমূহ লোড হচ্ছে...')}
            </p>
          </div>
        ) : visibleChapters.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-16 text-center">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-rose-500/10">
              <CircleHelp className="text-rose-500" size={32} />
            </span>
            <p className="mt-4 text-[15px] font-semibold">
              {tr(
                language,
                'No practice quizzes are currently available for this subject',
                'এই বিষয়ে বর্তমানে কোনো প্র্যাকটিস কুইজ উপলব্ধ নেই',
              )}
            </p>
            <button
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5"
              onClick={() => void hierarchyQuery.refetch()}
              style={{ background: subjectColor }}
              type="button"
            >
              <RefreshCw size={16} />
              {tr(language, 'Try Again', 'পুনরায় চেষ্টা করুন')}
            </button>
          </div>
        ) : (
          <>
            <div className="surface flex items-center gap-3.5 rounded-2xl p-4 shadow-sm">
              <span
                className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl"
                style={{ background: alpha(subjectColor, '24') }}
              >
                {subjectIcon ? (
                  <img decoding="async" alt="" className="h-7 w-7 object-contain" src={subjectIcon} />
                ) : (
                  <BookOpen size={26} style={{ color: subjectColor }} />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold">
                  {subjectTitle?.trim() || tr(language, 'Chapters', 'অধ্যায়সমূহ')}
                </span>
                <span
                  className="mt-[3px] block text-xs font-medium"
                  style={{ color: subjectColor }}
                >
                  {tr(
                    language,
                    `Active Questions: ${d(totalActiveQuestions)}`,
                    `সক্রিয় প্রশ্ন: ${d(totalActiveQuestions)}টি`,
                  )}
                </span>
              </span>
            </div>

            {isSingleChapterMode ? (
              <div
                className="mt-3 flex items-center justify-between gap-2 rounded-xl border p-3"
                style={{
                  background: alpha(subjectColor, '14'),
                  borderColor: alpha(subjectColor, '40'),
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold" style={{ color: subjectColor }}>
                    {tr(language, 'Chapter Practice', 'অধ্যায় প্র্যাকটিস')}
                  </span>
                  <span className="muted block text-[11px]">
                    {tr(
                      language,
                      'Questions will be generated from this chapter',
                      'নির্দিষ্ট অধ্যায় থেকে প্রশ্নের সেট তৈরি হবে',
                    )}
                  </span>
                </span>
                <button
                  className="shrink-0 rounded-lg px-2 py-1.5 text-xs font-bold transition hover:bg-slate-500/10"
                  onClick={() => setShowAllChapters(true)}
                  style={{ color: subjectColor }}
                  type="button"
                >
                  {tr(language, 'All Chapters', 'সব অধ্যায়')}
                </button>
              </div>
            ) : (
              <h4 className="mt-4 text-[15px] font-bold">
                {tr(language, 'Select Chapters', 'অধ্যায় নির্বাচন করুন')}
              </h4>
            )}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {!isSingleChapterMode && allChapters.length > 1 && (
                <button
                  aria-pressed={areAllChaptersSelected}
                  className="surface flex items-center gap-3.5 rounded-[14px] px-4 py-3.5 text-left shadow-sm transition hover:-translate-y-0.5 sm:col-span-2"
                  onClick={() =>
                    setSelectedChapterIds(
                      areAllChaptersSelected
                        ? new Set()
                        : new Set(allChapters.map((chapter) => chapter.id)),
                    )
                  }
                  style={
                    areAllChaptersSelected
                      ? {
                          border: `1.5px solid ${subjectColor}`,
                          background: alpha(subjectColor, '14'),
                        }
                      : undefined
                  }
                  type="button"
                >
                  <span
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border-[1.5px] transition"
                    style={{
                      background: areAllChaptersSelected ? subjectColor : 'rgb(100 116 139 / 0.12)',
                      borderColor: areAllChaptersSelected
                        ? subjectColor
                        : 'rgb(100 116 139 / 0.45)',
                    }}
                  >
                    {areAllChaptersSelected && <Check className="text-white" size={16} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className="block text-[15px] font-bold"
                      style={areAllChaptersSelected ? { color: subjectColor } : undefined}
                    >
                      {tr(language, 'All Chapters', 'সকল অধ্যায়')}
                    </span>
                    <span className="muted block text-xs">
                      {tr(
                        language,
                        'Practice across all chapters together',
                        'সবগুলো অধ্যায় একসাথে অনুশীলন করতে',
                      )}
                    </span>
                  </span>
                </button>
              )}

              {visibleChapters.map((chapter) => {
                const isSelected = selectedChapterIds.has(chapter.id)
                const chapterQuestionCount = chapter.total_active_questions ?? 0
                return (
                  <button
                    aria-pressed={isSelected}
                    className="surface flex items-center gap-3 rounded-[14px] px-3.5 py-[13px] text-left shadow-sm transition hover:-translate-y-0.5"
                    key={chapter.id}
                    onClick={() =>
                      setSelectedChapterIds((current) => {
                        const next = new Set(current)
                        if (next.has(chapter.id)) next.delete(chapter.id)
                        else next.add(chapter.id)
                        return next
                      })
                    }
                    style={
                      isSelected
                        ? {
                            border: `1.5px solid ${alpha(subjectColor, 'cc')}`,
                            background: alpha(subjectColor, '0d'),
                          }
                        : undefined
                    }
                    type="button"
                  >
                    <span
                      className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-lg border-[1.5px] transition"
                      style={{
                        background: isSelected ? subjectColor : 'rgb(100 116 139 / 0.1)',
                        borderColor: isSelected ? subjectColor : 'rgb(100 116 139 / 0.45)',
                      }}
                    >
                      {isSelected && <Check className="text-white" size={14} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block text-sm leading-5 ${isSelected ? 'font-bold' : 'font-medium'}`}
                      >
                        {chapter.name || tr(language, 'Chapter', 'অধ্যায়')}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-2">
                        <span
                          className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold"
                          style={{
                            color: subjectColor,
                            background: alpha(subjectColor, '1a'),
                          }}
                        >
                          {tr(
                            language,
                            `${chapterQuestionCount} Questions`,
                            `${d(chapterQuestionCount)}টি প্রশ্ন`,
                          )}
                        </span>
                        {chapter.no != null && String(chapter.no).trim() !== '' && (
                          <span className="muted text-[11px]">
                            {tr(
                              language,
                              `Chapter ${chapter.no}`,
                              `অধ্যায় ${d(String(chapter.no))}`,
                            )}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>

            <BottomBar>
              <PrimaryButton
                color={subjectColor}
                disabled={!chaptersEnabled}
                onClick={() => {
                  setError('')
                  setStage('count')
                }}
              >
                {chaptersEnabled
                  ? tr(
                      language,
                      `Continue (${d(selectedChapterIds.size)} chapters)`,
                      `এগিয়ে যাও (${d(selectedChapterIds.size)}টি অধ্যায়)`,
                    )
                  : tr(language, 'Select Chapters', 'অধ্যায় সিলেক্ট করুন')}
                <ArrowRight size={18} />
              </PrimaryButton>
            </BottomBar>
          </>
        )}
      </div>
    </section>
  )
}
