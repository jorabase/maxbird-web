// Chapter exam ported stage-for-stage from MaxBirdN ChapterExamScreen.kt +
import { ModalPortal } from './ModalPortal'
// ChapterExamViewModel.kt: INTRO (bottom sheet) -> RULES -> QUESTIONS ->
// SUBMITTING -> PERFORMANCE -> SOLUTIONS. Each stage replaces the previous
// view like Android navigation; nothing stacks. Strings, timer (60s per
// question, min 300s, auto-submit at 0), submit payloads and fallback order
// match Android. Deliberate deviations, all to avoid fabricated data:
// Android's guessed correct-answer fallback and its fake "Report Question"
// success toast are not reproduced.
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Ban,
  Check,
  CheckCircle2,
  Clock3,
  Grid2x2,
  HelpCircle,
  Hourglass,
  Lightbulb,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react'
import {
  isExamAnswerCorrect,
  resolveChapterCorrectOption,
  loadChapterExamInfo,
  loadChapterExamPerformance,
  loadChapterExamSolutions,
  startChapterExamQuestions,
  submitChapterExam,
  type ChapterExamContext,
  type ExamAnswerSolutionItem,
  type ExamResultSummary,
  type LoadedChapterExam,
  type LiveExamQuestionItem,
} from '../lib/chapterExam'
import { db } from '../lib/db'
import { parseIsoToDhakaMillis } from '../lib/liveClass'
import {
  cleanOptionText,
  indexToBengaliLetter,
  normalizeToOptionIndex,
  toBengaliLetter,
} from '../lib/mcqAnswer'
import { tr, usePreferences, type AppLanguage } from '../lib/preferences'
import QuizRichContent from './QuizRichContent'

type Stage = 'intro' | 'rules' | 'questions' | 'submitting' | 'performance' | 'solutions'

const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯'

// Android toBengaliDigits -> formatLocalizedDigits: digits follow language.
function digits(language: AppLanguage, value: number | string): string {
  const text = String(value)
  return language === 'bn'
    ? text.replace(/\d/g, (digit) => BENGALI_DIGITS[Number(digit)])
    : text.replace(/[০-৯]/g, (digit) => String(BENGALI_DIGITS.indexOf(digit)))
}

// Android ExamQuestionsContent timer: HH:MM:SS, localized digits.
function formatTimer(language: AppLanguage, seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  return digits(
    language,
    `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`,
  )
}

function TopBar({
  title,
  onBack,
  right,
}: {
  title: string
  onBack?: () => void
  right?: React.ReactNode
}) {
  return (
    <div className="mb3-header surface flex items-center gap-1 border-x-0 border-t-0 px-2 py-1.5 shadow-sm sm:px-3">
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
      <h3 className="min-w-0 flex-1 truncate py-1 text-[17px] font-bold leading-tight">
        {title}
      </h3>
      {right}
    </div>
  )
}

function ErrorBanner({ message }: { message: string }) {
  if (!message) return null
  return (
    <p
      className="my-4 rounded-xl bg-rose-500/10 p-3.5 text-sm font-semibold text-rose-600 dark:text-rose-300"
      role="alert"
    >
      {message}
    </p>
  )
}

export default function ChapterExamPanel({
  context,
  programId,
}: {
  context: ChapterExamContext
  programId: string
}) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [stage, setStage] = useState<Stage>('intro')
  const [loaded, setLoaded] = useState<LoadedChapterExam | null>(null)
  const [questions, setQuestions] = useState<LiveExamQuestionItem[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [timeSpent, setTimeSpent] = useState<Record<string, number>>({})
  const [remainingSeconds, setRemainingSeconds] = useState(0)
  const [summary, setSummary] = useState<ExamResultSummary | null>(null)
  const [pdfUrl, setPdfUrl] = useState<string | null>(null)
  const [solutions, setSolutions] = useState<ExamAnswerSolutionItem[]>([])
  const [solutionIndex, setSolutionIndex] = useState(0)
  const [error, setError] = useState('')
  const [showExitDialog, setShowExitDialog] = useState(false)
  const [showGridDialog, setShowGridDialog] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const questionStartedAt = useRef(Date.now())
  const submittingRef = useRef(false)
  const panelRef = useRef<HTMLElement | null>(null)
  const d = (value: number | string) => digits(language, value)

  // Android screens replace each other from the top.
  useEffect(() => {
    panelRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' })
  }, [stage])

  // Android ExamIntroBottomSheet ticks every second for status/countdown.
  useEffect(() => {
    if (stage !== 'intro') return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [stage])

  const infoQuery = useQuery({
    queryKey: [
      'chapter-exam-info',
      context.sessionId,
      context.lessonId,
      context.chapterId,
      context.subjectCode,
    ],
    queryFn: () => loadChapterExamInfo(context),
  })

  useEffect(() => {
    if (infoQuery.data && !loaded) setLoaded(infoQuery.data)
  }, [infoQuery.data, loaded])

  const contextKey = `${context.sessionId}|${context.lessonId}|${context.chapterId}|${context.subjectCode}`
  const contextKeyRef = useRef(contextKey)
  useEffect(() => {
    if (contextKeyRef.current === contextKey) return
    contextKeyRef.current = contextKey
    submittingRef.current = false
    setLoaded(null)
    setQuestions([])
    setAnswers({})
    setTimeSpent({})
    setCurrentIndex(0)
    setSummary(null)
    setPdfUrl(null)
    setSolutions([])
    setSolutionIndex(0)
    setError('')
    setShowExitDialog(false)
    setShowGridDialog(false)
    setStage('intro')
  }, [contextKey])

  // Dialogs dismiss on Escape like Android back/dismiss.
  useEffect(() => {
    if (!showExitDialog && !showGridDialog) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowExitDialog(false)
        setShowGridDialog(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showExitDialog, showGridDialog])

  // Android recordTimeForCurrentQuestion (id ?: "" key included).
  const recordCurrentTime = (): Record<string, number> => {
    const question = questions[currentIndex]
    if (!question) return timeSpent
    const qId = question.id ?? ''
    const elapsed = (Date.now() - questionStartedAt.current) / 1000
    const next = { ...timeSpent, [qId]: (timeSpent[qId] ?? 0) + elapsed }
    setTimeSpent(next)
    questionStartedAt.current = Date.now()
    return next
  }

  const submit = async (remainingOverride?: number) => {
    if (!loaded || submittingRef.current) return
    submittingRef.current = true
    const nextTimeSpent = recordCurrentTime()
    setStage('submitting')
    setError('')
    try {
      const enrichedQuestions = await submitChapterExam({
        context,
        loaded,
        answers,
        timeSpent: nextTimeSpent,
        remainingSeconds: remainingOverride ?? remainingSeconds,
      })
      setQuestions(enrichedQuestions)
      // Android markLessonCompleted(lessonId) + (sessionId) and
      // completedItemRepository.markCompleted(lessonId.ifBlank{sessionId},
      // "EXAM", examInfo.title ?: tr("Exam","পরীক্ষা")). Local storage
      // failures must not bounce the user back to the questions stage.
      const examId = context.lessonId || loaded.sessionId
      const title = loaded.info.title || tr(language, 'Exam', 'পরীক্ষা')
      for (const itemId of [...new Set([context.lessonId, loaded.sessionId].filter(Boolean))]) {
        await db.completedItems
          .put({
            itemId,
            itemType: 'EXAM',
            title,
            subjectId: context.subjectCode,
            programId,
            chapterId: context.chapterId,
            completedAt: Date.now(),
          })
          .catch(() => undefined)
      }
      if (examId) {
        await queryClient
          .invalidateQueries({ queryKey: ['home-local-progress'] })
          .catch(() => undefined)
      }
      const performance = await loadChapterExamPerformance({
        context,
        loaded,
        questions: enrichedQuestions,
        answers,
        timeSpent: nextTimeSpent,
      })
      setSummary(performance.summary)
      setPdfUrl(performance.pdfUrl)
      setStage('performance')
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : tr(language, 'Could not submit exam', 'পরীক্ষা জমা দেওয়া যায়নি'),
      )
      setStage('questions')
    } finally {
      submittingRef.current = false
    }
  }

  const submitRef = useRef(submit)
  submitRef.current = submit
  // Android startTimer: decrement each second; at 0 submitExam()
  // (remainingSeconds<=0 => isTimeout for the practice-MCQ backing).
  useEffect(() => {
    if (stage !== 'questions') return
    const timer = window.setInterval(
      () => setRemainingSeconds((current) => Math.max(0, current - 1)),
      1000,
    )
    return () => window.clearInterval(timer)
  }, [stage])
  useEffect(() => {
    if (stage === 'questions' && remainingSeconds <= 0) void submitRef.current(0)
  }, [remainingSeconds, stage])

  const startMutation = useMutation({
    mutationFn: async () => {
      const base = loaded ?? infoQuery.data
      if (!base) throw new Error('exam-info-loading')
      return startChapterExamQuestions(context, base)
    },
    onSuccess: (result) => {
      if (submittingRef.current) return
      setLoaded(result)
      setQuestions(result.questions)
      setCurrentIndex(0)
      setAnswers({})
      setTimeSpent({})
      // Android defaultDurationSeconds = max(totalCount * 60, 300).
      setRemainingSeconds(Math.max(300, result.questions.length * 60))
      questionStartedAt.current = Date.now()
      setStage('questions')
      setError('')
    },
    onError: () => {
      // Android startExamQuestions failure string; stage stays where it was
      // (RULES, or QUESTIONS with the old questions on Refresh).
      setError(
        tr(
          language,
          'Could not load questions. Please check your internet connection and try again.',
          'প্রশ্ন লোড করা সম্ভব হয়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।',
        ),
      )
    },
  })

  const solutionsMutation = useMutation({
    mutationFn: async () => {
      if (!loaded) throw new Error('exam-not-loaded')
      return loadChapterExamSolutions({ context, loaded, questions, answers })
    },
    onSuccess: (result) => {
      if (result.length) {
        setSolutions(result)
        setSolutionIndex(0)
        setStage('solutions')
        setError('')
      } else {
        // Android loadSolutions: empty -> stay on PERFORMANCE with error.
        setError(tr(language, 'Could not load solutions.', 'সমাধান লোড করা সম্ভব হয়নি।'))
      }
    },
    onError: () => {
      setError(tr(language, 'Could not load solutions.', 'সমাধান লোড করা সম্ভব হয়নি।'))
    },
  })

  const info = loaded?.info ?? infoQuery.data?.info
  const displayTitle = info?.title || context.examTitle
  const totalQuestions = info?.total_number_of_question ?? 25
  const durationMinutes = Math.max(1, info?.total_number_of_question ?? totalQuestions)
  const durationText = tr(language, `${durationMinutes} min`, `${d(durationMinutes)} মিনিট`)
  const currentQuestion = questions[currentIndex]

  // ---------- INTRO (ExamIntroBottomSheet) ----------
  if (stage === 'intro') {
    const displaySubject =
      info?.subject?.display?.trim() ||
      context.subjectTitle ||
      tr(language, 'Subject', 'বিষয়')
    const chapterText =
      info?.chapters?.[0]?.name?.trim() || context.chapterName || displayTitle
    const startMs = parseIsoToDhakaMillis(info?.start_time) ?? 0
    const endMs = parseIsoToDhakaMillis(info?.end_time) ?? Number.POSITIVE_INFINITY
    const isUpcoming = startMs > 0 && nowMs < startMs
    const isOngoing = (startMs === 0 || nowMs >= startMs) && nowMs <= endMs
    const isEnded = Number.isFinite(endMs) && nowMs > endMs
    const remainingDiff = isUpcoming
      ? Math.max(0, startMs - nowMs)
      : isOngoing && Number.isFinite(endMs)
        ? Math.max(0, endMs - nowMs)
        : 0
    const countdown = [
      [Math.floor(remainingDiff / 86_400_000), tr(language, 'Days', 'দিন')],
      [Math.floor(remainingDiff / 3_600_000) % 24, tr(language, 'Hours', 'ঘণ্টা')],
      [Math.floor(remainingDiff / 60_000) % 60, tr(language, 'Min', 'মিনিট')],
      [Math.floor(remainingDiff / 1000) % 60, tr(language, 'Sec', 'সেকেন্ড')],
    ] as const
    return (
      <section
        className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl"
        ref={panelRef}
      >
        <div className="mx-auto w-full max-w-2xl px-5 py-6 sm:px-8">
          <h3 className="text-lg font-bold">{displayTitle}</h3>
          <p
            className={`mt-3 rounded-lg px-3 py-2 text-center text-[13px] font-bold ${
              isOngoing
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : isUpcoming
                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
            }`}
          >
            {isOngoing
              ? tr(language, '🔴 Exam is live! Join now', '🔴 পরীক্ষা চলছে! দ্রুত অংশ নিন')
              : isUpcoming
                ? tr(language, '⏳ Exam starts in', '⏳ পরীক্ষা শুরু হতে বাকি')
                : tr(language, 'Exam ended (Practice mode)', 'টেস্ট শেষ হয়ে গেছে (অনুশীলন করুন)')}
          </p>
          <div className="mt-4 flex justify-evenly gap-2">
            {countdown.map(([value, label]) => (
              <div className="flex flex-col items-center gap-1" key={label}>
                <span className="surface-2 grid h-11 w-[54px] place-items-center rounded-lg text-base font-bold tabular-nums">
                  {d(String(value).padStart(2, '0'))}
                </span>
                <span className="muted text-[11px]">{label}</span>
              </div>
            ))}
          </div>
          <div className="surface-2 mt-4 rounded-xl p-3.5">
            <p className="text-[15px] font-bold text-[#0072EC] dark:text-blue-400">
              {displaySubject}
            </p>
            <p className="mt-1 text-[13px]">
              {tr(language, `Chapter: ${chapterText}`, `অধ্যায়: ${chapterText}`)}
            </p>
            <p className="muted mt-1 text-[13px]">
              {tr(
                language,
                `Questions: ${totalQuestions} | Time: ${durationText}`,
                `মোট প্রশ্ন: ${d(totalQuestions)} টি | সময়: ${durationText}`,
              )}
            </p>
          </div>
          <ErrorBanner message={error} />
          <button
            className="mb3-btn mt-5 flex h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#0072EC] text-base font-bold text-white shadow-lg shadow-[#0072EC]/30 transition hover:-translate-y-0.5 active:scale-[0.99] disabled:opacity-60"
            disabled={infoQuery.isLoading && !info}
            onClick={() => {
              setError('')
              setStage('rules')
            }}
            type="button"
          >
            {infoQuery.isLoading && !info ? (
              <Loader2 className="animate-spin" size={20} />
            ) : isEnded ? (
              tr(language, 'Start Practice', 'অনুশীলন শুরু করো')
            ) : (
              tr(language, 'Start Test', 'টেস্ট শুরু করো')
            )}
          </button>
        </div>
      </section>
    )
  }

  // ---------- RULES (ExamRulesContent) ----------
  if (stage === 'rules') {
    const rules = [
      {
        icon: <Clock3 size={20} />,
        className: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
        text: tr(
          language,
          'Each question has 4 multiple-choice options.',
          'প্রতিটি প্রশ্নের জন্য ৪টি করে বিকল্প অপশন থাকবে।',
        ),
      },
      {
        icon: <Check size={20} />,
        className: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
        text: tr(
          language,
          'Submit all answers within the given time limit.',
          'নির্দিষ্ট সময়ের মধ্যে সকল প্রশ্নের উত্তর সাবমিট করতে হবে।',
        ),
      },
      {
        icon: <BarChart3 size={20} />,
        className: 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
        text: tr(
          language,
          'View your performance and detailed solutions after submitting.',
          'টেস্ট শেষে তোমার পারফরম্যান্স এবং সঠিক সমাধান দেখতে পারবে।',
        ),
      },
    ]
    return (
      <section
        className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl"
        ref={panelRef}
      >
        <TopBar onBack={() => setStage('intro')} title={displayTitle} />
        <div className="mx-auto w-full max-w-2xl px-5 py-5 sm:px-8">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex items-center gap-2.5 rounded-xl bg-blue-500/10 p-3.5">
              <HelpCircle className="shrink-0 text-[#0072EC]" size={24} />
              <span>
                <span className="muted block text-xs">
                  {tr(language, 'Questions', 'প্রশ্ন')}
                </span>
                <span className="block text-base font-bold">
                  {tr(language, `${totalQuestions}`, `${d(totalQuestions)} টি`)}
                </span>
              </span>
            </div>
            <div className="flex items-center gap-2.5 rounded-xl bg-amber-500/10 p-3.5">
              <Clock3 className="shrink-0 text-amber-600" size={24} />
              <span>
                <span className="muted block text-xs">{tr(language, 'Time', 'সময়')}</span>
                <span className="block text-base font-bold">{durationText}</span>
              </span>
            </div>
          </div>
          <div className="surface-2 mt-5 rounded-2xl p-4">
            <h4 className="text-base font-bold">
              {tr(language, 'Test Rules', 'টেস্টের নিয়মাবলী')}
            </h4>
            <div className="mt-4 flex flex-col gap-3">
              {rules.map((rule) => (
                <div className="flex items-center gap-3" key={rule.text}>
                  <span
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${rule.className}`}
                  >
                    {rule.icon}
                  </span>
                  <p className="flex-1 text-sm leading-5">{rule.text}</p>
                </div>
              ))}
            </div>
          </div>
          <ErrorBanner message={error} />
          <button
            className="mb3-btn mt-2 flex h-[50px] w-full items-center justify-center gap-2.5 rounded-xl bg-[#0072EC] text-base font-bold text-white shadow-lg shadow-[#0072EC]/30 transition enabled:hover:-translate-y-0.5 enabled:active:scale-[0.99] disabled:opacity-60"
            disabled={startMutation.isPending}
            onClick={() => startMutation.mutate()}
            type="button"
          >
            {startMutation.isPending ? (
              <>
                <Loader2 className="animate-spin" size={20} />
                {tr(language, 'Loading questions...', 'প্রশ্ন লোড হচ্ছে...')}
              </>
            ) : (
              tr(language, 'Start Test', 'টেস্ট শুরু করো')
            )}
          </button>
        </div>
      </section>
    )
  }

  // ---------- SUBMITTING ----------
  if (stage === 'submitting') {
    return (
      <section
        className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl"
        ref={panelRef}
      >
        <div className="flex flex-col items-center px-6 py-24 text-center">
          <Loader2 className="animate-spin text-[#0072EC]" size={40} />
          <p className="mt-4 text-base font-semibold">
            {tr(language, 'Submitting exam...', 'পরীক্ষা জমা দেওয়া হচ্ছে...')}
          </p>
        </div>
      </section>
    )
  }

  // ---------- QUESTIONS (ExamQuestionsContent) ----------
  if (stage === 'questions') {
    const progress = questions.length ? (currentIndex + 1) / questions.length : 0
    const selectedAns = currentQuestion ? answers[currentQuestion.id ?? ''] ?? '' : ''
    return (
      <section
        className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl"
        ref={panelRef}
      >
        <TopBar
          onBack={() => setShowExitDialog(true)}
          right={
            <span className="mr-2 inline-flex items-center gap-1 rounded-2xl bg-amber-500/15 px-2.5 py-1.5 text-xs font-bold tabular-nums text-amber-700 dark:text-amber-300">
              ⏰ {formatTimer(language, remainingSeconds)}
            </span>
          }
          title={context.examTitle}
        />
        <div className="mx-auto w-full max-w-3xl px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-500/15">
              <div
                className="h-full rounded-full bg-[#10B981] transition-all duration-300"
                style={{ width: `${Math.min(1, Math.max(0.02, progress)) * 100}%` }}
              />
            </div>
            <button
              className="muted inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-xs transition hover:bg-slate-500/10 disabled:opacity-50"
              disabled={startMutation.isPending}
              onClick={() => startMutation.mutate()}
              type="button"
            >
              <RefreshCw
                className={startMutation.isPending ? 'animate-spin' : ''}
                size={16}
              />
              {tr(language, 'Refresh', 'রিফ্রেশ')}
            </button>
          </div>
          <ErrorBanner message={error} />
          {currentQuestion && (
            <>
              <p className="mt-2 text-base font-bold text-[#EC4899]">
                {d(currentIndex + 1)}/{d(questions.length)}
              </p>
              <div className="mt-2.5 text-[17px] font-bold leading-6">
                <QuizRichContent
                  maxImageHeightClass="max-h-[220px]"
                  text={currentQuestion.title ?? ''}
                />
              </div>
              <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                {(currentQuestion.mcq_options ?? []).map((option, optIdx) => {
                  const optionNo = option.no ?? ''
                  const isSelected =
                    selectedAns.trim() !== '' &&
                    (selectedAns.toLowerCase() === optionNo.toLowerCase() ||
                      isExamAnswerCorrect(selectedAns, optionNo) ||
                      normalizeToOptionIndex(selectedAns) === optIdx)
                  const optionLetter =
                    toBengaliLetter(option.no) || indexToBengaliLetter(optIdx)
                  return (
                    <button
                      aria-pressed={isSelected}
                      className={`mb3-option flex items-center gap-3 rounded-[14px] border p-3.5 text-left transition hover:-translate-y-0.5 ${
                        isSelected
                          ? 'border-2 border-[#0072EC] bg-blue-500/10'
                          : 'border-slate-500/20'
                      }`}
                      key={`${optionNo}-${optIdx}`}
                      onClick={() =>
                        setAnswers((current) => ({
                          ...current,
                          [currentQuestion.id ?? '']:
                            optionNo || String.fromCharCode(65 + optIdx),
                        }))
                      }
                      type="button"
                    >
                      <span
                        className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full text-[13px] font-bold ${
                          isSelected
                            ? 'bg-[#0072EC] text-white'
                            : 'bg-slate-500/10'
                        }`}
                      >
                        {optionLetter}
                      </span>
                      <span
                        className={`min-w-0 flex-1 text-[15px] leading-[22px] ${
                          isSelected ? 'font-bold text-[#0072EC] dark:text-blue-300' : ''
                        }`}
                      >
                        <QuizRichContent
                          maxImageHeightClass="max-h-[140px]"
                          text={cleanOptionText(option.description)}
                        />
                      </span>
                    </button>
                  )
                })}
              </div>
              {/* Web enhancement (not in Android): jump palette, records
                  per-question time exactly like Previous/Next. */}
              <div className="mt-5 flex flex-wrap gap-1.5">
                {questions.map((question, index) => (
                  <button
                    aria-current={index === currentIndex ? 'true' : undefined}
                    className={`grid h-9 w-9 place-items-center rounded-[10px] text-[13px] font-bold transition hover:-translate-y-0.5 ${
                      index === currentIndex
                        ? 'bg-[#0072EC] text-white'
                        : answers[question.id ?? '']
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-500/10'
                    }`}
                    key={question.id ?? index}
                    onClick={() => {
                      recordCurrentTime()
                      setCurrentIndex(index)
                    }}
                    type="button"
                  >
                    {d(index + 1)}
                  </button>
                ))}
              </div>
              <div className="mt-6 flex items-center justify-between gap-3 pb-2">
                {currentIndex > 0 ? (
                  <button
                    className="mb3-btn ghost-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold"
                    onClick={() => {
                      recordCurrentTime()
                      setCurrentIndex((index) => Math.max(0, index - 1))
                    }}
                    type="button"
                  >
                    <ArrowLeft size={16} />
                    {tr(language, 'Previous', 'পেছনে')}
                  </button>
                ) : (
                  <span className="w-px" />
                )}
                <button
                  className="mb3-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0072EC] px-5 py-2.5 text-[15px] font-bold text-white shadow-lg shadow-[#0072EC]/30 transition hover:-translate-y-0.5 active:scale-[0.99]"
                  onClick={() => {
                    if (currentIndex < questions.length - 1) {
                      recordCurrentTime()
                      setCurrentIndex((index) => index + 1)
                    } else {
                      void submit()
                    }
                  }}
                  type="button"
                >
                  {currentIndex === questions.length - 1
                    ? tr(language, 'Submit', 'সাবমিট করো')
                    : tr(language, 'Next', 'এগিয়ে যাও')}
                  <ArrowRight size={16} />
                </button>
              </div>
            </>
          )}
        </div>
        {showExitDialog && (
          <ModalPortal>
          <div
            aria-labelledby="exam-exit-title"
            aria-modal="true"
            className="fixed inset-0 z-[80] grid place-items-center bg-black/55 p-4 backdrop-blur-[2px]"
            onClick={() => setShowExitDialog(false)}
            role="dialog"
          >
            <div
              className="surface w-full max-w-md rounded-[1.5rem] p-6 shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              <h4 className="text-lg font-bold" id="exam-exit-title">
                {tr(language, 'Exit Exam?', 'পরীক্ষা ত্যাগ করবেন?')}
              </h4>
              <p className="muted mt-2 text-sm leading-5">
                {tr(
                  language,
                  'Are you sure you want to leave before finishing the exam?',
                  'আপনি কি নিশ্চিত যে পরীক্ষা শেষ না করেই বেরিয়ে যেতে চান?',
                )}
              </p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  className="ghost-btn rounded-xl px-4 py-2.5 text-sm font-bold"
                  onClick={() => setShowExitDialog(false)}
                  type="button"
                >
                  {tr(language, 'Continue', 'পরীক্ষা চালিয়ে যান')}
                </button>
                <button
                  className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5"
                  onClick={() => {
                    setShowExitDialog(false)
                    setAnswers({})
                    setTimeSpent({})
                    setCurrentIndex(0)
                    setError('')
                    setStage('intro')
                  }}
                  type="button"
                >
                  {tr(language, 'Exit', 'হ্যাঁ, বের হব')}
                </button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </section>
    )
  }

  // ---------- PERFORMANCE (ExamPerformanceContent) ----------
  if (stage === 'performance') {
    const intOr = (value: string | null | undefined, fallback: number) => {
      const parsed = Number.parseInt(value ?? '', 10)
      return Number.isNaN(parsed) ? fallback : parsed
    }
    const correctCount = intOr(summary?.correct_ans, 0)
    const incorrectCount = intOr(summary?.incorrect_ans, 0)
    const unansweredCount = intOr(summary?.unanswered, 0)
    const totalCount = intOr(summary?.total_question, 25)
    const percentage =
      totalCount > 0 ? Math.trunc((correctCount / totalCount) * 100) : 0
    // Android metric cards use the local per-question time sum, not
    // summary.total_time_spent.
    const totalSec = Object.values(timeSpent).reduce((sum, value) => sum + value, 0)
    const totalMinutes = Math.trunc(totalSec / 60)
    const remSeconds = Math.trunc(totalSec % 60)
    const totalTimeText =
      totalMinutes > 0 && remSeconds > 0
        ? tr(
            language,
            `${totalMinutes}m ${remSeconds}s`,
            `${d(totalMinutes)} মিনিট ${d(remSeconds)} সে.`,
          )
        : totalMinutes > 0
          ? tr(language, `${totalMinutes} min`, `${d(totalMinutes)} মিনিট`)
          : tr(
              language,
              `${Math.max(1, Math.trunc(totalSec))} sec`,
              `${d(Math.max(1, Math.trunc(totalSec)))} সেকেন্ড`,
            )
    const avgSecFormatted = (totalCount > 0 ? totalSec / totalCount : 0).toFixed(1)
    const avgTimeText = tr(
      language,
      `${avgSecFormatted} sec`,
      `${d(avgSecFormatted)} সেকেন্ড`,
    )
    const lines = [
      [
        '#10B981',
        tr(language, `Correct: ${correctCount}`, `সঠিক উত্তর: ${d(correctCount)}`),
      ],
      [
        '#EF4444',
        tr(language, `Wrong: ${incorrectCount}`, `ভুল উত্তর: ${d(incorrectCount)}`),
      ],
      [
        '#94A3B8',
        tr(language, `Skipped: ${unansweredCount}`, `উত্তর দাওনি: ${d(unansweredCount)}`),
      ],
    ] as const
    const circumference = 2 * Math.PI * 40
    return (
      <section
        className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl"
        ref={panelRef}
      >
        <TopBar
          onBack={() => setStage('intro')}
          title={tr(language, 'Exam Result', 'পরীক্ষার ফলাফল')}
        />
        {pdfUrl && (
          <a
            className="block bg-amber-500/15 px-3 py-3 text-center text-[13px] font-bold text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
            href={pdfUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {tr(
              language,
              '📄 Tap to view Solution PDF ⬇',
              '📄 সমাধান পিডিএফ দেখতে ট্যাপ করুন ⬇',
            )}
          </a>
        )}
        <div className="mx-auto w-full max-w-2xl px-5 py-5 sm:px-8">
          <h4 className="text-[17px] font-bold">{context.examTitle}</h4>
          <p className="muted mt-1 text-[13px]">
            {tr(
              language,
              'Review your performance and verify your answers below',
              'নিচে আপনার পারফরম্যান্স দেখুন এবং উত্তরগুলো মিলিয়ে নিন',
            )}
          </p>
          <ErrorBanner message={error} />
          <div className="surface-2 mt-4 rounded-2xl p-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="relative grid h-[90px] w-[90px] shrink-0 place-items-center">
                <svg className="absolute inset-0 -rotate-90" viewBox="0 0 90 90">
                  <circle
                    cx="45"
                    cy="45"
                    fill="none"
                    r="40"
                    stroke="rgb(100 116 139 / 0.2)"
                    strokeWidth="10"
                  />
                  <circle
                    cx="45"
                    cy="45"
                    fill="none"
                    r="40"
                    stroke="#EC4899"
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference * (1 - percentage / 100)}
                    strokeLinecap="round"
                    strokeWidth="10"
                  />
                </svg>
                <span className="text-center">
                  <span className="block text-lg font-bold">{d(percentage)}%</span>
                  <span className="muted block text-[11px]">
                    {d(correctCount)}/{d(totalCount)}
                  </span>
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {lines.map(([color, label]) => (
                  <p className="flex items-center gap-2 text-[13px]" key={label}>
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: color }}
                    />
                    {label}
                  </p>
                ))}
              </div>
            </div>
            <button
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-[10px] border border-[#0072EC] px-4 py-2.5 text-[15px] font-bold text-[#0072EC] transition enabled:hover:bg-blue-500/10 disabled:opacity-60 dark:text-blue-400"
              disabled={solutionsMutation.isPending}
              onClick={() => solutionsMutation.mutate()}
              type="button"
            >
              {solutionsMutation.isPending && (
                <Loader2 className="animate-spin" size={18} />
              )}
              {tr(language, 'Solutions', 'সমাধান')}
            </button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="surface-2 rounded-xl p-3.5">
              <p className="muted flex items-center gap-1.5 text-xs">
                <Hourglass size={16} />
                {tr(language, 'Total Time', 'মোট সময়')}
              </p>
              <p className="mt-1.5 text-[15px] font-bold">{totalTimeText}</p>
            </div>
            <div className="surface-2 rounded-xl p-3.5">
              <p className="muted flex items-center gap-1.5 text-xs">
                <Clock3 size={16} />
                {tr(language, 'Avg / Question', 'প্রতি প্রশ্নে সময়')}
              </p>
              <p className="mt-1.5 text-[15px] font-bold">{avgTimeText}</p>
            </div>
          </div>
          <button
            className="mt-6 flex h-[50px] w-full items-center justify-center rounded-xl bg-[#0072EC] text-base font-bold text-white shadow-lg shadow-[#0072EC]/30 transition hover:-translate-y-0.5 active:scale-[0.99]"
            onClick={() => setStage('intro')}
            type="button"
          >
            {tr(language, 'Go Back', 'ফিরে যাও')}
          </button>
        </div>
      </section>
    )
  }

  // ---------- SOLUTIONS (ExamSolutionsContent) ----------
  const solution = solutions[solutionIndex]
  const question = solution?.question
  const givenAns = solution?.given_ans ?? ''
  const options = question?.mcq_options ?? []
  const resolvedCorrectBengali = question
    ? resolveChapterCorrectOption(question, givenAns)
    : ''
  const givenAnsBengali = toBengaliLetter(givenAns)
  const isUserUnanswered = !givenAns.trim()
  const isUserCorrect =
    !isUserUnanswered &&
    resolvedCorrectBengali !== '' &&
    isExamAnswerCorrect(givenAns, resolvedCorrectBengali)
  const correctIdx = normalizeToOptionIndex(resolvedCorrectBengali)
  const correctOptText =
    correctIdx != null ? cleanOptionText(options[correctIdx]?.description) : ''
  return (
    <section className="mb3-panel surface overflow-hidden rounded-[1.75rem] shadow-xl" ref={panelRef}>
      <TopBar
        onBack={() => setStage('performance')}
        right={
          <button
            aria-label="Grid"
            className="mr-1 grid h-10 w-10 place-items-center rounded-full text-[#0072EC] transition hover:bg-slate-500/10"
            onClick={() => setShowGridDialog(true)}
            type="button"
          >
            <Grid2x2 size={21} />
          </button>
        }
        title={tr(language, 'Solutions', 'সমাধান')}
      />
      {solution && (
        <div className="mx-auto w-full max-w-3xl px-5 py-4 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-lg bg-blue-500/10 px-2.5 py-1 text-[13px] font-bold text-[#0072EC] dark:text-blue-400">
              {tr(
                language,
                `Question ${solutionIndex + 1}/${solutions.length}`,
                `প্রশ্ন ${d(solutionIndex + 1)}/${d(solutions.length)}`,
              )}
            </span>
            {resolvedCorrectBengali !== '' && (
              <span
                className={`rounded-lg px-2 py-1 text-[11.5px] font-bold ${
                  isUserUnanswered
                    ? 'bg-slate-500/10'
                    : isUserCorrect
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                }`}
              >
                {isUserUnanswered
                  ? tr(language, 'Skipped', 'উত্তরহীন')
                  : isUserCorrect
                    ? tr(language, 'Correct', 'সঠিক উত্তর')
                    : tr(language, 'Wrong', 'ভুল উত্তর')}
              </span>
            )}
          </div>
          <div className="surface-2 mt-3 rounded-xl p-3.5">
            <p className="text-xs font-bold text-[#0072EC] dark:text-blue-400">
              {tr(language, 'Question:', 'প্রশ্ন:')}
            </p>
            <div className="mt-1.5 text-base font-bold leading-6">
              <QuizRichContent
                maxImageHeightClass="max-h-[220px]"
                text={
                  question?.title?.trim()
                    ? question.title
                    : tr(
                        language,
                        `Question #${solutionIndex + 1}`,
                        `প্রশ্ন নং ${d(solutionIndex + 1)}`,
                      )
                }
              />
            </div>
          </div>
          <div
            className={`mt-3.5 flex items-center gap-3 rounded-xl border p-3.5 ${
              isUserUnanswered || resolvedCorrectBengali === ''
                ? 'border-slate-500/25 bg-slate-500/10'
                : isUserCorrect
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-200'
            }`}
          >
            <p className="flex-1 text-[13.5px] font-bold">
              {resolvedCorrectBengali === ''
                ? // No evidence for a correct answer: state only the user's
                  // own answer instead of inventing one (Android guesses).
                  isUserUnanswered
                  ? tr(language, 'Skipped', 'তুমি কোনো উত্তর দেওনি')
                  : tr(
                      language,
                      `Your answer: (${givenAnsBengali})`,
                      `তোমার উত্তর: (${givenAnsBengali})`,
                    )
                : isUserUnanswered
                  ? tr(
                      language,
                      `Skipped • Correct: (${resolvedCorrectBengali})`,
                      `তুমি কোনো উত্তর দেওনি • সঠিক উত্তর: (${resolvedCorrectBengali})`,
                    )
                  : isUserCorrect
                    ? tr(
                        language,
                        `Your answer is correct: (${givenAnsBengali})`,
                        `তোমার উত্তর সঠিক: (${givenAnsBengali})`,
                      )
                    : tr(
                        language,
                        `Your answer: (${givenAnsBengali}) • Correct: (${resolvedCorrectBengali})`,
                        `তোমার উত্তর: (${givenAnsBengali}) • সঠিক উত্তর: (${resolvedCorrectBengali})`,
                      )}
            </p>
            {isUserUnanswered ? (
              <Ban className="shrink-0" size={22} />
            ) : resolvedCorrectBengali === '' ? null : isUserCorrect ? (
              <CheckCircle2 className="shrink-0 text-emerald-500" size={22} />
            ) : (
              <XCircle className="shrink-0 text-rose-500" size={22} />
            )}
          </div>
          {options.length > 0 && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {options.map((option, optIdx) => {
                const optLetter =
                  toBengaliLetter(option.no) || indexToBengaliLetter(optIdx)
                const isThisCorrect =
                  resolvedCorrectBengali !== '' &&
                  (isExamAnswerCorrect(option.no ?? optLetter, resolvedCorrectBengali) ||
                    normalizeToOptionIndex(option.no) ===
                      normalizeToOptionIndex(resolvedCorrectBengali) ||
                    correctIdx === optIdx)
                const isThisUserAns =
                  !isUserUnanswered &&
                  (isExamAnswerCorrect(givenAns, option.no ?? optLetter) ||
                    normalizeToOptionIndex(givenAns) === optIdx)
                return (
                  <div
                    className={`flex items-center gap-3 rounded-xl border p-3 ${
                      isThisCorrect
                        ? 'border-[1.5px] border-emerald-500 bg-emerald-500/10'
                        : isThisUserAns
                          ? 'border-[1.5px] border-rose-500 bg-rose-500/10'
                          : 'border-slate-500/20 bg-slate-500/5'
                    }`}
                    key={`${option.no ?? optIdx}-${optIdx}`}
                  >
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold ${
                        isThisCorrect
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : isThisUserAns
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                            : 'bg-slate-500/10'
                      }`}
                    >
                      {optLetter}
                    </span>
                    <span
                      className={`min-w-0 flex-1 text-sm leading-5 ${
                        isThisCorrect || isThisUserAns ? 'font-semibold' : ''
                      }`}
                    >
                      <QuizRichContent
                        maxImageHeightClass="max-h-[120px]"
                        text={cleanOptionText(option.description)}
                      />
                    </span>
                    {isThisCorrect ? (
                      <CheckCircle2 className="shrink-0 text-emerald-500" size={18} />
                    ) : isThisUserAns ? (
                      <XCircle className="shrink-0 text-rose-500" size={18} />
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}
          <div className="surface-2 mt-3.5 rounded-xl p-3.5">
            <p className="flex items-center gap-1.5 text-[13px] font-bold text-amber-700 dark:text-amber-300">
              <Lightbulb size={16} />
              {tr(language, 'Explanation', 'ব্যাখ্যা ও সমাধান')}
            </p>
            <div className="mt-1.5 text-sm leading-[22px]">
              <QuizRichContent
                maxImageHeightClass="max-h-[220px]"
                text={
                  question?.solution?.trim()
                    ? question.solution
                    : resolvedCorrectBengali === ''
                      ? ''
                      : correctOptText
                        ? tr(
                            language,
                            `Correct Answer: (${resolvedCorrectBengali}) — ${correctOptText}`,
                            `সঠিক উত্তর: (${resolvedCorrectBengali}) — ${correctOptText}`,
                          )
                        : tr(
                            language,
                            `Correct Answer: (${resolvedCorrectBengali})`,
                            `সঠিক উত্তর: (${resolvedCorrectBengali})`,
                          )
                }
              />
            </div>
          </div>
          {/* Android "Report Question" only shows a fake success toast with
              no server call; omitted rather than fabricate a submission. */}
          <div className="mt-6 flex items-center justify-between gap-3 pb-2">
            {solutionIndex > 0 ? (
              <button
                className="mb3-btn ghost-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold"
                onClick={() => setSolutionIndex((index) => Math.max(0, index - 1))}
                type="button"
              >
                <ArrowLeft size={16} />
                {tr(language, 'Previous', 'পেছনে')}
              </button>
            ) : (
              <span className="w-px" />
            )}
            {solutionIndex < solutions.length - 1 && (
              <button
                className="mb3-btn inline-flex items-center gap-1.5 rounded-xl bg-[#0072EC] px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-[#0072EC]/30 transition hover:-translate-y-0.5 active:scale-[0.99]"
                onClick={() =>
                  setSolutionIndex((index) => Math.min(solutions.length - 1, index + 1))
                }
                type="button"
              >
                {tr(language, 'Next', 'এগিয়ে যাও')}
                <ArrowRight size={16} />
              </button>
            )}
          </div>
        </div>
      )}
      {showGridDialog && (
        <ModalPortal>
        <div
          aria-labelledby="exam-grid-title"
          aria-modal="true"
          className="fixed inset-0 z-[80] grid place-items-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setShowGridDialog(false)}
          role="dialog"
        >
          <div
            className="surface w-full max-w-md rounded-[1.5rem] p-6 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <h4 className="text-[17px] font-bold" id="exam-grid-title">
              {tr(language, 'Select Question', 'প্রশ্ন নির্বাচন করুন')}
            </h4>
            <div className="mt-4 grid max-h-80 grid-cols-5 gap-2 overflow-y-auto">
              {solutions.map((_, index) => (
                <button
                  className={`grid h-[42px] place-items-center rounded-[10px] font-bold transition hover:-translate-y-0.5 ${
                    index === solutionIndex
                      ? 'bg-[#0072EC] text-white'
                      : 'bg-slate-500/10'
                  }`}
                  key={index}
                  onClick={() => {
                    setSolutionIndex(index)
                    setShowGridDialog(false)
                  }}
                  type="button"
                >
                  {d(index + 1)}
                </button>
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <button
                className="rounded-xl px-4 py-2.5 text-sm font-bold transition hover:bg-slate-500/10"
                onClick={() => setShowGridDialog(false)}
                type="button"
              >
                {tr(language, 'Close', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </section>
  )
}
