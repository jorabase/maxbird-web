// Ported from MaxBirdN ChapterExamViewModel.kt.
// Candidate order, GraphQL operations, practice-MCQ fallback, submit payloads,
// performance/solution fallback order and local summary direction match Android.
import { shikhoApi } from './api'
import { cleanChapterTitle, isLessonExam, type StudentLessonItem } from './lessons'
import {
  fetchMcqSessionFeedback,
  fetchSubjectChaptersWithQuestionCounts,
  getMcqSession,
  startPracticeQuizSession,
  submitPracticeQuizSession,
  type McqOptionItem,
  type PracticeQuizQuestionItem,
  type PracticeQuizSessionItem,
} from './quiz'

export interface LiveExamQuestionItem {
  id?: string | null
  title?: string | null
  solution?: string | null
  markdown_version?: string | number | null
  mcq_options?: McqOptionItem[] | null
  correct_option?: string | null
}

export interface LiveExamSessionDetails {
  start_time?: string | null
  end_time?: string | null
  title?: string | null
  markdown_version?: string | number | null
  chapters?: Array<{ id?: string | null; name?: string | null; no?: string | number | null }> | null
  subject?: { display?: string | null } | null
  total_number_of_question?: number | null
}

export interface ExamResultSummary {
  correct_ans?: string | null
  incorrect_ans?: string | null
  total_length_of_exam?: string | null
  total_question?: string | null
  total_time_spent?: string | null
  unanswered?: string | null
}

export interface ExamAnswerSolutionItem {
  given_ans?: string | null
  question?: LiveExamQuestionItem | null
}

export interface ChapterExamContext {
  sessionId: string
  lessonId: string
  chapterId: string
  altChapterId?: string | null
  chapterName: string
  subjectCode: string
  subjectTitle: string
  examTitle: string
  classCode?: string | null
  group?: string | null
  lesson?: StudentLessonItem | null
  siblingLessons?: StudentLessonItem[]
}

export interface LoadedChapterExam {
  sessionId: string
  info: LiveExamSessionDetails
  questions: LiveExamQuestionItem[]
  isPracticeMcqBacking: boolean
  activeMcqSessionId: string
}

function distinct(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))]
}

function directCandidates(context: ChapterExamContext): string[] {
  return distinct([
    context.sessionId,
    context.lessonId,
    context.lesson?.content_id,
    context.lesson?.session_id,
  ])
}

function siblingCandidates(context: ChapterExamContext): string[] {
  const lessons = [...(context.siblingLessons ?? [])]
    .filter((lesson) => isLessonExam(lesson) || lesson.content_type?.toLowerCase() === 'liveexam')
    .sort((first, second) => {
      const firstLive = first.content_type?.toLowerCase() === 'liveexam' ? 1 : 0
      const secondLive = second.content_type?.toLowerCase() === 'liveexam' ? 1 : 0
      return secondLive - firstLive
    })
  return distinct(
    lessons.flatMap((lesson) => [lesson.session_id, lesson.content_id, lesson.id]),
  )
}

function mapPracticeQuestion(question: PracticeQuizQuestionItem): LiveExamQuestionItem {
  return {
    id: question.id,
    title: question.title,
    solution: question.solution,
    markdown_version: question.markdown_version || '2',
    mcq_options: question.mcq_options,
    correct_option: question.correct_option,
  }
}

async function queryLiveExamInfo(candidateId: string): Promise<LiveExamSessionDetails | null> {
  if (!candidateId.trim()) return null
  try {
    const response = await shikhoApi.graphql<{
      liveExamSession?: LiveExamSessionDetails | null
    }>(
      'GetLiveExamInfo',
      `query GetLiveExamInfo($session_id: String!) {
        liveExamSession(id: $session_id) {
          start_time
          end_time
          title
          markdown_version
          chapters { id name no }
          subject { display }
          total_number_of_question
        }
      }`,
      { session_id: candidateId },
    )
    return response.data?.liveExamSession ?? null
  } catch {
    return null
  }
}

async function queryLiveQuestions(candidateId: string): Promise<LiveExamQuestionItem[]> {
  if (!candidateId.trim()) return []
  try {
    const response = await shikhoApi.graphql<{
      academicProgramLiveExamQuestions?: { data?: LiveExamQuestionItem[] } | null
    }>(
      'GetLiveQuestions',
      `query GetLiveQuestions($live_exam_session_id: String) {
        academicProgramLiveExamQuestions(live_exam_session_id: $live_exam_session_id) {
          data {
            id
            title
            solution
            markdown_version
            mcq_options { description no }
          }
        }
      }`,
      { live_exam_session_id: candidateId },
    )
    return response.data?.academicProgramLiveExamQuestions?.data ?? []
  } catch {
    return []
  }
}

export async function loadChapterExamInfo(
  context: ChapterExamContext,
): Promise<LoadedChapterExam> {
  let info: LiveExamSessionDetails | null = null
  let resolvedSessionId = context.sessionId
  let preloadedQuestions: LiveExamQuestionItem[] = []
  let isPracticeMcqBacking = false
  let activeMcqSessionId = ''
  const direct = directCandidates(context)

  for (const candidateId of direct) {
    const found = await queryLiveExamInfo(candidateId)
    if (found) {
      info = found
      resolvedSessionId = candidateId
      break
    }
  }
  if (!info) {
    for (const candidateId of siblingCandidates(context).filter((id) => !direct.includes(id))) {
      const found = await queryLiveExamInfo(candidateId)
      if (found) {
        info = found
        resolvedSessionId = candidateId
        break
      }
    }
  }
  if (!info) {
    for (const candidateId of direct) {
      const session = await getMcqSession(candidateId).catch(() => null)
      if (session?.questions?.length) {
        preloadedQuestions = session.questions.map(mapPracticeQuestion)
        isPracticeMcqBacking = true
        activeMcqSessionId = session.id || candidateId
        info = {
          start_time: context.lesson?.start_time,
          end_time: context.lesson?.end_time,
          title: session.title?.trim() || context.examTitle,
          markdown_version: 2,
          chapters: [{ id: context.chapterId, name: context.chapterName || 'অধ্যায়', no: '1' }],
          subject: { display: context.subjectTitle || 'বিষয়' },
          total_number_of_question: preloadedQuestions.length,
        }
        break
      }
    }
  }
  if (!info) {
    info = {
      start_time: context.lesson?.start_time,
      end_time: context.lesson?.end_time,
      title: context.examTitle,
      markdown_version: 2,
      chapters: [{ id: context.chapterId, name: context.chapterName || context.examTitle, no: '1' }],
      subject: { display: context.subjectTitle || 'বিষয়' },
      total_number_of_question: 25,
    }
  }
  return {
    sessionId: resolvedSessionId,
    info,
    questions: preloadedQuestions,
    isPracticeMcqBacking,
    activeMcqSessionId,
  }
}

async function startChapterPracticeMcqSession(
  context: ChapterExamContext,
  info: LiveExamSessionDetails,
): Promise<PracticeQuizSessionItem | null> {
  const rawSubjectCode = context.subjectCode || context.lesson?.subject_id || ''
  const rawSubjectTitle =
    context.subjectTitle || context.lesson?.subject_name || info.subject?.display || ''
  const rawChapterId =
    context.chapterId || context.lesson?.chapter_id || info.chapters?.[0]?.id || ''
  const rawChapterName =
    context.chapterName || info.chapters?.[0]?.name || cleanChapterTitle(context.examTitle)
  const cleanTargetChapterName = cleanChapterTitle(rawChapterName)
  const cleanExamTitleName = cleanChapterTitle(context.examTitle)

  const hierarchy = await fetchSubjectChaptersWithQuestionCounts({
    subjectCode: rawSubjectCode,
    subjectTitle: rawSubjectTitle,
    classCode: context.classCode,
    group: context.group,
  }).catch(() => ({ subject: null, chapters: [] }))
  const matchedChapters = hierarchy.chapters.filter((chapter) => {
    const clean = cleanChapterTitle(chapter.name)
    return (
      (rawChapterId && chapter.id.toLowerCase() === rawChapterId.toLowerCase()) ||
      (cleanTargetChapterName &&
        (clean.toLowerCase() === cleanTargetChapterName.toLowerCase() ||
          (cleanTargetChapterName.length >= 3 &&
            clean.toLowerCase().includes(cleanTargetChapterName.toLowerCase())) ||
          (clean.length >= 3 &&
            cleanTargetChapterName.toLowerCase().includes(clean.toLowerCase())))) ||
      (cleanExamTitleName &&
        (clean.toLowerCase() === cleanExamTitleName.toLowerCase() ||
          (cleanExamTitleName.length >= 3 &&
            clean.toLowerCase().includes(cleanExamTitleName.toLowerCase()))))
    )
  })
  const hierarchyChapterIds = distinct(matchedChapters.map((chapter) => chapter.id))
  const allCandidateChapterIds = distinct([
    ...hierarchyChapterIds,
    rawChapterId,
    context.altChapterId,
    context.lesson?.chapter_id,
  ])
  const resolvedSubjectIds = distinct([hierarchy.subject?.code, rawSubjectCode])
  const desiredCount = Math.min(50, Math.max(5, info.total_number_of_question ?? 25))

  const attempts: Array<{ subjectIds: string[] | null; chapterIds: string[] }> = []
  if (hierarchyChapterIds.length) {
    attempts.push({
      subjectIds: resolvedSubjectIds.length ? resolvedSubjectIds : null,
      chapterIds: [hierarchyChapterIds[0]],
    })
    attempts.push({ subjectIds: null, chapterIds: hierarchyChapterIds })
  }
  for (const chapterId of allCandidateChapterIds) {
    attempts.push({
      subjectIds: resolvedSubjectIds.length ? resolvedSubjectIds : null,
      chapterIds: [chapterId],
    })
  }
  const allSubjectChapterIds = distinct(hierarchy.chapters.map((chapter) => chapter.id))
  if (allSubjectChapterIds.length) {
    attempts.push({
      subjectIds: resolvedSubjectIds.length ? resolvedSubjectIds : null,
      chapterIds: allSubjectChapterIds,
    })
  }

  for (const attempt of attempts) {
    const session = await startPracticeQuizSession({
      subjectIds: attempt.subjectIds,
      chapterIds: attempt.chapterIds,
      totalCount: desiredCount,
    }).catch(() => null)
    if (session?.questions?.length) return session
  }
  return null
}

export async function startChapterExamQuestions(
  context: ChapterExamContext,
  loaded: LoadedChapterExam,
): Promise<LoadedChapterExam> {
  let questions = loaded.questions
  let sessionId = loaded.sessionId
  let isPracticeMcqBacking = loaded.isPracticeMcqBacking
  let activeMcqSessionId = loaded.activeMcqSessionId
  const direct = distinct([sessionId, ...directCandidates(context)])

  if (!questions.length) {
    for (const candidateId of direct) {
      const found = await queryLiveQuestions(candidateId)
      if (found.length) {
        questions = found
        sessionId = candidateId
        isPracticeMcqBacking = false
        break
      }
    }
  }
  if (!questions.length) {
    for (const candidateId of siblingCandidates(context).filter((id) => !direct.includes(id))) {
      const found = await queryLiveQuestions(candidateId)
      if (found.length) {
        questions = found
        sessionId = candidateId
        isPracticeMcqBacking = false
        break
      }
    }
  }
  if (!questions.length) {
    for (const candidateId of direct) {
      const session = await getMcqSession(candidateId).catch(() => null)
      if (session?.questions?.length) {
        questions = session.questions.map(mapPracticeQuestion)
        isPracticeMcqBacking = true
        activeMcqSessionId = session.id || candidateId
        break
      }
    }
  }
  if (!questions.length) {
    const session = await startChapterPracticeMcqSession(context, loaded.info)
    if (session?.questions?.length) {
      questions = session.questions.map(mapPracticeQuestion)
      isPracticeMcqBacking = true
      activeMcqSessionId = session.id || sessionId
    }
  }
  if (!questions.length) {
    throw new Error('প্রশ্ন লোড করা সম্ভব হয়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ চেক করে আবার চেষ্টা করুন।')
  }
  return {
    sessionId,
    info: { ...loaded.info, total_number_of_question: questions.length },
    questions,
    isPracticeMcqBacking,
    activeMcqSessionId,
  }
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E']
const BENGALI_OPTION_LETTERS = ['ক', 'খ', 'গ', 'ঘ', 'ঙ']

export function normalizeOptionIndex(value?: string | null): number {
  if (!value?.trim()) return -1
  const clean = value.trim().toUpperCase()
  const englishIndex = OPTION_LETTERS.indexOf(clean)
  if (englishIndex >= 0) return englishIndex
  const bengaliIndex = BENGALI_OPTION_LETTERS.indexOf(value.trim())
  if (bengaliIndex >= 0) return bengaliIndex
  const numeric = Number(clean)
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 5) return numeric - 1
  if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 4) return numeric
  return -1
}

export function deduceCorrectOption(question: LiveExamQuestionItem): string {
  if (question.correct_option?.trim()) return question.correct_option.trim()
  const solution = question.solution ?? ''
  const patterns = [
    /(?:correct answer|সঠিক উত্তর|উত্তর)\s*[:：-]?\s*([A-Eক-ঙ])/i,
    /(?:option|অপশন)\s*([A-Eক-ঙ])/i,
  ]
  for (const pattern of patterns) {
    const match = solution.match(pattern)
    if (match?.[1]) return match[1].toUpperCase()
  }
  const matchedOption = question.mcq_options?.find((option) =>
    option.description?.trim() && solution.includes(option.description.trim()),
  )
  return matchedOption?.no ?? ''
}

export function isExamAnswerCorrect(given: string, correct: string): boolean {
  if (!given.trim() || !correct.trim()) return false
  if (given.trim().toLowerCase() === correct.trim().toLowerCase()) return true
  const givenIndex = normalizeOptionIndex(given)
  const correctIndex = normalizeOptionIndex(correct)
  return givenIndex >= 0 && givenIndex === correctIndex
}

export async function submitChapterExam(input: {
  context: ChapterExamContext
  loaded: LoadedChapterExam
  answers: Record<string, string>
  timeSpent: Record<string, number>
  remainingSeconds: number
}): Promise<LiveExamQuestionItem[]> {
  const { context, loaded } = input
  if (loaded.isPracticeMcqBacking && loaded.activeMcqSessionId) {
    const answers = loaded.questions.flatMap((question) => {
      if (!question.id || !input.answers[question.id]?.trim()) return []
      return [
        {
          id: question.id,
          given_ans: input.answers[question.id],
          start_time: new Date().toISOString(),
          submit_time: new Date().toISOString(),
        },
      ]
    })
    await submitPracticeQuizSession({
      sessionId: loaded.activeMcqSessionId,
      isFinal: true,
      isTimeout: input.remainingSeconds <= 0,
      questionAnswers: answers,
    }).catch(() => undefined)
    const feedback = await fetchMcqSessionFeedback(loaded.activeMcqSessionId).catch(() => null)
    if (!feedback) return loaded.questions
    const feedbackQuestions = new Map((feedback.questions ?? []).map((question) => [question.id, question]))
    const feedbackAnswers = new Map(
      (feedback.question_answer ?? []).map((answer) => [answer.id ?? '', answer]),
    )
    return loaded.questions.map((question) => {
      const feedbackQuestion = question.id ? feedbackQuestions.get(question.id) : undefined
      const feedbackAnswer = question.id ? feedbackAnswers.get(question.id) : undefined
      return {
        ...question,
        title: feedbackQuestion?.title?.trim() || question.title,
        solution: feedbackQuestion?.solution || question.solution,
        correct_option:
          feedbackQuestion?.correct_option ||
          feedbackAnswer?.correct_ans ||
          question.correct_option,
        mcq_options: feedbackQuestion?.mcq_options?.length
          ? feedbackQuestion.mcq_options
          : question.mcq_options,
      }
    })
  }

  const answers = loaded.questions.map((question) => ({
    question_id: question.id ?? '',
    given_ans: question.id ? input.answers[question.id] ?? '' : '',
    taken_time: question.id ? input.timeSpent[question.id] ?? 2.5 : 2.5,
  }))
  await shikhoApi
    .graphql(
      'SubmitLiveExam',
      `mutation SubmitLiveExam($exam_session_id: String!, $lesson_id: String, $question_type: LiveExamSessionTypeEnum!, $answers: [AcpLiveExamQuestionAnswerInputObject]!) {
        acpLiveExamResult(answers: $answers, exam_session_id: $exam_session_id, lesson_id: $lesson_id, question_type: $question_type) {
          code
          message
        }
      }`,
      {
        exam_session_id: loaded.sessionId,
        lesson_id: context.lessonId || null,
        question_type: 'MCQ',
        answers,
      },
    )
    .catch(() => undefined)
  return loaded.questions
}

async function fetchPerformanceSummary(
  sessionId: string,
): Promise<ExamResultSummary | null> {
  try {
    const response = await shikhoApi.graphql<{
      acpLiveExamResultHistory?: { result_summary?: ExamResultSummary } | null
    }>(
      'GetLiveExamPerformanceAnalysis',
      `query GetLiveExamPerformanceAnalysis($exam_session_id: String!) {
        acpLiveExamResultHistory(exam_session_id: $exam_session_id) {
          result_summary {
            correct_ans
            incorrect_ans
            total_length_of_exam
            total_question
            total_time_spent
            unanswered
          }
          live_exam_session_id
        }
      }`,
      { exam_session_id: sessionId },
    )
    return response.data?.acpLiveExamResultHistory?.result_summary ?? null
  } catch {
    return null
  }
}

export async function loadChapterExamPerformance(input: {
  context: ChapterExamContext
  loaded: LoadedChapterExam
  questions: LiveExamQuestionItem[]
  answers: Record<string, string>
  timeSpent: Record<string, number>
}): Promise<{ summary: ExamResultSummary; pdfUrl: string | null }> {
  let summary: ExamResultSummary | null = null
  if (!input.loaded.isPracticeMcqBacking && input.loaded.sessionId) {
    summary = await fetchPerformanceSummary(input.loaded.sessionId)
  }
  if (
    !input.loaded.isPracticeMcqBacking &&
    !summary &&
    input.context.lessonId &&
    input.context.lessonId !== input.loaded.sessionId
  ) {
    summary = await fetchPerformanceSummary(input.context.lessonId)
  }

  let pdfUrl: string | null = null
  const targetModuleId = input.context.lessonId || input.loaded.sessionId
  if (targetModuleId) {
    try {
      const response = await shikhoApi.graphql<{
        attachmentList?: { data?: Array<{ url?: string | null }> } | null
      }>(
        'ResourceAttachmentsLiveExam',
        `query ResourceAttachmentsLiveExam($module_id: String!, $module_name: AttachmentModuleEnum!) {
          attachmentList(module_id: $module_id, module_name: $module_name) {
            data { id description title url }
          }
        }`,
        { module_id: targetModuleId, module_name: 'LiveExam' },
      )
      pdfUrl = response.data?.attachmentList?.data?.[0]?.url ?? null
    } catch {
      pdfUrl = null
    }
  }

  if (!summary) {
    let correct = 0
    let incorrect = 0
    let unanswered = 0
    for (const question of input.questions) {
      const given = question.id ? input.answers[question.id] ?? '' : ''
      if (!given.trim()) unanswered += 1
      else if (isExamAnswerCorrect(given, deduceCorrectOption(question))) correct += 1
      else incorrect += 1
    }
    summary = {
      correct_ans: String(correct),
      incorrect_ans: String(incorrect),
      unanswered: String(unanswered),
      total_question: String(input.questions.length),
      total_length_of_exam: String(
        (input.loaded.info.total_number_of_question ?? input.questions.length) * 60,
      ),
      total_time_spent: Object.values(input.timeSpent)
        .reduce((total, value) => total + value, 0)
        .toFixed(1),
    }
  }
  return { summary, pdfUrl }
}

async function fetchSolutions(sessionId: string): Promise<ExamAnswerSolutionItem[]> {
  try {
    const response = await shikhoApi.graphql<{
      acpLiveExamResultHistory?: { answers?: ExamAnswerSolutionItem[] } | null
    }>(
      'GetLiveExamSolutions',
      `query GetLiveExamSolutions($exam_session_id: String!) {
        acpLiveExamResultHistory(exam_session_id: $exam_session_id) {
          answers {
            question { id title solution markdown_version correct_option }
            given_ans
          }
        }
      }`,
      { exam_session_id: sessionId },
    )
    return response.data?.acpLiveExamResultHistory?.answers ?? []
  } catch {
    return []
  }
}

export async function loadChapterExamSolutions(input: {
  context: ChapterExamContext
  loaded: LoadedChapterExam
  questions: LiveExamQuestionItem[]
  answers: Record<string, string>
}): Promise<ExamAnswerSolutionItem[]> {
  let items: ExamAnswerSolutionItem[] = []
  if (!input.loaded.isPracticeMcqBacking && input.loaded.sessionId) {
    items = await fetchSolutions(input.loaded.sessionId)
  }
  if (
    !input.loaded.isPracticeMcqBacking &&
    !items.length &&
    input.context.lessonId &&
    input.context.lessonId !== input.loaded.sessionId
  ) {
    items = await fetchSolutions(input.context.lessonId)
  }
  if (items.length) {
    const questionMap = new Map(input.questions.map((question) => [question.id ?? '', question]))
    return items.map((item, index) => {
      const original =
        (item.question?.id ? questionMap.get(item.question.id) : undefined) ??
        input.questions[index]
      const given =
        item.given_ans?.trim() ||
        (original?.id ? input.answers[original.id] : '') ||
        ''
      const mergedQuestion: LiveExamQuestionItem = {
        ...(original ?? {}),
        ...(item.question ?? {}),
        title: item.question?.title?.trim() || original?.title,
        solution: item.question?.solution?.trim() || original?.solution,
        mcq_options: item.question?.mcq_options?.length
          ? item.question.mcq_options
          : original?.mcq_options,
        correct_option:
          item.question?.correct_option ||
          original?.correct_option ||
          (original ? deduceCorrectOption(original) : ''),
      }
      return { given_ans: given, question: mergedQuestion }
    })
  }
  return input.questions.map((question) => ({
    given_ans: question.id ? input.answers[question.id] ?? '' : '',
    question: { ...question, correct_option: deduceCorrectOption(question) },
  }))
}
