// Ported from home/HomeViewModel.kt fetchWeeklyRoutine/fetchMonthlyRoutine,
// ui/screens/FullRoutineScreen.kt and utils/RoutineDateUtils.kt.
import { shikhoApi } from './api'
import { fetchProgramPhases, resolveCurrentPhase } from './courses'
import { getCompletedLessonIds } from './db'
import {
  enrichLessonsWithCompletedState,
  saveLessonsToCache,
  type StudentLessonItem,
} from './lessons'
import { isLessonLiveNow, parseIsoToDhakaMillis } from './liveClass'

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000

export interface DhakaDateParts { year: number; month: number; day: number; weekday: number }
export function dhakaParts(millis = Date.now()): DhakaDateParts {
  const shifted = new Date(millis + DHAKA_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(), // 0 Sunday .. 6 Saturday
  }
}
export function dhakaDayStartMillis(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) - DHAKA_OFFSET_MS
}
export function addDhakaDays(dayStartMillis: number, days: number): number {
  return dayStartMillis + days * 86_400_000
}
export function dhakaDateKey(millis: number): string {
  const p = dhakaParts(millis)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}
export function lessonDhakaDateKey(lesson: StudentLessonItem): string | null {
  const start = lesson.start_time ?? lesson.live_class?.start_time
  const millis = parseIsoToDhakaMillis(start)
  return millis === null ? null : dhakaDateKey(millis)
}
/** Saturday-start week containing the given Dhaka day (Bangladesh calendar). */
export function saturdayWeekStart(dayStartMillis: number): number {
  const weekday = dhakaParts(dayStartMillis).weekday
  const daysSinceSaturday = (weekday + 1) % 7
  return addDhakaDays(dayStartMillis, -daysSinceSaturday)
}
export function todayDhakaDayStart(): number {
  const p = dhakaParts()
  return dhakaDayStartMillis(p.year, p.month, p.day)
}

function lessonStartMs(lesson: StudentLessonItem): number {
  const start = lesson.start_time ?? lesson.live_class?.start_time
  return parseIsoToDhakaMillis(start) ?? Number.MAX_SAFE_INTEGER
}
function lessonEndMs(lesson: StudentLessonItem): number {
  const end = lesson.end_time ?? lesson.live_class?.end_time
  if (end?.trim()) {
    const parsed = parseIsoToDhakaMillis(end, true)
    if (parsed !== null) return parsed
  }
  const start = lessonStartMs(lesson)
  return start !== Number.MAX_SAFE_INTEGER ? start + 90 * 60 * 1000 : Number.MAX_SAFE_INTEGER
}
/** RoutineDateUtils.sortRoutineLessons: live first, upcoming before passed, then start. */
export function sortRoutineLessons(lessons: StudentLessonItem[], now = Date.now()): StudentLessonItem[] {
  const passed = (lesson: StudentLessonItem) =>
    !isLessonLiveNow(lesson, now) && lessonEndMs(lesson) !== Number.MAX_SAFE_INTEGER && now > lessonEndMs(lesson)
  return [...lessons].sort((a, b) => {
    const aLive = isLessonLiveNow(a, now)
    const bLive = isLessonLiveNow(b, now)
    if (aLive !== bLive) return aLive ? -1 : 1
    const aPassed = passed(a)
    const bPassed = passed(b)
    if (aPassed !== bPassed) return aPassed ? 1 : -1
    return lessonStartMs(a) - lessonStartMs(b)
  })
}

// Exact Android GetStudentSpecificLessons fragment fields.
const ROUTINE_FRAGMENT = `access_level hw_type start_time subject_id subject_name title end_time icon id content_id content_type user_activity_state batch_id chapter_id
  live_class { chapter_id chapter_name end_time is_on_going start_time subject_name subject_id id type }
  model_test { result_publish_time type exam_category }
  topics { id name }
  color_code phase_id`

async function fetchRoutineRange(input: {
  programId: string
  phaseId?: string | null
  startMillis: number
  endMillis: number
}): Promise<StudentLessonItem[]> {
  let phaseId = input.phaseId?.trim() ?? ''
  if (!phaseId) {
    const phases = await fetchProgramPhases(input.programId).catch(() => [])
    phaseId = resolveCurrentPhase(phases)?.id ?? ''
  }
  if (!phaseId) return []
  const iso = (millis: number) => new Date(millis).toISOString().replace(/\.\d{3}Z$/, 'Z')
  let response
  try {
    response = await shikhoApi.graphql<{
    studentSpecificLessons?: { data?: StudentLessonItem[] }
  }>(
    'GetStudentSpecificLessons',
    `query GetStudentSpecificLessons($programId: String!, $phaseId: String!, $startDate: String!, $endDate: String!) {
      studentSpecificLessons(program_id: $programId, phase_id: $phaseId, start_date: $startDate, end_date: $endDate) {
        data { ${ROUTINE_FRAGMENT} }
      }
    }`,
      {
        programId: input.programId,
        phaseId,
        startDate: iso(input.startMillis),
        endDate: iso(input.endMillis),
      },
    )
  } catch {
    return []
  }
  // Android wraps the routine request in runCatching: HTTP/GraphQL failure
  // yields an empty routine instead of an error state.
  if (response.errors?.length) return []
  const lessons = (response.data?.studentSpecificLessons?.data ?? [])
    .map((lesson) => ({ ...lesson, program_id: lesson.program_id?.trim() ? lesson.program_id : input.programId, phase_id: lesson.phase_id ?? phaseId }))
    .sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? ''))
  // Android caches routine lessons and overlays the completed set.
  saveLessonsToCache(lessons, input.programId)
  const completedIds = await getCompletedLessonIds().catch(() => new Set<string>())
  return enrichLessonsWithCompletedState(lessons, completedIds)
}

/** Current Saturday-Friday week, Android fetchWeeklyRoutine(). */
export function fetchWeeklyRoutine(programId: string, phaseId?: string | null) {
  const start = saturdayWeekStart(todayDhakaDayStart())
  return fetchRoutineRange({ programId, phaseId, startMillis: start, endMillis: addDhakaDays(start, 7) - 1000 })
}

/** Whole Dhaka month, Android fetchMonthlyRoutine(year, monthZeroIndexed). */
export function fetchMonthlyRoutine(input: {
  programId: string
  phaseId?: string | null
  year: number
  monthZeroIndexed: number
}) {
  const start = dhakaDayStartMillis(input.year, input.monthZeroIndexed + 1, 1)
  const nextMonth = input.monthZeroIndexed === 11
    ? dhakaDayStartMillis(input.year + 1, 1, 1)
    : dhakaDayStartMillis(input.year, input.monthZeroIndexed + 2, 1)
  return fetchRoutineRange({
    programId: input.programId,
    phaseId: input.phaseId,
    startMillis: start,
    endMillis: nextMonth - 1000,
  })
}
