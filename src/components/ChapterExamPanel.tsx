import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  ExternalLink,
  FileText,
  PlayCircle,
  Trophy,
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
import { tr, usePreferences } from '../lib/preferences'

type Stage = 'intro' | 'rules' | 'questions' | 'submitting' | 'performance' | 'solutions'

function RichText({ text }: { text?: string | null }) {
  const parts = useMemo(() => {
    const value = text ?? ''
    const tokens: Array<{ type: 'text' | 'image'; value: string }> = []
    const pattern = /!\[[^\]]*]\((https?:\/\/[^)\s]+)\)|<img[^>]+src=["'](https?:\/\/[^"']+)["'][^>]*>|(https?:\/\/[^\s<>"']+\.(?:png|jpe?g|gif|webp)(?:\?[^\s<>"']*)?)/gi
    let lastIndex = 0
    for (const match of value.matchAll(pattern)) {
      const index = match.index ?? 0
      if (index > lastIndex) {
        tokens.push({
          type: 'text',
          value: value.slice(lastIndex, index).replace(/<[^>]+>/g, ' '),
        })
      }
      tokens.push({ type: 'image', value: match[1] || match[2] || match[3] })
      lastIndex = index + match[0].length
    }
    if (lastIndex < value.length) {
      tokens.push({ type: 'text', value: value.slice(lastIndex).replace(/<[^>]+>/g, ' ') })
    }
    return tokens.filter((token) => token.value.trim())
  }, [text])
  return (
    <div className="space-y-3 leading-relaxed">
      {parts.map((part, index) =>
        part.type === 'image' ? (
          <img
            alt=""
            className="max-h-80 w-full rounded-2xl border border-slate-500/15 object-contain"
            key={index}
            src={part.value}
          />
        ) : (
          <p className="whitespace-pre-wrap" key={index}>
            {part.value.trim()}
          </p>
        ),
      )}
    </div>
  )
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(safe / 60)
  const rest = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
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
  const questionStartedAt = useRef(Date.now())
  const submittingRef = useRef(false)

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

  const recordCurrentTime = (): Record<string, number> => {
    const question = questions[currentIndex]
    if (!question?.id) return timeSpent
    const elapsed = (Date.now() - questionStartedAt.current) / 1000
    const next = {
      ...timeSpent,
      [question.id]: (timeSpent[question.id] ?? 0) + elapsed,
    }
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
      const examId = context.lessonId || loaded.sessionId
      if (examId) {
        await db.completedItems.put({
          itemId: examId,
          itemType: 'EXAM',
          title: loaded.info.title || context.examTitle || 'পরীক্ষা',
          subjectId: context.subjectCode,
          programId,
          chapterId: context.chapterId,
          completedAt: Date.now(),
        })
        await queryClient.invalidateQueries({ queryKey: ['home-local-progress'] })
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
  useEffect(() => {
    if (stage !== 'questions') return
    const timer = window.setInterval(() => {
      setRemainingSeconds((current) => {
        if (current <= 1) {
          window.clearInterval(timer)
          // Android timer reaches 0 then submitExam (isTimeout=true);
          // submitRef avoids stale answers/timeSpent from stage entry.
          void submitRef.current(0)
          return 0
        }
        return current - 1
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [stage])

  const startMutation = useMutation({
    mutationFn: async () => {
      const base = loaded ?? infoQuery.data
      if (!base) throw new Error(tr(language, 'Exam info is still loading', 'পরীক্ষার তথ্য লোড হচ্ছে'))
      return startChapterExamQuestions(context, base)
    },
    onSuccess: (result) => {
      setLoaded(result)
      setQuestions(result.questions)
      setCurrentIndex(0)
      setAnswers({})
      setTimeSpent({})
      setRemainingSeconds(Math.max(300, result.questions.length * 60))
      questionStartedAt.current = Date.now()
      setStage('questions')
      setError('')
    },
    onError: (caught) => {
      setError(
        caught instanceof Error
          ? caught.message
          : tr(language, 'Could not load questions', 'প্রশ্ন লোড করা সম্ভব হয়নি'),
      )
    },
  })

  const solutionsMutation = useMutation({
    mutationFn: async () => {
      if (!loaded) throw new Error('Exam not loaded')
      return loadChapterExamSolutions({ context, loaded, questions, answers })
    },
    onSuccess: (result) => {
      setSolutions(result)
      setSolutionIndex(0)
      setStage('solutions')
      setError(result.length ? '' : tr(language, 'Could not load solutions.', 'সমাধান লোড করা সম্ভব হয়নি।'))
    },
    onError: () => {
      setError(tr(language, 'Could not load solutions.', 'সমাধান লোড করা সম্ভব হয়নি।'))
    },
  })

  const info = loaded?.info ?? infoQuery.data?.info
  const totalQuestions = info?.total_number_of_question ?? 25
  const currentQuestion = questions[currentIndex]
  const answeredCount = Object.values(answers).filter((answer) => answer.trim()).length

  if (infoQuery.isLoading && !info) {
    return (
      <section className="surface rounded-[2rem] p-8 text-center font-bold">
        {tr(language, 'Loading chapter exam…', 'অধ্যায় পরীক্ষা লোড হচ্ছে…')}
      </section>
    )
  }

  return (
    <section className="surface overflow-hidden rounded-[2rem] shadow-sm">
      <div className="bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-7 text-white sm:p-9">
        <p className="text-sm font-extrabold uppercase tracking-wide text-white/75">
          {[context.subjectTitle, context.chapterName].filter(Boolean).join(' • ')}
        </p>
        <h4 className="font-display mt-2 text-3xl font-extrabold">
          {info?.title || context.examTitle || tr(language, 'Chapter Exam', 'অধ্যায় পরীক্ষা')}
        </h4>
        <div className="mt-5 flex flex-wrap gap-3 text-sm font-extrabold">
          <span className="rounded-full bg-white/15 px-4 py-2">
            {totalQuestions} {tr(language, 'questions', 'প্রশ্ন')}
          </span>
          <span className="rounded-full bg-white/15 px-4 py-2">
            {Math.max(1, totalQuestions)} {tr(language, 'minutes', 'মিনিট')}
          </span>
          {info?.subject?.display && (
            <span className="rounded-full bg-white/15 px-4 py-2">{info.subject.display}</span>
          )}
        </div>
      </div>

      <div className="p-6 sm:p-8">
        {error && (
          <p className="mb-5 rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300">
            {error}
          </p>
        )}

        {stage === 'intro' && (
          <div className="text-center">
            <PlayCircle className="mx-auto text-[#0284C7]" size={52} />
            <h5 className="font-display mt-4 text-2xl font-extrabold">
              {tr(language, 'Ready for the chapter exam?', 'অধ্যায় পরীক্ষার জন্য প্রস্তুত?')}
            </h5>
            <p className="muted mx-auto mt-2 max-w-xl">
              {tr(
                language,
                'Questions will load from the real exam session. If that session has no questions, MaxBird will use the same chapter practice question bank as Android.',
                'প্রশ্ন আসল পরীক্ষার সেশন থেকে লোড হবে। সেই সেশনে প্রশ্ন না থাকলে Android-এর মতো একই অধ্যায়ের প্র্যাকটিস প্রশ্নব্যাংক ব্যবহার হবে।',
              )}
            </p>
            <button className="primary-btn mx-auto mt-6 !w-auto px-8" onClick={() => setStage('rules')} type="button">
              {tr(language, 'Continue', 'এগিয়ে যান')}
            </button>
          </div>
        )}

        {stage === 'rules' && (
          <div>
            <h5 className="font-display text-2xl font-extrabold">{tr(language, 'Exam rules', 'পরীক্ষার নিয়ম')}</h5>
            <ul className="muted mt-4 list-disc space-y-2 pl-6 font-semibold">
              <li>{tr(language, 'Each question has one correct answer.', 'প্রতিটি প্রশ্নের একটি সঠিক উত্তর আছে।')}</li>
              <li>{tr(language, 'You can move between questions before submitting.', 'জমা দেওয়ার আগে প্রশ্নগুলোর মধ্যে যাওয়া-আসা করতে পারবেন।')}</li>
              <li>{tr(language, 'The exam submits automatically when time ends.', 'সময় শেষ হলে পরীক্ষা নিজে থেকে জমা হয়ে যাবে।')}</li>
              <li>{tr(language, 'Unanswered questions will be counted separately.', 'উত্তর না দেওয়া প্রশ্ন আলাদাভাবে গণনা করা হবে।')}</li>
            </ul>
            <div className="mt-7 flex flex-wrap gap-3">
              <button className="ghost-btn inline-flex items-center gap-2" onClick={() => setStage('intro')} type="button">
                <ArrowLeft size={18} /> {tr(language, 'Back', 'পিছনে')}
              </button>
              <button
                className="primary-btn !w-auto px-8 disabled:opacity-50"
                disabled={startMutation.isPending}
                onClick={() => startMutation.mutate()}
                type="button"
              >
                {startMutation.isPending
                  ? tr(language, 'Loading questions…', 'প্রশ্ন লোড হচ্ছে…')
                  : tr(language, 'Start exam', 'পরীক্ষা শুরু করুন')}
              </button>
            </div>
          </div>
        )}

        {(stage === 'questions' || stage === 'submitting') && currentQuestion && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="font-extrabold">
                {tr(language, 'Question', 'প্রশ্ন')} {currentIndex + 1} / {questions.length}
              </span>
              <span
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 font-display font-extrabold ${
                  remainingSeconds <= 60 ? 'bg-rose-500 text-white' : 'bg-sky-500/10 text-[#0284C7]'
                }`}
              >
                <Clock3 size={18} /> {formatTime(remainingSeconds)}
              </span>
              <span className="muted font-bold">
                {answeredCount} {tr(language, 'answered', 'উত্তর দেওয়া হয়েছে')}
              </span>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-500/15">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#10B981] transition-all"
                style={{ width: `${((currentIndex + 1) / Math.max(1, questions.length)) * 100}%` }}
              />
            </div>

            <div className="surface-2 mt-6 rounded-[1.5rem] p-6">
              <div className="font-display text-xl font-extrabold">
                <RichText text={currentQuestion.title} />
              </div>
            </div>

            <div className="mt-5 grid gap-3 md:grid-cols-2">
              {(currentQuestion.mcq_options ?? []).map((option, index) => {
                const optionNo = option.no || ['A', 'B', 'C', 'D', 'E'][index]
                const selected = currentQuestion.id ? answers[currentQuestion.id] === optionNo : false
                return (
                  <button
                    className={`rounded-[1.25rem] border-2 p-5 text-left transition hover:-translate-y-0.5 ${
                      selected ? 'border-[#0284C7] bg-sky-500/10' : 'border-slate-500/10'
                    }`}
                    key={`${optionNo}-${index}`}
                    onClick={() => {
                      if (!currentQuestion.id) return
                      setAnswers((current) => ({ ...current, [currentQuestion.id!]: optionNo }))
                    }}
                    type="button"
                  >
                    <span className="mb-2 inline-grid h-8 w-8 place-items-center rounded-full bg-[#0284C7] font-display font-extrabold text-white">
                      {optionNo}
                    </span>
                    <RichText text={option.description} />
                  </button>
                )
              })}
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              {questions.map((question, index) => (
                <button
                  className={`grid h-10 w-10 place-items-center rounded-full text-sm font-extrabold ${
                    index === currentIndex
                      ? 'bg-[#0284C7] text-white'
                      : question.id && answers[question.id]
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
                  {index + 1}
                </button>
              ))}
            </div>

            <div className="mt-7 flex flex-wrap justify-between gap-3">
              <button
                className="ghost-btn inline-flex items-center gap-2 disabled:opacity-50"
                disabled={currentIndex === 0 || stage === 'submitting'}
                onClick={() => {
                  recordCurrentTime()
                  setCurrentIndex((index) => Math.max(0, index - 1))
                }}
                type="button"
              >
                <ArrowLeft size={18} /> {tr(language, 'Previous', 'আগের প্রশ্ন')}
              </button>
              {currentIndex < questions.length - 1 ? (
                <button
                  className="primary-btn inline-flex !w-auto items-center gap-2 px-7"
                  onClick={() => {
                    recordCurrentTime()
                    setCurrentIndex((index) => Math.min(questions.length - 1, index + 1))
                  }}
                  type="button"
                >
                  {tr(language, 'Next', 'পরের প্রশ্ন')} <ArrowRight size={18} />
                </button>
              ) : (
                <button
                  className="primary-btn !w-auto px-8 disabled:opacity-50"
                  disabled={stage === 'submitting'}
                  onClick={() => void submit()}
                  type="button"
                >
                  {stage === 'submitting'
                    ? tr(language, 'Submitting…', 'জমা হচ্ছে…')
                    : tr(language, 'Submit exam', 'পরীক্ষা জমা দিন')}
                </button>
              )}
            </div>
          </div>
        )}

        {stage === 'performance' && summary && (
          <div className="text-center">
            <Trophy className="mx-auto text-amber-500" size={56} />
            <h5 className="font-display mt-4 text-3xl font-extrabold">
              {tr(language, 'Exam completed', 'পরীক্ষা সম্পন্ন হয়েছে')}
            </h5>
            <div className="mx-auto mt-7 grid max-w-3xl gap-4 sm:grid-cols-4">
              <div className="rounded-3xl bg-emerald-500/10 p-5">
                <CheckCircle2 className="mx-auto text-emerald-500" />
                <p className="font-display mt-2 text-3xl font-extrabold">{summary.correct_ans ?? '—'}</p>
                <p className="muted text-sm font-bold">{tr(language, 'Correct', 'সঠিক')}</p>
              </div>
              <div className="rounded-3xl bg-rose-500/10 p-5">
                <XCircle className="mx-auto text-rose-500" />
                <p className="font-display mt-2 text-3xl font-extrabold">{summary.incorrect_ans ?? '—'}</p>
                <p className="muted text-sm font-bold">{tr(language, 'Incorrect', 'ভুল')}</p>
              </div>
              <div className="rounded-3xl bg-amber-500/10 p-5">
                <Clock3 className="mx-auto text-amber-500" />
                <p className="font-display mt-2 text-3xl font-extrabold">{summary.unanswered ?? '—'}</p>
                <p className="muted text-sm font-bold">{tr(language, 'Unanswered', 'উত্তর দেওয়া হয়নি')}</p>
              </div>
              <div className="rounded-3xl bg-sky-500/10 p-5">
                <FileText className="mx-auto text-[#0284C7]" />
                <p className="font-display mt-2 text-3xl font-extrabold">{summary.total_question ?? questions.length}</p>
                <p className="muted text-sm font-bold">{tr(language, 'Total questions', 'মোট প্রশ্ন')}</p>
              </div>
            </div>
            <p className="muted mt-5 font-bold">
              {tr(language, 'Time spent', 'ব্যয় করা সময়')}: {summary.total_time_spent ?? '—'} {tr(language, 'seconds', 'সেকেন্ড')}
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <button
                className="primary-btn !w-auto px-8 disabled:opacity-50"
                disabled={solutionsMutation.isPending}
                onClick={() => solutionsMutation.mutate()}
                type="button"
              >
                {solutionsMutation.isPending
                  ? tr(language, 'Loading solutions…', 'সমাধান লোড হচ্ছে…')
                  : tr(language, 'View solutions', 'সমাধান দেখুন')}
              </button>
              {pdfUrl && (
                <a className="ghost-btn inline-flex items-center gap-2" href={pdfUrl} rel="noreferrer" target="_blank">
                  <ExternalLink size={17} /> {tr(language, 'Open PDF', 'PDF খুলুন')}
                </a>
              )}
              <button className="ghost-btn" onClick={() => setStage('intro')} type="button">
                {tr(language, 'Back to intro', 'শুরুতে ফিরুন')}
              </button>
            </div>
          </div>
        )}

        {stage === 'solutions' && solutions[solutionIndex] && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h5 className="font-display text-2xl font-extrabold">
                {tr(language, 'Solution', 'সমাধান')} {solutionIndex + 1} / {solutions.length}
              </h5>
              <button className="ghost-btn" onClick={() => setStage('performance')} type="button">
                {tr(language, 'Back to result', 'ফলাফলে ফিরুন')}
              </button>
            </div>
            {(() => {
              const solution = solutions[solutionIndex]
              const question = solution.question
              const correct = question ? resolveChapterCorrectOption(question, solution.given_ans) : ''
              const given = solution.given_ans ?? ''
              return (
                <>
                  <div className="surface-2 mt-6 rounded-[1.5rem] p-6">
                    <div className="font-display text-xl font-extrabold">
                      <RichText text={question?.title} />
                    </div>
                  </div>
                  <div className="mt-5 grid gap-3 md:grid-cols-2">
                    {(question?.mcq_options ?? []).map((option, index) => {
                      const optionNo = option.no || ['A', 'B', 'C', 'D', 'E'][index]
                      const isCorrect =
                        isExamAnswerCorrect(optionNo, correct) ||
                        isExamAnswerCorrect(['ক', 'খ', 'গ', 'ঘ'][index] ?? '', correct)
                      const isGiven =
                        Boolean(given.trim()) &&
                        (isExamAnswerCorrect(optionNo, given) ||
                          isExamAnswerCorrect(['ক', 'খ', 'গ', 'ঘ'][index] ?? '', given))
                      return (
                        <div
                          className={`rounded-[1.25rem] border-2 p-5 ${
                            isCorrect
                              ? 'border-emerald-500 bg-emerald-500/10'
                              : isGiven
                                ? 'border-rose-500 bg-rose-500/10'
                                : 'border-slate-500/10'
                          }`}
                          key={`${optionNo}-${index}`}
                        >
                          <span className="mb-2 inline-grid h-8 w-8 place-items-center rounded-full bg-[#0284C7] font-display font-extrabold text-white">
                            {optionNo}
                          </span>
                          <RichText text={option.description} />
                          {isCorrect && <p className="mt-2 font-extrabold text-emerald-600">{tr(language, 'Correct answer', 'সঠিক উত্তর')}</p>}
                          {isGiven && !isCorrect && <p className="mt-2 font-extrabold text-rose-600">{tr(language, 'Your answer', 'আপনার উত্তর')}</p>}
                        </div>
                      )
                    })}
                  </div>
                  {question?.solution && (
                    <div className="mt-5 rounded-[1.5rem] bg-sky-500/10 p-6">
                      <h6 className="font-display mb-3 text-lg font-extrabold">
                        {tr(language, 'Explanation', 'ব্যাখ্যা')}
                      </h6>
                      <RichText text={question.solution} />
                    </div>
                  )}
                </>
              )
            })()}
            <div className="mt-6 flex flex-wrap gap-2">
              {solutions.map((_, index) => (
                <button
                  className={`grid h-10 w-10 place-items-center rounded-full text-sm font-extrabold ${
                    index === solutionIndex ? 'bg-[#0284C7] text-white' : 'bg-slate-500/10'
                  }`}
                  key={index}
                  onClick={() => setSolutionIndex(index)}
                  type="button"
                >
                  {index + 1}
                </button>
              ))}
            </div>
            <div className="mt-7 flex justify-between gap-3">
              <button
                className="ghost-btn inline-flex items-center gap-2 disabled:opacity-50"
                disabled={solutionIndex === 0}
                onClick={() => setSolutionIndex((index) => Math.max(0, index - 1))}
                type="button"
              >
                <ArrowLeft size={18} /> {tr(language, 'Previous', 'আগেরটি')}
              </button>
              <button
                className="primary-btn inline-flex !w-auto items-center gap-2 px-7 disabled:opacity-50"
                disabled={solutionIndex >= solutions.length - 1}
                onClick={() => setSolutionIndex((index) => Math.min(solutions.length - 1, index + 1))}
                type="button"
              >
                {tr(language, 'Next', 'পরেরটি')} <ArrowRight size={18} />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
