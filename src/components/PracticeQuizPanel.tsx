import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Clock3,
  ListChecks,
  RotateCcw,
  Trophy,
  XCircle,
} from 'lucide-react'
import { db } from '../lib/db'
import { tr, usePreferences } from '../lib/preferences'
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

interface PracticeQuizPanelProps {
  subjectCode: string
  subjectTitle: string
  classCode?: string | null
  group?: string | null
  targetChapterId?: string | null
  targetChapterName?: string | null
  programId: string
  chapterId: string
}

type Stage = 'setup' | 'player' | 'result' | 'feedback'
type FeedbackFilter = 'ALL' | 'CORRECT' | 'INCORRECT' | 'UNANSWERED'

function RichContent({ text }: { text?: string | null }) {
  if (!text?.trim()) return null
  const imagePattern =
    /!\[[^\]]*]\((https?:\/\/[^\s)]+)\)|<img\s+[^>]*src=["'](https?:\/\/[^"']+)["'][^>]*>|(https?:\/\/[^\s]+)/gi
  const parts: Array<{ type: 'text' | 'image'; value: string }> = []
  let lastIndex = 0
  for (const match of text.matchAll(imagePattern)) {
    const index = match.index ?? 0
    if (index > lastIndex) {
      const value = text.slice(lastIndex, index).replace(/<[^>]+>/g, '').trim()
      if (value) parts.push({ type: 'text', value })
    }
    const url = match[1] || match[2] || match[3]
    if (url) parts.push({ type: 'image', value: url.replace(/[),.]$/, '') })
    lastIndex = index + match[0].length
  }
  if (lastIndex < text.length) {
    const value = text.slice(lastIndex).replace(/<[^>]+>/g, '').trim()
    if (value) parts.push({ type: 'text', value })
  }
  if (!parts.length) {
    return <span>{text.replace(/<[^>]+>/g, '')}</span>
  }
  return (
    <span className="space-y-3">
      {parts.map((part, index) =>
        part.type === 'image' ? (
          <img
            alt=""
            className="max-h-64 max-w-full rounded-2xl border border-slate-500/15 bg-white object-contain p-2"
            key={`${part.value}-${index}`}
            src={part.value}
          />
        ) : (
          <span className="block whitespace-pre-wrap" key={`${part.value}-${index}`}>
            {part.value}
          </span>
        ),
      )}
    </span>
  )
}

function formatTimer(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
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
}: PracticeQuizPanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const [stage, setStage] = useState<Stage>('setup')
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(new Set())
  const [showAllChapters, setShowAllChapters] = useState(false)
  const [questionCount, setQuestionCount] = useState(10)
  const [session, setSession] = useState<PracticeQuizSessionItem | null>(null)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [remainingSeconds, setRemainingSeconds] = useState(0)
  const [starting, setStarting] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<QuizResultSummaryPayload | null>(null)
  const [feedback, setFeedback] = useState<PracticeQuizSessionItem | null>(null)
  const [feedbackFilter, setFeedbackFilter] = useState<FeedbackFilter>('ALL')
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set())
  const [bookmarkMessage, setBookmarkMessage] = useState('')
  const quizStartRef = useRef(0)
  const questionStartRef = useRef(0)
  const timestampsRef = useRef<Record<string, { start: string; submit: string }>>({})
  const saveTimerRef = useRef<number | null>(null)
  const submittedRef = useRef(false)

  useEffect(() => {
    if (stage !== 'feedback') return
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
    const question =
      feedback?.questions?.find((item) => item.id === questionId) ??
      session?.questions?.find((item) => item.id === questionId)
    const answer = feedback?.question_answer?.find((item) => item.id === questionId)
    const chapterName = question?.chapter?.name || targetChapterName || null
    await db.savedItems
      .put({
        id: questionId,
        type: 'QUESTION',
        title: question?.title?.trim() || tr(language, 'Question', 'প্রশ্ন'),
        subtitle: [subjectTitle, chapterName].filter(Boolean).join(' • '),
        contentJson: JSON.stringify({
          options: (question?.mcq_options ?? []).map((option) => ({
            no: option.no ?? '',
            description: option.description ?? '',
          })),
          correctOption: answer?.correct_ans || question?.correct_option || '',
          userGivenAns: answers[questionId] || answer?.given_ans || question?.given_ans || '',
          explanation: question?.solution || '',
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
    if (!targetChapterId && !targetChapterName) return null
    return (
      chapters.find(
        (chapter) =>
          Boolean(targetChapterId) &&
          (chapter.id === targetChapterId ||
            chapter.id.includes(targetChapterId!) ||
            targetChapterId!.includes(chapter.id)),
      ) ??
      chapters.find(
        (chapter) =>
          Boolean(targetChapterName) &&
          Boolean(chapter.name) &&
          (chapter.name!.includes(targetChapterName!) ||
            targetChapterName!.includes(chapter.name!)),
      ) ??
      (targetChapterId
        ? {
            id: targetChapterId,
            name: targetChapterName || tr(language, 'Chapter', 'অধ্যায়'),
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

  const finishQuiz = async (isTimeout = false) => {
    if (!session || submittedRef.current) return
    submittedRef.current = true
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
      let summary = await fetchQuizResultSummary(session.id)
      if (
        Object.keys(answers).length > 0 &&
        (summary.total_correct ?? 0) === 0 &&
        (summary.total_incorrect ?? 0) === 0
      ) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000))
        try {
          const retry = await fetchQuizResultSummary(session.id)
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
      await db.completedItems.put({
        itemId: session.id,
        itemType: 'QUIZ',
        title: targetChapterName || tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ'),
        subjectId: subjectCode,
        programId,
        chapterId,
        completedAt: Date.now(),
      })
      setResult(summary)
      setStage('result')
    } catch (caught) {
      submittedRef.current = false
      setError(
        caught instanceof Error
          ? caught.message
          : tr(language, 'Failed to submit', 'সাবমিট করতে সমস্যা হয়েছে'),
      )
    } finally {
      setSubmitting(false)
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
        subjectIds: subjectCode ? [subjectCode] : null,
        chapterIds: [...selectedChapterIds],
        totalCount: questionCount,
      })
      const duration = (nextSession.questions?.length || questionCount) * 60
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
      setStage('player')
    } catch (caught) {
      setError(
        caught instanceof Error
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
    setSubmitting(true)
    setError('')
    try {
      const raw = await fetchMcqSessionFeedback(session.id)
      const originalById = new Map(
        (session.questions ?? []).map((question) => [question.id, question]),
      )
      const mergedQuestions = (raw.questions ?? []).map((question, index) => {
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
      setFeedback({ ...raw, questions: mergedQuestions })
      setStage('feedback')
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : tr(
              language,
              'Could not load feedback. Please try again.',
              'ফিডব্যাক লোড করা যায়নি। পুনরায় চেষ্টা করুন।',
            ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  if (stage === 'player' && session) {
    const questions = session.questions ?? []
    const question = questions[currentIndex]
    return (
      <section className="surface overflow-hidden rounded-[2rem] shadow-xl">
        <div className="bg-gradient-to-r from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-5 text-white sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-white/75">{subjectTitle}</p>
              <h3 className="font-display text-2xl font-extrabold">
                {tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}
              </h3>
            </div>
            <div
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-display font-extrabold ${
                remainingSeconds <= 60 ? 'bg-rose-500' : 'bg-white/15'
              }`}
            >
              <Clock3 size={18} />
              {formatTimer(remainingSeconds)}
            </div>
          </div>
          <div className="mt-5 h-2 overflow-hidden rounded-full bg-white/20">
            <div
              className="h-full rounded-full bg-white transition-all"
              style={{
                width: `${questions.length ? ((currentIndex + 1) / questions.length) * 100 : 0}%`,
              }}
            />
          </div>
          <p className="mt-2 text-sm font-bold text-white/80">
            {currentIndex + 1}/{questions.length} • {Object.keys(answers).length}{' '}
            {tr(language, 'answered', 'উত্তর দেওয়া হয়েছে')}
          </p>
        </div>

        <div className="p-5 sm:p-7">
          {question ? (
            <>
              <div className="font-display text-xl font-extrabold leading-relaxed">
                <RichContent text={question.title || question.description} />
              </div>
              {question.description && question.title && (
                <div className="muted mt-3 leading-relaxed">
                  <RichContent text={question.description} />
                </div>
              )}
              <div className="mt-6 grid gap-3">
                {(question.mcq_options ?? []).map((option, index) => {
                  const optionNo = option.no || String.fromCharCode(65 + index)
                  const selected = answers[question.id] === optionNo
                  return (
                    <button
                      className={`flex items-start gap-4 rounded-[1.25rem] border-2 p-4 text-left transition hover:-translate-y-0.5 ${
                        selected
                          ? 'border-[#0284C7] bg-sky-500/10 shadow-lg shadow-sky-500/10'
                          : 'border-slate-500/15'
                      }`}
                      key={`${optionNo}-${index}`}
                      onClick={() => selectOption(question.id, optionNo)}
                      type="button"
                    >
                      <span
                        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-display font-extrabold ${
                          selected ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'
                        }`}
                      >
                        {optionNo}
                      </span>
                      <span className="min-w-0 flex-1 font-semibold leading-relaxed">
                        <RichContent text={option.description} />
                      </span>
                    </button>
                  )
                })}
              </div>
            </>
          ) : (
            <p className="font-bold">
              {tr(language, 'No question was returned.', 'কোনো প্রশ্ন পাওয়া যায়নি।')}
            </p>
          )}

          {error && <p className="mt-5 font-bold text-rose-500">{error}</p>}

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              className="ghost-btn inline-flex items-center gap-2 disabled:opacity-40"
              disabled={currentIndex === 0}
              onClick={() => {
                questionStartRef.current = Date.now()
                setCurrentIndex((value) => Math.max(0, value - 1))
              }}
              type="button"
            >
              <ArrowLeft size={18} />
              {tr(language, 'Previous', 'আগেরটি')}
            </button>
            {currentIndex < questions.length - 1 ? (
              <button
                className="primary-btn inline-flex items-center gap-2"
                onClick={() => {
                  questionStartRef.current = Date.now()
                  setCurrentIndex((value) => Math.min(questions.length - 1, value + 1))
                }}
                type="button"
              >
                {tr(language, 'Next', 'পরেরটি')}
                <ArrowRight size={18} />
              </button>
            ) : (
              <button
                className="primary-btn inline-flex items-center gap-2 disabled:opacity-50"
                disabled={submitting}
                onClick={() => void finishQuiz(false)}
                type="button"
              >
                <ListChecks size={19} />
                {submitting
                  ? tr(language, 'Submitting…', 'সাবমিট হচ্ছে…')
                  : tr(language, 'Submit quiz', 'কুইজ সাবমিট করুন')}
              </button>
            )}
            <span className="flex-1" />
            <div className="flex flex-wrap gap-1.5">
              {questions.map((item, index) => (
                <button
                  className={`h-8 w-8 rounded-full text-xs font-extrabold ${
                    index === currentIndex
                      ? 'bg-[#0284C7] text-white'
                      : answers[item.id]
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : 'bg-slate-500/10'
                  }`}
                  key={item.id}
                  onClick={() => {
                    questionStartRef.current = Date.now()
                    setCurrentIndex(index)
                  }}
                  type="button"
                >
                  {index + 1}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    )
  }

  if (stage === 'result' && result) {
    const total = result.total_questions ?? session?.questions?.length ?? 0
    const correct = result.total_correct ?? 0
    const incorrect = result.total_incorrect ?? 0
    const badgeUrl = quizBadgeImageUrl(result)
    return (
      <section className="surface overflow-hidden rounded-[2rem] text-center shadow-xl">
        <div className="bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#10B981] p-8 text-white">
          {badgeUrl ? (
            <img alt="" className="mx-auto h-28 w-28 object-contain" src={badgeUrl} />
          ) : (
            <Trophy className="mx-auto" size={56} />
          )}
          <h3 className="font-display mt-4 text-3xl font-extrabold">
            {result.badge || tr(language, 'Quiz completed', 'কুইজ সম্পন্ন হয়েছে')}
          </h3>
          <p className="mt-2 text-white/80">
            {correct}/{total} {tr(language, 'correct', 'সঠিক')}
          </p>
        </div>
        <div className="grid gap-4 p-6 sm:grid-cols-3">
          <div className="rounded-3xl bg-emerald-500/10 p-5">
            <CheckCircle2 className="mx-auto text-emerald-500" />
            <p className="font-display mt-2 text-3xl font-extrabold">{correct}</p>
            <p className="muted text-sm font-bold">{tr(language, 'Correct', 'সঠিক')}</p>
          </div>
          <div className="rounded-3xl bg-rose-500/10 p-5">
            <XCircle className="mx-auto text-rose-500" />
            <p className="font-display mt-2 text-3xl font-extrabold">{incorrect}</p>
            <p className="muted text-sm font-bold">{tr(language, 'Incorrect', 'ভুল')}</p>
          </div>
          <div className="rounded-3xl bg-sky-500/10 p-5">
            <Clock3 className="mx-auto text-[#0284C7]" />
            <p className="font-display mt-2 text-3xl font-extrabold">
              {formatTimer(result.total_spent_time ?? 0)}
            </p>
            <p className="muted text-sm font-bold">{tr(language, 'Time spent', 'সময় লেগেছে')}</p>
          </div>
        </div>
        {error && <p className="px-6 font-bold text-rose-500">{error}</p>}
        <div className="flex flex-wrap justify-center gap-3 p-6 pt-0">
          <button
            className="primary-btn disabled:opacity-50"
            disabled={submitting}
            onClick={() => void loadFeedback()}
            type="button"
          >
            {submitting
              ? tr(language, 'Loading solutions…', 'সলিউশন লোড হচ্ছে…')
              : tr(language, 'View solutions', 'সলিউশন দেখুন')}
          </button>
          <button
            className="ghost-btn inline-flex items-center gap-2"
            onClick={() => {
              setStage('setup')
              setSession(null)
              setResult(null)
              setFeedback(null)
              setAnswers({})
              submittedRef.current = false
            }}
            type="button"
          >
            <RotateCcw size={18} />
            {tr(language, 'Practice again', 'আবার প্র্যাকটিস করুন')}
          </button>
        </div>
      </section>
    )
  }

  if (stage === 'feedback' && feedback) {
    const answerById = new Map(
      (feedback.question_answer ?? []).map((answer) => [answer.id, answer]),
    )
    const questions = (feedback.questions ?? []).filter((question) => {
      const answer = answerById.get(question.id)
      const given = answer?.given_ans || question.given_ans || answers[question.id]
      const correct = answer?.correct_ans || question.correct_option
      const isCorrect = answer?.is_correct ?? (Boolean(given) && given === correct)
      if (feedbackFilter === 'CORRECT') return isCorrect
      if (feedbackFilter === 'INCORRECT') return Boolean(given) && !isCorrect
      if (feedbackFilter === 'UNANSWERED') return !given
      return true
    })
    return (
      <section className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-2xl font-extrabold">
              {tr(language, 'Solutions', 'সলিউশন')}
            </h3>
            {bookmarkMessage && <p className="mt-1 text-sm font-bold text-[#0284C7]">{bookmarkMessage}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['ALL', tr(language, 'All Answers', 'সব উত্তর')],
                ['CORRECT', tr(language, 'Correct', 'সঠিক')],
                ['INCORRECT', tr(language, 'Incorrect', 'ভুল')],
                ['UNANSWERED', tr(language, 'Unanswered', 'উত্তরহীন')],
              ] as Array<[FeedbackFilter, string]>
            ).map(([filter, label]) => (
              <button
                className={`rounded-full px-4 py-2 text-sm font-extrabold ${
                  feedbackFilter === filter ? 'bg-[#0284C7] text-white' : 'surface'
                }`}
                key={filter}
                onClick={() => setFeedbackFilter(filter)}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {questions.map((question, index) => {
          const answer = answerById.get(question.id)
          const given = answer?.given_ans || question.given_ans || answers[question.id]
          const correct = answer?.correct_ans || question.correct_option
          return (
            <article className="surface rounded-[1.75rem] p-5 shadow-sm sm:p-6" key={question.id}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-extrabold text-[#0284C7]">
                  {tr(language, 'Question', 'প্রশ্ন')} {question.question_no || index + 1}
                </p>
                <button
                  className="ghost-btn inline-flex items-center gap-2 !px-4 !py-2 text-sm"
                  onClick={() => void toggleBookmark(question.id)}
                  type="button"
                >
                  {bookmarkedIds.has(question.id) ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}
                  {bookmarkedIds.has(question.id)
                    ? tr(language, 'Saved', 'সংরক্ষিত')
                    : tr(language, 'Save question', 'প্রশ্ন সংরক্ষণ করুন')}
                </button>
              </div>
              <div className="font-display mt-2 text-lg font-extrabold leading-relaxed">
                <RichContent text={question.title || question.description} />
              </div>
              <div className="mt-4 grid gap-2">
                {(question.mcq_options ?? []).map((option, optionIndex) => {
                  const optionNo = option.no || String.fromCharCode(65 + optionIndex)
                  const isCorrect = optionNo === correct
                  const isGiven = optionNo === given
                  return (
                    <div
                      className={`flex gap-3 rounded-2xl border-2 p-3 ${
                        isCorrect
                          ? 'border-emerald-500 bg-emerald-500/10'
                          : isGiven
                            ? 'border-rose-500 bg-rose-500/10'
                            : 'border-slate-500/10'
                      }`}
                      key={`${optionNo}-${optionIndex}`}
                    >
                      <span className="font-display font-extrabold">{optionNo}</span>
                      <span className="min-w-0 flex-1">
                        <RichContent text={option.description} />
                      </span>
                      {isCorrect && <CheckCircle2 className="shrink-0 text-emerald-500" />}
                      {isGiven && !isCorrect && <XCircle className="shrink-0 text-rose-500" />}
                    </div>
                  )
                })}
              </div>
              {(question.solution || question.description) && (
                <div className="mt-4 rounded-2xl bg-sky-500/8 p-4 leading-relaxed">
                  <p className="mb-1 font-extrabold text-[#0284C7]">
                    {tr(language, 'Explanation', 'ব্যাখ্যা')}
                  </p>
                  <RichContent text={question.solution || question.description} />
                </div>
              )}
            </article>
          )
        })}
      </section>
    )
  }

  const limits = hierarchyQuery.data?.limits
  return (
    <section className="surface rounded-[2rem] p-5 shadow-xl sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-extrabold uppercase tracking-wide text-[#0284C7]">
            {subjectTitle}
          </p>
          <h3 className="font-display mt-1 text-3xl font-extrabold">
            {tr(language, 'Practice Quiz', 'প্র্যাকটিস কুইজ')}
          </h3>
          <p className="muted mt-2">
            {tr(
              language,
              'Select chapters and question count. Each question gets one minute.',
              'অধ্যায় ও প্রশ্নের সংখ্যা বেছে নিন। প্রতিটি প্রশ্নের জন্য এক মিনিট সময় থাকবে।',
            )}
          </p>
        </div>
        {limits?.has_limit === true && (
          <span className="rounded-full bg-amber-500/12 px-4 py-2 text-sm font-extrabold text-amber-600 dark:text-amber-300">
            {tr(language, "Today's quizzes", 'আজকের প্র্যাকটিস')}: {limits.used_today ?? 0}/
            {limits.limit_per_day ?? 3}
          </span>
        )}
      </div>

      {hierarchyQuery.isLoading && (
        <p className="mt-6 font-bold">
          {tr(language, 'Loading quiz chapters…', 'কুইজের অধ্যায় লোড হচ্ছে…')}
        </p>
      )}
      {!hierarchyQuery.isLoading && visibleChapters.length === 0 && (
        <p className="mt-6 font-bold text-rose-500">
          {tr(
            language,
            'No practice quizzes are currently available for this subject',
            'এই বিষয়ে বর্তমানে কোনো প্র্যাকটিস কুইজ উপলব্ধ নেই',
          )}
        </p>
      )}

      {visibleChapters.length > 0 && (
        <>
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              className="ghost-btn"
              onClick={() =>
                setSelectedChapterIds(
                  selectedChapterIds.size === visibleChapters.length
                    ? new Set()
                    : new Set(visibleChapters.map((chapter) => chapter.id)),
                )
              }
              type="button"
            >
              {selectedChapterIds.size === visibleChapters.length
                ? tr(language, 'Clear all', 'সব বাদ দিন')
                : tr(language, 'Select all', 'সব সিলেক্ট করুন')}
            </button>
            {matchedChapter && (
              <button
                className="ghost-btn"
                onClick={() => setShowAllChapters((value) => !value)}
                type="button"
              >
                {showAllChapters
                  ? tr(language, 'Only this chapter', 'শুধু এই অধ্যায়')
                  : tr(language, 'Show all chapters', 'সব অধ্যায় দেখুন')}
              </button>
            )}
          </div>
          <div className="mt-4 grid max-h-80 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {visibleChapters.map((chapter) => {
              const selected = selectedChapterIds.has(chapter.id)
              return (
                <button
                  className={`flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition ${
                    selected ? 'border-[#0284C7] bg-sky-500/10' : 'border-slate-500/10'
                  }`}
                  key={chapter.id}
                  onClick={() =>
                    setSelectedChapterIds((current) => {
                      const next = new Set(current)
                      if (next.has(chapter.id)) next.delete(chapter.id)
                      else next.add(chapter.id)
                      return next
                    })
                  }
                  type="button"
                >
                  <span
                    className={`grid h-7 w-7 shrink-0 place-items-center rounded-full ${
                      selected ? 'bg-[#0284C7] text-white' : 'bg-slate-500/10'
                    }`}
                  >
                    {selected && <CheckCircle2 size={17} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">{chapter.name}</span>
                    {chapter.total_active_questions != null && (
                      <span className="muted text-xs">
                        {chapter.total_active_questions}{' '}
                        {tr(language, 'questions', 'প্রশ্ন')}
                      </span>
                    )}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {[10, 20].map((count) => (
              <button
                className={`rounded-[1.5rem] border-2 p-5 text-left transition hover:-translate-y-0.5 ${
                  questionCount === count
                    ? 'border-[#0284C7] bg-sky-500/10 shadow-lg shadow-sky-500/10'
                    : 'border-slate-500/10'
                }`}
                key={count}
                onClick={() => setQuestionCount(count)}
                type="button"
              >
                <span className="font-display text-2xl font-extrabold">
                  {count} {tr(language, 'Questions', 'টি প্রশ্ন')}
                </span>
                <span className="muted mt-1 block font-bold">
                  {count} {tr(language, 'minutes', 'মিনিট')}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {error && <p className="mt-5 font-bold text-rose-500">{error}</p>}
      <button
        className="primary-btn mt-6 inline-flex items-center gap-2 disabled:opacity-50"
        disabled={starting || !selectedChapterIds.size}
        onClick={() => void startQuiz()}
        type="button"
      >
        <ListChecks size={20} />
        {starting
          ? tr(language, 'Starting…', 'শুরু হচ্ছে…')
          : tr(language, 'Start quiz', 'কুইজ শুরু করুন')}
      </button>
    </section>
  )
}
