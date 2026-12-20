// Ported from MaxBirdN modeltest/data/ModelTestRepository.kt,
// ModelTestModels.kt and ModelTestViewModel.kt.
// Operation names, variable names, payload fields and branch direction match
// Android. Fabricated Android fallbacks (guessed IDs/scores/dates/counts,
// offline success, dummy options) are deliberately not ported.
import { shikhoApi } from './api'
import type { StudentLessonItem } from './lessons'
import { cleanOptionText, normalizeToOptionIndex, resolveCorrectOptionIndex } from './mcqAnswer'

export interface ModelTestContext {
  modelTestId: string
  lessonId?: string
  mcqSessionId?: string
  cqSessionId?: string
  isPractice?: boolean
  programId?: string
  phaseId?: string
  subjectCode?: string
  subjectTitle?: string
  subjectColor?: string | null
  title?: string
  userActivityState?: string
  startTime?: string
  endTime?: string
  accessLevel?: string
  isLocked?: boolean
}

/** Locked stays locked: access_level/is_locked are never rewritten. */
export function isModelTestLocked(
  context?: Pick<ModelTestContext, 'accessLevel' | 'isLocked'> | null,
): boolean {
  return context?.isLocked === true || context?.accessLevel?.trim().toLowerCase() === 'locked'
}

// Browser-local model-test state is non-offline only: navigation context
// (sessionStorage) and server-confirmed completion IDs (localStorage).
// There is deliberately no offline answer queue (Android
// offline_model_test_answers is excluded on web) and no answers, tokens,
// PINs or credentials are ever persisted. Both stores are bound to the
// signed-in account (owner = session user_id) so state left behind by a
// previous account — e.g. a session that expired without the logout wipe
// in App.tsx — is rejected instead of trusted. Legacy unbound values are
// discarded; the server re-derives completion on the next check.
let cachedOwnerId: string | null = null
async function currentOwnerId(): Promise<string | null> {
  try {
    const session = await shikhoApi.session()
    cachedOwnerId = session.authenticated && session.user_id?.trim() ? session.user_id.trim() : null
  } catch {
    cachedOwnerId = null
  }
  return cachedOwnerId
}

const CONTEXT_KEY = 'maxbird_model_test_context'
// Whitelist the persisted fields so a caller passing extra properties at
// runtime can never smuggle tokens/answers into sessionStorage.
function sanitizeModelTestContext(context: ModelTestContext): ModelTestContext {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
  return {
    modelTestId: text(context.modelTestId) ?? '',
    lessonId: text(context.lessonId),
    mcqSessionId: text(context.mcqSessionId),
    cqSessionId: text(context.cqSessionId),
    isPractice: context.isPractice === true ? true : undefined,
    programId: text(context.programId),
    phaseId: text(context.phaseId),
    subjectCode: text(context.subjectCode),
    subjectTitle: text(context.subjectTitle),
    subjectColor: text(context.subjectColor) ?? null,
    title: text(context.title),
    userActivityState: text(context.userActivityState),
    startTime: text(context.startTime),
    endTime: text(context.endTime),
    accessLevel: text(context.accessLevel),
    isLocked: context.isLocked === true ? true : undefined,
  }
}
export function saveModelTestContext(context: ModelTestContext): void {
  const clean = sanitizeModelTestContext(context)
  if (!clean.modelTestId) return
  const write = (owner: string | null) => {
    if (!owner) return
    try { sessionStorage.setItem(CONTEXT_KEY, JSON.stringify({ owner, context: clean })) } catch { /* private mode */ }
  }
  // Synchronous write when the owner is already known (pagehide/visibility
  // saves cannot wait on a fetch); a stale owner only makes load reject it.
  if (cachedOwnerId) write(cachedOwnerId)
  else void currentOwnerId().then(write)
}
export async function loadModelTestContext(): Promise<ModelTestContext | null> {
  try {
    const raw = sessionStorage.getItem(CONTEXT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { owner?: unknown; context?: ModelTestContext }
    const owner = await currentOwnerId()
    if (!owner || parsed.owner !== owner || !parsed.context?.modelTestId) {
      sessionStorage.removeItem(CONTEXT_KEY)
      return null
    }
    return sanitizeModelTestContext(parsed.context)
  } catch { return null }
}

export function isModelTestLesson(lesson: StudentLessonItem): boolean {
  const contains = (value?: string | null) => value?.toLowerCase().includes('modeltest') === true
  return (
    lesson.content_type?.toLowerCase() === 'modeltest' ||
    Boolean(lesson.model_test) ||
    contains(lesson.class_type) ||
    contains(lesson.type) ||
    contains(lesson.tag) ||
    lesson.title?.toLowerCase().includes('model test') === true ||
    lesson.title?.includes('মডেল টেস্ট') === true
  )
}

export function modelTestContextFromLesson(
  lesson: StudentLessonItem,
  extra: Partial<ModelTestContext> = {},
): ModelTestContext {
  return {
    ...extra,
    modelTestId: lesson.content_id?.trim() || lesson.id,
    lessonId: lesson.id,
    title: lesson.title ?? undefined,
    userActivityState: lesson.user_activity_state ?? undefined,
    startTime: lesson.start_time ?? lesson.live_class?.start_time ?? undefined,
    endTime: lesson.end_time ?? lesson.live_class?.end_time ?? undefined,
    programId: extra.programId ?? lesson.program_id ?? undefined,
    phaseId: extra.phaseId ?? lesson.phase_id ?? undefined,
    subjectCode: extra.subjectCode ?? lesson.subject_code ?? lesson.subject_id ?? undefined,
    subjectTitle: extra.subjectTitle ?? lesson.subject_name ?? undefined,
    accessLevel: extra.accessLevel ?? lesson.access_level ?? undefined,
    isLocked:
      extra.isLocked ??
      (lesson.is_locked === true || lesson.access_level?.trim().toLowerCase() === 'locked'
        ? true
        : undefined),
  }
}

/**
 * parseIsoDateToMillis / parseIsoToDhakaMillis equivalent:
 * 0000-00-00 and 1970-01-01 are null; time-only means today in Dhaka;
 * date-only / zero-time end values use end of Dhaka day; naive datetimes
 * are Dhaka time; integer epoch >1e9 (seconds below 1e11).
 */
export function parseModelTestDate(value?: string | null, isEndOfDay = false): number | null {
  if (!value?.trim()) return null
  const raw = value.trim()
  if (raw.startsWith('0000-00-00') || raw.startsWith('1970-01-01')) return null

  if (!raw.includes('-') && raw.includes(':')) {
    const parts = raw.split(':')
    const hour = Number.parseInt(parts[0]?.trim() ?? '', 10) || 0
    const minute = Number.parseInt(parts[1]?.trim() ?? '', 10) || 0
    const second = Number.parseInt((parts[2]?.trim() ?? '').slice(0, 2), 10) || 0
    const dhakaToday = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    const ms = isEndOfDay && hour === 23 && minute === 59 ? '.999' : ''
    const parsed = Date.parse(
      `${dhakaToday}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}${ms}+06:00`,
    )
    return Number.isFinite(parsed) ? parsed : null
  }

  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw)
  const isZeroTime = raw.includes('T00:00:00') || raw.includes(' 00:00:00')
  if (isDateOnly || (isZeroTime && isEndOfDay)) {
    const datePart = raw.slice(0, 10)
    const parsed = Date.parse(
      `${datePart}T${isEndOfDay ? '23:59:59.999' : '00:00:00'}+06:00`,
    )
    return Number.isFinite(parsed) ? parsed : null
  }

  if (/^-?\d+$/.test(raw)) {
    const numeric = Number(raw)
    if (numeric > 1_000_000_000) {
      return numeric < 100_000_000_000 ? numeric * 1000 : numeric
    }
    return null
  }

  const normalized = raw.replace(' ', 'T')
  const hasZone = /z$/i.test(normalized) || /[+-]\d{2}:?\d{2}$/.test(normalized.slice(10))
  const parsed = Date.parse(hasZone ? normalized : `${normalized.slice(0, 19)}+06:00`)
  if (!Number.isFinite(parsed)) return null
  if (isEndOfDay) {
    const dhakaTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(parsed))
    if (dhakaTime === '00:00:00') {
      const dhakaDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(parsed))
      return Date.parse(`${dhakaDate}T23:59:59.999+06:00`)
    }
  }
  return parsed
}

export type ModelTestStatus = 'completed' | 'live' | 'missed' | 'upcoming'

export function dashboardModelTestStatus(lesson: StudentLessonItem, now = Date.now()): ModelTestStatus {
  const state = lesson.user_activity_state?.toUpperCase() ?? ''
  const startMs = parseModelTestDate(lesson.start_time)
  const endMs = parseModelTestDate(lesson.end_time, true)
  const completed = state === 'COMPLETED' || state === 'ATTENDED'
  // Android isLiveNow for model tests is isExamLive: LIVE state, else
  // start (lesson or live_class) -5min .. end (lesson or live_class,
  // default start+90min). live_class.is_on_going does not count.
  const examStartMs = parseModelTestDate(lesson.start_time ?? lesson.live_class?.start_time)
  const examEndMs =
    parseModelTestDate(lesson.end_time ?? lesson.live_class?.end_time, true) ??
    (examStartMs != null ? examStartMs + 90 * 60_000 : null)
  const isExamLive =
    state === 'LIVE' ||
    (examStartMs != null &&
      examEndMs != null &&
      now >= examStartMs - 5 * 60_000 &&
      now <= examEndMs)
  const live =
    !completed &&
    (state === 'LIVE' ||
      isExamLive ||
      (startMs != null && now >= startMs - 5 * 60_000 && (endMs == null || now <= endMs)))
  const missed = !live && !completed && ((endMs != null && now > endMs) || state === 'MISSED')
  return live ? 'live' : completed ? 'completed' : missed ? 'missed' : 'upcoming'
}

export interface ModelTestStage {
  id?: string | null
  name?: string | null
  allocated_exam_duration?: number | null
  exam_duration?: number | null
  no_of_questions?: number | null
  type?: string | null
  title?: string | null
  is_mandatory?: boolean | null
  serial?: number | null
  subject_id?: string | null
}
export interface ModelTestInfo {
  id: string
  title?: string | null
  start_time?: string | null
  end_time?: string | null
  exam_date?: string | null
  exam_end_time?: string | null
  exam_category?: string | null
  mandatory_subjects?: unknown
  sessions_to_answer?: number | null
  exam_group_logic?: unknown
  type?: string | null
  is_completed?: boolean | null
  is_missed?: boolean | null
  user_activity_state?: string | null
  mcq_count?: number | null
  cq_count?: number | null
  mcq_duration_minutes?: number | null
  cq_duration_minutes?: number | null
  stages?: ModelTestStage[] | null
  stage_grouping?: {
    cq_grouping?: { exam_stage_sequence?: unknown; sessions_to_answer?: number | null; stages?: ModelTestStage[] | null } | null
    cq_or_mcq_grouping?: { exam_stage_sequence?: unknown; sessions_to_answer?: number | null; stages?: ModelTestStage[] | null } | null
    mcq_grouping?: { exam_stage_sequence?: unknown; sessions_to_answer?: number | null; stages?: ModelTestStage[] | null } | null
  } | null
  exam_slots?: Array<{ name?: string | null; start_time?: string | null }> | null
  subjects?: Array<{ code?: string | null; color_code?: string | null; display_bn?: string | null; parent_code?: string | null; group?: string | null }> | null
  hierarchy?: Array<{ code?: string | null; display_bn?: string | null; icon?: string | null; chapters?: Array<{ id?: string | null; no?: number | null; name?: string | null }> | null }> | null
}

export function detailModelTestStatus(input: {
  info?: ModelTestInfo | null
  userActivityState?: string | null
  startTime?: string | null
  endTime?: string | null
  countdownFinished?: boolean
  completedOverride?: boolean
  now?: number
}): ModelTestStatus {
  const now = input.now ?? Date.now()
  const completed =
    input.completedOverride === true ||
    input.info?.is_completed === true ||
    ['COMPLETED', 'ATTENDED'].includes(input.info?.user_activity_state?.toUpperCase() ?? '') ||
    ['COMPLETED', 'ATTENDED'].includes(input.userActivityState?.toUpperCase() ?? '')
  const state = completed
    ? 'COMPLETED'
    : ((input.info?.user_activity_state?.trim() ? input.info.user_activity_state : input.userActivityState) || '').toUpperCase()
  const startMs = parseModelTestDate(input.info?.start_time ?? input.startTime)
  const endMs = parseModelTestDate(input.info?.end_time ?? input.endTime, true)
  const live = (() => {
    if (completed) return false
    if (state === 'LIVE') return true
    if (endMs != null && now > endMs) return false
    return (
      (startMs != null && now >= startMs - 5 * 60_000) ||
      input.countdownFinished === true ||
      (startMs == null && state !== 'UPCOMING')
    )
  })()
  const upcoming = (() => {
    if (live || completed || state === 'MISSED') return false
    if (startMs != null && now < startMs - 5 * 60_000 && !input.countdownFinished) return true
    return state === 'UPCOMING' && (startMs == null || now < startMs)
  })()
  const missed =
    !live && !upcoming && !completed &&
    ((endMs != null && now > endMs) || state === 'MISSED' || input.info?.is_missed === true)
  return completed ? 'completed' : live ? 'live' : missed ? 'missed' : 'upcoming'
}

async function graphql<T>(operationName: string, query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await shikhoApi.graphql<T>(operationName, query, variables)
  // Android executeApiQuery does not reject on the GraphQL errors field;
  // callers throw their own error when the expected data is missing.
  if (!response.data) {
    throw new Error(
      response.errors?.map((error) => error.message).filter(Boolean).join(', ') ||
        `${operationName} returned no data`,
    )
  }
  return response.data
}

export async function fetchSubjectSpecificLessons(input: {
  programId: string; phaseId: string; subjectId: string; contentType: 'ModelTest' | 'LiveClass'
}): Promise<StudentLessonItem[]> {
  const data = await graphql<{ studentSpecificLessons?: { data?: StudentLessonItem[] } }>(
    'SubjectSpecificModelTestsOrLiveClass',
    `query SubjectSpecificModelTestsOrLiveClass($program_id: String!, $content_type: LessonContentTypeEnum!, $phase_id: String!, $subject_id: String!) {
      studentSpecificLessons(program_id: $program_id, phase_id: $phase_id, content_type: $content_type, subject_id: $subject_id) {
        data { access_level title id content_id content_type program_id user_activity_state start_time end_time subject_name
          model_test { result_publish_time type exam_category }
          live_class { chapter_id chapter_name end_time is_on_going start_time subject_name subject_id id type }
          phase_id }
      }
    }`,
    { program_id: input.programId, phase_id: input.phaseId, subject_id: input.subjectId, content_type: input.contentType },
  )
  return data.studentSpecificLessons?.data ?? []
}

export async function fetchModelTestInfo(modelTestId: string): Promise<ModelTestInfo> {
  const data = await graphql<{ modelTest?: ModelTestInfo; getModelTestInfo?: ModelTestInfo }>(
    'GetModelTestInfo',
    `query GetModelTestInfo($id: String!) {
      modelTest(id: $id) {
        title mandatory_subjects sessions_to_answer exam_group_logic exam_end_time exam_date exam_category
        exam_slots { name start_time }
        stages { id exam_duration allocated_exam_duration type no_of_questions }
        type
        subjects { code color_code display_bn parent_code group }
        stage_grouping {
          cq_grouping { exam_stage_sequence sessions_to_answer stages { allocated_exam_duration exam_duration id is_mandatory no_of_questions serial subject_id title type } }
          cq_or_mcq_grouping { exam_stage_sequence sessions_to_answer stages { allocated_exam_duration exam_duration id is_mandatory no_of_questions serial subject_id title type } }
          mcq_grouping { exam_stage_sequence sessions_to_answer stages { allocated_exam_duration exam_duration id is_mandatory no_of_questions serial subject_id title type } }
        }
        hierarchy { chapters { id no name } code display_bn icon }
      }
    }`,
    { id: modelTestId },
  )
  const raw = data.modelTest ?? data.getModelTestInfo
  if (!raw) throw new Error('Model Test details not found')
  // Android counts/durations come from stages; stage_grouping is the
  // ViewModel's stage-id fallback, so use its real counts/durations only
  // when the top-level stage is absent. Missing values stay null.
  const mcqStage =
    raw.stages?.find((stage) => stage.type?.toUpperCase() === 'MCQ') ??
    raw.stage_grouping?.mcq_grouping?.stages?.find((stage) => stage.type?.toUpperCase() === 'MCQ') ??
    raw.stage_grouping?.mcq_grouping?.stages?.[0]
  const cqStage =
    raw.stages?.find((stage) => stage.type?.toUpperCase() === 'CQ') ??
    raw.stage_grouping?.cq_grouping?.stages?.find((stage) => stage.type?.toUpperCase() === 'CQ') ??
    raw.stage_grouping?.cq_grouping?.stages?.[0]
  const baseDate = raw.exam_date?.slice(0, 10)
  const validBaseDate = baseDate?.length === 10 && baseDate.includes('-') ? baseDate : null
  const slotStart = raw.exam_slots?.[0]?.start_time?.trim()
  const rawEnd = (raw.exam_end_time ?? raw.end_time)?.trim()
  const rawStart = raw.start_time?.trim() ? raw.start_time : undefined
  const rawEndFull = raw.end_time?.trim() ? raw.end_time : undefined
  const startTime =
    rawStart && rawStart.length > 10 ? rawStart
    : validBaseDate && slotStart && !slotStart.includes('-') ? `${validBaseDate}T${slotStart}+06:00`
    : slotStart && slotStart.length > 10 ? slotStart
    : rawStart || (validBaseDate ? `${validBaseDate}T00:00:00+06:00` : slotStart)
  const endTime =
    rawEndFull && rawEndFull.length > 10 ? rawEndFull
    : validBaseDate && rawEnd && !rawEnd.includes('-') ? `${validBaseDate}T${rawEnd}+06:00`
    : rawEnd && rawEnd.length > 10 ? rawEnd
    : validBaseDate ? `${validBaseDate}T23:59:59+06:00` : rawEnd
  return {
    ...raw,
    id: modelTestId,
    start_time: startTime ?? null,
    end_time: endTime ?? null,
    mcq_count: mcqStage?.no_of_questions ?? null,
    cq_count: cqStage?.no_of_questions ?? null,
    mcq_duration_minutes: mcqStage?.exam_duration ?? mcqStage?.allocated_exam_duration ?? null,
    cq_duration_minutes: cqStage?.exam_duration ?? cqStage?.allocated_exam_duration ?? null,
  }
}

export async function fetchModelTestStages(modelTestId: string): Promise<ModelTestStage[]> {
  const data = await graphql<{ modelTest?: { stages?: ModelTestStage[] }; getModelTestStages?: ModelTestStage[] }>(
    'GetModelTestStages',
    `query GetModelTestStages($id: String!) {
      modelTest(id: $id) { stages { title type id } }
    }`,
    { id: modelTestId },
  )
  return data.modelTest?.stages ?? data.getModelTestStages ?? []
}

export interface ModelTestSessionStage {
  type?: string | null; is_running?: boolean | null; is_completed?: boolean | null
  session_id?: string | null; start_time?: string | null; end_time?: string | null
}
export interface ModelTestSession {
  id?: string | null; is_final_submitted?: boolean | null; stages?: ModelTestSessionStage[] | null
  mcq_session_id?: string | null; cq_session_id?: string | null; session_id?: string | null
}
export function effectiveMcqSessionId(session?: ModelTestSession | null): string {
  // ModelTestSessionResult.getEffectiveMcqSessionId, then the ViewModel's
  // session.id fallback. Android's final modelTestId fallback is a
  // fabricated session ID and is deliberately not ported.
  return (
    session?.stages?.find((stage) => stage.type?.toUpperCase() === 'MCQ')?.session_id ??
    session?.mcq_session_id ??
    session?.session_id ??
    session?.id ??
    ''
  )
}
export function effectiveCqSessionId(session?: ModelTestSession | null): string {
  return (
    session?.stages?.find((stage) => stage.type?.toUpperCase() === 'CQ')?.session_id ??
    session?.cq_session_id ??
    ''
  )
}

const SESSION_QUERY = `query GetModelTestSessions($is_practice: Boolean!, $model_test_id: String!, $lesson_id: String, $query_only: Boolean!) {
  getModelTestSession(is_practice: $is_practice, model_test_id: $model_test_id, lesson_id: $lesson_id, query_only: $query_only) {
    id is_final_submitted stages { type is_running is_completed session_id start_time end_time }
  }
}`

export async function createModelTestSession(input: {
  modelTestId: string; isPractice: boolean; lessonId?: string | null
}): Promise<ModelTestSession> {
  const attempt = async (lessonId: string | null) => {
    const data = await graphql<{ getModelTestSession?: ModelTestSession; getModelTestSessions?: ModelTestSession }>(
      'GetModelTestSessions', SESSION_QUERY,
      { is_practice: input.isPractice, model_test_id: input.modelTestId, lesson_id: lessonId, query_only: false },
    )
    return data.getModelTestSession ?? data.getModelTestSessions ?? null
  }
  try {
    const session = await attempt(input.lessonId?.trim() ? input.lessonId : null)
    if (session) return session
    throw new Error('Failed to generate model test session')
  } catch (error) {
    if (input.isPractice) throw error
    const fallback = await attempt(input.lessonId ?? '')
    if (!fallback) throw new Error('Failed to generate model test session')
    return fallback
  }
}

const COMPLETED_KEY = 'maxbird_model_test_completed'
function readCompletedIds(owner: string): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(COMPLETED_KEY) ?? 'null') as
      | { owner?: unknown; ids?: unknown }
      | null
    if (!parsed || parsed.owner !== owner || !Array.isArray(parsed.ids)) {
      // Legacy unbound array or another account's mark: never trust it.
      if (parsed) localStorage.removeItem(COMPLETED_KEY)
      return new Set()
    }
    return new Set(parsed.ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
  } catch { return new Set() }
}
function writeCompletedId(owner: string, modelTestId: string): void {
  try {
    const ids = readCompletedIds(owner)
    ids.add(modelTestId)
    localStorage.setItem(COMPLETED_KEY, JSON.stringify({ owner, ids: [...ids] }))
  } catch { /* private mode */ }
}
export function markModelTestCompletedLocally(modelTestId: string): void {
  if (!modelTestId.trim()) return
  // Only ever called after a server-confirmed final submit; bind the mark
  // to the account the server just confirmed. If the session cannot be
  // verified the mark is skipped — the next completion check re-derives
  // it from the server, so nothing is fabricated offline.
  void currentOwnerId().then((owner) => {
    if (owner) writeCompletedId(owner, modelTestId)
  })
}

export async function checkModelTestCompletionStatus(modelTestId: string, lessonId?: string | null): Promise<boolean> {
  // Android: local completed mark short-circuits; a server-confirmed
  // completion is marked locally; errors fall back to the local mark.
  // Web keeps that only for a mark bound to the currently signed-in
  // account; an unverifiable session trusts nothing local (offline is
  // excluded, so no fabricated completion).
  const owner = await currentOwnerId()
  if (!owner) return false
  if (readCompletedIds(owner).has(modelTestId)) return true
  try {
  const data = await graphql<{ getModelTestSession?: ModelTestSession; getModelTestSessions?: ModelTestSession }>(
    'GetModelTestSessions',
    `query GetModelTestSessions($is_practice: Boolean!, $model_test_id: String!, $lesson_id: String, $query_only: Boolean!) {
      getModelTestSession(is_practice: $is_practice, model_test_id: $model_test_id, lesson_id: $lesson_id, query_only: $query_only) {
        id is_final_submitted stages { type is_running is_completed }
      }
    }`,
    { is_practice: false, model_test_id: modelTestId, lesson_id: lessonId?.trim() ? lessonId : null, query_only: true },
  )
  const session = data.getModelTestSession ?? data.getModelTestSessions
  const isDone =
    session?.is_final_submitted === true ||
    session?.stages?.some((stage) => stage.is_completed === true) === true
  if (isDone) writeCompletedId(owner, modelTestId)
  return isDone
  } catch {
    return readCompletedIds(owner).has(modelTestId)
  }
}

export interface PracticeAttempt {
  sessionId: string; cqSessionId: string; attemptNumber: number
  startTime?: string | null; endTime?: string | null; isCompleted?: boolean | null
}
export async function listRetakeModelTestSessions(modelTestId: string): Promise<PracticeAttempt[]> {
  const data = await graphql<{ practiceModelTestSessions?: { data?: Array<{
    id?: string; is_final_submitted?: boolean; is_finished?: boolean; start_time?: string; end_time?: string
    stages?: ModelTestSessionStage[]
  }> } }>(
    'ListRetakeModelTestSession',
    `query ListRetakeModelTestSession($model_test_id: String!) {
      practiceModelTestSessions(model_test_id: $model_test_id) {
        data { end_time id is_final_submitted is_finished model_test_id
          stages { end_time is_completed is_running session_id start_time type }
          start_time title user_id }
      }
    }`,
    { model_test_id: modelTestId },
  )
  return (data.practiceModelTestSessions?.data ?? []).map((item, index) => {
    const mcq = item.stages?.find((stage) => stage.type?.toUpperCase() === 'MCQ')
    const cq = item.stages?.find((stage) => stage.type?.toUpperCase() === 'CQ')
    return {
      sessionId: mcq?.session_id ?? item.id ?? '',
      cqSessionId: cq?.session_id ?? '',
      attemptNumber: index + 1,
      startTime: item.start_time,
      endTime: item.end_time,
      isCompleted: mcq?.is_completed ?? item.is_finished ?? item.is_final_submitted,
    }
  }).filter((item) => item.sessionId)
}

export interface ModelTestMcqOption { index: number; letter: string; text: string }
export interface ModelTestMcqQuestion {
  id: string; title: string; questionNo?: string | null; options: ModelTestMcqOption[]
  userSelectedOption?: number | null
}
export interface McqExam {
  sessionId: string; title?: string | null; expiryTime?: string | null; questions: ModelTestMcqQuestion[]
}

export async function fetchMcqInfoOfModelTest(sessionId: string): Promise<McqExam> {
  const data = await graphql<{ getMcqSession?: { session?: {
    title?: string; expiry_time?: string
    question_answer?: Array<{ id: string; given_ans?: string; submit_time?: string }>
    questions?: Array<{ id: string; question_no?: string; markdown_version?: number; title?: string; mcq_options?: Array<{ no?: string; description?: string }> }>
  } } }>(
    'GetMcqInfoOfModelTest',
    `query GetMcqInfoOfModelTest($session_id: String!) {
      getMcqSession(session_id: $session_id) {
        session { title expiry_time question_answer { id given_ans submit_time }
          questions { id question_no markdown_version title mcq_options { no description } } }
      }
    }`,
    { session_id: sessionId },
  )
  const session = data.getMcqSession?.session
  const rawQuestions = (session?.questions ?? []).filter((question) => question.id?.trim())
  if (!session || !rawQuestions.length) throw new Error('MCQ questions could not be loaded from server')
  const answered = new Map((session.question_answer ?? []).map((item) => [item.id, item.given_ans]))
  return {
    sessionId,
    title: session.title,
    expiryTime: session.expiry_time,
    questions: rawQuestions.map((question, questionIndex) => {
      const options = (question.mcq_options ?? []).map((option, index) => ({
        index,
        letter: option.no?.trim() || String.fromCharCode(65 + index),
        text: cleanOptionText(option.description) || option.no || '',
      }))
      const given = answered.get(question.id)
      const selected = given
        ? normalizeToOptionIndex(given) ??
          options.findIndex((option) => option.letter.toLowerCase() === given.toLowerCase())
        : null
      return {
        id: question.id,
        title: question.title?.trim() || `Question ${questionIndex + 1}`,
        questionNo: question.question_no,
        options,
        userSelectedOption:
          selected != null && selected >= 0 && selected < options.length ? selected : null,
      }
    }),
  }
}

export async function submitModelTestMcq(input: {
  sessionId: string
  answers: Record<string, number>
  isFinalSubmitted: boolean
  isTimeout?: boolean
}): Promise<void> {
  if (!input.sessionId.trim()) throw new Error('MCQ session was not returned by server')
  const submitTime = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const answers = Object.entries(input.answers)
    .filter(([id, index]) => id.trim() && Number.isInteger(index) && index >= 0 && index < 26)
    .map(([id, index]) => ({ id, given_ans: String.fromCharCode(65 + index), submit_time: submitTime }))
  const data = await graphql<{ submitMcqSession?: { session?: { id?: string } } }>(
    'SubmitMcqOfModelQuestion',
    `mutation SubmitMcqOfModelQuestion($is_final_submitted: Boolean!, $is_timeout: Boolean!, $id: String!, $answers: [UpdateMcqSessionsQuestionAnswer]!) {
      submitMcqSession(id: $id, is_final_submitted: $is_final_submitted, is_timeout: $is_timeout, question_answer: $answers) {
        session { id }
      }
    }`,
    {
      id: input.sessionId,
      is_final_submitted: input.isFinalSubmitted,
      is_timeout: input.isTimeout === true,
      answers,
    },
  )
  if (!data.submitMcqSession) throw new Error('MCQ answer could not be saved')
}

export interface McqMinimalResult { correct: number; total: number }
export async function fetchMcqResultMinimal(sessionId: string): Promise<McqMinimalResult> {
  const data = await graphql<{ getMcqSessionMinimumResult?: { total?: number; correct?: number; total_questions?: number; correct_answers?: number } }>(
    'GetMcqResultMinimal',
    `query GetMcqResultMinimal($sessionId: String!) {
      getMcqSessionMinimumResult(session_id: $sessionId) { total correct }
    }`,
    { sessionId },
  )
  const result = data.getMcqSessionMinimumResult
  const correct = result?.correct ?? result?.correct_answers
  const total = result?.total ?? result?.total_questions
  // Android defaults missing correct/total to 0/30; a missing score is
  // unavailable here, never fabricated.
  if (
    correct == null || total == null ||
    !Number.isFinite(correct) || !Number.isFinite(total) ||
    total <= 0 || correct < 0 || correct > total
  ) {
    throw new Error('MCQ result is not available yet')
  }
  return { correct, total }
}

export interface CqSubQuestion { key: string; question: string; marks?: number | null }
export interface CqQuestion {
  id: string; questionNo?: string; stimulus: string; totalMarks?: number | null
  subQuestions: CqSubQuestion[]; uCode?: string
}
export interface CqSessionInfo {
  id: string; examId?: string; title?: string; uCode?: string
  expiryTime?: string; submissionEndTime?: string; isFinalSubmitted?: boolean
  questions: CqQuestion[]
  uploadedPages: Record<string, Array<{ pageNo: number; fileId?: string; url?: string; uploadStatus?: string }>>
  submittedQuestionIds: string[]
}

type RawCqSession = {
  id?: string; exam_id?: string; title?: string; u_code?: unknown; expiry_time?: string
  submission_end_time?: string; is_final_submitted?: boolean
  question_answer?: Array<{
    id?: string; is_submitted?: boolean
    given_answers?: Array<{ page_no?: number; file_id?: string; upload_status?: string; original_file_info?: { file_id?: string; page_no?: number; url?: string; upload_status?: string } }>
  }>
  questions?: Array<{
    id?: string; question_no?: unknown; title?: string; description?: string; total_marks?: unknown; u_code?: unknown
    sub_questions?: Array<{ question?: string; marks?: unknown }>
  }>
}

function numberOrNull(value: unknown): number | null {
  // Number(null) is 0, which would fabricate marks/durations/counts.
  if (value == null || typeof value === 'boolean') return null
  if (typeof value === 'string' && !value.trim()) return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}
function mapCqSession(sessionId: string, raw: RawCqSession): CqSessionInfo {
  const keys = ['ক', 'খ', 'গ', 'ঘ']
  const uploadedPages: CqSessionInfo['uploadedPages'] = {}
  const submittedQuestionIds: string[] = []
  for (const answer of raw.question_answer ?? []) {
    if (!answer.id) continue
    if (answer.is_submitted) submittedQuestionIds.push(answer.id)
    const pages = (answer.given_answers ?? []).map((page, index) => ({
      pageNo: page.original_file_info?.page_no ?? page.page_no ?? index + 1,
      fileId: page.original_file_info?.file_id ?? page.file_id,
      url: page.original_file_info?.url,
      uploadStatus: page.original_file_info?.upload_status ?? page.upload_status,
    })).filter((page) => page.fileId || page.url)
    if (pages.length) uploadedPages[answer.id] = pages.sort((a, b) => a.pageNo - b.pageNo)
  }
  return {
    id: raw.id || sessionId,
    examId: raw.exam_id,
    title: raw.title,
    uCode: raw.u_code == null ? undefined : String(raw.u_code).trim() || undefined,
    expiryTime: raw.expiry_time,
    submissionEndTime: raw.submission_end_time,
    isFinalSubmitted: raw.is_final_submitted,
    uploadedPages,
    submittedQuestionIds,
    questions: (raw.questions ?? []).filter((question) => question.id).map((question) => ({
      id: question.id!,
      questionNo: question.question_no == null ? undefined : String(question.question_no),
      stimulus: question.title?.trim() || question.description?.trim() || '',
      totalMarks: numberOrNull(question.total_marks),
      uCode: question.u_code == null ? undefined : String(question.u_code).trim() || undefined,
      subQuestions: (question.sub_questions ?? []).map((sub, index) => ({
        key: keys[index] ?? String(index + 1),
        question: sub.question ?? '',
        marks: numberOrNull(sub.marks),
      })),
    })),
  }
}

export async function fetchCqInfoOfModelTest(sessionId: string): Promise<CqSessionInfo> {
  const data = await graphql<{ getCqSession?: { session?: RawCqSession } }>(
    'GetCqInfoOfModelTest',
    `query GetCqInfoOfModelTest($session_id: String!) {
      getCqSession(session_id: $session_id) {
        session { title u_code exam_id submission_end_time expiry_time stage
          question_answer { is_submitted id given_answers { page_no file_id upload_status original_file_info { file_id page_no url upload_status } } }
          questions { id question_no title markdown_version total_marks sub_questions { question marks } } }
      }
    }`,
    { session_id: sessionId },
  )
  const session = data.getCqSession?.session
  if (!session) throw new Error('CQ questions could not be loaded from server')
  return mapCqSession(sessionId, session)
}

export interface ModelTestPreResult {
  title?: string; subjectId?: string; subjectName?: string; grade?: string
  mcqScore?: number | null; mcqTotal?: number | null; cqScore?: number | null; cqTotal?: number | null
  totalScore?: number | null; totalMarks?: number | null; accuracy?: number | null
  stages: Array<{ title?: string; type?: string; sessionId?: string; startTime?: string | null; endTime?: string | null; isRunning?: boolean | null; correct?: number | null; incorrect?: number | null; marksObtained?: number | null; totalMarks?: number | null; totalQuestion?: number | null; isPassed?: boolean | null }>
}
export async function fetchModelTestPreResult(modelTestId: string): Promise<ModelTestPreResult> {
  const data = await graphql<{ getModelTestPreResult?: {
    title?: string; subject_id?: string; subject_name?: string
    result?: { cq_obtained_marks?: number; cq_total_marks?: number; grade?: string; mcq_obtained_marks?: number; mcq_total_marks?: number }
    stages?: Array<{ result?: { correct_answer?: number; incorrect_answer?: number; marks_obtained?: number; is_passed?: boolean; total_marks?: number; total_question?: number; id?: string }; title?: string; type?: string; session_id?: string; start_time?: string; end_time?: string; is_running?: boolean }>
  } }>(
    'GetModelTestPreResult',
    `query GetModelTestPreResult($id: String!) {
      getModelTestPreResult(model_test_id: $id) {
        result { cq_obtained_marks cq_total_marks grade mcq_obtained_marks mcq_total_marks }
        stages { result { correct_answer incorrect_answer marks_obtained is_passed total_marks total_question id }
          end_time start_time title type is_running session_id }
        subject_id subject_name title
      }
    }`,
    { id: modelTestId },
  )
  const raw = data.getModelTestPreResult
  if (!raw) throw new Error('Overall result is not available yet')
  const mcqScore = raw.result?.mcq_obtained_marks ?? null
  const mcqTotal = raw.result?.mcq_total_marks ?? null
  const cqScore = raw.result?.cq_obtained_marks ?? null
  const cqTotal = raw.result?.cq_total_marks ?? null
  // A partial (MCQ-only or CQ-only) sum is not an overall score.
  const totalScore = mcqScore != null && cqScore != null ? mcqScore + cqScore : null
  const totalMarks = mcqTotal != null && cqTotal != null ? mcqTotal + cqTotal : null
  return {
    title: raw.title, subjectId: raw.subject_id, subjectName: raw.subject_name, grade: raw.result?.grade,
    mcqScore, mcqTotal, cqScore, cqTotal, totalScore, totalMarks,
    accuracy: totalScore != null && totalMarks ? (totalScore / totalMarks) * 100 : null,
    stages: (raw.stages ?? []).map((stage) => ({
      title: stage.title, type: stage.type, sessionId: stage.session_id,
      startTime: stage.start_time, endTime: stage.end_time, isRunning: stage.is_running,
      correct: stage.result?.correct_answer, incorrect: stage.result?.incorrect_answer,
      marksObtained: stage.result?.marks_obtained, totalMarks: stage.result?.total_marks,
      totalQuestion: stage.result?.total_question, isPassed: stage.result?.is_passed,
    })),
  }
}

export interface FeedbackItem {
  id: string; questionNo?: string; title: string; options: ModelTestMcqOption[]
  userOption?: number | null; correctOption?: number | null; isCorrect?: boolean | null
  solution?: string; solutionImage?: string
}
export interface ModelTestFeedback {
  message?: string; total: number; correct: number; wrong: number; unattempted: number; items: FeedbackItem[]
}
export async function fetchModelTestMcqFeedback(sessionId: string): Promise<ModelTestFeedback> {
  const data = await graphql<{ getMcqSessionFeedback?: { message?: string; session?: {
    question_answer?: Array<{ id: string; correct_ans?: string; given_ans?: string; is_correct?: boolean }>
    questions?: Array<{ id: string; question_no?: string; title?: string; description?: string; given_ans?: string; correct_option?: string; solution?: string; solution_img?: string; mcq_options?: Array<{ no?: string; description?: string }> }>
  } } }>(
    'GetMcqSessionFeedback',
    `query GetMcqSessionFeedback($session_id: String!) {
      getMcqSessionFeedback(session_id: $session_id) {
        message
        session { exam_id expiry_time id init_time is_final_submitted is_started is_timeout last_submission_time last_submitted_index
          question_answer { correct_ans given_ans id is_correct is_submitted submit_time }
          questions { allocated_marks allocated_time chapter { id name no } class correct_option created_at description difficulty_level given_ans has_math_equation id is_active markdown_version mcq_options { description no } question_no question_type solution solution_img source subject { code display display_bn } subscription_type title topics { id name } u_code updated_at } }
      }
    }`,
    { session_id: sessionId },
  )
  const session = data.getMcqSessionFeedback?.session
  if (!session?.questions?.length) throw new Error('Feedback session empty')
  // Android: enrich blank feedback titles from getMcqInfoOfModelTest.
  const baseTitles = session.questions.some((question) => !question.title?.trim())
    ? new Map(
        (await fetchMcqInfoOfModelTest(sessionId).catch(() => null))?.questions.map(
          (question) => [question.id, question.title] as const,
        ) ?? [],
      )
    : new Map<string, string>()
  const answers = new Map((session.question_answer ?? []).map((item) => [item.id, item]))
  const items = session.questions.map((question, index) => {
    const answer = answers.get(question.id)
    const options = (question.mcq_options ?? []).map((option, optionIndex) => ({
      index: optionIndex,
      letter: option.no?.trim() || String.fromCharCode(65 + optionIndex),
      text: cleanOptionText(option.description) || option.no || '',
    }))
    const given = answer?.given_ans?.trim() || question.given_ans
    const userOption = given
      ? normalizeToOptionIndex(given) ?? options.findIndex((option) => option.letter.toLowerCase() === given.toLowerCase())
      : null
    const solution = question.solution?.trim() || question.description?.trim() || undefined
    const resolvedCorrect = resolveCorrectOptionIndex({
      directCorrectOption: question.correct_option ?? answer?.correct_ans,
      ansCorrectOption: answer?.correct_ans,
      solutionText: solution,
      optionsDescriptions: (question.mcq_options ?? []).map((option) => option.description),
      userSelectedOptionIndex: userOption != null && userOption >= 0 ? userOption : null,
      isUserMarkedCorrectByServer: answer?.is_correct,
    })
    const correctOption =
      resolvedCorrect != null && resolvedCorrect >= 0 && resolvedCorrect < options.length
        ? resolvedCorrect
        : null
    const validUserOption =
      userOption != null && userOption >= 0 && userOption < options.length ? userOption : null
    return {
      id: question.id,
      questionNo: question.question_no,
      title: question.title?.trim() || baseTitles.get(question.id)?.trim() || `Question ${index + 1}`,
      options,
      userOption: validUserOption,
      correctOption,
      isCorrect:
        validUserOption == null
          ? null
          : answer?.is_correct ?? (correctOption == null ? null : validUserOption === correctOption),
      solution,
      solutionImage: question.solution_img,
    }
  })
  return {
    message: data.getMcqSessionFeedback?.message,
    total: items.length,
    correct: items.filter((item) => item.isCorrect === true).length,
    wrong: items.filter((item) => item.userOption != null && item.isCorrect === false).length,
    unattempted: items.filter((item) => item.userOption == null).length,
    items,
  }
}

export async function fetchMcqMasterSolutionUrl(mcqId: string): Promise<string | null> {
  const data = await graphql<{ mcqExam?: { master_solutions?: Array<{ title?: string; url?: string }> } }>(
    'GetMCQMasterSolutionUrls',
    `query GetMCQMasterSolutionUrls($mcqId: String!) { mcqExam(id: $mcqId) { master_solutions { title url } } }`,
    { mcqId },
  )
  const url = data.mcqExam?.master_solutions?.[0]?.url
  return url?.trim() ? url : null
}
export async function fetchCqMasterSolutionUrl(cqId: string): Promise<string | null> {
  const data = await graphql<{ cqExam?: { master_solutions?: Array<{ title?: string; url?: string }> } }>(
    'GetCQMasterSolutionUrls',
    `query GetCQMasterSolutionUrls($cqId: String!) { cqExam(id: $cqId) { master_solutions { title url } } }`,
    { cqId },
  )
  const url = data.cqExam?.master_solutions?.[0]?.url
  return url?.trim() ? url : null
}

export interface CqUploadInfo {
  id?: string; numberOfQuestions?: number | null; questionsToAnswer?: number | null
  submissionDurationMinutes?: number | null; examDurationMinutes?: number | null
}
export async function fetchCqUploadRelatedInfo(cqExamId: string): Promise<CqUploadInfo> {
  const data = await graphql<{ cqExam?: { id?: string; number_of_question?: unknown; number_of_question_to_answer?: unknown; submission_duration?: unknown; exam_duration?: unknown } }>(
    'GetCqUploadRelatedInfo',
    `query GetCqUploadRelatedInfo($id: String!) { cqExam(id: $id) { id number_of_question number_of_question_to_answer submission_duration exam_duration } }`,
    { id: cqExamId },
  )
  if (!data.cqExam) throw new Error('CQ upload information is not available')
  return {
    id: data.cqExam.id,
    numberOfQuestions: numberOrNull(data.cqExam.number_of_question),
    questionsToAnswer: numberOrNull(data.cqExam.number_of_question_to_answer),
    submissionDurationMinutes: numberOrNull(data.cqExam.submission_duration),
    examDurationMinutes: numberOrNull(data.cqExam.exam_duration),
  }
}

export async function startCqSessionSubmission(sessionId: string): Promise<CqSessionInfo> {
  const data = await graphql<{ startCqSessionSubmission?: { message?: string; session?: RawCqSession } }>(
    'StartCqSessionSubmission',
    `mutation StartCqSessionSubmission($session_id: String!) {
      startCqSessionSubmission(session_id: $session_id) {
        message
        session { exam_id expiry_time id is_final_submitted is_started u_code
          question_answer { given_answers { original_file_info { file_id page_no url } } id is_submitted marks sub_questions { marks question } submit_time }
          questions { allocated_time description difficulty_level has_math_equation id markdown_version question_no question_type source sub_questions { marks question } title u_code }
          set_identifier stage start_time submission_end_time title user_id }
      }
    }`,
    { session_id: sessionId },
  )
  const session = data.startCqSessionSubmission?.session
  if (!session) throw new Error(data.startCqSessionSubmission?.message || 'Failed to start CQ submission')
  return mapCqSession(sessionId, session)
}

export interface PreSignedUrlItem { id?: string; name?: string; extension?: string; expired_at?: string; pre_signed_url?: string }
export async function fetchPreSignedUrlList(input: {
  examId: string; modelTestId: string; fileNames: string[]
}): Promise<PreSignedUrlItem[]> {
  if (!input.examId.trim() || !input.modelTestId.trim() || !input.fileNames.length) {
    throw new Error('CQ upload information is not available')
  }
  const data = await graphql<{ getPreSignedUrlList?: { data?: PreSignedUrlItem[] } }>(
    'GetPreSignedUrlList',
    `query GetPreSignedUrlList($exam_id: String!, $file_info: [PreSignedUrlInput]!, $model_test_id: String!) {
      getPreSignedUrlList(exam_id: $exam_id, file_info: $file_info, model_test_id: $model_test_id) {
        data { pre_signed_url name id extension expired_at }
      }
    }`,
    {
      exam_id: input.examId,
      model_test_id: input.modelTestId,
      file_info: input.fileNames.map((name) => ({ extension: 'jpg', name })),
    },
  )
  return data.getPreSignedUrlList?.data ?? []
}

export async function uploadCqPageToS3(uploadUrl: string, file: Blob): Promise<void> {
  const response = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'image/jpeg' },
    body: file,
  })
  if (!response.ok) throw new Error(`S3 upload failed with code ${response.status}`)
}

export async function submitCqQuestionAnswer(input: {
  sessionId: string; questionId: string
  givenAnswers: Array<{ page_no: number; file_id: string; upload_status: string }>
}): Promise<CqSessionInfo> {
  if (!input.sessionId.trim() || !input.questionId.trim()) {
    throw new Error('CQ session was not returned by server')
  }
  // An empty given_answers list is Android's clear-pages payload; every
  // non-empty entry must carry a real server file ID.
  for (const page of input.givenAnswers) {
    if (!Number.isInteger(page.page_no) || page.page_no < 1 || !page.file_id.trim()) {
      throw new Error('A saved page is missing its file ID')
    }
  }
  const submitTime = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const data = await graphql<{ submitCqSession?: { message?: string; session?: RawCqSession } }>(
    'SubmitCqSession',
    `mutation SubmitCqSession($id: String!, $is_final_submitted: Boolean!, $is_timeout: Boolean!, $id1: String!, $submit_time: String!, $given_answers: [CqGivenAnswerInput]!) {
      submitCqSession(id: $id, is_final_submitted: $is_final_submitted, is_timeout: $is_timeout,
        question_answer: { id: $id1, submit_time: $submit_time, given_answers: $given_answers }) {
        message
        session { exam_id expiry_time id is_final_submitted is_started
          question_answer { given_answers { original_file_info { file_id page_no url upload_status } } id is_submitted marks sub_questions { marks question } submit_time }
          questions { allocated_time description sub_questions { marks question } difficulty_level has_math_equation id markdown_version question_no question_type source title u_code }
          set_identifier stage start_time submission_end_time title user_id parent_id parent_type u_code }
      }
    }`,
    {
      id: input.sessionId, is_final_submitted: false, is_timeout: false,
      id1: input.questionId, submit_time: submitTime, given_answers: input.givenAnswers,
    },
  )
  const session = data.submitCqSession?.session
  if (!session) throw new Error(data.submitCqSession?.message || 'Failed to submit CQ page answers')
  return mapCqSession(input.sessionId, session)
}

export async function finalSubmitCqSession(sessionId: string, _isTimeout = false): Promise<boolean> {
  // Android finalSubmitCqSession always sends is_timeout: false.
  const data = await graphql<{ submitCqSession?: { message?: string; session?: { is_final_submitted?: boolean } } }>(
    'CqSessionFinalSubmit',
    `mutation CqSessionFinalSubmit($id: String!, $is_final_submitted: Boolean!, $is_timeout: Boolean!) {
      submitCqSession(id: $id, is_final_submitted: $is_final_submitted, is_timeout: $is_timeout) {
        message session { exam_id expiry_time id is_final_submitted is_started parent_id }
      }
    }`,
    { id: sessionId, is_final_submitted: true, is_timeout: false },
  )
  if (data.submitCqSession?.session?.is_final_submitted !== true) {
    throw new Error(data.submitCqSession?.message || 'CQ final submission was not confirmed by server')
  }
  return true
}

export async function fetchModelTestResultPublishTime(modelTestId: string): Promise<string | null> {
  const data = await graphql<{ modelTest?: { result_publish_time?: string } }>(
    'GetModelTestResultPublishTime',
    `query GetModelTestResultPublishTime($id: String!) { modelTest(id: $id) { result_publish_time } }`,
    { id: modelTestId },
  )
  return data.modelTest?.result_publish_time?.trim() || null
}
