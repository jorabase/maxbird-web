import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Clock3, FileText,
  BookOpenText, ImagePlus, ListChecks, MonitorPlay, PlayCircle, RotateCcw, Trophy, Upload, X, XCircle,
} from 'lucide-react'
import { isLessonLocked, type StudentLessonItem } from '../lib/lessons'
import { isLessonLiveNow, isLessonUpcoming } from '../lib/liveClass'
import { indexToBengaliLetter, indexToEnglishLetter } from '../lib/mcqAnswer'
import {
  checkModelTestCompletionStatus, createModelTestSession, dashboardModelTestStatus,
  detailModelTestStatus, effectiveCqSessionId, effectiveMcqSessionId, fetchCqInfoOfModelTest,
  fetchCqMasterSolutionUrl, fetchCqUploadRelatedInfo, fetchMcqInfoOfModelTest,
  fetchMcqMasterSolutionUrl, fetchMcqResultMinimal, fetchModelTestInfo, fetchModelTestStages,
  fetchModelTestMcqFeedback, fetchModelTestPreResult, fetchModelTestResultPublishTime,
  fetchPreSignedUrlList, fetchSubjectSpecificLessons, finalSubmitCqSession, markModelTestCompletedLocally,
  isModelTestLocked, listRetakeModelTestSessions, modelTestContextFromLesson, parseModelTestDate,
  saveModelTestContext, startCqSessionSubmission, submitCqQuestionAnswer,
  submitModelTestMcq, uploadCqPageToS3,
  type CqSessionInfo, type CqUploadInfo, type McqExam, type McqMinimalResult,
  type ModelTestContext, type ModelTestFeedback, type ModelTestInfo,
  type ModelTestPreResult, type PracticeAttempt,
} from '../lib/modelTest'
import { tr, usePreferences } from '../lib/preferences'
import { InlinePdfViewer } from './SlideViewerDialog'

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
        <img decoding="async" alt="" className="max-h-72 max-w-full rounded-2xl border border-slate-500/15 bg-white object-contain p-2" key={`${part.value}-${index}`} src={part.value} />
      ) : (
        <span className="block whitespace-pre-wrap break-words [overflow-wrap:anywhere]" key={`${part.value}-${index}`}>{part.value}</span>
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
const bnDigits = (value: string | number, language: 'bn' | 'en') =>
  language === 'bn' ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(value)
function CountdownBoxes({ seconds, language }: { seconds: number; language: 'bn' | 'en' }) {
  if (seconds <= 0) return <span className="inline-flex rounded-xl bg-[#EF4444]/12 px-3.5 py-2 text-sm font-extrabold text-[#DC2626]">{tr(language, 'Time Up', 'সময় শেষ')}</span>
  const days = Math.floor(seconds / 86400)
  const units: Array<[number, string, string, boolean]> = [
    [days, 'Days', 'দিন', days > 0],
    [Math.floor((seconds % 86400) / 3600), 'Hrs', 'ঘণ্টা', true],
    [Math.floor((seconds % 3600) / 60), 'Min', 'মিনিট', true],
    [seconds % 60, 'Sec', 'সেকেন্ড', true],
  ]
  return <span className="inline-flex flex-wrap gap-1.5">{units.filter((u) => u[3]).map(([v, en, bn], i) => (
    <span className="min-w-11 rounded-[10px] bg-[#3B82F6]/12 px-2 py-1.5 text-center" key={en}>
      <span className="block text-[15px] font-extrabold leading-tight text-[#1D4ED8] dark:text-sky-300">{bnDigits(i === 0 && days > 0 ? v : String(v).padStart(2, '0'), language)}</span>
      <span className="block text-[10px] font-bold text-[#64748B]">{tr(language, en, bn)}</span>
    </span>))}</span>
}
function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  // Android MCQExamScreen formats total minutes: "%02d:%02d" (mins, secs).
  const minutes = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}
function errorText(error: unknown, language: 'bn' | 'en'): string {
  return error instanceof Error ? error.message : tr(language, 'Something went wrong. Please try again.', 'কিছু সমস্যা হয়েছে। আবার চেষ্টা করুন।')
}
// Deadline persistence mirrors Android's saved remaining time: re-entering
// a session must not restart its timer. Keys use the maxbird_ prefix so
// the logout wipe in App.tsx removes them; values are only timestamps
// keyed by the server session ID.
function savedDeadline(key: string): number | null {
  try {
    const value = Number(sessionStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? value : null
  } catch { return null }
}
function storeDeadline(key: string, deadline: number | null): void {
  try {
    if (deadline == null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, String(deadline))
  } catch { /* private mode */ }
}
const mcqDeadlineKey = (sessionId: string) => `maxbird_model_test_mcq_deadline_${sessionId}`
const cqDeadlineKey = (sessionId: string) => `maxbird_model_test_cq_deadline_${sessionId}`

// Android uploads JPEG bytes with a .jpg presigned name; convert other
// image types instead of sending mismatched bytes as image/jpeg.
async function toJpegBlob(file: File): Promise<Blob> {
  if (file.type === 'image/jpeg') return file
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Image conversion is not available')
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) throw new Error('Image conversion failed')
    return blob
  } finally { bitmap.close() }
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
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [score, setScore] = useState<McqMinimalResult | null>(null)
  const [scorePopup, setScorePopup] = useState(false)
  const [pendingSave, setPendingSave] = useState<{ questionId: string; optionIndex: number } | null>(null)
  const finalSubmittedRef = useRef(false)
  const mcqTimeoutAttemptRef = useRef(0)
  const detailLoadSeqRef = useRef(0)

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
  const cqTimeoutAttemptRef = useRef(0)

  const [preResult, setPreResult] = useState<ModelTestPreResult | null>(null)
  const [publishTime, setPublishTime] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<ModelTestFeedback | null>(null)
  const [feedbackFilter, setFeedbackFilter] = useState<'ALL' | 'CORRECT' | 'WRONG' | 'UNATTEMPTED'>('ALL')

  const testsQuery = useQuery({
    queryKey: ['model-test-dashboard', 'ModelTest', dashboard?.programId, dashboard?.phaseId, dashboard?.subjectCode],
    enabled: Boolean(dashboard && stage === 'dashboard'),
    queryFn: () => fetchSubjectSpecificLessons({
      programId: dashboard!.programId, phaseId: dashboard!.phaseId,
      subjectId: dashboard!.subjectCode, contentType: 'ModelTest',
    }),
  })
  const classesQuery = useQuery({
    queryKey: ['model-test-dashboard', 'LiveClass', dashboard?.programId, dashboard?.phaseId, dashboard?.subjectCode],
    enabled: Boolean(dashboard && stage === 'dashboard'),
    queryFn: () => fetchSubjectSpecificLessons({
      programId: dashboard!.programId, phaseId: dashboard!.phaseId,
      subjectId: dashboard!.subjectCode, contentType: 'LiveClass',
    }),
  })

  const updateContext = useCallback((next: ModelTestContext) => {
    setContext(next)
    saveModelTestContext(next)
  }, [])

  const loadDetail = useCallback(async (nextContext: ModelTestContext) => {
    const seq = ++detailLoadSeqRef.current
    const isCurrent = () => detailLoadSeqRef.current === seq
    // Views replace: never show the previous test's exam/result/feedback.
    setInfo(null); setCompleted(false); setAttempts([])
    setMcqSolutionUrl(null); setCqSolutionUrl(null); setPdf(null)
    setMcqExam(null); setAnswers({}); setCurrentIndex(0)
    setDeadline(null); setRemaining(null); setScore(null); setScorePopup(false)
    setPendingSave(null); finalSubmittedRef.current = false
    setCqSession(null); setCqUploadInfo(null); setCqDeadline(null); setCqRemaining(null)
    setPagesByQuestion({}); setActiveQuestionId(''); cqFinalRef.current = false
    setPreResult(null); setPublishTime(null); setFeedback(null)
    setLoading(true); setError(''); setMessage('')
    try {
      const [infoResult, completionResult, attemptsResult] = await Promise.allSettled([
        fetchModelTestInfo(nextContext.modelTestId),
        checkModelTestCompletionStatus(nextContext.modelTestId, nextContext.lessonId),
        listRetakeModelTestSessions(nextContext.modelTestId),
      ])
      if (!isCurrent()) return
      if (infoResult.status === 'rejected') throw infoResult.reason
      let loadedInfo = infoResult.value
      if (!loadedInfo.stages?.length) {
        const stages = await fetchModelTestStages(nextContext.modelTestId).catch(() => [])
        if (!isCurrent()) return
        if (stages.length) loadedInfo = { ...loadedInfo, stages }
      }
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
      // Master solutions stay locked until the exam is completed/ended;
      // do not even fetch their URLs for upcoming/live tests.
      const endMs = parseModelTestDate(end, true)
      const solutionsUnlocked =
        !isModelTestLocked(nextContext) &&
        (effectivelyCompleted || (endMs != null && Date.now() > endMs))
      const [mcqUrl, cqUrl] = solutionsUnlocked
        ? await Promise.all([
            mcqStageId ? fetchMcqMasterSolutionUrl(mcqStageId).catch(() => null) : Promise.resolve(null),
            cqStageId ? fetchCqMasterSolutionUrl(cqStageId).catch(() => null) : Promise.resolve(null),
          ])
        : [null, null]
      if (!isCurrent()) return
      setMcqSolutionUrl(mcqUrl); setCqSolutionUrl(cqUrl)
    } catch (loadError) {
      if (isCurrent()) setError(errorText(loadError, language))
    } finally { if (isCurrent()) setLoading(false) }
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

  const locked = isModelTestLocked(context)
  const hasCq = Boolean(
    info?.stages?.some((item) => item.type?.toUpperCase() === 'CQ') ||
    info?.stage_grouping?.cq_grouping?.stages?.some((item) => item.type?.toUpperCase() === 'CQ') ||
    info?.stage_grouping?.cq_or_mcq_grouping?.stages?.some((item) => item.type?.toUpperCase() === 'CQ') ||
    (info?.cq_count ?? 0) > 0,
  )

  const startExam = async (isPractice: boolean) => {
    if (!context) return
    if (locked) {
      setError(tr(language, 'This model test is locked.', 'এই মডেল টেস্টটি লক করা আছে।'))
      return
    }
    if (!isPractice && status !== 'live') {
      setError(tr(language, 'The live exam is not active now.', 'লাইভ পরীক্ষা এখন চলছে না।'))
      return
    }
    setLoading(true); setError(''); setMessage('')
    try {
      const session = await createModelTestSession({ modelTestId: context.modelTestId, isPractice, lessonId: context.lessonId })
      const mcqSessionId = effectiveMcqSessionId(session)
      const cqSessionId = effectiveCqSessionId(session)
      if (!mcqSessionId) throw new Error(tr(language, 'MCQ session was not returned by server.', 'সার্ভার থেকে MCQ সেশন পাওয়া যায়নি।'))
      if (session.is_final_submitted === true) {
        if (!isPractice) { markModelTestCompletedLocally(context.modelTestId); setCompleted(true) }
        throw new Error(tr(language, 'This exam session is already submitted.', 'এই পরীক্ষার সেশন ইতিমধ্যে সাবমিট করা হয়েছে।'))
      }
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
      // Server expiry is authoritative even when already past (the timer
      // then timeout-submits); never grant a fresh duration past expiry.
      // Without expiry, a saved deadline prevents timer restart on resume.
      const nextDeadline =
        expiry ??
        savedDeadline(mcqDeadlineKey(mcqSessionId)) ??
        (durationMinutes ? Date.now() + durationMinutes * 60_000 : null)
      storeDeadline(mcqDeadlineKey(mcqSessionId), nextDeadline)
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
      setPendingSave((current) =>
        current?.questionId === questionId && current.optionIndex === optionIndex ? null : current)
      setError('')
    } catch (saveError) {
      setPendingSave({ questionId, optionIndex })
      setError(errorText(saveError, language))
    }
  }, [context?.mcqSessionId, language])

  const selectOption = (questionId: string, optionIndex: number) => {
    if (submitting || scorePopup || finalSubmittedRef.current) return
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
      storeDeadline(mcqDeadlineKey(context.mcqSessionId), null)
      const minimal = await fetchMcqResultMinimal(context.mcqSessionId).catch(() => null)
      setScore(minimal)
      // A practice attempt is not the real test: never persist or show
      // real completion for it.
      if (!context.isPractice) {
        markModelTestCompletedLocally(context.modelTestId)
        setCompleted(true)
      }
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
      // A failed timeout submit retries at most every 15s, not every tick.
      if (next <= 0 && Date.now() - mcqTimeoutAttemptRef.current >= 15_000) {
        mcqTimeoutAttemptRef.current = Date.now()
        void finishMcq(true)
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [deadline, finishMcq, stage])

  useEffect(() => {
    if (stage === 'mcq' && context?.mcqSessionId) {
      try {
        sessionStorage.setItem(`maxbird_model_test_index_${context.mcqSessionId}`, String(currentIndex))
      } catch { /* private mode */ }
    }
  }, [context?.mcqSessionId, currentIndex, stage])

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
    if (locked) { setError(tr(language, 'This model test is locked.', 'এই মডেল টেস্টটি লক করা আছে।')); return }
    let target =
      sessionId ||
      (context && !context.isPractice ? context.mcqSessionId : undefined) ||
      preResult?.stages.find((item) => item.type?.toUpperCase() === 'MCQ')?.sessionId
    if (!target && context) {
      // Completed detail opened fresh: the live MCQ session ID comes from
      // the pre-result stages, never from a practice attempt.
      const result = await fetchModelTestPreResult(context.modelTestId).catch(() => null)
      if (result) setPreResult(result)
      target = result?.stages.find((item) => item.type?.toUpperCase() === 'MCQ')?.sessionId
    }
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
    if (locked) { setError(tr(language, 'This model test is locked.', 'এই মডেল টেস্টটি লক করা আছে।')); return }
    setLoading(true); setError('')
    try {
      const liveMcqSessionId = !context.isPractice ? context.mcqSessionId : undefined
      const [result, published, minimal] = await Promise.all([
        fetchModelTestPreResult(context.modelTestId).catch(() => null),
        fetchModelTestResultPublishTime(context.modelTestId).catch(() => null),
        liveMcqSessionId ? fetchMcqResultMinimal(liveMcqSessionId).catch(() => null) : Promise.resolve(null),
      ])
      if (!result && !minimal) throw new Error(tr(language, 'Result is not available yet.', 'ফলাফল এখনো পাওয়া যায়নি।'))
      setPreResult(result); setPublishTime(published); setScore(minimal)
      if (!mcqSolutionUrl || !cqSolutionUrl) {
        const mcqStageId = info?.stages?.find((item) => item.type?.toUpperCase() === 'MCQ')?.id
          ?? info?.stage_grouping?.mcq_grouping?.stages?.[0]?.id
        const cqStageId = info?.stages?.find((item) => item.type?.toUpperCase() === 'CQ')?.id
          ?? info?.stage_grouping?.cq_grouping?.stages?.[0]?.id
        const [mcqUrl, cqUrl] = await Promise.all([
          mcqStageId ? fetchMcqMasterSolutionUrl(mcqStageId).catch(() => null) : Promise.resolve(null),
          cqStageId ? fetchCqMasterSolutionUrl(cqStageId).catch(() => null) : Promise.resolve(null),
        ])
        if (!mcqSolutionUrl) setMcqSolutionUrl(mcqUrl)
        if (!cqSolutionUrl) setCqSolutionUrl(cqUrl)
      }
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
      // On failure stay on the score popup instead of a dead MCQ view
      // whose final submit already happened.
      setStage((current) => {
        if (current === 'mcq') setScorePopup(true)
        return current
      })
      return
    }
    if (!context.cqSessionId) {
      setError(tr(language, 'CQ session was not returned by server.', 'সার্ভার থেকে CQ সেশন পাওয়া যায়নি।'))
      setScorePopup(true)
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
        if (session.isFinalSubmitted === true) {
          markModelTestCompletedLocally(context.modelTestId)
          setCompleted(true)
          await loadResult()
          return
        }
        const cqStageId = info?.stages?.find((item) => item.type?.toUpperCase() === 'CQ')?.id
          ?? info?.stage_grouping?.cq_grouping?.stages?.[0]?.id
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
        // Server deadline wins even when past; otherwise resume the saved
        // deadline instead of granting writing+upload time again.
        const nextDeadline =
          serverDeadline ??
          savedDeadline(cqDeadlineKey(context.cqSessionId)) ??
          (durationMinutes ? Date.now() + durationMinutes * 60_000 : null)
        storeDeadline(cqDeadlineKey(context.cqSessionId), nextDeadline)
        setCqDeadline(nextDeadline)
        setCqRemaining(nextDeadline ? Math.max(0, Math.ceil((nextDeadline - Date.now()) / 1000)) : null)
        cqFinalRef.current = false
        setStage('live-cq')
      }
    } catch (cqError) { setError(errorText(cqError, language)); setScorePopup(true) }
    finally { setLoading(false) }
  }

  const finalSubmitCq = useCallback(async (isTimeout = false) => {
    if (!context?.cqSessionId || cqFinalRef.current) return
    cqFinalRef.current = true
    setSubmitting(true); setError(''); setFinalDialog(false)
    try {
      await finalSubmitCqSession(context.cqSessionId, isTimeout)
    } catch (submitError) {
      cqFinalRef.current = false
      setError(errorText(submitError, language))
      setSubmitting(false)
      return
    }
    // Server confirmed the final submit: never offer it again, even if
    // the result fetch that follows fails.
    storeDeadline(cqDeadlineKey(context.cqSessionId), null)
    markModelTestCompletedLocally(context.modelTestId)
    setCompleted(true)
    setSubmitting(false)
    await loadResult()
    setStage((current) => {
      if (current !== 'result') {
        setMessage(tr(language, 'Submitted. The result is not available yet.', 'সাবমিট হয়েছে। ফলাফল এখনো পাওয়া যায়নি।'))
        return 'detail'
      }
      return current
    })
  }, [context, language])

  useEffect(() => {
    if (!['live-cq', 'cq-dashboard', 'cq-page'].includes(stage) || cqDeadline == null) return
    const tick = () => {
      const next = Math.max(0, Math.ceil((cqDeadline - Date.now()) / 1000))
      setCqRemaining(next)
      if (next <= 0 && Date.now() - cqTimeoutAttemptRef.current >= 15_000) {
        cqTimeoutAttemptRef.current = Date.now()
        void finalSubmitCq(true)
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [cqDeadline, finalSubmitCq, stage])

  const accent = dashboard?.subjectColor && /^#[0-9a-f]{6}$/i.test(dashboard.subjectColor) ? dashboard.subjectColor : '#0072EC'

  const header = (title: string, back?: () => void) => (
    <div className="mb3-header mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {back && <button aria-label={tr(language, 'Back', 'পেছনে')} className="mb3-icon-btn ghost-btn shrink-0 !rounded-full !p-2.5" onClick={back} type="button"><ArrowLeft size={19} /></button>}
        <h2 className="font-display min-w-0 truncate text-xl font-extrabold sm:text-2xl" title={title}>{title}</h2>
      </div>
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
    <ModalPortal>
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <div className="mb3-card surface flex max-h-[94dvh] w-full max-w-5xl flex-col rounded-[1.75rem] p-4 shadow-2xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="font-display min-w-0 flex-1 truncate text-lg font-extrabold">{pdf.title}</h3>
          <div className="flex shrink-0 gap-2">
            <a className="ghost-btn whitespace-nowrap px-3 sm:px-4" href={pdf.url} rel="noreferrer" target="_blank">{tr(language, 'Open in new tab', 'নতুন ট্যাবে খুলুন')}</a>
            <button aria-label="Close" className="ghost-btn !rounded-full !p-2.5" onClick={() => setPdf(null)} type="button"><X size={18} /></button>
          </div>
        </div>
        <InlinePdfViewer className="min-h-[70vh] flex-1 rounded-2xl" title={pdf.title} url={pdf.url} />
      </div>
    </div>
    </ModalPortal>
  )

  if (stage === 'dashboard' && dashboard) {
    const tests = testsQuery.data ?? []
    const classes = classesQuery.data ?? []
    const activeQuery = tab === 'model' ? testsQuery : classesQuery
    const statusBadge = (item: StudentLessonItem): [string, string] => {
      const itemStatus = dashboardModelTestStatus(item, now)
      return itemStatus === 'live' ? [tr(language, '🔴 Live Exam', '🔴 লাইভ এক্সাম'), 'bg-[#EF4444]/15 text-[#DC2626] dark:text-[#FCA5A5]']
        : itemStatus === 'completed' ? [tr(language, 'Completed', 'সম্পন্ন'), 'bg-[#10B981]/12 text-[#059669] dark:text-[#6EE7B7]']
        : itemStatus === 'missed' ? [tr(language, 'Recorded Exam', 'রেকর্ড এক্সাম'), 'bg-[#64748B]/12 text-[#475569] dark:text-[#CBD5E1]']
        : [tr(language, 'Upcoming Exam', 'আপকামিং এক্সাম'), 'bg-[#7C3AED]/12 text-[#7C3AED] dark:text-[#C4B5FD]']
    }
    return (
      <section>
        {header(dashboard.subjectTitle?.trim() ? dashboard.subjectTitle : tr(language, 'Model Tests', 'মডেল টেস্ট'), onClose)}
        {notices}
        <div className="mb-5 grid grid-cols-3 gap-2 sm:gap-3">
          {([
            ['animated', tr(language, 'Animated', 'অ্যানিমেটেড'), MonitorPlay, '#8B5CF6'],
            ['quiz', tr(language, 'Quiz', 'কুইজ'), ListChecks, '#10B981'],
            ['smart-notes', tr(language, 'Smart Notes', 'ই-বুক'), BookOpenText, '#F59E0B'],
          ] as const).map(([kind, label, Icon, iconColor]) => (
            <button className="mb3-card surface min-w-0 rounded-2xl p-3 text-sm font-extrabold shadow-sm transition hover:-translate-y-0.5 sm:p-4 sm:text-base" key={kind}
              onClick={() => onShortcut ? onShortcut(kind) : setMessage(tr(language, 'Open a chapter from Courses to use this.', 'এটি ব্যবহার করতে কোর্স থেকে একটি অধ্যায় খুলুন।'))} type="button">
              <span aria-hidden className="mx-auto mb-2 grid h-9 w-9 place-items-center rounded-full" style={{ background: `${iconColor}1F`, color: iconColor }}><Icon size={18} strokeWidth={2.2} /></span>{label}
            </button>
          ))}
        </div>
        <div className="mb3-segmented surface mb-5 grid grid-cols-2 rounded-2xl p-1.5">
          <button className={`mb3-btn min-w-0 truncate rounded-xl px-3 py-3 font-extrabold sm:px-4 ${tab === 'model' ? 'text-white' : ''}`} onClick={() => setTab('model')} style={tab === 'model' ? { backgroundColor: accent } : undefined} type="button">
            {tests.length > 0 ? tr(language, `Model Tests (${tests.length})`, `মডেল টেস্ট (${bnDigits(tests.length, language)})`) : tr(language, 'Model Tests', 'মডেল টেস্ট')}
          </button>
          <button className={`mb3-btn min-w-0 truncate rounded-xl px-3 py-3 font-extrabold sm:px-4 ${tab === 'class' ? 'text-white' : ''}`} onClick={() => setTab('class')} style={tab === 'class' ? { backgroundColor: accent } : undefined} type="button">
            {classes.length > 0 ? tr(language, `Classes (${classes.length})`, `ক্লাস (${bnDigits(classes.length, language)})`) : tr(language, 'Classes', 'ক্লাস')}
          </button>
        </div>
        {activeQuery.isLoading ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">{tab === 'model' ? tr(language, 'Loading model tests…', 'মডেল টেস্ট লোড হচ্ছে…') : tr(language, 'Loading classes…', 'ক্লাস লোড হচ্ছে…')}</div>
        ) : activeQuery.isError ? (
          <div className="surface rounded-[2rem] p-8 text-center">
            <p className="font-bold text-rose-500">{errorText(activeQuery.error, language)}</p>
            <button className="primary-btn mx-auto mt-4 !w-auto px-6" onClick={() => void activeQuery.refetch()} type="button">{tr(language, 'Retry', 'আবার চেষ্টা করুন')}</button>
          </div>
        ) : tab === 'model' ? (
          tests.length ? <div className="grid gap-4 md:grid-cols-2">
            {tests.map((item) => (
              <button className="mb3-card surface rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl" key={item.id}
                onClick={() => openDetail(modelTestContextFromLesson(item, {
                  programId: dashboard.programId, phaseId: dashboard.phaseId, subjectCode: dashboard.subjectCode,
                  subjectTitle: dashboard.subjectTitle, subjectColor: dashboard.subjectColor,
                }))} type="button">
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex flex-wrap gap-2">
                    {(() => { const [label, badgeClass] = statusBadge(item); return <span className={`rounded-lg px-2.5 py-1 text-xs font-extrabold ${badgeClass}`}>{label}</span> })()}
                    {isLessonLocked(item) && <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-extrabold text-amber-700 dark:text-amber-300">{tr(language, 'Locked', 'লক করা')}</span>}
                  </span>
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
              const itemLocked = isLessonLocked(item)
              return (
                <button aria-disabled={itemLocked} className={`mb3-card surface rounded-[1.5rem] p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-xl ${itemLocked ? 'opacity-70' : ''}`} key={item.id}
                  onClick={() => itemLocked
                    ? setMessage(tr(language, 'This class is locked.', 'এই ক্লাসটি লক করা আছে।'))
                    : onOpenClassLesson ? onOpenClassLesson(item) : setMessage(tr(language, 'Open this class from Courses.', 'কোর্স থেকে এই ক্লাসটি খুলুন।'))} type="button">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex flex-wrap gap-2">
                      <span className={`rounded-lg px-2.5 py-1 text-xs font-extrabold ${isLessonLiveNow(item) ? 'bg-[#EF4444]/12 text-[#DC2626]' : isLessonUpcoming(item) ? 'bg-[#0284C7]/12 text-[#0284C7]' : 'bg-[#3B82F6]/12 text-[#1D4ED8] dark:text-sky-300'}`}>{label}</span>
                      {itemLocked && <span className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-extrabold text-amber-700 dark:text-amber-300">{tr(language, 'Locked', 'লক করা')}</span>}
                    </span>
                    <span className="muted text-xs font-bold">{formatDate(item.start_time ?? item.live_class?.start_time, language)}</span>
                  </span>
                  <span className="mt-3 line-clamp-2 block font-display text-lg font-extrabold">{item.title || tr(language, 'Lecture Class', 'লেকচার ক্লাস')}</span>
                  <span className="mt-4 flex items-center justify-between font-bold" style={{ color: accent }}>{itemLocked ? tr(language, 'Locked', 'লক করা') : tr(language, 'Open Class', 'ক্লাস দেখুন')}<ChevronRight size={19} /></span>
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
      : tr(language, 'Starts In', 'পরীক্ষা শুরু হতে বাকি')
    return (
      <section>
        {header(info?.title || context.title || tr(language, 'Exam Details', 'পরীক্ষার বিবরণ'), dashboard ? () => setStage('dashboard') : onClose)}
        {notices}
        {locked && (
          <p className="mb-5 rounded-2xl bg-amber-500/12 p-4 font-bold text-amber-700 dark:text-amber-300">
            {tr(language, 'This model test is locked. Enrol to unlock the live and practice tests.', 'এই মডেল টেস্টটি লক করা আছে। লাইভ ও প্র্যাকটিস টেস্ট আনলক করতে এনরোল করুন।')}
          </p>
        )}
        {!info && !loading && (
          <div className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8">
            <p className="muted font-semibold">
              {context.startTime
                ? `${formatDate(context.startTime, language)}${context.endTime ? ` — ${formatDate(context.endTime, language)}` : ''}`
                : tr(language, 'Schedule will be announced soon', 'পরীক্ষার সময়সূচি শীঘ্রই জানানো হবে')}
            </p>
            <button className="primary-btn mt-5 !w-auto px-6" onClick={() => void loadDetail(context)} type="button">
              {tr(language, 'Retry', 'আবার চেষ্টা করুন')}
            </button>
          </div>
        )}
        {info && (
          <div className="space-y-5">
            <div className={`rounded-[2rem] border p-6 shadow-sm sm:p-8 ${status === 'live' ? 'border-rose-400/50 bg-rose-500/10' : status === 'completed' ? 'border-emerald-400/50 bg-emerald-500/10' : 'surface'}`}>
              <h3 className="font-display text-2xl font-extrabold">{banner}</h3>
              <p className="muted mt-2 font-semibold">
                {status === 'live' ? tr(language, 'Complete the live test within time. CQ sheets auto-submit when time ends.', 'নির্ধারিত সময়ে লাইভ টেস্টটি সম্পন্ন করুন। সময় শেষ হলে CQ উত্তরপত্র স্বয়ংক্রিয়ভাবে জমা হবে।')
                  : status === 'completed' ? tr(language, 'You already attended this live exam. View your result & MCQ answers below, or take a practice test anytime.', 'আপনি ইতিমধ্যে এই লাইভ পরীক্ষায় অংশ নিয়েছেন। নিচে ফলাফল ও MCQ সমাধান দেখুন বা প্র্যাকটিস টেস্ট দিন।')
                  : status === 'missed' ? tr(language, 'Missed the live test? No worries — practice unlimited times below.', 'লাইভ টেস্ট মিস করলেও চিন্তা নেই! নিচে আনলিমিটেড প্র্যাকটিস টেস্ট দিন।')
                  : startMs ? `${formatDate(info.start_time ?? context.startTime, language)}${endMs ? ` — ${formatDate(info.end_time ?? context.endTime, language)}` : ''}`
                  : tr(language, 'Schedule will be announced soon', 'পরীক্ষার সময়সূচি শীঘ্রই জানানো হবে')}
              </p>
              {status === 'upcoming' && startMs != null && (
                <p className="surface-2 mt-4 rounded-xl px-4 py-3 text-center font-extrabold">{tr(language, 'Waiting for exam to start', 'পরীক্ষা শুরুর অপেক্ষায়')}</p>
              )}
              {countdownSeconds != null && (status === 'live' || status === 'upcoming') && (
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  {status === 'live' && <span className="inline-flex items-center gap-2 font-extrabold"><Clock3 size={18} /> {tr(language, 'Time left before exam ends', 'লাইভ পরীক্ষা শেষ হতে বাকি')}</span>}
                  <CountdownBoxes language={language} seconds={countdownSeconds} />
                </div>
              )}
              {status === 'live' && (
                <button className="primary-btn mt-5 !w-auto px-7 disabled:opacity-50" disabled={loading || locked} onClick={() => void startExam(false)} type="button">
                  {loading ? tr(language, 'Preparing live session...', 'লাইভ সেশন প্রস্তুত হচ্ছে...') : tr(language, '🔴 Start Live Test', '🔴 লাইভ টেস্ট শুরু করুন')}
                </button>
              )}
              {status === 'completed' && (
                <div className="mt-5 flex flex-wrap gap-3">
                  <button className="primary-btn !w-auto px-6 disabled:opacity-50" disabled={loading || locked} onClick={() => void loadResult()} type="button">{tr(language, 'View Overall Result', 'সার্বিক ফলাফল দেখুন')}</button>
                  <button className="ghost-btn disabled:opacity-50" disabled={loading || locked} onClick={() => void loadFeedback()} type="button">{tr(language, 'MCQ Answers & Solutions', 'MCQ উত্তর ও ব্যাখ্যা')}</button>
                </div>
              )}
            </div>

            {status !== 'missed' && (
              <div className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8">
                <h3 className="font-display text-xl font-extrabold">{tr(language, 'Test Rules', 'টেস্টের নিয়মাবলী')}</h3>
                <ul className="muted mt-3 list-disc space-y-2 pl-5 font-semibold">
                  <li>{tr(language, 'The live exam can only be taken once.', 'পরীক্ষা শুধুমাত্র একবারই দেওয়া যাবে।')}</li>
                  <li>{tr(language, 'Extra time is provided to upload CQ answer sheet photos.', 'CQ পরীক্ষার উত্তরের ছবি আপলোডের জন্য অতিরিক্ত সময় পাওয়া যাবে।')}</li>
                </ul>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="surface rounded-[2rem] p-6 shadow-sm">
                <h3 className="font-display text-xl font-extrabold">MCQ</h3>
                <p className="muted mt-2 font-semibold">
                  {info.mcq_count != null ? tr(language, `${info.mcq_count} Questions`, `${bnDigits(info.mcq_count, language)}টি প্রশ্ন`) : tr(language, 'Question count not returned', 'প্রশ্নের সংখ্যা পাওয়া যায়নি')}
                  {info.mcq_duration_minutes != null ? ` • ${tr(language, `${info.mcq_duration_minutes} min`, `সময় ${bnDigits(info.mcq_duration_minutes, language)} মিনিট`)}` : ''}
                </p>
                {mcqSolutionUrl && <button className="ghost-btn mt-4" onClick={() => setPdf({ title: `${info.title || tr(language, 'Model Test', 'মডেল টেস্ট')} - ${tr(language, 'MCQ Solution', 'বহুনির্বাচনি সমাধান')}`, url: mcqSolutionUrl })} type="button">{tr(language, 'Master Solution', 'মাস্টার সল্যুশন')}</button>}
              </div>
              <div className="surface rounded-[2rem] p-6 shadow-sm">
                <h3 className="font-display text-xl font-extrabold">CQ</h3>
                <p className="muted mt-2 font-semibold">
                  {info.cq_count != null ? tr(language, `${info.cq_count} Questions`, `${bnDigits(info.cq_count, language)}টি প্রশ্ন`) : hasCq ? tr(language, 'Question count not returned', 'প্রশ্নের সংখ্যা পাওয়া যায়নি') : tr(language, 'Not included in this test', 'এই টেস্টে নেই')}
                  {info.cq_duration_minutes != null ? ` • ${(() => { const m = info.cq_duration_minutes; const dur = m >= 60 ? (m % 60 > 0 ? tr(language, `${Math.floor(m / 60)}h ${m % 60}m`, `${bnDigits(Math.floor(m / 60), language)} ঘণ্টা ${bnDigits(m % 60, language)} মিনিট`) : tr(language, `${Math.floor(m / 60)}h`, `${bnDigits(Math.floor(m / 60), language)} ঘণ্টা`)) : tr(language, `${m} min`, `${bnDigits(m, language)} মিনিট`); return language === 'bn' ? `সময় ${dur}` : dur })()}` : ''}
                </p>
                {cqSolutionUrl && <button className="ghost-btn mt-4" onClick={() => setPdf({ title: `${info.title || tr(language, 'Model Test', 'মডেল টেস্ট')} - ${tr(language, 'CQ Solution', 'সৃজনশীল সমাধান')}`, url: cqSolutionUrl })} type="button">{tr(language, 'Master Solution', 'মাস্টার সল্যুশন')}</button>}
              </div>
            </div>

            {(info.hierarchy?.length || info.subjects?.length) ? (
              <details className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8">
                <summary className="cursor-pointer font-display text-xl font-extrabold">{tr(language, 'Included Syllabus:', 'অন্তর্ভুক্ত সিলেবাস:')}
                  <span className="muted mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm font-bold">
                    <span>{tr(language, 'Subjects', 'বিষয়')}: {tr(language, `${info.hierarchy?.length || info.subjects?.length || 0}`, `${bnDigits(info.hierarchy?.length || info.subjects?.length || 0, language)}টি`)}</span>
                    <span>{tr(language, 'Chapters', 'অধ্যায়')}: {tr(language, `${info.hierarchy?.reduce((sum, subject) => sum + (subject.chapters?.length ?? 0), 0) ?? 0}`, `${bnDigits(info.hierarchy?.reduce((sum, subject) => sum + (subject.chapters?.length ?? 0), 0) ?? 0, language)}টি`)}</span>
                  </span>
                </summary>
                <div className="mt-4 space-y-4">
                  {(info.hierarchy?.length ? info.hierarchy : info.subjects?.map((subject) => ({ code: subject.code, display_bn: subject.display_bn, chapters: [] })) ?? []).map((subject, index) => (
                    <div key={`${subject.code}-${index}`}>
                      <h4 className="font-extrabold">{subject.display_bn || subject.code}</h4>
                      {'chapters' in subject && subject.chapters?.length ? (
                        <ul className="muted mt-2 list-disc space-y-1 pl-5">
                          {subject.chapters.map((chapter) => <li key={chapter.id}>{chapter.name || tr(language, `Chapter ${chapter.no ?? ''}`, `অধ্যায় ${bnDigits(chapter.no ?? '', language)}`)}</li>)}
                        </ul>
                      ) : <p className="muted mt-2">{tr(language, '• Chapter-wise full model test', '• অধ্যায়ভিত্তিক পূর্ণাঙ্গ মডেল টেস্ট')}</p>}
                    </div>
                  ))}
                </div>
              </details>
            ) : null}

            <div className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Practice Test', 'প্র্যাকটিস টেস্ট')}</h3>
              <p className="muted mt-2 font-semibold">{tr(language, 'Take unlimited practice attempts anytime', 'যতবার খুশি প্র্যাকটিস টেস্ট দিতে পারবেন (আনলিমিটেড)')}</p>
              <button className="primary-btn mt-4 !w-auto px-6 disabled:opacity-50" disabled={loading || locked} onClick={() => void startExam(true)} type="button">
                {loading ? tr(language, 'Starting practice...', 'প্র্যাকটিস সেশন তৈরি হচ্ছে...') : tr(language, 'Start Practice Test', 'প্র্যাকটিস টেস্ট শুরু করুন')}
              </button>
              <p className="mt-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 font-semibold text-amber-800 dark:text-amber-200">
                {tr(language, 'Practice tests include MCQ with instant feedback. Join the scheduled live test for CQ submission and review.', 'প্র্যাকটিস টেস্টে শুধু MCQ ও ফিডব্যাক পাবেন। CQ উত্তরপত্র জমা ও রিভিউয়ের জন্য নির্ধারিত সময়ে লাইভ টেস্ট দিন।')}
              </p>
              {attempts.length > 0 && (
                <div className="mt-5 space-y-3">
                  {attempts.map((attempt) => (
                    <div className="surface-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4" key={`${attempt.sessionId}-${attempt.attemptNumber}`}>
                      <span className="font-bold">{tr(language, `Practice Test ${attempt.attemptNumber}`, `প্র্যাকটিস টেস্ট ${bnDigits(attempt.attemptNumber, language)}`)}
                        {attempt.startTime ? <span className="muted block text-sm">{formatDate(attempt.startTime, language)}</span> : null}
                        <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-extrabold ${attempt.isCompleted ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300' : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'}`}>
                          {attempt.isCompleted ? tr(language, 'Completed', 'সম্পন্ন') : tr(language, 'In progress', 'চলমান')}
                        </span>
                      </span>
                      <button className="ghost-btn disabled:opacity-50" disabled={loading || locked || attempt.isCompleted === false} onClick={() => {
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
    const answeredCount = mcqExam.questions.filter((item) => answers[item.id] != null).length
    return (
      <section>
        {header(mcqExam.title || info?.title || tr(language, 'Model Test', 'মডেল টেস্ট'), () => setExitDialog(true))}
        {notices}
        <div className="surface rounded-[2rem] p-5 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-extrabold">{bnDigits(currentIndex + 1, language)}/{bnDigits(mcqExam.questions.length, language)}</span>
            <span className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-display font-extrabold ${remaining != null && remaining <= 120 ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300' : 'bg-sky-500/12 text-[#0284C7]'}`}>
              <Clock3 size={18} /> {remaining == null ? '--:--' : bnDigits(formatTimer(remaining), language)}
            </span>
            <button className="ghost-btn !px-3 !py-2" onClick={() => setPaletteOpen((value) => !value)} type="button">{tr(language, 'View All', 'সবগুলো')}</button>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-500/15">
            <div className="h-full bg-gradient-to-r from-[#0284C7] to-[#10B981] transition-all" style={{ width: `${mcqExam.questions.length ? ((currentIndex + 1) / mcqExam.questions.length) * 100 : 0}%` }} />
          </div>
          {question && (
            <div className="mt-7">
              <p className="font-display text-sm font-extrabold text-[#0284C7]">{tr(language, `Question ${bnDigits(currentIndex + 1, language)}:`, `প্রশ্ন ${bnDigits(currentIndex + 1, language)}:`)}</p>
              <div className="mt-2 font-display text-xl font-extrabold leading-relaxed"><RichContent text={question.title} /></div>
              <div className="mt-6 grid gap-3">
                {question.options.map((option) => {
                  const selected = answers[question.id] === option.index
                  return (
                    <button className={`flex items-start gap-3 rounded-2xl border-2 p-4 text-left font-semibold transition disabled:opacity-60 ${selected ? 'border-[#0284C7] bg-sky-500/12' : 'border-slate-500/15 hover:border-sky-400/50'}`}
                      disabled={submitting || scorePopup} key={option.index} onClick={() => selectOption(question.id, option.index)} type="button">
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-extrabold ${selected ? 'bg-[#0284C7] text-white' : 'bg-sky-500/12 text-[#0284C7]'}`}>
                        {language === 'bn' ? indexToBengaliLetter(option.index) : indexToEnglishLetter(option.index)}
                      </span>
                      <span className="min-w-0 flex-1"><RichContent text={option.text} /></span>
                    </button>
                  )
                })}
              </div>
              {!question.options.length && (
                <p className="mt-6 rounded-2xl bg-amber-500/10 p-4 font-bold text-amber-700 dark:text-amber-300">
                  {tr(language, 'Options were not returned for this question.', 'এই প্রশ্নের অপশন পাওয়া যায়নি।')}
                </p>
              )}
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
                    {submitting ? tr(language, 'Submitting...', 'জমা হচ্ছে...') : tr(language, 'Submit', 'সাবমিট করুন')}
                  </button>
                )}
              </div>
              {paletteOpen && (
              <div className="mt-7">
                <p className="font-display font-extrabold">{tr(language, `All Questions (${mcqExam.questions.length})`, `সবগুলো প্রশ্ন (${bnDigits(mcqExam.questions.length, language)})`)} <span className="muted text-sm">· {bnDigits(answeredCount, language)}/{bnDigits(mcqExam.questions.length, language)} {tr(language, 'answered', 'উত্তর দেওয়া')}</span></p>
                <div className="muted mt-2 flex flex-wrap gap-4 text-sm font-bold">
                  <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#10B981]" />{tr(language, 'Answered', 'উত্তর দেওয়া')}</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#3B82F6]" />{tr(language, 'Current', 'বর্তমান')}</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#E2E8F0] dark:bg-[#334155]" />{tr(language, 'Unanswered', 'উত্তরহীন')}</span>
                </div>
                <div className="mt-3 grid max-h-[340px] grid-cols-5 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-8 lg:grid-cols-10">
                  {mcqExam.questions.map((item, index) => (
                    <button aria-label={`${index + 1}`} className={`grid aspect-square place-items-center rounded-full font-extrabold ${index === currentIndex ? 'border-2 border-[#1D4ED8] bg-[#3B82F6] text-white' : answers[item.id] != null ? 'bg-[#10B981] text-white' : 'bg-[#F1F5F9] dark:bg-[#1E293B]'}`}
                      key={item.id} onClick={() => { setCurrentIndex(index); setPaletteOpen(false) }} type="button">{bnDigits(index + 1, language)}</button>
                  ))}
                </div>
              </div>
              )}
            </div>
          )}
        </div>
        {exitDialog && (
          <ModalPortal>
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm" onClick={() => setExitDialog(false)}>
            <div className="surface w-full max-w-md rounded-[1.75rem] p-6 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-500/12 text-amber-500"><XCircle size={30} /></span>
              <h3 className="font-display mt-3 text-xl font-extrabold">{tr(language, 'Leave this exam?', 'তুমি কি পরীক্ষা ছেড়ে যেতে চাও?')}</h3>
              <p className="muted mt-2 font-semibold">{tr(language, 'Leaving now may lose your current progress and leave the test incomplete.', 'এখন পরীক্ষা থেকে বের হয়ে গেলে তোমার বর্তমান অগ্রগতি হারিয়ে যেতে পারে এবং টেস্ট অসম্পূর্ণ থাকবে।')}</p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button className="px-4 py-2 font-extrabold text-rose-600" onClick={() => { setExitDialog(false); setStage('detail') }} type="button">{tr(language, 'Yes, Exit', 'হ্যাঁ, বের হও')}</button>
                <button className="primary-btn !w-auto px-6" onClick={() => setExitDialog(false)} type="button">{tr(language, 'Stay', 'পরীক্ষায় থাকো')}</button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
        {scorePopup && (
          <ModalPortal>
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-7 text-center shadow-2xl">
              <span className="mx-auto grid h-[72px] w-[72px] place-items-center rounded-full bg-gradient-to-br from-[#10B981] to-[#059669] text-white"><Trophy size={38} /></span>
              <h3 className="font-display mt-3 text-2xl font-extrabold">{tr(language, 'MCQ Test Score', 'MCQ টেস্টের স্কোর')}</h3>
              {score ? <p className="mt-3 font-display text-4xl font-extrabold text-[#10B981]">{bnDigits(score.correct, language)} / {bnDigits(score.total, language)}</p>
                : <p className="muted mt-3 font-bold">{tr(language, 'Score is not available yet.', 'স্কোর এখনো পাওয়া যায়নি।')}</p>}
              {hasCq && <p className="muted mt-3 font-semibold">{context.isPractice
                ? tr(language, 'Your practice MCQ test is complete! You can now review the CQ questions.', 'তোমার প্র্যাকটিস MCQ টেস্ট সম্পন্ন হয়েছে! এবার CQ প্রশ্নগুলো দেখে নিতে পারো।')
                : tr(language, 'Your main MCQ test has been submitted. Get ready to upload your CQ answers.', 'তোমার মেইন MCQ টেস্ট সফলভাবে জমা হয়েছে। এখন CQ উত্তর আপলোড করার জন্য প্রস্তুত হও।')}</p>}
              <button className="primary-btn mt-6 disabled:opacity-50" disabled={loading} onClick={() => void afterScore()} type="button">
                {hasCq ? (context.isPractice ? tr(language, 'View CQ Questions', 'CQ প্রশ্নগুলো পড়ো') : tr(language, 'Upload CQ Answers', 'CQ উত্তর আপলোড করো'))
                  : context.isPractice ? tr(language, 'View Feedback', 'ফিডব্যাক দেখো') : tr(language, 'View Overall Result', 'সার্বিক ফলাফল দেখুন')}
              </button>
            </div>
          </div>
          </ModalPortal>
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
          {tr(language, 'This test is for practice only — answer sheets cannot be uploaded. Take the live model test during the scheduled window for CQ evaluation.', 'এই টেস্টটি তুমি শুধু প্র্যাকটিসের জন্য দিতে পারবে এবং উত্তরপত্র সাবমিট করতে পারবে না। CQ উত্তরপত্র সাবমিট ও মূল্যায়নের জন্য নির্ধারিত সময়ে মূল মডেল টেস্ট দিতে হবে।')}
        </p>
        <div className="space-y-5">
          {cqSession.questions.map((question, index) => (
            <article className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8" key={question.id}>
              <h3 className="font-display text-xl font-extrabold">{tr(language, `Creative Question ${index + 1}`, `সৃজনশীল প্রশ্ন ${bnDigits(index + 1, language)}`)}</h3>
              <div className="mt-4 leading-relaxed"><RichContent text={question.stimulus} /></div>
              <div className="mt-5 space-y-3">
                {question.subQuestions.map((sub) => (
                  <div className="surface-2 rounded-2xl p-4" key={sub.key}>
                    <span className="font-extrabold">({sub.key}) </span><span>{sub.question.replace(/\$/g, '')}</span>
                    {sub.marks != null && <span className="muted ml-2 font-bold">{bnDigits(Math.trunc(sub.marks), language)} {tr(language, 'marks', 'নম্বর')}</span>}
                  </div>
                ))}
              </div>
            </article>
          ))}
          {!cqSession.questions.length && <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'No CQ questions found', 'কোনো CQ প্রশ্ন পাওয়া যায়নি')}</div>}
        </div>
        <button className="primary-btn mt-6 !w-auto px-7" onClick={() => setPracticeFinishDialog(true)} type="button">{tr(language, 'Finish Test', 'টেস্ট শেষ করো')}</button>
        {practiceFinishDialog && (
          <ModalPortal>
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-7 text-center shadow-2xl">
              <CheckCircle2 className="mx-auto text-emerald-500" size={44} />
              <h3 className="font-display mt-3 text-2xl font-extrabold">{tr(language, 'Practice Complete!', 'প্র্যাকটিস টেস্ট সমাপ্ত!')}</h3>
              <p className="muted mt-2 font-semibold">{tr(language, 'Thank you for taking the practice test! View your MCQ answers and detailed explanations now.', 'প্র্যাকটিস টেস্ট দেওয়ার জন্য ধন্যবাদ! এখন তোমার MCQ উত্তর ও বিস্তারিত ব্যাখ্যা দেখো।')}</p>
              <button className="primary-btn mt-6 disabled:opacity-50" disabled={loading} onClick={() => { setPracticeFinishDialog(false); void loadFeedback(context.mcqSessionId) }} type="button">
                {tr(language, 'View Feedback', 'ফিডব্যাক দেখো')}
              </button>
            </div>
          </div>
          </ModalPortal>
        )}
      </section>
    )
  }

  if ((stage === 'live-cq' || stage === 'cq-dashboard' || stage === 'cq-page') && context && cqSession) {
    const uniqueCode = cqSession.uCode || cqSession.questions.find((question) => question.uCode)?.uCode
    const uploadedCount = cqSession.questions.filter((question) =>
      (pagesByQuestion[question.id] ?? []).some((page) => page.status === 'successful')).length
    const activeQuestion = cqSession.questions.find((question) => question.id === activeQuestionId)
    const activePages = activeQuestionId ? pagesByQuestion[activeQuestionId] ?? [] : []

    const addFiles = (files: FileList | null) => {
      if (!files || !activeQuestionId || submitting || cqSession.isFinalSubmitted) return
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
      if (submitting || cqSession.isFinalSubmitted) return
      setPagesByQuestion((current) => ({
        ...current,
        [activeQuestionId]: (current[activeQuestionId] ?? []).filter((page) => page.pageNo !== pageNo).map((page, index) => ({ ...page, pageNo: index + 1 })),
      }))
    }
    const uploadPages = async () => {
      if (!activeQuestionId || submitting) return
      if (cqSession.isFinalSubmitted) {
        setError(tr(language, 'This CQ session is already submitted.', 'এই CQ সেশন ইতিমধ্যে সাবমিট করা হয়েছে।'))
        return
      }
      // Removing every saved page must clear them on the server too
      // (Android sends an empty given_answers list), not just locally.
      if (!activePages.length && !(cqSession.uploadedPages[activeQuestionId]?.length)) {
        setStage('cq-dashboard')
        return
      }
      const examId = cqSession.examId
      if (activePages.some((page) => page.file && !page.fileId) && !examId) {
        setError(tr(language, 'CQ exam ID was not returned by server.', 'সার্ভার থেকে CQ পরীক্ষার ID পাওয়া যায়নি।'))
        return
      }
      setSubmitting(true); setError('')
      const markPages = (pages: LocalPage[]) =>
        setPagesByQuestion((current) => ({ ...current, [activeQuestionId]: pages }))
      try {
        const now = new Date()
        const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}-${String(now.getMinutes()).padStart(2, '0')}-${String(now.getSeconds()).padStart(2, '0')}`
        const newPages = activePages.filter((page) => page.file && !page.fileId)
        const presigned = newPages.length
          ? await fetchPreSignedUrlList({ examId: examId!, modelTestId: context.modelTestId, fileNames: newPages.map((page) => `${stamp}_pg${page.pageNo}`) })
          : []
        if (presigned.length < newPages.length) throw new Error(tr(language, 'Upload links were not returned for every page.', 'প্রতিটি পৃষ্ঠার আপলোড লিংক পাওয়া যায়নি।'))
        let presignedIndex = 0
        const updated: LocalPage[] = []
        for (const page of activePages) {
          if (page.fileId) {
            updated.push({ ...page, status: 'uploading' })
            continue
          }
          if (!page.file) throw new Error(tr(language, 'A saved page is missing its file ID.', 'সংরক্ষিত পৃষ্ঠার ফাইল ID পাওয়া যায়নি।'))
          const target = presigned[presignedIndex++]
          if (!target?.pre_signed_url || !target.id) throw new Error(tr(language, 'Upload link or file ID was not returned.', 'আপলোড লিংক বা ফাইল ID পাওয়া যায়নি।'))
          await uploadCqPageToS3(target.pre_signed_url, await toJpegBlob(page.file))
          updated.push({ ...page, fileId: target.id, status: 'uploading' })
          // Keep the real file ID locally so a GraphQL retry does not
          // re-upload the page; status stays non-successful until saved.
          markPages([...updated, ...activePages.slice(updated.length)])
        }
        const saved = await submitCqQuestionAnswer({
          sessionId: context.cqSessionId!, questionId: activeQuestionId,
          givenAnswers: updated.map((page) => ({ page_no: page.pageNo, file_id: page.fileId!, upload_status: 'successful' })),
        })
        setCqSession({ ...saved, examId: saved.examId || examId })
        markPages(updated.map((page) => ({ ...page, status: 'successful' as const })))
        setMessage(tr(language, 'Answer sheet uploaded successfully.', 'উত্তরপত্র সফলভাবে আপলোড হয়েছে।'))
        setStage('cq-dashboard')
      } catch (uploadError) {
        setPagesByQuestion((current) => ({
          ...current,
          [activeQuestionId]: (current[activeQuestionId] ?? activePages).map((page) =>
            ({ ...page, status: 'failed' as const })),
        }))
        setError(errorText(uploadError, language))
      } finally { setSubmitting(false) }
    }
    return (
      <section>
        {header(stage === 'live-cq' ? 'CQ' : tr(language, 'Upload Answer Sheets', 'প্রশ্নের উত্তরপত্র আপলোড করো'),
          stage === 'cq-page' ? () => setStage('cq-dashboard') : stage === 'cq-dashboard' ? () => setStage('live-cq') : undefined)}
        {notices}
        <div className="surface mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[1.5rem] p-5 shadow-sm">
          <span className="font-extrabold">{stage === 'live-cq' ? (uniqueCode ? `${tr(language, 'Your Unique Code: ', 'তোমার ইউনিক কোড : ')}${bnDigits(uniqueCode, language)}` : tr(language, 'Unique code was not returned by server.', 'সার্ভার থেকে ইউনিক কোড পাওয়া যায়নি।')) : tr(language, 'Upload Answer Sheets', 'প্রশ্নের উত্তরপত্র আপলোড করো')}</span>
          <span className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-display font-extrabold ${cqRemaining != null && cqRemaining <= 120 ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300' : 'bg-sky-500/12 text-[#0284C7]'}`}>
            ⏰ {cqRemaining == null ? '-- : --' : bnDigits(`${String(Math.floor(cqRemaining / 60)).padStart(2, '0')} : ${String(cqRemaining % 60).padStart(2, '0')}`, language)}
          </span>
        </div>

        {stage === 'live-cq' && (
          <>
            <div className="surface mb-5 rounded-[2rem] p-6 shadow-sm sm:p-8">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Test Rules', 'টেস্টের নিয়মাবলী')}</h3>
              <ul className="muted mt-3 list-disc space-y-2 pl-5 font-semibold">
                {cqUploadInfo?.questionsToAnswer != null && (cqSession.questions.length || cqUploadInfo?.numberOfQuestions != null) && (
                  <li>{tr(language, `Answer ${cqUploadInfo.questionsToAnswer} out of ${cqSession.questions.length || cqUploadInfo.numberOfQuestions} questions.`, `তোমাকে ${bnDigits(cqSession.questions.length || cqUploadInfo.numberOfQuestions || 0, language)} টার মধ্যে ${bnDigits(cqUploadInfo.questionsToAnswer, language)} টা আনসার করতে হবে।`)}</li>
                )}
                {cqUploadInfo?.examDurationMinutes != null && <li>{tr(language, `Writing time: ${cqUploadInfo.examDurationMinutes >= 60 ? `${Math.floor(cqUploadInfo.examDurationMinutes / 60)} hr${cqUploadInfo.examDurationMinutes % 60 ? ` ${cqUploadInfo.examDurationMinutes % 60} min` : ''}` : `${cqUploadInfo.examDurationMinutes} min`}`, `প্রশ্নের উত্তর লেখার সময় ${bnDigits(cqUploadInfo.examDurationMinutes, language)} মিনিট`)}</li>}
                {cqUploadInfo?.submissionDurationMinutes != null && <li>{tr(language, `Upload time: ${cqUploadInfo.submissionDurationMinutes} min`, `উত্তরপত্র আপলোড করার সময় ${bnDigits(cqUploadInfo.submissionDurationMinutes, language)} মিনিট`)}</li>}
                <li>{tr(language, 'Write this unique code on every page of your answer sheet', 'উত্তর পত্রের প্রতি পৃষ্ঠার সাথে ইউনিক কোডটি খাতায় লিখ')}</li>
              </ul>
            </div>
            <div className="space-y-5">
              {cqSession.questions.map((question, index) => (
                <article className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8" key={question.id}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="font-display text-lg font-extrabold leading-relaxed">{bnDigits(index + 1, language)}. {question.stimulus?.trim() ? <RichContent text={question.stimulus.replace(/\$/g, '')} /> : tr(language, 'Stem', 'উদ্দীপক')}</div>
                    {question.totalMarks != null && <span className="muted shrink-0 font-extrabold">{bnDigits(Math.trunc(question.totalMarks), language)}</span>}
                  </div>
                  <div className="mt-5 space-y-3">
                    {question.subQuestions.map((sub, subIndex) => (
                      <div className="surface-2 flex items-start justify-between gap-3 rounded-2xl p-4" key={sub.key}>
                        <span><span className="font-extrabold">({language === 'bn' ? sub.key : 'abcd'[subIndex] ?? sub.key}) </span>{sub.question.replace(/\$/g, '')}</span>
                        {sub.marks != null && <span className="muted shrink-0 font-bold">{bnDigits(Math.trunc(sub.marks), language)}</span>}
                      </div>
                    ))}
                  </div>
                </article>
              ))}
              {!cqSession.questions.length && <div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'No CQ questions found', 'কোনো CQ প্রশ্ন পাওয়া যায়নি')}</div>}
            </div>
            <button className="primary-btn mt-6 !w-auto px-7" onClick={() => setStage('cq-dashboard')} type="button">
              <Upload size={18} /> {tr(language, 'Upload Answer Sheet', 'উত্তরপত্র আপলোড করো')}
            </button>
            <p className="muted mt-4 text-center font-semibold">{tr(language, 'Write all answers on paper, then upload your answer sheets', 'তোমার সবগুলো প্রশ্নের উত্তর খাতায় লেখার পর উত্তরপত্র আপলোড করো')}</p>
          </>
        )}

        {stage === 'cq-dashboard' && (
          <>
            <div className="surface mb-5 rounded-[1.5rem] p-5 shadow-sm">
              <div className="flex flex-wrap justify-between gap-2 font-extrabold">
                <span>{bnDigits(uploadedCount, language)}/{bnDigits(cqSession.questions.length, language)}</span>
                {cqUploadInfo?.submissionDurationMinutes != null && <span className="muted">{tr(language, `Upload window: ${cqUploadInfo.submissionDurationMinutes} min`, `আপলোডের সময়: ${cqUploadInfo.submissionDurationMinutes} মিনিট`)}</span>}
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-500/15"><div className="h-full bg-gradient-to-r from-[#0284C7] to-[#10B981]" style={{ width: `${cqSession.questions.length ? (uploadedCount / cqSession.questions.length) * 100 : 0}%` }} /></div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {cqSession.questions.map((question, index) => {
                const uploaded = (pagesByQuestion[question.id] ?? []).some((page) => page.status === 'successful')
                const hasLocalPages = (pagesByQuestion[question.id]?.length ?? 0) > 0
                return (
                  <article className="surface rounded-[1.5rem] p-5 shadow-sm" key={question.id}>
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-lg font-extrabold">{tr(language, `Question ${index + 1}`, `${bnDigits(index + 1, language)} নম্বর প্রশ্ন`)}</h3>
                      {uploaded && <CheckCircle2 className="text-emerald-500" />}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {!uploaded && <button className="ghost-btn" onClick={() => setViewQuestionId(question.id)} type="button">{tr(language, 'View Question', 'সম্পূর্ণ প্রশ্ন দেখো')}</button>}
                      <button className="primary-btn !w-auto px-5" onClick={() => { setActiveQuestionId(question.id); setStage('cq-page') }} type="button">
                        {hasLocalPages ? tr(language, 'Review Answers', 'উত্তরপত্র রিভিউ করো') : tr(language, 'Upload Answer Sheet', 'উত্তরপত্র আপলোড করো')}
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
            <button className={`mt-6 rounded-2xl px-7 py-3.5 font-extrabold text-white disabled:opacity-50 ${uploadedCount === cqSession.questions.length && cqSession.questions.length ? 'bg-emerald-600' : 'bg-[#0284C7]'}`}
              disabled={submitting || !cqSession.questions.length || cqSession.isFinalSubmitted} onClick={() => setFinalDialog(true)} type="button">
              {submitting ? tr(language, 'Submitting...', 'সাবমিট হচ্ছে...') : tr(language, 'Submit All', 'সবগুলো সাবমিট করো')}
            </button>
            <p className="muted mt-4 text-center font-semibold">{tr(language, `Submit all answers after uploading ${cqSession.questions.length} questions`, `${bnDigits(cqSession.questions.length, language)}টা প্রশ্নের উত্তর আপলোড হওয়ার পর একবারে সবগুলো সাবমিট করো`)}</p>
          </>
        )}

        {stage === 'cq-page' && activeQuestion && (
          <div className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8">
            <div className="surface-2 mb-5 rounded-2xl p-4">
              <h3 className="font-display text-lg font-extrabold">{tr(language, `Question ${cqSession.questions.findIndex((q) => q.id === activeQuestion.id) + 1}`, `${bnDigits(cqSession.questions.findIndex((q) => q.id === activeQuestion.id) + 1, language)} নম্বর প্রশ্ন`)}</h3>
              <p className="muted mt-1 line-clamp-2 font-semibold">{activeQuestion.stimulus.replace(/\$/g, '').replace(/<[^>]+>/g, '')}</p>
              <button className="ghost-btn mt-3" onClick={() => setViewQuestionId(activeQuestion.id)} type="button">{tr(language, 'View Full Question', 'সম্পূর্ণ প্রশ্ন দেখো')}</button>
            </div>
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
                    {(page.previewUrl || page.url) && <img decoding="async" alt="" className="h-48 w-full bg-white object-contain" src={page.previewUrl || page.url} />}
                    <div className="flex items-center justify-between gap-2 p-4">
                      <span className="font-extrabold">{tr(language, `Page ${page.pageNo}`, `${bnDigits(page.pageNo, language)} নম্বর পৃষ্ঠা`)}
                        <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-extrabold ${page.status === 'successful' ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-300' : page.status === 'failed' ? 'bg-rose-500/12 text-rose-600 dark:text-rose-300' : 'bg-amber-500/12 text-amber-700 dark:text-amber-300'}`}>
                          {page.status === 'successful' ? tr(language, 'Saved', 'সংরক্ষিত') : page.status === 'failed' ? tr(language, 'Failed', 'ব্যর্থ') : page.status === 'uploading' ? tr(language, 'Uploading', 'আপলোড হচ্ছে') : tr(language, 'Pending', 'অপেক্ষমাণ')}
                        </span>
                      </span>
                      <span className="flex gap-2">
                        <button className="ghost-btn !px-3 !py-2" onClick={() => setPreviewPage(page)} type="button">{tr(language, 'Preview', 'প্রিভিউ দেখো')}</button>
                        <button className="ghost-btn !px-3 !py-2 text-rose-500 disabled:opacity-50" disabled={submitting} onClick={() => removePage(page.pageNo)} type="button">{tr(language, 'Remove', 'রিমুভ করো')}</button>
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
            <ModalPortal>
            <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
              <div className="surface max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-[1.75rem] p-6 shadow-2xl">
                <div className="mb-4 flex items-center justify-between"><h3 className="font-display text-xl font-extrabold">{tr(language, 'Question Details', 'প্রশ্ন বিবরণী')}</h3>
                  <button aria-label="Close" className="ghost-btn !rounded-full !p-2.5" onClick={() => setViewQuestionId('')} type="button"><X size={18} /></button></div>
                <RichContent text={question.stimulus} />
                <div className="mt-4 space-y-3">{question.subQuestions.map((sub) => <div className="surface-2 flex justify-between gap-3 rounded-2xl p-4" key={sub.key}><span>{sub.question.replace(/\$/g, '')}</span>{sub.marks != null && <b>{bnDigits(Math.trunc(sub.marks), language)}</b>}</div>)}</div>
                <button className="primary-btn mt-5 !w-auto px-7" onClick={() => setViewQuestionId('')} type="button">{tr(language, 'OK', 'ঠিক আছে')}</button>
              </div>
            </div>
            </ModalPortal>
          ) : null
        })()}
        {previewPage && (previewPage.previewUrl || previewPage.url) && (
          <ModalPortal>
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/80 p-4" onClick={() => setPreviewPage(null)}>
            <button aria-label="Close" className="absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white" onClick={() => setPreviewPage(null)} type="button"><X size={22} /></button>
            <img decoding="async" alt="" className="max-h-[92dvh] max-w-full rounded-2xl bg-white object-contain" src={previewPage.previewUrl || previewPage.url} />
          </div>
          </ModalPortal>
        )}
        {finalDialog && (
          <ModalPortal>
          <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="surface w-full max-w-md rounded-[1.75rem] p-6 shadow-2xl">
              <h3 className="font-display text-xl font-extrabold">{tr(language, 'Submit this test?', 'তুমি কি টেস্ট সাবমিট করতে চাও?')}</h3>
              <p className="muted mt-2 font-semibold">{tr(language, 'Once submitted, you cannot edit or resubmit.', 'একবার সাবমিট করলে আর সাবমিট করতে পারবে না')}</p>
              <div className="mt-5 space-y-3">
                <button className="primary-btn disabled:opacity-50" disabled={submitting} onClick={() => void finalSubmitCq(false)} type="button">{tr(language, 'Yes, Submit', 'হ্যাঁ, সাবমিট করবো')}</button>
                <button className="ghost-btn w-full justify-center" onClick={() => setFinalDialog(false)} type="button">{tr(language, 'Not Now', 'না, এখন নয়')}</button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </section>
    )
  }

  if (stage === 'result' && context) {
    // LiveExamResultScreen exact: isPassed = mcqCorrect >= mcqTotal * 0.33
    // (locally computed, not the server stage flag).
    const mcqStage = preResult?.stages.find((item) => item.type?.toUpperCase() === 'MCQ')
    const mcqCorrect = score?.correct ?? mcqStage?.correct ?? preResult?.mcqScore ?? null
    const mcqTotal = score?.total ?? mcqStage?.totalQuestion ?? preResult?.mcqTotal ?? null
    const passed =
      mcqCorrect != null && mcqTotal != null ? mcqCorrect >= mcqTotal * 0.33 : null
    return (
      <section>
        {header(tr(language, 'Overall Result', 'সার্বিক ফলাফল'), onClose)}
        {notices}
        <div className="surface rounded-[2rem] p-6 text-center shadow-sm sm:p-10">
          <Trophy className="mx-auto text-amber-500" size={52} />
          <h3 className="font-display mt-3 text-3xl font-extrabold">{passed === true ? tr(language, 'Congratulations!', 'অভিনন্দন!') : tr(language, 'Result Summary', 'ফলাফলের সারসংক্ষেপ')}</h3>
          <p className="muted mt-2 font-bold">{preResult?.title || info?.title || context.title || tr(language, 'Model Test Result', 'মডেল টেস্টের ফলাফল')}</p>
          {publishTime && parseModelTestDate(publishTime) ? <p className="mt-3 font-bold">{tr(language, 'Full result publishes at', 'তোমার পুরো রেজাল্ট পাবলিশ হবে')}<span className="block">{formatDate(publishTime, language)}</span></p>
            : <p className="muted mt-3 font-bold">{tr(language, 'Result will be published soon', 'ফলাফল শীঘ্রই প্রকাশিত হবে')}</p>}
          {preResult?.totalScore != null && preResult.totalMarks != null && (
            <><p className="mt-6 font-display text-5xl font-extrabold">{bnDigits(Math.trunc(preResult.totalScore), language)} / {bnDigits(Math.trunc(preResult.totalMarks), language)}</p>
            <p className="muted mt-1 font-bold">{tr(language, 'Total Score', 'মোট প্রাপ্ত নম্বর')}</p></>
          )}
          <div className="mx-auto mt-7 grid max-w-3xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {preResult?.mcqScore != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'MCQ Score', 'MCQ স্কোর')}</p><p className="font-display text-2xl font-extrabold">{bnDigits(Math.trunc(preResult.mcqScore), language)}{preResult.mcqTotal != null ? ` / ${bnDigits(Math.trunc(preResult.mcqTotal), language)}` : ''}</p></div>}
            {preResult?.cqScore != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'CQ Score', 'CQ স্কোর')}</p><p className="font-display text-2xl font-extrabold">{bnDigits(Math.trunc(preResult.cqScore), language)}{preResult.cqTotal != null ? ` / ${bnDigits(Math.trunc(preResult.cqTotal), language)}` : ''}</p></div>}
            {preResult?.accuracy != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Accuracy', 'সঠিকতার হার')}</p><p className="font-display text-2xl font-extrabold">{bnDigits(Math.trunc(preResult.accuracy), language)}%</p></div>}
            {preResult?.grade && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Grade', 'গ্রেড')}</p><p className="font-display text-2xl font-extrabold">{preResult.grade}</p></div>}
            {score && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Correct', 'সঠিক উত্তর')}</p><p className="font-display text-2xl font-extrabold">{bnDigits(score.correct, language)} / {bnDigits(score.total, language)}</p></div>}
            {score && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Wrong / Unattempted', 'ভুল / অনুত্তরিত')}</p><p className="font-display text-2xl font-extrabold">{Math.max(0, score.total - score.correct)}</p></div>}
            {passed != null && <div className="surface-2 rounded-2xl p-4"><p className="muted text-sm font-bold">{tr(language, 'Performance', 'পারফরম্যান্স')}</p><p className={`font-display text-2xl font-extrabold ${passed ? 'text-emerald-500' : 'text-rose-500'}`}>{passed ? tr(language, 'Passed', 'পাস') : tr(language, 'Failed', 'ফেল')}</p></div>}
          </div>
          {(info?.mcq_count != null || info?.cq_count != null) && (
            <div className="mx-auto mt-7 grid max-w-3xl gap-4 text-left sm:grid-cols-2">
              {info?.mcq_count != null && <article className="surface-2 rounded-2xl p-5"><h4 className="font-display text-lg font-extrabold">📝 MCQ</h4><p className="muted mt-2 font-semibold">{bnDigits(info.mcq_count, language)} {tr(language, 'Questions', 'টি প্রশ্ন')}{info.mcq_duration_minutes != null ? ` • ${tr(language, 'Duration', 'সময়')}: ${bnDigits(info.mcq_duration_minutes, language)} ${tr(language, 'min', 'মিনিট')}` : ''}</p></article>}
              {info?.cq_count != null && <article className="surface-2 rounded-2xl p-5"><h4 className="font-display text-lg font-extrabold">✍️ CQ</h4><p className="muted mt-2 font-semibold">{bnDigits(info.cq_count, language)} {tr(language, 'Questions', 'টি প্রশ্ন')}{info.cq_duration_minutes != null ? ` • ${tr(language, 'Duration', 'সময়')}: ${bnDigits(info.cq_duration_minutes, language)} ${tr(language, 'min', 'মিনিট')}` : ''}</p></article>}
            </div>
          )}
          {preResult?.stages.length ? (
            <div className="mx-auto mt-7 grid max-w-3xl gap-4 text-left sm:grid-cols-2">
              {preResult.stages.map((item, index) => (
                <article className="surface-2 rounded-2xl p-5" key={`${item.sessionId ?? item.type ?? 'stage'}-${index}`}>
                  <h4 className="font-display text-lg font-extrabold">{item.title || item.type || tr(language, 'Stage', 'ধাপ')}</h4>
                  <dl className="muted mt-3 space-y-1.5 font-semibold">
                    {item.marksObtained != null && <div className="flex justify-between gap-3"><dt>{tr(language, 'Marks', 'নম্বর')}</dt><dd className="font-extrabold">{item.marksObtained}{item.totalMarks != null ? ` / ${item.totalMarks}` : ''}</dd></div>}
                    {item.correct != null && <div className="flex justify-between gap-3"><dt>{tr(language, 'Correct', 'সঠিক')}</dt><dd className="font-extrabold">{item.correct}{item.totalQuestion != null ? ` / ${item.totalQuestion}` : ''}</dd></div>}
                    {item.incorrect != null && <div className="flex justify-between gap-3"><dt>{tr(language, 'Incorrect', 'ভুল')}</dt><dd className="font-extrabold">{item.incorrect}</dd></div>}
                    {item.isPassed != null && <div className="flex justify-between gap-3"><dt>{tr(language, 'Performance', 'পারফরম্যান্স')}</dt><dd className={`font-extrabold ${item.isPassed ? 'text-emerald-500' : 'text-rose-500'}`}>{item.isPassed ? tr(language, 'Passed', 'পাস') : tr(language, 'Failed', 'ফেল')}</dd></div>}
                    {item.isRunning && <div className="flex justify-between gap-3"><dt>{tr(language, 'Status', 'অবস্থা')}</dt><dd className="font-extrabold">{tr(language, 'Running', 'চলমান')}</dd></div>}
                  </dl>
                </article>
              ))}
            </div>
          ) : null}
          <div className="mt-7 flex flex-wrap justify-center gap-3">
            {mcqSolutionUrl && <button className="ghost-btn" onClick={() => setPdf({ title: tr(language, 'MCQ Solution', 'বহুনির্বাচনি সমাধান'), url: mcqSolutionUrl })} type="button"><FileText size={18} /> {tr(language, 'Master Solution', 'মাস্টার সল্যুশন')}</button>}
            {cqSolutionUrl && <button className="ghost-btn" onClick={() => setPdf({ title: tr(language, 'CQ Solution', 'সৃজনশীল সমাধান'), url: cqSolutionUrl })} type="button"><FileText size={18} /> {tr(language, 'Master Solution', 'মাস্টার সল্যুশন')}</button>}
            <button className="ghost-btn" onClick={onClose} type="button">{tr(language, 'Home', 'হোম')}</button>
            <button className="primary-btn !w-auto px-6" disabled={loading} onClick={() => void loadFeedback()} type="button">{tr(language, 'Feedback', 'ফিডব্যাক')}</button>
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
    const filtered = (feedback?.items ?? [])
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) =>
        feedbackFilter === 'ALL' ? true
        : feedbackFilter === 'CORRECT' ? item.isCorrect === true
        : feedbackFilter === 'WRONG' ? item.userOption != null && item.isCorrect === false
        : item.userOption == null)
    return (
      <section>
        {header(tr(language, 'Test Feedback', 'টেস্ট ফিডব্যাক'), () => setStage(preResult || score ? 'result' : 'detail'))}
        {notices}
        {feedback && (
          <>
            <h3 className="font-display mb-4 text-xl font-extrabold">{tr(language, 'Result Summary', 'ফলাফল সারসংক্ষেপ')}</h3>
            <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                [tr(language, 'Correct', 'সঠিক'), feedback.correct, 'text-emerald-500'],
                [tr(language, 'Wrong', 'ভুল'), feedback.wrong, 'text-rose-500'],
                [tr(language, 'Skipped', 'অনুত্তরিত'), feedback.unattempted, 'text-amber-500'],
                [tr(language, 'Total', 'মোট'), feedback.total, 'text-[#0284C7]'],
              ].map(([label, value, color]) => (
                <div className="surface rounded-2xl p-4 text-center shadow-sm" key={String(label)}>
                  <p className="muted text-sm font-bold">{label}</p><p className={`font-display text-3xl font-extrabold ${color}`}>{bnDigits(Number(value), language)}</p>
                </div>
              ))}
            </div>
            <p className="mb-3 font-display font-extrabold">{tr(language, `Questions (${bnDigits(filtered.length, language)})`, `প্রশ্ন তালিকা (${bnDigits(filtered.length, language)})`)}</p>
            <div className="mb-5 flex flex-wrap gap-2">
              {([
                ['ALL', tr(language, 'All Answers', 'সব উত্তর')],
                ['CORRECT', tr(language, 'Correct', 'সঠিক উত্তর')],
                ['WRONG', tr(language, 'Wrong', 'ভুল উত্তর')],
                ['UNATTEMPTED', tr(language, 'Unattempted', 'অনুত্তরিত প্রশ্ন')],
              ] as const).map(([filter, label]) => (
                <button className={`rounded-full px-4 py-2 font-extrabold ${feedbackFilter === filter ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'}`}
                  key={filter} onClick={() => setFeedbackFilter(filter)} type="button">{label}</button>
              ))}
            </div>
            <div className="space-y-5">
              {filtered.map(({ item, originalIndex }) => (
                <article className="mb3-card surface rounded-[2rem] p-6 shadow-sm sm:p-8" key={item.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-extrabold">{tr(language, `Question ${originalIndex + 1}`, `প্রশ্ন ${bnDigits(originalIndex + 1, language)}`)}</h3>
                    {item.userOption == null ? <span className="rounded-full bg-amber-500/12 px-3 py-1 text-xs font-extrabold text-amber-600 dark:text-amber-300">{tr(language, 'Skipped', 'অনুত্তরিত')}</span>
                      : item.isCorrect === true ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-3 py-1 text-xs font-extrabold text-emerald-600 dark:text-emerald-300"><CheckCircle2 size={14} />{tr(language, 'Correct', 'সঠিক')}</span>
                      : item.isCorrect === false ? <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/12 px-3 py-1 text-xs font-extrabold text-rose-600 dark:text-rose-300"><XCircle size={14} />{tr(language, 'Wrong', 'ভুল')}</span> : null}
                  </div>
                  <div className="surface-2 mt-4 rounded-2xl p-4">
                    <p className="text-sm font-extrabold text-[#0284C7]">{tr(language, 'Question:', 'প্রশ্ন:')}</p>
                    <div className="mt-1 font-semibold leading-relaxed"><RichContent text={item.title} /></div>
                  </div>
                  {(() => {
                    const letter = (optionIndex: number | null | undefined) => optionIndex == null ? '-' : language === 'bn' ? indexToBengaliLetter(optionIndex) : indexToEnglishLetter(optionIndex)
                    const bannerText = item.userOption == null
                      ? tr(language, `Unattempted • Correct: (${letter(item.correctOption)})`, `তুমি কোনো উত্তর দাওনি • সঠিক উত্তর: (${letter(item.correctOption)})`)
                      : item.isCorrect === true
                        ? tr(language, `Correct Answer: (${letter(item.userOption)})`, `তোমার উত্তর সঠিক: (${letter(item.userOption)})`)
                        : item.isCorrect === false
                          ? tr(language, `Your Answer: (${letter(item.userOption)}) • Correct: (${letter(item.correctOption)})`, `তোমার উত্তর: (${letter(item.userOption)}) • সঠিক উত্তর: (${letter(item.correctOption)})`)
                          : null
                    return bannerText ? (
                      <p className={`mt-4 rounded-xl border px-3 py-2 font-bold break-words ${item.userOption == null ? 'border-slate-500/30 bg-slate-500/10' : item.isCorrect ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300'}`}>{bannerText}</p>
                    ) : null
                  })()}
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
                          {correct && item.userOption === option.index && <span className="shrink-0 rounded-md bg-[#10B981] px-2 py-0.5 text-[10px] font-extrabold text-white">{tr(language, 'Your Correct', 'তোমার সঠিক উত্তর')}</span>}
                          {correct && item.userOption !== option.index && <span className="shrink-0 rounded-md bg-[#059669] px-2 py-0.5 text-[10px] font-extrabold text-white">{tr(language, 'Correct', 'সঠিক উত্তর')}</span>}
                          {chosenWrong && <span className="shrink-0 rounded-md bg-[#EF4444] px-2 py-0.5 text-[10px] font-extrabold text-white">{tr(language, 'Your Wrong', 'তোমার ভুল উত্তর')}</span>}
                        </div>
                      )
                    })}
                  </div>
                  {!item.options.length && (
                    <p className="mt-4 rounded-2xl bg-amber-500/10 p-4 font-bold text-amber-700 dark:text-amber-300">
                      {tr(language, 'Options were not returned for this question.', 'এই প্রশ্নের অপশন পাওয়া যায়নি।')}
                    </p>
                  )}
                  {item.correctOption == null && (
                    <p className="mt-4 rounded-2xl bg-amber-500/10 p-4 font-bold text-amber-700 dark:text-amber-300">
                      {tr(language, 'Correct answer was not returned by server.', 'সার্ভার থেকে সঠিক উত্তর পাওয়া যায়নি।')}
                    </p>
                  )}
                  <div className="mt-5 rounded-2xl bg-sky-500/8 p-5">
                    <h4 className="font-extrabold">{tr(language, 'Solution:', 'ব্যাখ্যা ও সমাধান:')}</h4>
                    {item.solution ? <div className="mt-2 leading-relaxed"><RichContent text={item.solution} /></div>
                      : !item.solutionImage && (
                        <p className="mt-2 leading-relaxed">{item.correctOption != null && item.options[item.correctOption]?.text
                          ? tr(language, `The correct answer is option (${language === 'bn' ? indexToBengaliLetter(item.correctOption) : indexToEnglishLetter(item.correctOption)}): ${item.options[item.correctOption].text}`, `এই প্রশ্নের সঠিক উত্তর হলো অপশন (${language === 'bn' ? indexToBengaliLetter(item.correctOption) : indexToEnglishLetter(item.correctOption)}): ${item.options[item.correctOption].text}`)
                          : tr(language, 'No additional written explanation is attached for this question.', 'এই প্রশ্নের জন্য অতিরিক্ত লিখিত ব্যাখ্যা সংযুক্ত নেই।')}</p>
                      )}
                    {item.solutionImage && <img decoding="async" alt="" className="mt-4 max-h-96 max-w-full rounded-2xl bg-white object-contain p-2" src={item.solutionImage} />}
                  </div>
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
