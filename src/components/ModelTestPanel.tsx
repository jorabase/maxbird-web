import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Clock3, FileText,
  ImagePlus, ListChecks, PlayCircle, RotateCcw, Sparkles, Trophy, Upload, X, XCircle,
} from 'lucide-react'
import type { StudentLessonItem } from '../lib/lessons'
import { isLessonLiveNow, isLessonUpcoming } from '../lib/liveClass'
import { indexToBengaliLetter, indexToEnglishLetter } from '../lib/mcqAnswer'
import {
  checkModelTestCompletionStatus, createModelTestSession, dashboardModelTestStatus,
  detailModelTestStatus, effectiveCqSessionId, effectiveMcqSessionId, fetchCqInfoOfModelTest,
  fetchCqMasterSolutionUrl, fetchCqUploadRelatedInfo, fetchMcqInfoOfModelTest,
  fetchMcqMasterSolutionUrl, fetchMcqResultMinimal, fetchModelTestInfo,
  fetchModelTestMcqFeedback, fetchModelTestPreResult, fetchModelTestResultPublishTime,
  fetchPreSignedUrlList, fetchSubjectSpecificLessons, finalSubmitCqSession, markModelTestCompletedLocally,
  listRetakeModelTestSessions, modelTestContextFromLesson, parseModelTestDate,
  saveModelTestContext, startCqSessionSubmission, submitCqQuestionAnswer,
  submitModelTestMcq, uploadCqPageToS3,
  type CqSessionInfo, type CqUploadInfo, type McqExam, type McqMinimalResult,
  type ModelTestContext, type ModelTestFeedback, type ModelTestInfo,
  type ModelTestPreResult, type PracticeAttempt,
} from '../lib/modelTest'
import { tr, usePreferences } from '../lib/preferences'

export interface ModelTestDashboardContext {
  programId: string
  phaseId: string
  subjectCode: string
  subjectTitle: string
  subjectColor?: string | null
}

type Stage = 'dashboard' | 'detail' | 'mcq' | 'cq-readonly' | 'live-cq' | 'cq-dashboard' | 'cq-page' | 'result' | 'feedback'

interface LocalPage {
  pageNo: number
  file?: File
  previewUrl?: string
  fileId?: string
  url?: string
  status: 'pending' | 'uploading' | 'successful' | 'failed'
}

function RichContent({ text }: { text?: string | null }) {
  if (!text?.trim()) return null
  const pattern = /!\[[^\]]*]\((https?:\/\/[^\s)]+)\)|<img\s+[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*>|(https?:\/\/[^\s]+)/gi
  const parts: Array<{ type: 'text' | 'image'; value: string }> = []
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    if (index > last) {
      const value = text.slice(last, index).replace(/<[^>]+>/g, '').trim()
      if (value) parts.push({ type: 'text', value })
    }
    const url = match[1] || match[2] || match[3]
    if (url) parts.push({ type: 'image', value: url.replace(/[),.]$/, '') })
    last = index + match[0].length
  }
  if (last < text.length) {
    const value = text.slice(last).replace(/<[^>]+>/g, '').trim()
    if (value) parts.push({ type: 'text', value })
  }
  if (!parts.length) return <span>{text.replace(/<[^>]+>/g, '')}</span>
  return (
    <span className="space-y-3">
      {parts.map((part, index) => part.type === 'image' ? (
        <img alt="" className="max-h-72 max-w-full rounded-2xl border border-slate-500/15 bg-white object-contain p-2" key={`${part.value}-${index}`} src={part.value} />
      ) : (
        <span className="block whitespace-pre-wrap" key={`${part.value}-${index}`}>{part.value}</span>
      ))}
    </span>
  )
}

function formatDate(value: string | null | undefined, language: 'bn' | 'en'): string {
  const ms = parseModelTestDate(value)
  if (ms == null) return value ?? ''
  return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(ms))
}
function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}
function errorText(error: unknown, language: 'bn' | 'en'): string {
  return error instanceof Error ? error.message : tr(language, 'Something went wrong. Please try again.', 'কিছু সমস্যা হয়েছে। আবার চেষ্টা করুন।')
}

export default function ModelTestPanel({
  dashboard,
  detail,
  onClose,
  onOpenClassLesson,
  onShortcut,
}: {
  dashboard?: ModelTestDashboardContext
  detail?: ModelTestContext
  onClose: () => void
  onOpenClassLesson?: (lesson: StudentLessonItem) => void
  onShortcut?: (kind: 'animated' | 'quiz' | 'smart-notes') => void
}) {
  const { language } = usePreferences()
  const [stage, setStage] = useState<Stage>(detail ? 'detail' : 'dashboard')
  const [tab, setTab] = useState<'model' | 'class'>('model')
  const [context, setContext] = useState<ModelTestContext | null>(detail ?? null)
  const [info, setInfo] = useState<ModelTestInfo | null>(null)
  const [completed, setCompleted] = useState(false)
  const [attempts, setAttempts] = useState<PracticeAttempt[]>([])
  const [mcqSolutionUrl, setMcqSolutionUrl] = useState<string | null>(null)
  const [cqSolutionUrl, setCqSolutionUrl] = useState<string | null>(null)
  const [pdf, setPdf] = useState<{ title: string; url: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(Date.now())
  const [countdownFinished, setCountdownFinished] = useState(false)

  const [mcqExam, setMcqExam] = useState<McqExam | null>(null)
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [currentIndex, setCurrentIndex] = useState(0)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [remaining, setRemaining] = useState<number | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [exitDialog, setExitDialog] = useState(false)
  const [score, setScore] = useState<McqMinimalResult | null>(null)
  const [scorePopup, setScorePopup] = useState(false)
  const [pendingSave, setPendingSave] = useState<{ questionId: string; optionIndex: number } | null>(null)
  const finalSubmittedRef = useRef(false)

  const [cqSession, setCqSession] = useState<CqSessionInfo | null>(null)
  const [cqUploadInfo, setCqUploadInfo] = useState<CqUploadInfo | null>(null)
  const [cqDeadline, setCqDeadline] = useState<number | null>(null)
  const [cqRemaining, setCqRemaining] = useState<number | null>(null)
  const [pagesByQuestion, setPagesByQuestion] = useState<Record<string, LocalPage[]>>({})
  const [activeQuestionId, setActiveQuestionId] = useState('')
  const [previewPage, setPreviewPage] = useState<LocalPage | null>(null)
  const [viewQuestionId, setViewQuestionId] = useState('')
  const [finalDialog, setFinalDialog] = useState(false)
  const [practiceFinishDialog, setPracticeFinishDialog] = useState(false)
  const cqFinalRef = useRef(false)

  const [preResult, setPreResult] = useState<ModelTestPreResult | null>(null)
  const [publishTime, setPublishTime] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<ModelTestFeedback | null>(null)
  const [feedbackFilter, setFeedbackFilter] = useState<'ALL' | 'CORRECT' | 'WRONG' | 'UNATTEMPTED'>('ALL')

  const dashboardQuery = useQuery({
    queryKey: ['model-test-dashboard', dashboard?.programId, dashboard?.phaseId, dashboard?.subjectCode],
    enabled: Boolean(dashboard && stage === 'dashboard'),
    queryFn: async () => {
      const [tests, classes] = await Promise.all([
        fetchSubjectSpecificLessons({ programId: dashboard!.programId, phaseId: dashboard!.phaseId, subjectId: dashboard!.subjectCode, contentType: 'ModelTest' }),
        fetchSubjectSpecificLessons({ programId: dashboard!.programId, phaseId: dashboard!.phaseId, subjectId: dashboard!.subjectCode, contentType: 'LiveClass' }),
      ])
      return { tests, classes }
    },
  })

  const updateContext = useCallback((next: ModelTestContext) => {
    setContext(next)
    saveModelTestContext(next)
  }, [])

  const loadDetail = useCallback(async (nextContext: ModelTestContext) => {
    setLoading(true); setError(''); setMessage('')
    try {
      const [infoResult, completionResult, attemptsResult] = await Promise.allSettled([
        fetchModelTestInfo(nextContext.modelTestId),
        checkModelTestCompletionStatus(nextContext.modelTestId),
        listRetakeModelTestSessions(nextContext.modelTestId),
      ])
      if (infoResult.status === 'rejected') throw infoResult.reason
      const loadedInfo = infoResult.value
      const start =
        loadedInfo.start_time?.trim() && loadedInfo.start_time.length > 10
          ? loadedInfo.start_time
          : nextContext.startTime?.trim()
            ? nextContext.startTime
            : loadedInfo.start_time
      const end =
        loadedInfo.end_time?.trim() && loadedInfo.end_time.length > 10
          ? loadedInfo.end_time
          : nextContext.endTime?.trim()
            ? nextContext.endTime
            : loadedInfo.end_time
      const effectivelyCompleted =
        (completionResult.status === 'fulfilled' && completionResult.value) ||
        loadedInfo.is_completed === true ||
        ['COMPLETED', 'ATTENDED'].includes(nextContext.userActivityState?.toUpperCase() ?? '')
      setInfo({ ...loadedInfo, start_time: start, end_time: end, is_completed: effectivelyCompleted, user_activity_state: effectivelyCompleted ? 'COMPLETED' : loadedInfo.user_activity_state?.trim() ? loadedInfo.user_activity_state : nextContext.userActivityState })
      setCompleted(effectivelyCompleted)
      setAttempts(attemptsResult.status === 'fulfilled' ? attemptsResult.value : [])
      const mcqStageId = loadedInfo.stages?.find((item) => item.type?.toUpperCase() === 'MCQ')?.id
        ?? loadedInfo.stage_grouping?.mcq_grouping?.stages?.[0]?.id
      const cqStageId = loadedInfo.stages?.find((item) => item.type?.toUpperCase() === 'CQ')?.id
        ?? loadedInfo.stage_grouping?.cq_grouping?.stages?.[0]?.id
      const [mcqUrl, cqUrl] = await Promise.all([
        mcqStageId ? fetchMcqMasterSolutionUrl(mcqStageId).catch(() => null) : Promise.resolve(null),
        cqStageId ? fetchCqMasterSolutionUrl(cqStageId).catch(() => null) : Promise.resolve(null),
      ])
      setMcqSolutionUrl(mcqUrl); setCqSolutionUrl(cqUrl)
    } catch (loadError) {
      setError(errorText(loadError, language))
    } finally { setLoading(false) }
  }, [language])

  useEffect(() => {
    if (detail) void loadDetail(detail)
    // Initial detail only; later detail changes go through openDetail.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const openDetail = (nextContext: ModelTestContext) => {
    updateContext(nextContext)
    setStage('detail')
    setCountdownFinished(false)
    void loadDetail(nextContext)
  }

  const status = useMemo(() => detailModelTestStatus({
    info, userActivityState: context?.userActivityState, startTime: context?.startTime,
    endTime: context?.endTime, countdownFinished, completedOverride: completed, now,
  }), [completed, context, countdownFinished, info, now])

  useEffect(() => {
    if (!info || status !== 'upcoming') return
    const startMs = parseModelTestDate(info.start_time ?? context?.startTime)
    if (startMs != null && now >= startMs - 5 * 60_000) setCountdownFinished(true)
  }, [context?.startTime, info, now, status])

  const hasCq = Boolean(
    info?.stages?.some((item) => item.type?.toUpperCase() === 'CQ') ||
    (info?.cq_count ?? 0) > 0,
  )

  const startExam = async (isPractice: boolean) => {
    if (!context) return
    setLoading(true); setError(''); setMessage('')
    try {
      const session = await createModelTestSession({ modelTestId: context.modelTestId, isPractice, lessonId: context.lessonId })
      const mcqSessionId = effectiveMcqSessionId(session)
      const cqSessionId = effectiveCqSessionId(session)
      if (!mcqSessionId) throw new Error(tr(language, 'MCQ session was not returned by server.', 'সার্ভার থেকে MCQ সেশন পাওয়া যায়নি।'))
      const nextContext = { ...context, mcqSessionId, cqSessionId, isPractice }
      updateContext(nextContext)
      const exam = await fetchMcqInfoOfModelTest(mcqSessionId)
      setMcqExam(exam)
      const restored: Record<string, number> = {}
      exam.questions.forEach((question) => {
        if (question.userSelectedOption != null) restored[question.id] = question.userSelectedOption
      })
      setAnswers(restored)
      const savedIndex = Number(sessionStorage.getItem(`maxbird_model_test_index_${mcqSessionId}`) ?? 0)
      setCurrentIndex(Number.isFinite(savedIndex) ? Math.min(Math.max(savedIndex, 0), Math.max(exam.questions.length - 1, 0)) : 0)
      const expiry = parseModelTestDate(exam.expiryTime)
      const durationMinutes = info?.mcq_duration_minutes
      const nextDeadline = expiry && expiry > Date.now() ? expiry : durationMinutes ? Date.now() + durationMinutes * 60_000 : null
      setDeadline(nextDeadline)
      setRemaining(nextDeadline ? Math.max(0, Math.ceil((nextDeadline - Date.now()) / 1000)) : null)
      finalSubmittedRef.current = false
      setScore(null); setScorePopup(false)
      setStage('mcq')
    } catch (startError) {
      setError(errorText(startError, language))
    } finally { setLoading(false) }
  }

  const saveAnswer = useCallback(async (questionId: string, optionIndex: number) => {
    if (!context?.mcqSessionId) return
    try {
      await submitModelTestMcq({ sessionId: context.mcqSessionId, answers: { [questionId]: optionIndex }, isFinalSubmitted: false })
      setPendingSave(null)
    } catch (saveError) {
      setPendingSave({ questionId, optionIndex })
      setError(errorText(saveError, language))
    }
  }, [context?.mcqSessionId, language])

  const selectOption = (questionId: string, optionIndex: number) => {
    setAnswers((current) => ({ ...current, [questionId]: optionIndex }))
    void saveAnswer(questionId, optionIndex)
  }

  const finishMcq = useCallback(async (isTimeout = false) => {
    if (!context?.mcqSessionId || finalSubmittedRef.current) return
    finalSubmittedRef.current = true
    setSubmitting(true); setError('')
    try {
      await submitModelTestMcq({ sessionId: context.mcqSessionId, answers, isFinalSubmitted: true, isTimeout })
      sessionStorage.removeItem(`maxbird_model_test_index_${context.mcqSessionId}`)
      const minimal = await fetchMcqResultMinimal(context.mcqSessionId).catch(() => null)
      setScore(minimal)
      markModelTestCompletedLocally(context.modelTestId)
      setCompleted(true)
      setScorePopup(true)
    } catch (submitError) {
      finalSubmittedRef.current = false
      setError(errorText(submitError, language))
    } finally { setSubmitting(false) }
  }, [answers, context, language])

  useEffect(() => {
    if (stage !== 'mcq' || deadline == null) return
    const tick = () => {
      const next = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setRemaining(next)
      if (next <= 0) void finishMcq(true)
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [deadline, finishMcq, stage])

  useEffect(() => {
    if (stage !== 'mcq' && stage !== 'live-cq' && stage !== 'cq-dashboard' && stage !== 'cq-page') return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault() }
    const saveContext = () => {
      if (context) saveModelTestContext(context)
      if (context?.mcqSessionId) sessionStorage.setItem(`maxbird_model_test_index_${context.mcqSessionId}`, String(currentIndex))
    }
    window.addEventListener('beforeunload', beforeUnload)
    document.addEventListener('visibilitychange', saveContext)
    window.addEventListener('pagehide', saveContext)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      document.removeEventListener('visibilitychange', saveContext)
      window.removeEventListener('pagehide', saveContext)
    }
  }, [context, currentIndex, stage])

  const loadFeedback = async (sessionId?: string) => {
    const target = sessionId || context?.mcqSessionId
    if (!target) { setError(tr(language, 'MCQ session is not available.', 'MCQ সেশন পাওয়া যায়নি।')); return }
    setLoading(true); setError('')
    try {
      setFeedback(await fetchModelTestMcqFeedback(target))
      setFeedbackFilter('ALL')
      setStage('feedback')
    } catch (feedbackError) { setError(errorText(feedbackError, language)) }
    finally { setLoading(false) }
  }

  const loadResult = async () => {
    if (!context) return
    setLoading(true); setError('')
    try {
      const [result, published, minimal] = await Promise.all([
        fetchModelTestPreResult(context.modelTestId).catch(() => null),
        fetchModelTestResultPublishTime(context.modelTestId).catch(() => null),
        context.mcqSessionId ? fetchMcqResultMinimal(context.mcqSessionId).catch(() => null) : Promise.resolve(null),
      ])
      if (!result && !minimal) throw new Error(tr(language, 'Result is not available yet.', 'ফলাফল এখনো পাওয়া যায়নি।'))
      setPreResult(result); setPublishTime(published); if (minimal) setScore(minimal)
      setStage('result')
    } catch (resultError) { setError(errorText(resultError, language)) }
    finally { setLoading(false) }
  }

  const afterScore = async () => {
    setScorePopup(false)
    if (!context) return
    if (!hasCq) {
      if (context.isPractice) await loadFeedback(context.mcqSessionId)
      else await loadResult()
      return
    }
    if (!context.cqSessionId) {
      setError(tr(language, 'CQ session was not returned by server.', 'সার্ভার থেকে CQ সেশন পাওয়া যায়নি।'))
      return
    }
    setLoading(true); setError('')
    try {
      if (context.isPractice) {
        setCqSession(await fetchCqInfoOfModelTest(context.cqSessionId))
        setStage('cq-readonly')
      } else {
        let session: CqSessionInfo
        try { session = await startCqSessionSubmission(context.cqSessionId) }
        catch { session = await fetchCqInfoOfModelTest(context.cqSessionId) }
        const cqStageId = info?.stages?.find((item) => item.type?.toUpperCase() === 'CQ')?.id
        const examId = session.examId || cqStageId || undefined
        const uploadInfo = examId ? await fetchCqUploadRelatedInfo(examId).catch(() => null) : null
        setCqSession({ ...session, examId })
        setCqUploadInfo(uploadInfo)
        const hydrated: Record<string, LocalPage[]> = {}
        Object.entries(session.uploadedPages).forEach(([questionId, pages]) => {
          hydrated[questionId] = pages.map((page) => ({ ...page, status: 'successful' as const }))
        })
        setPagesByQuestion(hydrated)
        const serverDeadline = parseModelTestDate(session.submissionEndTime) ?? parseModelTestDate(session.expiryTime)
        const durationMinutes = uploadInfo?.examDurationMinutes != null && uploadInfo?.submissionDurationMinutes != null
          ? uploadInfo.examDurationMinutes + uploadInfo.submissionDurationMinutes : null
        const nextDeadline = serverDeadline && serverDeadline > Date.now() ? serverDeadline : durationMinutes ? Date.now() + durationMinutes * 60_000 : null
        setCqDeadline(nextDeadline)
        setCqRemaining(nextDeadline ? Math.max(0, Math.ceil((nextDeadline - Date.now()) / 1000)) : null)
        cqFinalRef.current = false
        setStage('live-cq')
      }
    } catch (cqError) { setError(errorText(cqError, language)) }
    finally { setLoading(false) }
  }

  const finalSubmitCq = useCallback(async (isTimeout = false) => {
    if (!context?.cqSessionId || cqFinalRef.current) return
    cqFinalRef.current = true
    setSubmitting(true); setError(''); setFinalDialog(false)
    try {
      await finalSubmitCqSession(context.cqSessionId, isTimeout)
      markModelTestCompletedLocally(context.modelTestId)
      setCompleted(true)
      await loadResult()
    } catch (submitError) {
      cqFinalRef.current = false
      setError(errorText(submitError, language))
    } finally { setSubmitting(false) }
  }, [context, language])

  useEffect(() => {
    if (!['live-cq', 'cq-dashboard', 'cq-page'].includes(stage) || cqDeadline == null) return
    const tick = () => {
      const next = Math.max(0, Math.ceil((cqDeadline - Date.now()) / 1000))
      setCqRemaining(next)
      if (next <= 0) void finalSubmitCq(true)
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [cqDeadline, finalSubmitCq, stage])

  const accent = dashboard?.subjectColor && /^#[0-9a-f]{6}$/i.test(dashboard.subjectColor) ? dashboard.subjectColor : '#0072EC'

  const header = (title: string, back?: () => void) => (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {back && <button aria-label={tr(language, 'Back', 'পেছনে')} className="ghost-btn !rounded-full !p-2.5" onClick={back} type="button"><ArrowLeft size={19} /></button>}
        <h2 className="font-display text-2xl font-extrabold sm:text-3xl">{title}</h2>
      </div>
      <button className="ghost-btn" onClick={onClose} type="button">{tr(language, 'Back to Home', 'হোমে ফিরে যান')}</button>
    </div>
  )
  const notices = (
    <>
      {error && <p className="mb-4 rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300">{error}</p>}
      {message && <p className="mb-4 rounded-2xl bg-sky-500/10 p-4 font-bold text-sky-700 dark:text-sky-300">{message}</p>}
      {loading && <div className="surface mb-4 rounded-[1.5rem] p-6 text-center font-bold">{tr(language, 'Loading…', 'লোড হচ্ছে…')}</div>}
    </>
  )
  const pdfDialog = pdf && (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <div className="surface flex max-h-[94vh] w-full max-w-5xl flex-col rounded-[1.75rem] p-4 shadow-2xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-display truncate text-lg font-extrabold">{pdf.title}</h3>
          <div className="flex gap-2">
            <a className="ghost-btn" href={pdf.url} rel="noreferrer" target="_blank">{tr(language, 'Open in new tab', 'নতুন ট্যাবে খুলুন')}</a>
            <button aria-label="Close" className="ghost-btn !rounded-full !p-2.5" onClick={() => setPdf(null)} type="button"><X size={18} /></button>
          </div>
        </div>
        <iframe className="min-h-[70vh] w-full flex-1 rounded-2xl bg-white" src={pdf.url} title={pdf.title} />
      </div>
    </div>
  )

  if (stage === 'dashboard' && dashboard) {
    const tests = dashboardQuery.data?.tests ?? []
    const classes = dashboardQuery.data?.classes ?? []
    const statusLabel = (item: StudentLessonItem) => {
      const itemStatus = dashboardModelTestStatus(item, now)
      return itemStatus === 'live' ? tr(language, '🔴 Live Exam', '🔴 লাইভ এক্সাম')
        : itemStatus === 'completed' ? tr(language, 'Completed', 'সম্পন্ন')
        : itemStatus === 'missed' ? tr(language, 'Recorded Exam', 'রেকর্ড এক্সাম')
        : tr(language, 'Upcoming Exam', 'আপকামিং এক্সাম')
    }
    return (
      <section>
        {header(dashboard.subjectTitle)}
        {notices}
        <div className="mb-5 grid grid-cols-3 gap-3">
          {([
            ['animated', tr(language, 'Animated', 'অ্যানিমেটেড')],
            ['quiz', tr(language, 'Quiz', 'কুইজ')],
            ['smart-notes', tr(language, 'Smart Notes', 'ই-বুক')],
          ] as const).map(([kind, label]) => (
            <button className="surface rounded-2xl p-4 font-extrabold shadow-sm transition hover:-translate-y-0.5" key={kind}
              onClick={() => onShortcut ? onShortcut(kind) : setMessage(tr(language, 'Open a chapter from Courses to use this.', 'এটি ব্যবহার করতে কোর্স থেকে একটি অধ্যায় খুলুন।'))} type="button">
              <Sparkles className="mx-auto mb-2" style={{ color: accent }} />{label}
            </button>
          ))}
        </div>
        <div className="surface mb-5 grid grid-cols-2 rounded-2xl p-1.5">
          <button className={`rounded-xl px-4 py-3 font-extrabold ${tab === 'model' ? 'bg-[#0284C7] text-white' : ''}`} onClick={() => setTab('model')} type="button">
            {tr(language, `Model Tests (${tests.length})`, `মডেল টেস্ট (${tests.length})`)}
          </button>
          <button className={`rounded-xl px-4 py-3 font-extrabold ${tab === 'class' ? 'bg-[#0284C7] text-white' : ''}`} onClick={() => setTab('class')} type="button">
            {tr(language, `Classes (${classes.length})`, `ক্লাস (${classes.length})`)}
          </button>
        </div>
        {dashboardQuery.isLoading ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading model tests…', 'মডেল টেস্ট লোড হচ্ছে…')}</div>
        ) : dashboardQuery.isError ? (
          <div className="surface rounded-[2rem] p-8 text-center">
            <p className="font-bold text-rose-500">{errorText(dashboardQuery.error, language)}</p>
            <button className="primary-btn mx-auto mt-4 !w-auto px-6" onClick={() => void dashboardQuery.refetch()} type="button">{tr(language, 'Retry', 'আবার চেষ্টা করুন')}</button>
          </div>
        ) : tab === 'model' ? (
          tests.length ? <div className="grid gap-4 md:grid-cols-2">
            {tests.map((item) => (
              <button className="surface rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl" key={item.id}
                onClick={() => openDetail(modelTestContextFromLesson(item, {
                  programId: dashboard.programId, phaseId: dashboard.phaseId, subjectCode: dashboard.subjectCode,
                  subjectTitle: dashboard.subjectTitle, subjectColor: dashboard.subjectColor,
                }))} type="button">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-lg bg-sky-500/12 px-2.5 py-1 text-xs font-extrabold" style={{ color: accent }}>{statusLabel(item)}</span>
                  <span className="muted text-xs font-bold">{formatDate(item.start_time, language)}</span>
                </span>
                <span className="mt-3 line-clamp-2 block font-display text-lg font-extrabold">{item.title || tr(language, 'Model Test', 'মডেল টেস্ট')}</span>
                <span className="mt-4 flex items-center justify-between font-bold" style={{ color: accent }}>
                  {tr(language, 'View Details & Rules', 'বিস্তারিত দেখুন')}<ChevronRight size={19} />
                </span>
              </button>
            ))}
          </div> : (
            <div className="surface rounded-[2rem] p-8 text-center">
              <ListChecks className="mx-auto" size={36} style={{ color: accent }} />
              <h3 className="font-display mt-3 text-xl font-extrabold">{tr(language, 'No Model Tests', 'কোনো মডেল টেস্ট নেই')}</h3>
              <p className="muted mt-2">{tr(language, 'New model tests for this subject will appear here soon.', 'এই বিষয়ের জন্য শীঘ্রই নতুন মডেল টেস্ট প্রকাশ করা হবে।')}</p>
            </div>
          )
        ) : classes.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {classes.map((item) => {
              const label = isLessonLiveNow(item) ? tr(language, '🔴 Live Class', '🔴 লাইভ ক্লাস')
                : isLessonUpcoming(item) ? tr(language, 'Upcoming', 'আপকামিং') : tr(language, 'Recorded', 'রেকর্ড ক্লাস')
              return (
                <button className="surface rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl" key={item.id}
                  onClick={() => onOpenClassLesson ? onOpenClassLesson(item) : setMessage(tr(language, 'Open this class from Courses.', 'কোর্স থেকে এই ক্লাসটি খুলুন।'))} type="button">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-lg bg-sky-500/12 px-2.5 py-1 text-xs font-extrabold" style={{ color: accent }}>{label}</span>
                    <span className="muted text-xs font-bold">{formatDate(item.start_time ?? item.live_class?.start_time, language)}</span>
                  </span>
                  <span className="mt-3 line-clamp-2 block font-display text-lg font-extrabold">{item.title || tr(language, 'Lecture Class', 'লেকচার ক্লাস')}</span>
                  <span className="mt-4 flex items-center justify-between font-bold" style={{ color: accent }}>{tr(language, 'Open Class', 'ক্লাস দেখুন')}<ChevronRight size={19} /></span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="surface rounded-[2rem] p-8 text-center">
            <PlayCircle className="mx-auto" size={36} style={{ color: accent }} />
            <h3 className="font-display mt-3 text-xl font-extrabold">{tr(language, 'No Classes Found', 'কোনো ক্লাস পাওয়া যায়নি')}</h3>
            <p className="muted mt-2">{tr(language, 'Live and recorded classes for this subject will appear here soon.', 'এই বিষয়ের জন্য লাইভ বা রেকর্ডেড ক্লাস শীঘ্রই শুরু হবে।')}</p>
          </div>
        )}
        {pdfDialog}
      </section>
    )
  }

  if (stage === 'detail' && context) {
    const startMs = parseModelTestDate(info?.start_time ?? context.startTime)
    const endMs = parseModelTestDate(info?.end_time ?? context.endTime, true)
    const countdownTarget = status === 'live' && endMs ? endMs : startMs
    const countdownSeconds = countdownTarget ? Math.max(0, Math.ceil((countdownTarget - now) / 1000)) : null
    const banner = status === 'live' ? tr(language, '🔴 Live Exam Active!', '🔴 লাইভ পরীক্ষা চলছে!')
      : status === 'completed' ? tr(language, '✅ Exam Completed', '✅ পরীক্ষা সম্পন্ন হয়েছে')
      : status === 'missed' ? tr(language, 'Live Exam Ended', 'লাইভ পরীক্ষার সময় শেষ')
      : tr(language, 'Waiting for exam to start', 'পরীক্ষা শুরুর অপেক্ষায়')
    return (
      <section>
        {header(info?.title || context.title || tr(language, 'Exam Details', 'পরীক্ষার বিবরণ'), dashboard ? () => setStage('dashboard') : onClose)}
        {notices}
        {info && (
          <div className="space-y-5">
            <div className={`rounded-[2rem] border p-6 shadow-sm sm:p-8 ${status === 'live' ? 'border-rose-400/50 bg-rose-500/10' : status === 'completed' ? 'border-emerald-400/50 bg-emerald-500/10' : 'surface'}`}>
              <h3 className="font-display text-2xl font-extrabold">{banner}</h3>
              <p className="muted mt-2 font-semibold">
                {status === 'completed' ? tr(language, 'Your test has been completed', 'তোমার টেস্টটি সফলভাবে সম্পন্ন হয়েছে')
                  : startMs ? `${formatDate(info.start_time ?? context.startTime, language)}${endMs ? ` — ${formatDate(info.end_time ?? context.endTime, language)}` : ''}`
                  : tr(language, 'Schedule will be announced soon', 'পরীক্ষার সময়সূচি শীঘ্রই জানানো হবে')}
              </p>
              {countdownSeconds != null && (status === 'live' || status === 'upcoming') && (
                <p className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-slate-950/10 px-4 py-2 font-display text-xl font-extrabold dark:bg-white/10">
                  <Clock3 /> {status === 'live' ? tr(language, 'Time left before exam ends', 'লাইভ পরীক্ষা শেষ হতে বাকি') : tr(language, 'Starts In', 'পরীক্ষা শুরু হতে বাকি')}: {formatTimer(countdownSeconds)}
                </p>
              )}
              {status === 'live' && (
                <button className="primary-btn mt-5 !w-auto px-7 disabled:opacity-50" disabled={loading} onClick={() => void startExam(false)} type="button">
                  {loading ? tr(language, 'Preparing live session...', 'লাইভ সেশন প্রস্তুত হচ্ছে...') : tr(language, '🔴 Start Live Test', '🔴 লাইভ টেস্ট শুরু করুন')}
                </button>
              )}
              {status === 'completed' && (
                <div className="mt-5 flex flex-wrap gap-3">
                  <button className="primary-btn !w-auto px-6" disabled={loading} onClick={() => void loadResult()} type="button">{tr(language, 'View Overall Result', 'সার্বিক ফলাফল দেখুন')}</button>
                  <button className="ghost-btn" disabled={loading} onClick={() => void loadFeedback()} type="button">{tr(language, 'MCQ Answers & Solutions', 'MCQ উত্তর ও ব্যাখ্যা')}</button>
                </div>
              )}
            </div>

            {status !== 'missed' && (
              <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
                <h3 className="font-display text-xl font-extrabold">{tr(language, 'Test Rules', 'টেস্টের নিয়মাবলী')}</h3>
                <ul className="muted mt-3 list-disc space-y-2 pl-5 font-semibold">
                  <li>{tr(language, 'The live exam can only be taken once.', 'পরীক্ষা শুধুমাত্র একবারই দেওয়া যাবে।')}</li>
                  <li>{tr(language, 'Extra time is provided to upload CQ answer sheet photos.', 'CQ পরীক্ষার উত্তরের ছবি আপলোডের জন্য অতিরিক্ত সময় পাওয়া যাবে।')}</li>
                  <li>{tr(language, '• Chapter-wise full model test', '• অধ্যায়ভিত্তিক পূর্ণাঙ্গ মডেল টেস্ট')}</li>
                </ul>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="surface rounded-[2rem] p-6 shadow-sm">
                <h3 className="font-display text-xl font-extrabold">MCQ</h3>
                <p className="muted mt-2 font-semibold">
                  {info.mcq_count != null ? `${info.mcq_count} ${tr(language, 'Questions', 'টি প্রশ্ন')}` : tr(language, 'Question count not returned', 'প্রশ্নের সংখ্যা পাওয়া যায়নি')}
                  {info.mcq_duration_minutes != null ? ` • ${info.mcq_duration_minutes} ${tr(language, 'min', 'মিনিট')}` : ''}
                </p>
                {mcqSolutionUrl && <button className="ghost-btn mt-4" onClick={() => setPdf({ title: `${info.title || tr(language, 'Model Test', 'মডেল টেস্ট')} - ${tr(language, 'MCQ Solution', 'বহুনির্বাচনি সমাধান')}`, url: mcqSolutionUrl })} type="button">{tr(language, 'Master Solution', 'মাস্টার সল্যুশন')}</button>}
              </div>
              <div className="surface rounded-[2rem] p-6 shadow-sm">
                <h3 className="font-display text-xl font-extrabold">CQ</h3>
                <p className="muted mt-2 font-semibold">
                  {info.cq_count != null ? `${info.cq_count} ${tr(language, 'Questions', 'টি প্রশ্ন')}` : tr(language, 'Question count not returned', 'প্রশ্নের সংখ্যা পাওয়া যায়নি')}
                  {info.cq_duration_minutes != null ? ` • ${info.cq_duration_minutes} ${tr(language, 'min', 'মিনিট')}` : ''}
                </p>
                {cqSolutionUrl && <button className="ghost-btn mt-4" onClick={() => setPdf({ title: `${info.title || tr(language, 'Model Test', 'মডেল টেস্ট')} - ${tr(language, 'CQ Solution', 'সৃজনশীল সমাধান')}`, url: cqSolutionUrl })} type="button">{tr(language, 'Master Solution', 'মাস্টার সল্যুশন')}</button>}
              </div>
            </div>

            {(info.hierarchy?.length || info.subjects?.length) ? (
              <details className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
                <summary className="cursor-pointer font-display text-xl font-extrabold">{tr(language, 'Included Syllabus:', 'অন্তর্ভুক্ত সিলেবাস:')}</summary>
                <div className="mt-4 space-y-4">
                  {(info.hierarchy?.length ? info.hierarchy : info.subjects?.map((subject) => ({ code: subject.code, display_bn: subject.display_bn, chapters: [] })) ?? []).map((subject, index) => (
                    <div key={`${subject.code}-${index}`}>
                      <h4 className="font-extrabold">{subject.display_bn || subject.code}</h4>
                      {'chapters' in subject && subject.chapters?.length ? (
                        <ul className="muted mt-2 list-disc space-y-1 pl-5">
                          {subject.chapters.map((chapter) => <li key={chapter.id}>{tr(language, `Chapter ${chapter.no ?? ''}`, `অধ্যায় ${chapter.no ?? ''}`)}: {chapter.name}</li>)}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              </details>
            ) : null}

            <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Practice Test', 'প্র্যাকটিস টেস্ট')}</h3>
              <p className="muted mt-2 font-semibold">{tr(language, 'Take unlimited practice attempts anytime', 'যতবার খুশি প্র্যাকটিস টেস্ট দিতে পারবেন (আনলিমিটেড)')}</p>
              <button className="primary-btn mt-4 !w-auto px-6 disabled:opacity-50" disabled={loading} onClick={() => void startExam(true)} type="button">
                {loading ? tr(language, 'Starting practice...', 'প্র্যাকটিস সেশন তৈরি হচ্ছে...') : tr(language, 'Start Practice Test', 'প্র্যাকটিস টেস্ট শুরু করুন')}
              </button>
              {attempts.length > 0 && (
                <div className="mt-5 space-y-3">
                  {attempts.map((attempt) => (
                    <div className="surface-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4" key={`${attempt.sessionId}-${attempt.attemptNumber}`}>
                      <span className="font-bold">{tr(language, `Practice Test ${attempt.attemptNumber}`, `প্র্যাকটিস টেস্ট ${attempt.attemptNumber}`)}
                        {attempt.startTime ? <span className="muted block text-sm">{formatDate(attempt.startTime, language)}</span> : null}
                      </span>
                      <button className="ghost-btn" disabled={loading} onClick={() => {
                        updateContext({ ...context, mcqSessionId: attempt.sessionId, cqSessionId: attempt.cqSessionId, isPractice: true })
                        void loadFeedback(attempt.sessionId)
                      }} type="button">{tr(language, 'View Feedback', 'ফিডব্যাক দেখুন')}</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {pdfDialog}
      </section>
    )
  }

  if (stage === 'mcq' && context && mcqExam) {
    const question = mcqExam.questions[currentIndex]
    const answeredCount = Object.keys(answers).length
    return (
      <section>
        {header(mcqExam.title || info?.title || tr(language, 'Model Test', 'মডেল টেস্ট'), () => setExitDialog(true))}
        {notices}
        <div className="surface rounded-[2rem] p-5 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-extrabold">{tr(language, `Question ${currentIndex + 1}`, `প্রশ্ন ${currentIndex + 1}`)} / {mcqExam.questions.length}</span>
            <span className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-display font-extrabold ${remaining != null && remaining <= 120 ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300' : 'bg-sky-500/12 text-[#0284C7]'}`}>
              <Clock3 size={18} /> {remaining == null ? '--:--' : formatTimer(remaining)}
            </span>
            <span className="muted font-bold">{answeredCount}/{mcqExam.questions.length} {tr(language, 'answered', 'উত্তর দেওয়া')}</span>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-500/15">
            <div className="h-full bg-gradient-to-r from-[#0284C7] to-[#10B981] transition-all" style={{ width: `${mcqExam.questions.length ? ((currentIndex + 1) / mcqExam.questions.length) * 100 : 0}%` }} />
          </div>
          {question && (
            <div className="mt-7">
              <div className="font-display text-xl font-extrabold leading-relaxed"><RichContent text={question.title} /></div>
              <div className="mt-6 grid gap-3">
                {question.options.map((option) => {
                  const selected = answers[question.id] === option.index
                  return (
                    <button className={`flex items-start gap-3 rounded-2xl border-2 p-4 text-left font-semibold transition ${selected ? 'border-[#0284C7] bg-sky-500/12' : 'border-slate-500/15 hover:border-sky-400/50'}`}
                      key={option.index} onClick={() => selectOption(question.id, option.index)} type="button">
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-extrabold ${selected ? 'bg-[#0284C7] text-white' : 'bg-sky-500/12 text-[#0284C7]'}`}>
                        {language === 'bn' ? indexToBengaliLetter(option.index) : indexToEnglishLetter(option.index)}
                      </span>
                      <span className="min-w-0 flex-1"><RichContent text={option.text} /></span>
                    </button>
                  )
                })}
              </div>
              {pendingSave && (
                <button className="ghost-btn mt-4" onClick={() => void saveAnswer(pendingSave.questionId, pendingSave.optionIndex)} type="button">
                  <RotateCcw size={17} /> {tr(language, 'Retry saving answer', 'উত্তর সংরক্ষণ আবার চেষ্টা করুন')}
                </button>
              )}
              <div className="mt-7 flex flex-wrap items-center justify-between gap-3">
                <button className="ghost-btn disabled:opacity-40" disabled={currentIndex === 0} onClick={() => setCurrentIndex((value) => Math.max(0, value - 1))} type="button">
                  <ArrowLeft size={18} /> {tr(language, 'Previous', 'পূর্ববর্তী')}
                </button>
                {currentIndex < mcqExam.questions.length - 1 ? (
                  <button className="primary-btn !w-auto px-6" onClick={() => setCurrentIndex((value) => Math.min(mcqExam.questions.length - 1, value + 1))} type="button">
                    {tr(language, 'Next', 'পরবর্তী')} <ArrowRight size={18} />
                  </button>
                ) : (
                  <button className="primary-btn !w-auto px-6 disabled:opacity-50" disabled={submitting} onClick={() => void finishMcq(false)} type="button">
                    {submitting ? tr(language, 'Submitting...', 'সাবমিট হচ্ছে...') : tr(language, 'Submit', 'সাবমিট করুন')}
                  </button>
                )}
              </div>
              <div className="mt-7 flex flex-wrap gap-2">
                {mcqExam.questions.map((item, index) => (
                  <button aria-label={`${index + 1}`} className={`grid h-10 w-10 place-items-center rounded-xl font-extrabold ${index === currentIndex ? 'bg-[#0284C7] text-white' : answers[item.id] != null ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-slate-500/10'}`}
                    key={item.id} onClick={() => setCurrentIndex(index)} type="button">{index + 1}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        {exitDialog && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-6 shadow-2xl">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Leave this exam?', 'তুমি কি পরীক্ষা ছেড়ে যেতে চাও?')}</h3>
              <div className="mt-5 flex flex-wrap justify-end gap-3">
                <button className="ghost-btn" onClick={() => setExitDialog(false)} type="button">{tr(language, 'Stay', 'পরীক্ষায় থাকো')}</button>
                <button className="primary-btn !w-auto px-5" onClick={() => { setExitDialog(false); setStage('detail') }} type="button">{tr(language, 'Yes, Exit', 'হ্যাঁ, বের হও')}</button>
              </div>
            </div>
          </div>
        )}
        {scorePopup && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-7 text-center shadow-2xl">
              <Trophy className="mx-auto text-amber-500" size={44} />
              <h3 className="font-display mt-3 text-2xl font-extrabold">{tr(language, 'MCQ Test Score', 'MCQ টেস্টের স্কোর')}</h3>
              {score ? <p className="mt-3 font-display text-4xl font-extrabold">{score.correct} / {score.total}</p>
                : <p className="muted mt-3 font-bold">{tr(language, 'Score is not available yet.', 'স্কোর এখনো পাওয়া যায়নি।')}</p>}
              <button className="primary-btn mt-6 disabled:opacity-50" disabled={loading} onClick={() => void afterScore()} type="button">
                {hasCq ? (context.isPractice ? tr(language, 'CQ Practice', 'CQ প্রশ্নাবলী') : tr(language, 'Upload Answer Sheet', 'উত্তরপত্র আপলোড করো'))
                  : context.isPractice ? tr(language, 'View Feedback', 'ফিডব্যাক দেখো') : tr(language, 'View Overall Result', 'সার্বিক ফলাফল দেখুন')}
              </button>
            </div>
          </div>
        )}
      </section>
    )
  }

  if (stage === 'cq-readonly' && context && cqSession) {
    return (
      <section>
        {header(tr(language, 'CQ Practice', 'CQ প্রশ্নাবলী'), () => setPracticeFinishDialog(true))}
        {notices}
        <p className="mb-5 rounded-2xl bg-amber-500/12 p-4 font-bold text-amber-700 dark:text-amber-300">
          {tr(language, 'Practice only: CQ submission and evaluation are available in the live test.', 'শুধু প্র্যাকটিস: CQ জমা ও মূল্যায়ন লাইভ টেস্টে পাওয়া যাবে।')}
        </p>
        <div className="space-y-5">
          {cqSession.questions.map((question, index) => (
            <article className="surface rounded-[2rem] p-6 shadow-sm sm:p-8" key={question.id}>
              <h3 className="font-display text-xl font-extrabold">{tr(language, `Question ${question.questionNo || index + 1}`, `প্রশ্ন নং ${question.questionNo || index + 1}`)}
                {question.totalMarks != null ? <span className="muted ml-2 text-sm">({question.totalMarks})</span> : null}
              </h3>
              <div className="mt-4 leading-relaxed"><RichContent text={question.stimulus} /></div>
              <div className="mt-5 space-y-3">
                {question.subQuestions.map((sub) => (
                  <div className="surface-2 rounded-2xl p-4" key={sub.key}>
                    <span className="font-extrabold">{sub.key}. </span><RichContent text={sub.question} />
                    {sub.marks != null && <span className="muted ml-2 font-bold">({sub.marks})</span>}
                  </div>
                ))}
              </div>
            </article>
          ))}
          {!cqSession.questions.length && <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'No CQ questions found', 'কোনো CQ প্রশ্ন পাওয়া যায়নি')}</div>}
        </div>
        <button className="primary-btn mt-6 !w-auto px-7" onClick={() => setPracticeFinishDialog(true)} type="button">{tr(language, 'Finish Test', 'টেস্ট শেষ করো')}</button>
        {practiceFinishDialog && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-7 text-center shadow-2xl">
              <CheckCircle2 className="mx-auto text-emerald-500" size={44} />
              <h3 className="font-display mt-3 text-2xl font-extrabold">{tr(language, 'Practice Complete!', 'প্র্যাকটিস টেস্ট সমাপ্ত!')}</h3>
              <button className="primary-btn mt-6 disabled:opacity-50" disabled={loading} onClick={() => { setPracticeFinishDialog(false); void loadFeedback(context.mcqSessionId) }} type="button">
                {tr(language, 'View Feedback', 'ফিডব্যাক দেখো')}
              </button>
            </div>
          </div>
        )}
      </section>
    )
  }

  if ((stage === 'live-cq' || stage === 'cq-dashboard' || stage === 'cq-page') && context && cqSession) {
    const uniqueCode = cqSession.uCode || cqSession.questions.find((question) => question.uCode)?.uCode
    const uploadedCount = cqSession.questions.filter((question) => (pagesByQuestion[question.id]?.length ?? 0) > 0).length
    const activeQuestion = cqSession.questions.find((question) => question.id === activeQuestionId)
    const activePages = activeQuestionId ? pagesByQuestion[activeQuestionId] ?? [] : []

    const addFiles = (files: FileList | null) => {
      if (!files || !activeQuestionId) return
      const accepted: LocalPage[] = []
      for (const file of Array.from(files)) {
        if (!file.type.startsWith('image/')) { setError(tr(language, 'Please choose an image file.', 'একটি ছবির ফাইল বেছে নিন।')); continue }
        if (file.size > 10 * 1024 * 1024) { setError(tr(language, 'Image size must be under 10 MB', 'ছবির সাইজ ১০ MB-এর কম হতে হবে')); continue }
        accepted.push({ pageNo: 0, file, previewUrl: URL.createObjectURL(file), status: 'pending' })
      }
      if (accepted.length) {
        setPagesByQuestion((current) => {
          const merged = [...(current[activeQuestionId] ?? []), ...accepted].map((page, index) => ({ ...page, pageNo: index + 1 }))
          return { ...current, [activeQuestionId]: merged }
        })
      }
    }
    const removePage = (pageNo: number) => {
      setPagesByQuestion((current) => ({
        ...current,
        [activeQuestionId]: (current[activeQuestionId] ?? []).filter((page) => page.pageNo !== pageNo).map((page, index) => ({ ...page, pageNo: index + 1 })),
      }))
    }
    const uploadPages = async () => {
      if (!activeQuestionId || !activePages.length) { setStage('cq-dashboard'); return }
      const examId = cqSession.examId
      if (!examId) { setError(tr(language, 'CQ exam ID was not returned by server.', 'সার্ভার থেকে CQ পরীক্ষার ID পাওয়া যায়নি।')); return }
      setSubmitting(true); setError('')
      try {
        const now = new Date()
        const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`
        const newPages = activePages.filter((page) => page.file)
        const presigned = newPages.length
          ? await fetchPreSignedUrlList({ examId, modelTestId: context.modelTestId, fileNames: newPages.map((page) => `${stamp}_pg${page.pageNo}`) })
          : []
        if (presigned.length < newPages.length) throw new Error(tr(language, 'Upload links were not returned for every page.', 'প্রতিটি পৃষ্ঠার আপলোড লিংক পাওয়া যায়নি।'))
        let presignedIndex = 0
        const updated: LocalPage[] = []
        for (const page of activePages) {
          if (!page.file) {
            if (!page.fileId) throw new Error(tr(language, 'A saved page is missing its file ID.', 'সংরক্ষিত পৃষ্ঠার ফাইল ID পাওয়া যায়নি।'))
            updated.push({ ...page, status: 'successful' })
            continue
          }
          const target = presigned[presignedIndex++]
          if (!target?.pre_signed_url || !target.id) throw new Error(tr(language, 'Upload link or file ID was not returned.', 'আপলোড লিংক বা ফাইল ID পাওয়া যায়নি।'))
          await uploadCqPageToS3(target.pre_signed_url, page.file)
          updated.push({ ...page, fileId: target.id, status: 'successful' })
        }
        const saved = await submitCqQuestionAnswer({
          sessionId: context.cqSessionId!, questionId: activeQuestionId,
          givenAnswers: updated.map((page) => ({ page_no: page.pageNo, file_id: page.fileId!, upload_status: 'successful' })),
        })
        setCqSession(saved)
        setPagesByQuestion((current) => ({ ...current, [activeQuestionId]: updated }))
        setMessage(tr(language, 'Answer sheet uploaded successfully.', 'উত্তরপত্র সফলভাবে আপলোড হয়েছে।'))
        setStage('cq-dashboard')
      } catch (uploadError) {
        setError(errorText(uploadError, language))
      } finally { setSubmitting(false) }
    }

    return (
      <section>
        {header(stage === 'live-cq' ? tr(language, 'CQ Exam', 'CQ পরীক্ষা') : tr(language, 'Upload Answer Sheets', 'প্রশ্নের উত্তরপত্র আপলোড করো'),
          stage === 'cq-page' ? () => setStage('cq-dashboard') : stage === 'cq-dashboard' ? () => setStage('live-cq') : undefined)}
        {notices}
        <div className="surface mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] p-5 shadow-sm">
          <span className="font-extrabold">{uniqueCode ? `${tr(language, 'Your Unique Code: ', 'তোমার ইউনিক কোড : ')}${uniqueCode}` : tr(language, 'Unique code was not returned by server.', 'সার্ভার থেকে ইউনিক কোড পাওয়া যায়নি।')}</span>
          <span className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-display font-extrabold ${cqRemaining != null && cqRemaining <= 120 ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300' : 'bg-sky-500/12 text-[#0284C7]'}`}>
            <Clock3 size={18} /> {cqRemaining == null ? '--:--' : formatTimer(cqRemaining)}
          </span>
        </div>

        {stage === 'live-cq' && (
          <>
            <div className="surface mb-5 rounded-[2rem] p-6 shadow-sm sm:p-8">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Test Rules', 'টেস্টের নিয়মাবলী')}</h3>
              <ul className="muted mt-3 list-disc space-y-2 pl-5 font-semibold">
                {cqUploadInfo?.questionsToAnswer != null && cqUploadInfo?.numberOfQuestions != null && (
                  <li>{tr(language, `Answer ${cqUploadInfo.questionsToAnswer} out of ${cqUploadInfo.numberOfQuestions} questions`, `${cqUploadInfo.numberOfQuestions}টি প্রশ্নের মধ্যে ${cqUploadInfo.questionsToAnswer}টির উত্তর দাও`)}</li>
                )}
                {cqUploadInfo?.examDurationMinutes != null && <li>{tr(language, `Writing time: ${cqUploadInfo.examDurationMinutes} min`, `লেখার সময়: ${cqUploadInfo.examDurationMinutes} মিনিট`)}</li>}
                {cqUploadInfo?.submissionDurationMinutes != null && <li>{tr(language, `Upload window: ${cqUploadInfo.submissionDurationMinutes} min`, `আপলোডের সময়: ${cqUploadInfo.submissionDurationMinutes} মিনিট`)}</li>}
                <li>{tr(language, 'Write this unique code on every page of your answer sheet', 'উত্তর পত্রের প্রতি পৃষ্ঠার সাথে ইউনিক কোডটি খাতায় লিখ')}</li>
              </ul>
            </div>
            <div className="space-y-5">
              {cqSession.questions.map((question, index) => (
                <article className="surface rounded-[2rem] p-6 shadow-sm sm:p-8" key={question.id}>
                  <h3 className="font-display text-xl font-extrabold">{tr(language, `Question ${question.questionNo || index + 1}`, `প্রশ্ন নং ${question.questionNo || index + 1}`)}
                    {question.totalMarks != null ? <span className="muted ml-2 text-sm">({question.totalMarks})</span> : null}</h3>
                  <div className="mt-4 leading-relaxed"><RichContent text={question.stimulus} /></div>
                  <div className="mt-5 space-y-3">
                    {question.subQuestions.map((sub) => (
                      <div className="surface-2 rounded-2xl p-4" key={sub.key}><span className="font-extrabold">{sub.key}. </span><RichContent text={sub.question} />{sub.marks != null && <span className="muted ml-2 font-bold">({sub.marks})</span>}</div>
                    ))}
                  </div>
                </article>
              ))}
              {!cqSession.questions.length && <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'No CQ questions found', 'কোনো CQ প্রশ্ন পাওয়া যায়নি')}</div>}
            </div>
            <button className="primary-btn mt-6 !w-auto px-7" onClick={() => setStage('cq-dashboard')} type="button">
              <Upload size={18} /> {tr(language, 'Upload Answer Sheet', 'উত্তরপত্র আপলোড করো')}
            </button>
          </>
        )}

        {stage === 'cq-dashboard' && (
          <>
            <div className="surface mb-5 rounded-[1.5rem] p-5 shadow-sm">
              <div className="flex flex-wrap justify-between gap-2 font-extrabold">
                <span>{uploadedCount}/{cqSession.questions.length} {tr(language, 'questions uploaded', 'প্রশ্ন আপলোড হয়েছে')}</span>
                {cqUploadInfo?.submissionDurationMinutes != null && <span className="muted">{tr(language, `Upload window: ${cqUploadInfo.submissionDurationMinutes} min`, `আপলোডের সময়: ${cqUploadInfo.submissionDurationMinutes} মিনিট`)}</span>}
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-500/15"><div className="h-full bg-gradient-to-r from-[#0284C7] to-[#10B981]" style={{ width: `${cqSession.questions.length ? (uploadedCount / cqSession.questions.length) * 100 : 0}%` }} /></div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {cqSession.questions.map((question, index) => {
                const uploaded = (pagesByQuestion[question.id]?.length ?? 0) > 0
                return (
                  <article className="surface rounded-[1.5rem] p-5 shadow-sm" key={question.id}>
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-lg font-extrabold">{tr(language, `Question ${question.questionNo || index + 1}`, `প্রশ্ন নং ${question.questionNo || index + 1}`)}</h3>
                      {uploaded && <CheckCircle2 className="text-emerald-500" />}
                    </div>
                    <p className="muted mt-2 line-clamp-2">{question.stimulus.replace(/<[^>]+>/g, '')}</p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button className="ghost-btn" onClick={() => setViewQuestionId(question.id)} type="button">{tr(language, 'View Question', 'সম্পূর্ণ প্রশ্ন দেখো')}</button>
                      <button className="primary-btn !w-auto px-5" onClick={() => { setActiveQuestionId(question.id); setStage('cq-page') }} type="button">
                        {uploaded ? tr(language, 'Review Answers', 'উত্তরপত্র রিভিউ করো') : tr(language, 'Upload Answer Sheet', 'উত্তরপত্র আপলোড করো')}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
            <button className={`mt-6 rounded-2xl px-7 py-3.5 font-extrabold text-white disabled:opacity-50 ${uploadedCount === cqSession.questions.length && cqSession.questions.length ? 'bg-emerald-600' : 'bg-[#0284C7]'}`}
              disabled={submitting} onClick={() => setFinalDialog(true)} type="button">
              {submitting ? tr(language, 'Submitting...', 'সাবমিট হচ্ছে...') : tr(language, 'Submit All', 'সবগুলো সাবমিট করো')}
            </button>
          </>
        )}

        {stage === 'cq-page' && activeQuestion && (
          <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
            <h3 className="font-display text-xl font-extrabold">{tr(language, 'Upload pages in order', 'সিরিয়াল অনুযায়ী উত্তরপত্র আপলোড করো')}</h3>
            <p className="muted mt-2 font-semibold">{tr(language, 'Max image size 10 MB', 'সর্বোচ্চ ইমেজ সাইজ ১০ MB')}</p>
            <label className="mt-5 flex cursor-pointer flex-col items-center justify-center rounded-[1.5rem] border-2 border-dashed border-sky-400/50 bg-sky-500/5 p-8 text-center font-extrabold transition hover:bg-sky-500/10">
              <ImagePlus className="mb-2 text-[#0284C7]" size={34} />
              {activePages.length ? tr(language, 'Add More Photos', 'আরো ছবি যুক্ত করো') : tr(language, 'Upload Photo', 'ছবি আপলোড করো')}
              <input accept="image/*" className="hidden" multiple onChange={(event) => { addFiles(event.target.files); event.target.value = '' }} type="file" />
            </label>
            {activePages.length > 0 && (
              <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {activePages.map((page) => (
                  <article className="surface-2 overflow-hidden rounded-2xl" key={page.pageNo}>
                    {(page.previewUrl || page.url) && <img alt="" className="h-48 w-full bg-white object-contain" src={page.previewUrl || page.url} />}
                    <div className="flex items-center justify-between gap-2 p-4">
                      <span className="font-extrabold">{tr(language, `Page ${page.pageNo}`, `${page.pageNo} নম্বর পৃষ্ঠা`)}</span>
                      <span className="flex gap-2">
                        <button className="ghost-btn !px-3 !py-2" onClick={() => setPreviewPage(page)} type="button">{tr(language, 'Preview', 'প্রিভিউ দেখো')}</button>
                        <button className="ghost-btn !px-3 !py-2 text-rose-500" onClick={() => removePage(page.pageNo)} type="button">{tr(language, 'Remove', 'রিমুভ করো')}</button>
                      </span>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              <button className="ghost-btn" onClick={() => setStage('cq-dashboard')} type="button">{tr(language, 'Back', 'পেছনে')}</button>
              <button className="primary-btn !w-auto px-7 disabled:opacity-50" disabled={submitting} onClick={() => void uploadPages()} type="button">
                {submitting ? tr(language, 'Uploading...', 'আপলোড হচ্ছে...') : tr(language, 'Submit', 'সাবমিট করো')}
              </button>
            </div>
          </div>
        )}

        {viewQuestionId && (() => {
          const question = cqSession.questions.find((item) => item.id === viewQuestionId)
          return question ? (
            <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
              <div className="surface max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-[1.75rem] p-6 shadow-2xl">
                <div className="mb-4 flex items-center justify-between"><h3 className="font-display text-xl font-extrabold">{tr(language, 'Question Details', 'প্রশ্ন বিবরণী')}</h3>
                  <button aria-label="Close" className="ghost-btn !rounded-full !p-2.5" onClick={() => setViewQuestionId('')} type="button"><X size={18} /></button></div>
                <RichContent text={question.stimulus} />
                <div className="mt-4 space-y-3">{question.subQuestions.map((sub) => <div className="surface-2 rounded-2xl p-4" key={sub.key}><b>{sub.key}. </b><RichContent text={sub.question} /></div>)}</div>
              </div>
            </div>
          ) : null
        })()}
        {previewPage && (previewPage.previewUrl || previewPage.url) && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/80 p-4" onClick={() => setPreviewPage(null)}>
            <img alt="" className="max-h-[92vh] max-w-full rounded-2xl bg-white object-contain" src={previewPage.previewUrl || previewPage.url} />
          </div>
        )}
        {finalDialog && (
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-6 shadow-2xl">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Submit this test?', 'তুমি কি টেস্ট সাবমিট করতে চাও?')}</h3>
              <p className="muted mt-2 font-semibold">{tr(language, 'Once submitted, you cannot edit or resubmit.', 'একবার সাবমিট করলে আর সাবমিট করতে পারবে না')}</p>
              <div className="mt-5 flex flex-wrap justify-end gap-3">
                <button className="ghost-btn" onClick={() => setFinalDialog(false)} type="button">{tr(language, 'Not Now', 'না, এখন নয়')}</button>
                <button className="primary-btn !w-auto px-5 disabled:opacity-50" disabled={submitting} onClick={() => void finalSubmitCq(false)} type="button">{tr(language, 'Yes, Submit', 'হ্যাঁ, সাবমিট করবো')}</button>
              </div>
            </div>
          </div>
        )}
      </section>
    )
  }

  if (stage === 'result' && context) {
    const passed = score ? score.correct >= score.total * 0.33 : null
    return (
      <section>
        {header(tr(language, 'Model Test Result', 'মডেল টেস্টের ফলাফল'), () => setStage('detail'))}
        {notices}
        <div className="surface rounded-[2rem] p-6 text-center shadow-sm sm:p-10">
          <Trophy className="mx-auto text-amber-500" size={52} />
          <h3 className="font-display mt-3 text-3xl font-extrabold">{tr(language, 'Congratulations!', 'অভিনন্দন!')}</h3>
          <p className="muted mt-2 font-bold">{preResult?.title || info?.title || context.title || ''}</p>
          {publishTime ? <p className="mt-3 font-bold">{tr(language, 'Full result publishes at', 'তোমার পুরো রেজাল্ট পাবলিশ হবে')}: {formatDate(publishTime, language)}</p>
            : <p className="muted mt-3 font-bold">{tr(language, 'Result will be published soon', 'ফলাফল শীঘ্রই প্রকাশিত হবে')}</p>}
          {preResult?.totalScore != null && preResult.totalMarks != null && (
            <p className="mt-6 font-display text-5xl font-extrabold">{preResult.totalScore} / {preResult.totalMarks}</p>
          )}
          <div className="mx-auto mt-7 grid max-w-3xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {preResult?.mcqScore != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'MCQ Score', 'MCQ স্কোর')}</p><p className="font-display text-2xl font-extrabold">{preResult.mcqScore}{preResult.mcqTotal != null ? ` / ${preResult.mcqTotal}` : ''}</p></div>}
            {preResult?.cqScore != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'CQ Score', 'CQ স্কোর')}</p><p className="font-display text-2xl font-extrabold">{preResult.cqScore}{preResult.cqTotal != null ? ` / ${preResult.cqTotal}` : ''}</p></div>}
            {preResult?.accuracy != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Accuracy', 'সঠিকতার হার')}</p><p className="font-display text-2xl font-extrabold">{preResult.accuracy.toFixed(1)}%</p></div>}
            {preResult?.rank != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Rank', 'মেধা অবস্থান')}</p><p className="font-display text-2xl font-extrabold">#{preResult.rank}</p></div>}
            {score && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Correct', 'সঠিক উত্তর')}</p><p className="font-display text-2xl font-extrabold">{score.correct} / {score.total}</p></div>}
            {score && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Wrong / Unattempted', 'ভুল / অনুত্তরিত')}</p><p className="font-display text-2xl font-extrabold">{Math.max(0, score.total - score.correct)}</p></div>}
            {passed != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Performance', 'পারফরম্যান্স')}</p><p className={`font-display text-2xl font-extrabold ${passed ? 'text-emerald-500' : 'text-rose-500'}`}>{passed ? tr(language, 'Passed', 'পাস') : tr(language, 'Failed', 'ফেল')}</p></div>}
          </div>
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            {mcqSolutionUrl && <button className="ghost-btn" onClick={() => setPdf({ title: tr(language, 'MCQ Solution', 'বহুনির্বাচনি সমাধান'), url: mcqSolutionUrl })} type="button"><FileText size={18} /> {tr(language, 'MCQ Solution', 'বহুনির্বাচনি সমাধান')}</button>}
            {cqSolutionUrl && <button className="ghost-btn" onClick={() => setPdf({ title: tr(language, 'CQ Solution', 'সৃজনশীল সমাধান'), url: cqSolutionUrl })} type="button"><FileText size={18} /> {tr(language, 'CQ Solution', 'সৃজনশীল সমাধান')}</button>}
            <button className="primary-btn !w-auto px-6" disabled={loading} onClick={() => void loadFeedback()} type="button">{tr(language, 'Feedback', 'ফিডব্যাক দেখো')}</button>
            <button className="ghost-btn" onClick={onClose} type="button">{tr(language, 'Back to Home', 'হোম এ ফিরে যাও')}</button>
          </div>
        </div>
        {info?.hierarchy?.length ? (
          <div className="surface mt-5 rounded-[2rem] p-6 shadow-sm sm:p-8">
            <h3 className="font-display text-xl font-extrabold">{tr(language, 'Included Syllabus:', 'অন্তর্ভুক্ত সিলেবাস:')}</h3>
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {info.hierarchy.map((subject, index) => (
                <div key={`${subject.code}-${index}`}><h4 className="font-extrabold">{subject.display_bn || subject.code}</h4>
                  <ul className="muted mt-2 list-disc space-y-1 pl-5">{subject.chapters?.map((chapter) => <li key={chapter.id}>{chapter.no}. {chapter.name}</li>)}</ul></div>
              ))}
            </div>
          </div>
        ) : null}
        {pdfDialog}
      </section>
    )
  }

  if (stage === 'feedback' && context) {
    const filtered = (feedback?.items ?? []).filter((item) =>
      feedbackFilter === 'ALL' ? true
      : feedbackFilter === 'CORRECT' ? item.isCorrect === true
      : feedbackFilter === 'WRONG' ? item.userOption != null && item.isCorrect === false
      : item.userOption == null)
    return (
      <section>
        {header(tr(language, 'Test Feedback', 'টেস্ট ফিডব্যাক'), () => setStage('detail'))}
        {notices}
        {feedback && (
          <>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                [tr(language, 'Correct', 'সঠিক'), feedback.correct, 'text-emerald-500'],
                [tr(language, 'Wrong', 'ভুল'), feedback.wrong, 'text-rose-500'],
                [tr(language, 'Skipped', 'অনুত্তরিত'), feedback.unattempted, 'text-amber-500'],
                [tr(language, 'Total', 'মোট'), feedback.total, 'text-[#0284C7]'],
              ].map(([label, value, color]) => (
                <div className="surface rounded-2xl p-4 text-center shadow-sm" key={String(label)}>
                  <p className="muted text-sm font-bold">{label}</p><p className={`font-display text-3xl font-extrabold ${color}`}>{value}</p>
                </div>
              ))}
            </div>
            <div className="mb-5 flex flex-wrap gap-2">
              {([
                ['ALL', tr(language, 'All Answers', 'সব উত্তর')],
                ['CORRECT', tr(language, 'Correct', 'সঠিক')],
                ['WRONG', tr(language, 'Wrong', 'ভুল')],
                ['UNATTEMPTED', tr(language, 'Unattempted', 'অনুত্তরিত প্রশ্ন')],
              ] as const).map(([filter, label]) => (
                <button className={`rounded-full px-4 py-2 font-extrabold ${feedbackFilter === filter ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'}`}
                  key={filter} onClick={() => setFeedbackFilter(filter)} type="button">{label}</button>
              ))}
            </div>
            <div className="space-y-5">
              {filtered.map((item, index) => (
                <article className="surface rounded-[2rem] p-6 shadow-sm sm:p-8" key={item.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold">{tr(language, `Question ${item.questionNo || index + 1}`, `প্রশ্ন নং ${item.questionNo || index + 1}`)}</h3>
                    {item.userOption == null ? <span className="rounded-full bg-amber-500/12 px-3 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300">{tr(language, 'Skipped', 'অনুত্তরিত')}</span>
                      : item.isCorrect === true ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-extrabold text-emerald-600 dark:text-emerald-300"><CheckCircle2 size={14} />{tr(language, 'Correct', 'সঠিক')}</span>
                      : item.isCorrect === false ? <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/12 px-3 py-1 text-xs font-extrabold text-rose-600 dark:text-rose-300"><XCircle size={14} />{tr(language, 'Wrong', 'ভুল')}</span> : null}
                  </div>
                  <div className="mt-4 font-semibold leading-relaxed"><RichContent text={item.title} /></div>
                  <div className="mt-5 grid gap-3">
                    {item.options.map((option) => {
                      const correct = item.correctOption === option.index
                      const chosenWrong = item.userOption === option.index && item.correctOption != null && !correct
                      return (
                        <div className={`flex items-start gap-3 rounded-2xl border-2 p-4 font-semibold ${correct ? 'border-emerald-500 bg-emerald-500/10' : chosenWrong ? 'border-rose-500 bg-rose-500/10' : 'border-slate-500/15'}`} key={option.index}>
                          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-extrabold ${correct ? 'bg-emerald-500 text-white' : chosenWrong ? 'bg-rose-500 text-white' : 'bg-sky-500/12 text-[#0284C7]'}`}>
                            {language === 'bn' ? indexToBengaliLetter(option.index) : indexToEnglishLetter(option.index)}
                          </span>
                          <span className="min-w-0 flex-1"><RichContent text={option.text} /></span>
                        </div>
                      )
                    })}
                  </div>
                  {item.correctOption == null && (
                    <p className="mt-4 rounded-2xl bg-amber-500/10 p-4 font-bold text-amber-700 dark:text-amber-300">
                      {tr(language, 'Correct answer was not returned by server.', 'সার্ভার থেকে সঠিক উত্তর পাওয়া যায়নি।')}
                    </p>
                  )}
                  {(item.solution || item.solutionImage) && (
                    <div className="mt-5 rounded-2xl bg-sky-500/8 p-5">
                      <h4 className="font-extrabold">{tr(language, 'Solution:', 'ব্যাখ্যা ও সমাধান:')}</h4>
                      {item.solution && <div className="mt-2 leading-relaxed"><RichContent text={item.solution} /></div>}
                      {item.solutionImage && <img alt="" className="mt-4 max-h-96 max-w-full rounded-2xl bg-white object-contain p-2" src={item.solutionImage} />}
                    </div>
                  )}
                </article>
              ))}
              {!filtered.length && <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'No questions found', 'কোনো প্রশ্ন পাওয়া যায়নি')}</div>}
            </div>
          </>
        )}
      </section>
    )
  }

  return (
    <section>
      {header(tr(language, 'Model Test', 'মডেল টেস্ট'), onClose)}
      {notices}
      {!loading && !error && <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Model test information is unavailable.', 'মডেল টেস্টের তথ্য পাওয়া যায়নি।')}</div>}
      {pdfDialog}
    </section>
  )
}
