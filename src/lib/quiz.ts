// Ported from MaxBirdN PracticeQuizRepository.kt and PracticeQuizViewModel.kt.
// Operation names, variables, fallback order and status direction match Android.

import { shikhoApi } from './api'
import { normalizeStudyGroupEnum } from './courses'

// PracticeQuizUiState: availableQuestionCounts / selectedQuestionCount /
// initialTotalSeconds / isUrgentTimer. PracticeQuizViewModel.startQuiz:
// durationSeconds = (session.questions?.size ?: selectedQuestionCount) * 60.
export const PRACTICE_QUIZ_QUESTION_COUNTS = [10, 20] as const
export const DEFAULT_PRACTICE_QUIZ_QUESTION_COUNT = 10
export const PRACTICE_QUIZ_SECONDS_PER_QUESTION = 60
export const PRACTICE_QUIZ_INITIAL_TOTAL_SECONDS = 600

export type FeedbackFilter = 'ALL' | 'CORRECT' | 'INCORRECT' | 'UNANSWERED'

// PracticeQuizUiState.FeedbackFilter labels (English / Bengali).
export const PRACTICE_QUIZ_FEEDBACK_FILTERS: ReadonlyArray<{
  value: FeedbackFilter
  labelEn: string
  labelBn: string
}> = [
  { value: 'ALL', labelEn: 'All Answers', labelBn: 'সব উত্তর' },
  { value: 'CORRECT', labelEn: 'Correct', labelBn: 'সঠিক' },
  { value: 'INCORRECT', labelEn: 'Incorrect', labelBn: 'ভুল' },
  { value: 'UNANSWERED', labelEn: 'Unanswered', labelBn: 'উত্তরহীন' },
]

export function practiceQuizDurationSeconds(
  sessionQuestionCount: number | null | undefined,
  selectedQuestionCount: number,
): number {
  return (sessionQuestionCount ?? selectedQuestionCount) * PRACTICE_QUIZ_SECONDS_PER_QUESTION
}

export function isPracticeQuizUrgentTimer(remainingSeconds: number): boolean {
  return remainingSeconds >= 1 && remainingSeconds <= 60
}

// PracticeQuizUiState.timeRemainingFormatted ("%02d:%02d", truncating division).
export function formatPracticeQuizTimer(remainingSeconds: number): string {
  const minutes = Math.trunc(remainingSeconds / 60)
  const seconds = remainingSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export interface HierarchyChapterItem {
  id: string
  name?: string | null
  no?: string | number | null
  should_render?: boolean | null
  total_active_questions?: number | null
}

export interface SubjectHierarchyItem {
  code?: string | null
  color_code?: string | null
  display?: string | null
  display_bn?: string | null
  icon?: string | null
  should_render?: boolean | null
  total_active_questions?: number | null
  chapters?: HierarchyChapterItem[] | null
}

export interface CustomPracticeLimits {
  has_limit?: boolean | null
  limit_per_day?: number | null
  used_today?: number | null
}

export interface McqOptionItem {
  no?: string | null
  description?: string | null
}

export interface PracticeQuizQuestionItem {
  id: string
  question_no?: string | null
  title?: string | null
  description?: string | null
  solution?: string | null
  solution_img?: string | null
  difficulty_level?: string | null
  allocated_marks?: string | null
  allocated_time?: string | null
  has_math_equation?: boolean | null
  markdown_version?: string | null
  question_type?: string | null
  source?: string | null
  u_code?: string | null
  correct_option?: string | null
  given_ans?: string | null
  is_active?: boolean | null
  mcq_options?: McqOptionItem[] | null
  chapter?: { id?: string | null; name?: string | null; no?: string | null } | null
  subject?: {
    code?: string | null
    display?: string | null
    display_bn?: string | null
  } | null
  topics?: Array<{ id?: string | null; name?: string | null }> | null
  updated_at?: string | null
}

export interface PracticeQuizQuestionAnswerItem {
  id?: string | null
  given_ans?: string | null
  is_submitted?: boolean | null
  start_time?: string | null
  submit_time?: string | null
  correct_ans?: string | null
  is_correct?: boolean | null
  is_saved?: boolean | null
}

export interface PracticeQuizSessionItem {
  id: string
  start_time?: string | null
  expiry_time?: string | null
  init_time?: string | null
  is_final_submitted?: boolean | null
  is_started?: boolean | null
  is_timeout?: boolean | null
  last_submission_time?: string | null
  last_submitted_index?: string | null
  quiz_type?: string | null
  set_id?: string | null
  user_id?: string | null
  exam_id?: string | null
  title?: string | null
  question_answer?: PracticeQuizQuestionAnswerItem[] | null
  questions?: PracticeQuizQuestionItem[] | null
}

export interface QuizResultSummaryPayload {
  id?: string | null
  badge?: string | null
  badge_image_base_url?: string | null
  badge_image_name?: string | null
  quiz_type?: string | null
  total_correct?: number | null
  total_incorrect?: number | null
  total_questions?: number | null
  parent_id?: string | null
  total_spent_time?: number | null
  chapters?: Array<{ id?: string | null }> | null
  topics?: Array<{ id?: string | null }> | null
  subjects?: Array<{ code?: string | null; icon?: string | null }> | null
  subject_results?: Array<{
    code?: string | null
    proficiency?: string | null
    title?: string | null
    title_bn?: string | null
    total_correct?: number | null
    total_in_correct?: number | null
    total_questions?: number | null
  }> | null
}

export function quizBadgeImageUrl(summary?: QuizResultSummaryPayload | null): string | null {
  if (!summary?.badge_image_base_url?.trim() || !summary.badge_image_name?.trim()) return null
  return `${summary.badge_image_base_url.trim().replace(/\/+$/, '')}/male/${summary.badge_image_name
    .trim()
    .replace(/^\/+/, '')}`
}

function normalizeBengali(value?: string | null): string {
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
    .replaceAll('পত্র', '')
    .replaceAll('বিষয়', '')
    .replaceAll('শ্রেণী', '')
    .replaceAll('শ্রেণি', '')
    .replace(/[^a-zA-Z0-9\p{L}]/gu, '')
    .toLowerCase()
    .trim()
}

export async function fetchSubjectChaptersWithQuestionCounts(input: {
  subjectCode: string
  subjectTitle?: string | null
  classCode?: string | null
  group?: string | null
}): Promise<{ subject: SubjectHierarchyItem | null; chapters: HierarchyChapterItem[] }> {
  const rawClass = input.classCode ?? ''
  const classEnum = (() => {
    switch (rawClass.trim().toUpperCase()) {
      case 'C11':
      case 'C12':
      case 'HSC':
        return 'HSC'
      case 'C9':
      case 'C10':
      case 'C09':
      case 'SSC':
        return 'SSC'
      case 'C5':
      case 'C05':
        return 'C5'
      case 'C6':
      case 'C06':
        return 'C6'
      case 'C7':
      case 'C07':
        return 'C7'
      case 'C8':
      case 'C08':
        return 'C8'
      default:
        return rawClass.trim() ? rawClass : 'HSC'
    }
  })()
  const groupEnum = normalizeStudyGroupEnum(rawClass, input.group)
  const attempts = [
    { class: classEnum, group: groupEnum },
    ...(classEnum === 'HSC' || classEnum === 'SSC'
      ? [
          { class: classEnum, group: 'Science' },
          { class: classEnum, group: 'Humanities' },
          { class: classEnum, group: 'BusinessStudies' },
        ]
      : []),
    { class: classEnum, group: 'None' },
  ].filter(
    (attempt, index, values) =>
      values.findIndex(
        (item) => item.class === attempt.class && item.group === attempt.group,
      ) === index,
  )

  const query = `query GetSubjectHierarchyWithQuestionCounts($class: ClassEnum, $group: StudyGroupTypeEnum) {
    subjectHierarchyWithQuestionCounts(class: $class, group: $group) {
      data {
        chapters {
          id
          name
          no
          should_render
          total_active_questions
        }
        should_render
        display_bn
        display
        code
        icon
        color_code
        total_active_questions
      }
    }
  }`

  for (const variables of attempts) {
    try {
      const response = await shikhoApi.graphql<{
        subjectHierarchyWithQuestionCounts?: { data?: SubjectHierarchyItem[] }
      }>('GetSubjectHierarchyWithQuestionCounts', query, variables)
      const subjects = response.data?.subjectHierarchyWithQuestionCounts?.data ?? []
      const normalizedTitle = normalizeBengali(input.subjectTitle)
      const matched =
        subjects.find(
          (subject) => subject.code?.toLowerCase() === input.subjectCode.toLowerCase(),
        ) ??
        subjects.find(
          (subject) =>
            Boolean(input.subjectTitle?.trim()) &&
            normalizeBengali(subject.display_bn) === normalizedTitle,
        ) ??
        subjects.find(
          (subject) =>
            Boolean(input.subjectTitle?.trim()) &&
            normalizeBengali(subject.display) === normalizedTitle,
        ) ??
        subjects.find(
          (subject) =>
            Boolean(input.subjectTitle?.trim()) &&
            (normalizeBengali(subject.display_bn).includes(normalizedTitle) ||
              normalizedTitle.includes(normalizeBengali(subject.display_bn))),
        ) ??
        subjects.find(
          (subject) =>
            Boolean(input.subjectTitle?.trim()) &&
            (normalizeBengali(subject.display).includes(normalizedTitle) ||
              normalizedTitle.includes(normalizeBengali(subject.display))),
        ) ??
        subjects.find((subject) => {
          const cleanCode = input.subjectCode.replace(/[^a-zA-Z]/g, '').toLowerCase()
          const subjectCode = subject.code?.replace(/[^a-zA-Z]/g, '').toLowerCase() ?? ''
          return Boolean(
            cleanCode &&
              subjectCode &&
              (cleanCode.includes(subjectCode) || subjectCode.includes(cleanCode)),
          )
        })

      if (matched) {
        const chapters = (matched.chapters ?? [])
          .map((chapter) =>
            'should_render' in chapter
              ? chapter
              : { ...chapter, should_render: true },
          )
          .filter(
            (chapter) =>
              Boolean(chapter.id?.trim()) &&
              chapter.should_render === true &&
              (chapter.total_active_questions ?? 0) >= 0,
          )
        if (chapters.length > 0 || (matched.total_active_questions ?? 0) > 0) {
          return { subject: matched, chapters }
        }
      }
    } catch {
      // Android tries the next class/group attempt.
    }
  }
  return { subject: null, chapters: [] }
}

export async function checkPracticeQuizAccess(): Promise<CustomPracticeLimits | null> {
  try {
    const response = await shikhoApi.graphql<{
      getPracticeQuizAccess?: { custom_practice_limits?: CustomPracticeLimits }
    }>(
      'getPracticeQuizAccess',
      `query getPracticeQuizAccess {
        getPracticeQuizAccess {
          custom_practice_limits {
            has_limit
            limit_per_day
            used_today
          }
        }
      }`,
    )
    const limits = response.data?.getPracticeQuizAccess?.custom_practice_limits
    if (!limits) return null
    // ApiModels.CustomPracticeLimits defaults (has_limit=true,
    // limit_per_day=3, used_today=0) apply only when a field is absent;
    // an explicit null stays null, so has_limit==true display direction
    // in Android (null hides the daily-limit notice) is preserved.
    return {
      has_limit: 'has_limit' in limits ? limits.has_limit : true,
      limit_per_day: 'limit_per_day' in limits ? limits.limit_per_day : 3,
      used_today: 'used_today' in limits ? limits.used_today : 0,
    }
  } catch {
    return null
  }
}

// Start/get selections below are Android's exact PracticeQuizRepository
// selections: no solution/correct_option/correct_ans fields are requested
// for an active session, and start is a single mutation (no retry that
// could create a second session / consume another daily-limit slot).
export async function startPracticeQuizSession(input: {
  subjectIds?: string[] | null
  chapterIds: string[]
  totalCount: number
}): Promise<PracticeQuizSessionItem> {
  const variables: Record<string, unknown> = {
    chapter_ids: input.chapterIds,
    mcq_quiz_type: 'UserDefinedMcq',
    total_mcq_count: input.totalCount,
  }
  if (input.subjectIds?.length) variables.subject_ids = input.subjectIds

  const response = await shikhoApi.graphql<{
    startPracticeQuizMcqSession?: {
      message?: string | null
      session?: PracticeQuizSessionItem | null
    }
  }>(
    'StartPracticeQuizMcqSession',
    `mutation StartPracticeQuizMcqSession(
      $subject_ids: [String], $chapter_ids: [String], $topic_ids: [String],
      $live_class_id: String, $mcq_quiz_type: McqQuizTypeEnum,
      $total_mcq_count: Int, $difficulty_level: StartUserDefinedMcqExamDifficultyLevelInfo
    ) {
      startPracticeQuizMcqSession(
        subject_ids: $subject_ids, chapter_ids: $chapter_ids, topic_ids: $topic_ids,
        live_class_id: $live_class_id, mcq_quiz_type: $mcq_quiz_type,
        total_mcq_count: $total_mcq_count, difficulty_level: $difficulty_level
      ) {
        message
        session {
          id
          start_time
          expiry_time
          is_final_submitted
          is_started
          is_timeout
          last_submission_time
          last_submitted_index
          quiz_type
          set_id
          user_id
          exam_id
          question_answer { id given_ans is_submitted start_time submit_time }
          questions {
            id question_no title description difficulty_level allocated_marks
            allocated_time has_math_equation markdown_version question_type source u_code
            mcq_options { no description }
          }
        }
      }
    }`,
    variables,
  )
  const session = response.data?.startPracticeQuizMcqSession?.session
  if (!session) {
    // Android: message ?: "Could not start quiz session" (GraphQL errors
    // are not surfaced by this operation in Android).
    throw new Error(
      response.data?.startPracticeQuizMcqSession?.message ?? 'Could not start quiz session',
    )
  }
  return session
}

export interface QuestionAnswerPayload {
  id: string
  given_ans: string
  start_time?: string
  submit_time?: string
  is_submitted?: boolean
}

export async function submitPracticeQuizSession(input: {
  sessionId: string
  isFinal: boolean
  isTimeout: boolean
  questionAnswers?: QuestionAnswerPayload[] | null
}) {
  const variables: Record<string, unknown> = {
    id: input.sessionId,
    is_final_submitted: input.isFinal,
    is_timeout: input.isTimeout,
  }
  if (input.questionAnswers != null) variables.question_answer = input.questionAnswers

  const response = await shikhoApi.graphql<{
    submitPracticeQuizMcqSession?: {
      message?: string | null
      session?: PracticeQuizSessionItem | null
    }
  }>(
    'SubmitPracticeQuizMcqSession',
    `mutation SubmitPracticeQuizMcqSession(
      $id: String!, $is_final_submitted: Boolean, $is_timeout: Boolean,
      $question_answer: [UpdateQuizMcqSessionsQuestionAnswer]
    ) {
      submitPracticeQuizMcqSession(
        id: $id, is_final_submitted: $is_final_submitted,
        is_timeout: $is_timeout, question_answer: $question_answer
      ) {
        message
        session {
          exam_id expiry_time id is_final_submitted last_submitted_index
          question_answer { given_ans id is_submitted submit_time }
          questions { id }
        }
      }
    }`,
    variables,
  )
  const result = response.data?.submitPracticeQuizMcqSession
  if (!result && response.errors?.length) {
    throw new Error(response.errors[0]?.message ?? 'Failed to process submission')
  }
  return result
}

export async function fetchQuizResultSummary(
  sessionId: string,
): Promise<QuizResultSummaryPayload> {
  const response = await shikhoApi.graphql<{
    getQuizResultSummery?: QuizResultSummaryPayload
  }>(
    'GetQuizResult',
    `query GetQuizResult($id: String!) {
      getQuizResultSummery(id: $id) {
        badge id badge_image_base_url badge_image_name quiz_type
        total_correct total_incorrect total_questions parent_id
        chapters { id }
        topics { id }
        subjects { code icon }
        subject_results { code proficiency title title_bn total_correct total_in_correct total_questions }
        total_spent_time
      }
    }`,
    { id: sessionId },
  )
  const summary = response.data?.getQuizResultSummery
  if (!summary) {
    throw new Error(response.errors?.[0]?.message ?? 'Could not load result')
  }
  return summary
}

async function fetchFeedbackOnce(
  sessionId: string,
  query: string,
): Promise<PracticeQuizSessionItem | null> {
  try {
    const response = await shikhoApi.graphql<{
      getMcqSessionFeedback?: {
        message?: string | null
        session?: PracticeQuizSessionItem | null
      }
    }>('getMcqSessionFeedback', query, { sessionId })
    return response.data?.getMcqSessionFeedback?.session ?? null
  } catch {
    return null
  }
}

export async function fetchMcqSessionFeedback(
  sessionId: string,
): Promise<PracticeQuizSessionItem> {
  const full = await fetchFeedbackOnce(
    sessionId,
    `query getMcqSessionFeedback($sessionId: String!) {
      getMcqSessionFeedback(session_id: $sessionId) {
        message
        session {
          exam_id expiry_time id init_time is_final_submitted is_started is_timeout
          last_submission_time last_submitted_index
          question_answer { correct_ans given_ans id is_correct is_submitted submit_time is_saved }
          questions {
            allocated_marks allocated_time
            chapter { id name no }
            class correct_option created_at description difficulty_level given_ans
            has_math_equation id is_active markdown_version
            mcq_options { description no }
            question_no question_type solution source
            subject { code display display_bn }
            subscription_type title
            topics { id name }
            u_code updated_at
          }
        }
      }
    }`,
  )
  const session =
    full ??
    (await fetchFeedbackOnce(
    sessionId,
    `query getMcqSessionFeedback($sessionId: String!) {
      getMcqSessionFeedback(session_id: $sessionId) {
        message
        session {
          exam_id expiry_time id init_time is_final_submitted is_started is_timeout
          last_submission_time last_submitted_index
          question_answer { correct_ans given_ans id is_correct is_submitted submit_time is_saved }
          questions {
            allocated_marks allocated_time
            chapter { id name no }
            class correct_option created_at description difficulty_level given_ans
            has_math_equation id is_active markdown_version
            mcq_options { description no }
            question_no question_type source title u_code
          }
        }
      }
    }`,
    ))
  if (!session) throw new Error('Could not load solution')

  // Android repository: if any feedback question title is missing, enrich
  // title/description/question_no/source/mcq_options from getMcqSession.
  if (session.questions?.some((question) => !question.title?.trim())) {
    const baseSession = await getMcqSession(sessionId).catch(() => null)
    const baseById = new Map((baseSession?.questions ?? []).map((question) => [question.id, question]))
    if (baseById.size) {
      return {
        ...session,
        questions: (session.questions ?? []).map((question, index) => {
          const original = baseById.get(question.id) ?? baseSession?.questions?.[index]
          if (!original) return question
          return {
            ...question,
            title: question.title?.trim() ? question.title : original.title,
            description: question.description?.trim() ? question.description : original.description,
            question_no: question.question_no?.trim() ? question.question_no : original.question_no,
            source: question.source?.trim() ? question.source : original.source,
            mcq_options: question.mcq_options?.length ? question.mcq_options : original.mcq_options,
          }
        }),
      }
    }
  }
  return session
}

export async function getMcqSession(
  sessionId: string,
): Promise<PracticeQuizSessionItem | null> {
  const response = await shikhoApi.graphql<{
    getMcqSession?: {
      message?: string | null
      session?: PracticeQuizSessionItem | null
    } | null
  }>(
    'GetMcqSession',
    `query GetMcqSession($session_id: String!) {
      getMcqSession(session_id: $session_id) {
        message
        session {
          exam_id expiry_time id is_final_submitted last_submitted_index
          question_answer { given_ans id is_submitted submit_time }
          questions {
            id question_no title description difficulty_level allocated_marks
            allocated_time has_math_equation markdown_version question_type source u_code
            mcq_options { description no }
          }
          title quiz_type
        }
      }
    }`,
    { session_id: sessionId },
  )
  return response.data?.getMcqSession?.session ?? null
}

export async function createSavedQuestion(
  sessionId: string,
  questionId: string,
): Promise<boolean> {
  const response = await shikhoApi.graphql<{
    createSavedQuestion?: { id?: string | null } | null
  }>(
    'CreateSavedQuestion',
    `mutation CreateSavedQuestion($session_id: String = "", $question_id: String = "") {
      createSavedQuestion(question_id: $question_id, session_id: $session_id) {
        allocated_marks allocated_time
        chapter { id name no }
        class correct_option description created_at difficulty_level given_answer
        has_math_equation id is_correct is_deleted is_submitted markdown_version
        mcq_options { description no }
        question_id question_type session_id solution source
        subject { code display display_bn id }
        title updated_at
      }
    }`,
    { session_id: sessionId, question_id: questionId },
  )
  return response.data?.createSavedQuestion?.id != null
}
