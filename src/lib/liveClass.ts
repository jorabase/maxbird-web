// Ported from MaxBirdN:
// - api/ApiModels.kt StudentLessonItem live/recording classifiers (exact
//   condition direction, 5-minute pre-join window, 90-minute default,
//   exam/model-test precedence)
// - liveclass/LiveClassService.kt room/token steps (student identity only)
// - liveclass/poll/LivePollModels.kt
// The browser never receives the Shikho access token; Pages Functions hold it
// in HttpOnly cookies and perform the allowlisted upstream calls.

import type { StudentLessonItem } from './lessons'

export type LiveChatTargetRole = 'teacher' | 'student' | 'all'
export type ChatDeliveryStatus = 'SENDING' | 'SENT' | 'FAILED'

export interface LiveChatMessage {
  id: string
  senderName: string
  message: string
  timestamp: string
  isTeacher: boolean
  role: string
  targetRole: string
  senderPeerId: string
  status: ChatDeliveryStatus
  isPinned: boolean
  isMine: boolean
}

export interface LivePollOption {
  index: number
  text: string
  weight: number
  votesCount: number
}

export interface LivePollQuestion {
  index: number
  text: string
  type: string
  skippable: boolean
  once: boolean
  weight: number
  negative: boolean
  durationSeconds: number
  options: LivePollOption[]
  correctOptionIndex: number | null
  correctOptionIndices: number[]
  answerHidden: boolean
  totalVotes: number
  correctVotes: number
  skippedVotes: number
}

export interface LivePollUserResponse {
  responseId: string
  pollId: string
  questionIndex: number
  selectedOptionIndex: number
  selectedOptionIndices: number[]
  durationMs: number
  isCorrect: boolean
  skipped: boolean
  update: boolean
  peerId: string
  userId: string
  userName: string
}

export interface LivePollLeaderboardEntry {
  position: number
  questionIndex: number
  peerId: string
  userId: string
  userName: string
  score: number
  totalScore: number
  durationMs: number
  durationSeconds: number
  correctResponses: number
  totalResponses: number
}

export interface LivePollItem {
  pollId: string
  title: string
  state: string
  type: string
  createdBy: string
  startedBy: string
  stoppedBy: string
  teacherName: string
  roomId: string
  sessionId: string
  anonymous: boolean
  visibility: boolean
  locked: boolean
  mode: string
  createdAt: number
  startedAt: number
  stoppedAt: number
  updatedAt: number
  durationSeconds: number
  questionsCount: number
  questions: LivePollQuestion[]
  userResponse: LivePollUserResponse | null
  leaderboard: LivePollLeaderboardEntry[]
  totalResponses: number
  votedUsers: number
  maxUsers: number
  totalUsers: number
  correctUsers: number
  avgTimeMs: number
  avgScore: number
}

export function isPollEnded(poll: LivePollItem): boolean {
  return poll.state.toLowerCase() === 'stopped' || poll.state.toLowerCase() === 'ended'
}

export function isPollLive(poll: LivePollItem): boolean {
  return poll.state.toLowerCase() === 'started'
}

export function isPollQuiz(poll: LivePollItem): boolean {
  return poll.type.toLowerCase() === 'quiz'
}

export function isMultipleChoiceQuestion(question: LivePollQuestion): boolean {
  return question.type.toLowerCase().includes('multiple')
}

export function hasUserVoted(poll: LivePollItem): boolean {
  return Boolean(
    poll.userResponse &&
      (poll.userResponse.selectedOptionIndex > 0 ||
        poll.userResponse.selectedOptionIndices.length > 0),
  )
}

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000

function dhakaWallToMillis(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  millisecond: number,
): number {
  return Date.UTC(year, month - 1, day, hour, minute, second, millisecond) - DHAKA_OFFSET_MS
}

function dhakaTodayParts(now = Date.now()): { year: number; month: number; day: number } {
  const shifted = new Date(now + DHAKA_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  }
}

/** ApiModels.parseIsoToDhakaMillis(), browser equivalent. */
export function parseIsoToDhakaMillis(
  isoString?: string | null,
  isEndOfDay = false,
): number | null {
  if (!isoString?.trim()) return null
  const clean = isoString.trim()
  if (clean.startsWith('0000-00-00') || clean.startsWith('1970-01-01')) return null

  if (!clean.includes('-') && clean.includes(':')) {
    const parts = clean.split(':')
    // Kotlin String.toIntOrNull(): the whole trimmed part must be an integer,
    // unlike parseInt which would accept a numeric prefix such as "10abc".
    const strictInt = (value: string | undefined): number => {
      const text = value?.trim() ?? ''
      return /^[+-]?\d+$/.test(text) ? Number(text) : 0
    }
    const hour = strictInt(parts[0])
    const minute = strictInt(parts[1])
    const second = strictInt((parts[2]?.trim() ?? '').slice(0, 2))
    const today = dhakaTodayParts()
    return dhakaWallToMillis(
      today.year,
      today.month,
      today.day,
      hour,
      minute,
      second,
      isEndOfDay && hour === 23 && minute === 59 ? 999 : 0,
    )
  }

  const isDateOnly = clean.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(clean)
  const isZeroTime = clean.includes('T00:00:00') || clean.includes(' 00:00:00')
  if (isDateOnly || (isZeroTime && isEndOfDay)) {
    const [year, month, day] = clean.slice(0, 10).split('-').map(Number)
    if ([year, month, day].every(Number.isFinite)) {
      return dhakaWallToMillis(
        year,
        month,
        day,
        isEndOfDay ? 23 : 0,
        isEndOfDay ? 59 : 0,
        isEndOfDay ? 59 : 0,
        isEndOfDay ? 999 : 0,
      )
    }
  }

  if (/z$/i.test(clean)) {
    const parsed = Date.parse(clean.replace(' ', 'T'))
    if (Number.isFinite(parsed)) {
      if (isEndOfDay) {
        const shifted = new Date(parsed + DHAKA_OFFSET_MS)
        if (shifted.getUTCHours() === 0 && shifted.getUTCMinutes() === 0) {
          return dhakaWallToMillis(
            shifted.getUTCFullYear(),
            shifted.getUTCMonth() + 1,
            shifted.getUTCDate(),
            23,
            59,
            59,
            999,
          )
        }
      }
      return parsed
    }
    const fallback = Date.parse(`${clean.replace(' ', 'T').slice(0, 19)}Z`)
    if (Number.isFinite(fallback)) return fallback
  }

  if (clean.includes('+') || (clean.includes('-') && clean.length > 10 && clean.lastIndexOf('-') > 10)) {
    // Android uses SimpleDateFormat "...XXX", which requires a ±HH:MM offset.
    // Date.parse would also accept +0600 / +06:00:00; Android rejects those
    // and falls through to the Dhaka-local parse below, so do the same.
    const cleanT = clean.replace(' ', 'T')
    if (/[+-]\d{2}:\d{2}$/.test(cleanT)) {
      const parsed = Date.parse(cleanT)
      if (Number.isFinite(parsed)) return parsed
    }
  }

  const local = clean.replace(' ', 'T').slice(0, 19)
  const localMatch = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/)
  if (localMatch) {
    const [, y, mo, d, h, mi, s] = localMatch.map(Number)
    return dhakaWallToMillis(y, mo, d, h, mi, s, 0)
  }

  const dateMatch = clean.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (dateMatch) {
    const [, y, mo, d] = dateMatch.map(Number)
    return dhakaWallToMillis(y, mo, d, isEndOfDay ? 23 : 0, isEndOfDay ? 59 : 0, isEndOfDay ? 59 : 0, isEndOfDay ? 999 : 0)
  }

  // Android clean.toLongOrNull(): integer strings only. A decimal/exponent
  // string such as "1234567890.5" is not a timestamp there.
  if (/^[+-]?\d+$/.test(clean)) {
    const numeric = Number(clean)
    if (Number.isFinite(numeric) && numeric > 1_000_000_000) {
      return numeric < 100_000_000_000 ? numeric * 1000 : numeric
    }
  }
  return null
}

function eq(value: string | null | undefined, target: string): boolean {
  return value?.toLowerCase() === target.toLowerCase()
}

function contains(value: string | null | undefined, target: string): boolean {
  return value?.toLowerCase().includes(target.toLowerCase()) === true
}

export function isLessonModelTest(lesson: StudentLessonItem): boolean {
  return (
    eq(lesson.content_type, 'ModelTest') ||
    Boolean(lesson.model_test) ||
    contains(lesson.class_type, 'ModelTest') ||
    contains(lesson.type, 'ModelTest') ||
    contains(lesson.tag, 'ModelTest') ||
    contains(lesson.title, 'Model Test') ||
    (lesson.title?.includes('মডেল টেস্ট') ?? false)
  )
}

export function isLessonExamExact(lesson: StudentLessonItem): boolean {
  if (eq(lesson.content_type, 'ModelTest') || lesson.model_test) return true
  if (eq(lesson.content_type, 'LiveExam')) return true
  if (eq(lesson.content_type, 'LiveClass')) {
    return contains(lesson.live_class?.type, 'EXAM') || contains(lesson.live_class?.type, 'QUIZ')
  }
  return (
    eq(lesson.content_type, 'Quiz') ||
    contains(lesson.content_type, 'Exam') ||
    contains(lesson.content_type, 'Quiz') ||
    contains(lesson.class_type, 'Exam') ||
    contains(lesson.class_type, 'Quiz') ||
    contains(lesson.type, 'Exam') ||
    contains(lesson.live_class?.class_type, 'Exam') ||
    contains(lesson.live_class?.type, 'EXAM') ||
    contains(lesson.live_class?.type, 'QUIZ') ||
    contains(lesson.title, 'Exam') ||
    (lesson.title?.includes('পরীক্ষা') ?? false) ||
    contains(lesson.title, 'Model Test') ||
    contains(lesson.title, 'Quiz') ||
    (lesson.title?.includes('কুইজ') ?? false)
  )
}

export function isLessonLiveExam(lesson: StudentLessonItem): boolean {
  return (
    !isLessonModelTest(lesson) &&
    (eq(lesson.content_type, 'LiveExam') ||
      contains(lesson.content_type, 'Exam') ||
      contains(lesson.class_type, 'LiveExam') ||
      contains(lesson.type, 'LiveExam') ||
      isLessonExamExact(lesson))
  )
}

export function isLiveClassLesson(lesson: StudentLessonItem): boolean {
  return (
    eq(lesson.content_type, 'LiveClass') ||
    contains(lesson.class_type, 'Live') ||
    contains(lesson.type, 'Live') ||
    Boolean(lesson.live_class)
  )
}

export function lessonClassStartMs(lesson: StudentLessonItem): number {
  return parseIsoToDhakaMillis(lesson.start_time ?? lesson.live_class?.start_time) ?? Number.MAX_SAFE_INTEGER
}

export function lessonClassEndMs(lesson: StudentLessonItem): number {
  const endTime = lesson.end_time ?? lesson.live_class?.end_time
  const startMs = lessonClassStartMs(lesson)
  if (endTime?.trim()) {
    const parsed = parseIsoToDhakaMillis(endTime, true)
    if (parsed !== null && parsed > 0) return parsed
  }
  return startMs !== Number.MAX_SAFE_INTEGER ? startMs + 90 * 60 * 1000 : Number.MAX_SAFE_INTEGER
}

export function lessonCandidateStreamUrlsExact(lesson: StudentLessonItem): string[] {
  const direct = [
    lesson.live_class?.playback_url,
    lesson.live_class?.recording_url,
    lesson.live_class?.stream_url,
    lesson.live_class?.video_url,
    lesson.live_class?.url,
    lesson.live_class?.hls_url,
    lesson.recording_url,
    lesson.stream_url,
    lesson.video_url,
  ]
    .map((url) => url?.trim())
    .filter((url): url is string => Boolean(url) && url !== 'null')
  return [...new Set(direct)]
}

export function lessonHasRecording(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (isLessonExamExact(lesson) || isLessonModelTest(lesson)) return false
  if (lesson.live_class?.is_on_going === true || eq(lesson.user_activity_state, 'LIVE')) return false

  const startMs = lessonClassStartMs(lesson)
  const endMs = lessonClassEndMs(lesson)
  if (
    isLiveClassLesson(lesson) &&
    startMs !== Number.MAX_SAFE_INTEGER &&
    now >= startMs - 5 * 60 * 1000 &&
    (endMs === Number.MAX_SAFE_INTEGER || now < endMs)
  ) {
    return false
  }

  // Android checks the raw values: isNotBlank() && != "null" (case-sensitive,
  // untrimmed), so e.g. " null " counts as a present recording URL there.
  const rawPresent = (url?: string | null): boolean => Boolean(url?.trim()) && url !== 'null'
  if (rawPresent(lesson.live_class?.recording_url) || rawPresent(lesson.recording_url)) {
    return true
  }

  if (!isLiveClassLesson(lesson)) {
    if (rawPresent(lesson.video_url)) return true
    if (rawPresent(lesson.stream_url)) return true
    return lessonCandidateStreamUrlsExact(lesson).length > 0
  }

  const explicitEnded =
    eq(lesson.user_activity_state, 'RECORDED') ||
    eq(lesson.user_activity_state, 'COMPLETED') ||
    eq(lesson.user_activity_state, 'ENDED')
  const pastLiveWindow = endMs !== Number.MAX_SAFE_INTEGER && now >= endMs
  if (explicitEnded || pastLiveWindow) {
    return lessonCandidateStreamUrlsExact(lesson).length > 0
  }
  return false
}

export function isExamLive(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (!isLessonExamExact(lesson) && !isLessonLiveExam(lesson) && !isLessonModelTest(lesson)) return false
  if (eq(lesson.user_activity_state, 'LIVE')) return true
  if (eq(lesson.user_activity_state, 'COMPLETED')) return false
  const startMs = lessonClassStartMs(lesson)
  const endMs = lessonClassEndMs(lesson)
  if (startMs !== Number.MAX_SAFE_INTEGER) {
    return now >= startMs - 5 * 60 * 1000 && !(endMs !== Number.MAX_SAFE_INTEGER && now > endMs)
  }
  return false
}

export function isExamUpcoming(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (!isLessonExamExact(lesson) && !isLessonLiveExam(lesson) && !isLessonModelTest(lesson)) return false
  if (isExamLive(lesson, now)) return false
  if (eq(lesson.user_activity_state, 'COMPLETED')) return false
  const startMs = lessonClassStartMs(lesson)
  if (startMs !== Number.MAX_SAFE_INTEGER) return now < startMs - 5 * 60 * 1000
  return eq(lesson.user_activity_state, 'UPCOMING') || eq(lesson.user_activity_state, 'SCHEDULED')
}

export function isExamRecorded(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (!isLessonExamExact(lesson) && !isLessonLiveExam(lesson) && !isLessonModelTest(lesson)) return false
  return !isExamLive(lesson, now) && !isExamUpcoming(lesson, now)
}

export function isLessonLiveNow(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (isLessonModelTest(lesson) || isLessonExamExact(lesson) || isLessonLiveExam(lesson)) {
    return isExamLive(lesson, now)
  }
  if (lesson.live_class?.is_on_going === true || eq(lesson.user_activity_state, 'LIVE')) return true
  if (
    eq(lesson.content_type, 'RecordedClass') ||
    eq(lesson.content_type, 'Video') ||
    eq(lesson.content_type, 'Record')
  ) {
    return false
  }
  if (lessonHasRecording(lesson, now)) return false
  if (!isLiveClassLesson(lesson)) return false
  if (
    eq(lesson.user_activity_state, 'ENDED') ||
    eq(lesson.user_activity_state, 'COMPLETED') ||
    eq(lesson.user_activity_state, 'RECORDED')
  ) {
    return false
  }
  const startMs = lessonClassStartMs(lesson)
  const endMs = lessonClassEndMs(lesson)
  if (startMs !== Number.MAX_SAFE_INTEGER) {
    if (now < startMs - 5 * 60 * 1000) return false
    if (endMs !== Number.MAX_SAFE_INTEGER && now >= endMs) return false
    if (endMs === Number.MAX_SAFE_INTEGER && now >= startMs + 90 * 60 * 1000) return false
    return true
  }
  return false
}

export function isLessonUpcoming(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (isLessonExamExact(lesson) || isLessonModelTest(lesson) || isLessonLiveExam(lesson)) {
    return isExamUpcoming(lesson, now)
  }
  if (isLessonLiveNow(lesson, now)) return false
  if (lessonHasRecording(lesson, now)) return false
  if (eq(lesson.content_type, 'RecordedClass') || eq(lesson.content_type, 'Video')) return false
  const startMs = lessonClassStartMs(lesson)
  if (startMs !== Number.MAX_SAFE_INTEGER) return now < startMs - 5 * 60 * 1000
  return eq(lesson.user_activity_state, 'UPCOMING') || eq(lesson.user_activity_state, 'SCHEDULED')
}

export function isLessonRecordingProcessing(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (isLessonExamExact(lesson) || isLessonModelTest(lesson) || isLessonLiveExam(lesson)) return false
  if (!isLiveClassLesson(lesson)) return false
  if (lessonHasRecording(lesson, now)) return false
  if (isLessonUpcoming(lesson, now)) return false
  if (isLessonLiveNow(lesson, now)) return false
  return true
}

export function isLessonRecorded(lesson: StudentLessonItem, now = Date.now()): boolean {
  if (isLessonExamExact(lesson) || isLessonModelTest(lesson) || isLessonLiveExam(lesson)) {
    return isExamRecorded(lesson, now)
  }
  if (isLessonLiveNow(lesson, now) || isLessonUpcoming(lesson, now)) return false
  return true
}

export function lessonClassPositionLabel(
  lesson: StudentLessonItem,
  language: 'bn' | 'en',
  now = Date.now(),
): string {
  const tr = (en: string, bn: string) => (language === 'bn' ? bn : en)
  if (isLessonLiveExam(lesson) || isLessonExamExact(lesson) || isLessonModelTest(lesson)) {
    if (isExamLive(lesson, now)) return tr('Live Exam', 'লাইভ এক্সাম')
    if (isExamUpcoming(lesson, now)) return tr('Upcoming Exam', 'আপকামিং এক্সাম')
    return tr('Recorded Exam', 'রেকর্ড এক্সাম')
  }
  if (isLessonLiveNow(lesson, now)) return tr('Live Class', 'লাইভ ক্লাস')
  if (isLessonUpcoming(lesson, now)) return tr('Upcoming Class', 'আপকামিং ক্লাস')
  return tr('Recorded Class', 'রেকর্ড ক্লাস')
}

export function liveClassIds(lesson: StudentLessonItem): { classId: string; lessonId: string } {
  // AppNavigation.handleOpenLessonDetail: takeIf { it.isNotBlank() } keeps the
  // original (untrimmed) id; lessonId is lesson.id itself, even when blank.
  // Downstream join/academic calls trim and fall back exactly like Android.
  const nonBlank = (value?: string | null): string | undefined =>
    value && value.trim() ? value : undefined
  const classId = nonBlank(lesson.live_class?.id) ?? nonBlank(lesson.content_id) ?? lesson.id ?? ''
  const lessonId = lesson.id ?? classId
  return { classId, lessonId }
}

async function postLiveJson<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'MaxBirdWeb',
    },
    body: JSON.stringify(body),
  })
  const payload = (await response.json().catch(() => null)) as
    | (Record<string, unknown> & { error?: string; error_bn?: string; message?: string })
    | null
  if (!response.ok) {
    const bengali = localStorage.getItem('app_language') !== 'en'
    throw new Error((bengali ? payload?.error_bn : undefined) || payload?.error || payload?.message || `Request failed (${response.status})`)
  }
  return payload as T
}

export async function joinLiveRoom(classId: string, lessonId: string): Promise<string> {
  const payload = await postLiveJson<{ room_id?: string }>('/api/live/join-room', {
    class_id: classId,
    lesson_id: lessonId,
  })
  if (!payload.room_id) throw new Error('Live class room not found or class has not started yet.')
  return payload.room_id
}

export async function fetchHmsToken(roomId: string): Promise<string> {
  const payload = await postLiveJson<{ token?: string }>('/api/live/hms-token', {
    room_id: roomId,
  })
  if (!payload.token) throw new Error('100ms token not found in response')
  return payload.token
}

export async function fetchLiveWsEndpoint(token: string, userAgentV2: string): Promise<string> {
  const payload = await postLiveJson<{ endpoint?: string }>('/api/live/ws-endpoint', {
    token,
    user_agent_v2: userAgentV2,
  })
  return payload.endpoint || 'wss://prod-in3.100ms.live/v2/ws'
}
