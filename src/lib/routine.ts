// Ported from home/HomeViewModel.kt fetchWeeklyRoutine/fetchMonthlyRoutine,
// ui/components/RoutineCard.kt (WeeklyRoutineSection/ShikhoRoutineCard),
// ui/components/routine/TimelineRoutineCard.kt,
// ui/screens/FullRoutineScreen.kt and utils/RoutineDateUtils.kt.
// ClassTypeUtils.formatLessonTitle and SubjectColorUtils.getColorScheme are
// ported here too because both routine cards use them and nothing else on
// the web did yet.
//
// Asia/Dhaka is UTC+06:00 with no DST for every date a routine can show, so
// Dhaka wall-clock math is a fixed +6h shift (Android uses the tz database;
// the results agree for all modern dates).
import { shikhoApi } from './api'
import { fetchProgramPhases, resolveCurrentPhase } from './courses'
import { getCompletedLessonIds } from './db'
import {
  enrichLessonsWithCompletedState,
  saveLessonsToCache,
  type StudentLessonItem,
} from './lessons'
import {
  isExamUpcoming,
  isLessonExamExact,
  isLessonLiveExam,
  isLessonLiveNow,
  isLessonModelTest,
  isLessonUpcoming,
} from './liveClass'
import type { AppLanguage } from './preferences'

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000
const BN_DIGITS = '০১২৩৪৫৬৭৮৯'

/** utils/AppLanguage.kt formatLocalizedDigits: Bengali digits in bn mode,
 * ASCII in en mode (Bengali digits in the input normalize back in en). */
export function localizedDigits(value: string | number, language: AppLanguage): string {
  const text = String(value)
  if (language !== 'bn') {
    return text.replace(/[০-৯]/g, (digit) => String(BN_DIGITS.indexOf(digit)))
  }
  return text.replace(/\d/g, (digit) => BN_DIGITS[Number(digit)])
}

// FullRoutineScreen.kt / MonthYearPickerDialog.kt name tables (index 0 =
// Sunday for days, January for months).
export const ROUTINE_BN_DAYS = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহ', 'শুক্র', 'শনি']
export const ROUTINE_EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const ROUTINE_BN_FULL_DAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার']
export const ROUTINE_EN_FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const ROUTINE_BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর']
export const ROUTINE_EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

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

/**
 * RoutineDateUtils.parseIsoToDhakaCalendar, branch for branch. This is NOT
 * ApiModels.parseIsoToDhakaMillis (liveClass.ts): the routine parser has no
 * time-only branch, so "10:00:00" is null here (the lesson is dropped from
 * its day) while isLiveNow still treats it as today in Dhaka. Date-only and
 * zero-time end values land on 23:59:59.999 Dhaka when isEndOfDay; naive
 * datetimes are Dhaka wall clock; Z/offset values are absolute; a bare
 * integer > 1e9 is epoch seconds below 1e11, else epoch millis.
 */
export function parseRoutineIsoToDhakaMillis(
  isoString?: string | null,
  isEndOfDay = false,
): number | null {
  if (!isoString?.trim()) return null
  const clean = isoString.trim()
  if (clean.startsWith('0000-00-00') || clean.startsWith('1970-01-01')) return null

  const dhakaWall = (
    year: number, month: number, day: number,
    hour: number, minute: number, second: number, millisecond: number,
  ) => Date.UTC(year, month - 1, day, hour, minute, second, millisecond) - DHAKA_OFFSET_MS
  const endOfDay = (year: number, month: number, day: number) =>
    dhakaWall(year, month, day, 23, 59, 59, 999)

  const isDateOnly = clean.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(clean)
  const isZeroTime = clean.includes('T00:00:00') || clean.includes(' 00:00:00')
  if (isDateOnly || (isZeroTime && isEndOfDay)) {
    const [year, month, day] = clean.slice(0, 10).split('-').map(Number)
    if ([year, month, day].every(Number.isFinite)) {
      return isEndOfDay ? endOfDay(year, month, day) : dhakaWall(year, month, day, 0, 0, 0, 0)
    }
  }

  const dateTime = clean.replace(' ', 'T')
    .match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/)
  const fractionMs = dateTime?.[7]
    ? Number(dateTime[7].slice(0, 3).padEnd(3, '0'))
    : 0

  if (/z$/i.test(clean)) {
    if (dateTime) {
      const [, y, mo, d, h, mi, s] = dateTime.map(Number)
      const parsed = Date.UTC(y, mo - 1, d, h, mi, s, fractionMs)
      if (isEndOfDay) {
        const shifted = new Date(parsed + DHAKA_OFFSET_MS)
        if (shifted.getUTCHours() === 0 && shifted.getUTCMinutes() === 0) {
          return endOfDay(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate())
        }
      }
      return parsed
    }
  }

  if (clean.includes('+') || (clean.includes('-') && clean.length > 10 && clean.lastIndexOf('-') > 10)) {
    // SimpleDateFormat "...XXX" needs a ±HH:MM offset; anything else falls
    // through to the Dhaka-local parse below, exactly like Android.
    const offset = clean.replace(' ', 'T').match(/([+-])(\d{2}):(\d{2})$/)
    if (dateTime && offset) {
      const [, y, mo, d, h, mi, s] = dateTime.map(Number)
      const sign = offset[1] === '-' ? -1 : 1
      const offsetMs = sign * (Number(offset[2]) * 60 + Number(offset[3])) * 60_000
      return Date.UTC(y, mo - 1, d, h, mi, s, fractionMs) - offsetMs
    }
  }

  if (dateTime) {
    const [, y, mo, d, h, mi, s] = dateTime.map(Number)
    return dhakaWall(y, mo, d, h, mi, s, 0)
  }

  const dateOnly = clean.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (dateOnly) {
    const [, y, mo, d] = dateOnly.map(Number)
    return isEndOfDay ? endOfDay(y, mo, d) : dhakaWall(y, mo, d, 0, 0, 0, 0)
  }

  // Kotlin clean.toLongOrNull(): integer strings only.
  if (/^[+-]?\d+$/.test(clean)) {
    const numeric = Number(clean)
    if (Number.isFinite(numeric) && numeric > 1_000_000_000) {
      return numeric < 100_000_000_000 ? numeric * 1000 : numeric
    }
  }
  return null
}

export function lessonDhakaDateKey(lesson: StudentLessonItem): string | null {
  const start = lesson.start_time ?? lesson.live_class?.start_time
  const millis = parseRoutineIsoToDhakaMillis(start)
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

/** RoutineDateUtils start/end with the 90-minute default end. */
export function routineLessonStartMs(lesson: StudentLessonItem): number {
  const start = lesson.start_time ?? lesson.live_class?.start_time
  return parseRoutineIsoToDhakaMillis(start) ?? Number.MAX_SAFE_INTEGER
}
export function routineLessonEndMs(lesson: StudentLessonItem): number {
  const end = lesson.end_time ?? lesson.live_class?.end_time
  if (end?.trim()) {
    const parsed = parseRoutineIsoToDhakaMillis(end, true)
    if (parsed !== null) return parsed
  }
  const start = routineLessonStartMs(lesson)
  return start !== Number.MAX_SAFE_INTEGER ? start + 90 * 60 * 1000 : Number.MAX_SAFE_INTEGER
}

/** TimelineRoutineCard/RoutineCard isExamNow / isModelTestNow: a pure time
 * window (start − 5 min … end, inclusive), ignoring user_activity_state —
 * unlike isLiveNow, so a COMPLETED exam inside its window still reads
 * "Live Exam" on the card. */
export function isRoutineExamNow(lesson: StudentLessonItem, now = Date.now()): boolean {
  const startMs = routineLessonStartMs(lesson)
  return isLessonExamExact(lesson)
    && startMs !== Number.MAX_SAFE_INTEGER
    && now >= startMs - 5 * 60 * 1000
    && now <= routineLessonEndMs(lesson)
}
export function isRoutineModelTestNow(lesson: StudentLessonItem, now = Date.now()): boolean {
  const startMs = routineLessonStartMs(lesson)
  return isLessonModelTest(lesson)
    && startMs !== Number.MAX_SAFE_INTEGER
    && now >= startMs - 5 * 60 * 1000
    && now <= routineLessonEndMs(lesson)
}

/** RoutineDateUtils.sortRoutineLessons: live first, upcoming before passed, then start. */
export function sortRoutineLessons(lessons: StudentLessonItem[], now = Date.now()): StudentLessonItem[] {
  const passed = (lesson: StudentLessonItem) =>
    !isLessonLiveNow(lesson, now)
    && routineLessonEndMs(lesson) !== Number.MAX_SAFE_INTEGER
    && now > routineLessonEndMs(lesson)
  return [...lessons].sort((a, b) => {
    const aLive = isLessonLiveNow(a, now)
    const bLive = isLessonLiveNow(b, now)
    if (aLive !== bLive) return aLive ? -1 : 1
    const aPassed = passed(a)
    const bPassed = passed(b)
    if (aPassed !== bPassed) return aPassed ? 1 : -1
    const aStart = routineLessonStartMs(a)
    const bStart = routineLessonStartMs(b)
    return aStart === bStart ? 0 : aStart < bStart ? -1 : 1
  })
}

/** RoutineDateUtils.formatTimeRange: "hh:mm a" in Asia/Dhaka, localized
 * digits (AM/PM stays Latin in both languages), end dropped when it is not
 * after the start or more than 24h later. */
export function formatRoutineTimeRange(
  startMs: number | null,
  endMs: number | null,
  language: AppLanguage,
): string {
  if (startMs === null) return ''
  const format = (millis: number) => {
    const shifted = new Date(millis + DHAKA_OFFSET_MS)
    const hour24 = shifted.getUTCHours()
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
    const minute = String(shifted.getUTCMinutes()).padStart(2, '0')
    const meridiem = hour24 < 12 ? 'AM' : 'PM'
    return localizedDigits(`${String(hour12).padStart(2, '0')}:${minute} ${meridiem}`, language)
  }
  const startText = format(startMs)
  if (endMs === null || endMs <= startMs) return startText
  const diffMs = endMs - startMs
  if (diffMs <= 0 || diffMs > 24 * 60 * 60 * 1000) return startText
  return `${startText} - ${format(endMs)}`
}

/** RoutineDateUtils.calculateDurationText. */
export function calculateRoutineDurationText(
  startMs: number | null,
  endMs: number | null,
  language: AppLanguage,
): string {
  if (startMs === null || endMs === null) return ''
  const diffMs = endMs - startMs
  if (diffMs <= 0 || diffMs > 24 * 60 * 60 * 1000) return ''
  const diffMins = Math.floor(diffMs / (1000 * 60))
  const hours = Math.floor(diffMins / 60)
  const mins = diffMins % 60
  if (hours > 0 && mins > 0) {
    return language === 'bn'
      ? `${localizedDigits(hours, language)} ঘণ্টা ${localizedDigits(mins, language)} মিনিট`
      : `${hours}h ${mins}m`
  }
  if (hours > 0) return language === 'bn' ? `${localizedDigits(hours, language)} ঘণ্টা` : `${hours}h`
  if (mins > 0) return language === 'bn' ? `${localizedDigits(mins, language)} মিনিট` : `${mins}m`
  return ''
}

/** Both routine cards: "$timeRange • $duration", or just the range. */
export function routineLessonTimeLabel(lesson: StudentLessonItem, language: AppLanguage): string {
  const start = lesson.start_time ?? lesson.live_class?.start_time
  const end = lesson.end_time ?? lesson.live_class?.end_time
  const startMs = parseRoutineIsoToDhakaMillis(start)
  const endMs = parseRoutineIsoToDhakaMillis(end, true)
  const timeRange = formatRoutineTimeRange(startMs, endMs, language)
  const duration = calculateRoutineDurationText(startMs, endMs, language)
  return duration ? `${timeRange} • ${duration}` : timeRange
}

export type RoutineBadgeKind =
  | 'liveClass'
  | 'liveExam'
  | 'upcomingExam'
  | 'recordedExam'
  | 'upcomingClass'
  | 'recorded'

/**
 * The one status badge both routine cards show, in their exact precedence:
 * TimelineRoutineCard top tag (Live Class / Live Exam) then position badge
 * (Upcoming/Recorded Exam, Upcoming Class, Recorded); ShikhoRoutineCard's
 * badge resolves to the same label in every case. Note "Recorded" (not
 * "Recorded Class") and that a model test inside its window reads
 * "Live Class" via isLiveNow, never "Model Test".
 */
export function routineLessonBadge(
  lesson: StudentLessonItem,
  language: AppLanguage,
  now = Date.now(),
): { kind: RoutineBadgeKind; label: string } {
  const tr = (en: string, bn: string) => (language === 'bn' ? bn : en)
  if (isLessonLiveNow(lesson, now)) {
    return { kind: 'liveClass', label: tr('Live Class', 'লাইভ ক্লাস') }
  }
  if (isRoutineExamNow(lesson, now)) {
    return { kind: 'liveExam', label: tr('Live Exam', 'লাইভ এক্সাম') }
  }
  if (isLessonLiveExam(lesson) || isLessonExamExact(lesson) || isLessonModelTest(lesson)) {
    return isExamUpcoming(lesson, now)
      ? { kind: 'upcomingExam', label: tr('Upcoming Exam', 'আপকামিং এক্সাম') }
      : { kind: 'recordedExam', label: tr('Recorded Exam', 'রেকর্ড এক্সাম') }
  }
  if (isLessonUpcoming(lesson, now)) {
    return { kind: 'upcomingClass', label: tr('Upcoming Class', 'আপকামিং ক্লাস') }
  }
  return { kind: 'recorded', label: tr('Recorded', 'রেকর্ড ক্লাস') }
}

/** Card accent (TimelineRoutineCard primaryAccent): live red, model test
 * violet, exam amber, otherwise sky — model/exam keep their color outside
 * their window too. */
export function routineLessonAccent(lesson: StudentLessonItem, now = Date.now()): string {
  if (isLessonLiveNow(lesson, now)) return '#EF4444'
  if (isRoutineModelTestNow(lesson, now) || isLessonModelTest(lesson)) return '#7C3AED'
  if (isRoutineExamNow(lesson, now) || isLessonExamExact(lesson)) return '#D97706'
  return '#0284C7'
}

/** ClassTypeUtils.formatLessonTitle: blank -> Class Lecture/ক্লাস লেকচার;
 * English returns the trimmed title; Bengali rewrites known class-type
 * words and Bengali-izes a number trailing one of them. */
export function formatRoutineLessonTitle(
  title: string | null | undefined,
  language: AppLanguage,
): string {
  if (!title?.trim()) return language === 'bn' ? 'ক্লাস লেকচার' : 'Class Lecture'
  const trimmed = title.trim()
  if (language !== 'bn') return trimmed

  switch (trimmed.toLowerCase()) {
    case 'doubts':
    case 'doubt': return 'ডাউট ক্লাস'
    case 'lecture':
    case 'lectures': return 'লেকচার ক্লাস'
    case 'orientation': return 'ওরিয়েনটেশন ক্লাস'
    case 'extra': return 'এক্সট্রা ক্লাস'
    case 'solving':
    case 'solution': return 'সলভিং ক্লাস'
    case 'concepts':
    case 'concept': return 'কনসেপ্ট ক্লাস'
    case 'analysis':
    case 'analytics': return 'অ্যানালাইসিস ক্লাস'
    default: break
  }

  const replacements: Array<[string, string]> = [
    ['Doubts Class', 'ডাউট ক্লাস'],
    ['Doubt Class', 'ডাউট ক্লাস'],
    ['Lecture Class', 'লেকচার ক্লাস'],
    ['Orientation Class', 'ওরিয়েনটেশন ক্লাস'],
    ['Extra Class', 'এক্সট্রা ক্লাস'],
    ['Solving Class', 'সলভিং ক্লাস'],
    ['Solution Class', 'সলভিং ক্লাস'],
    ['Concepts Class', 'কনসেপ্ট ক্লাস'],
    ['Concept Class', 'কনসেপ্ট ক্লাস'],
    ['Analysis Class', 'অ্যানালাইসিস ক্লাস'],
    ['Practice Class', 'অনুশীলন ক্লাস'],
    ['Revision Class', 'রিভিশন ক্লাস'],
    ['Live Class', 'লাইভ ক্লাস'],
    ['Recorded Class', 'রেকর্ডেড ক্লাস'],
    ['Doubts', 'ডাউট'],
    ['Doubt', 'ডাউট'],
    ['Lectures', 'লেকচার'],
    ['Lecture', 'লেকচার'],
    ['Orientation', 'ওরিয়েনটেশন'],
    ['Extra', 'এক্সট্রা'],
    ['Solving', 'সলভিং'],
    ['Solution', 'সলভিং'],
    ['Concepts', 'কনসেপ্ট'],
    ['Concept', 'কনসেপ্ট'],
    ['Analysis', 'অ্যানালাইসিস'],
    ['Class', 'ক্লাস'],
    ['Part', 'পর্ব'],
  ]
  let formatted = trimmed
  for (const [target, replacement] of replacements) {
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    formatted = formatted.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), replacement)
  }
  formatted = formatted.replace(
    /((?:লেকচার|ডাউট|ওরিয়েনটেশন|এক্সট্রা|সলভিং|কনসেপ্ট|অ্যানালাইসিস|ক্লাস|পর্ব)[\s:-]{1,4})(\d+)/g,
    (_match, prefix: string, digits: string) => `${prefix}${localizedDigits(digits, 'bn')}`,
  )
  return formatted.trim()
}

export interface SubjectColorScheme { backgroundColor: string; textColor: string }

const SUBJECT_PRESET_COLORS: SubjectColorScheme[] = [
  { backgroundColor: '#FFEBEB', textColor: '#DC2626' },
  { backgroundColor: '#E0F2FE', textColor: '#0284C7' },
  { backgroundColor: '#F3E8FF', textColor: '#7E22CE' },
  { backgroundColor: '#E0E7FF', textColor: '#4338CA' },
  { backgroundColor: '#FEF3C7', textColor: '#B45309' },
  { backgroundColor: '#DCFCE7', textColor: '#15803D' },
  { backgroundColor: '#CFFAFE', textColor: '#0E7490' },
  { backgroundColor: '#FFE4E6', textColor: '#BE123C' },
  { backgroundColor: '#CCFBF1', textColor: '#0F766E' },
  { backgroundColor: '#FFEDD5', textColor: '#C2410C' },
  { backgroundColor: '#EDE9FE', textColor: '#6D28D9' },
  { backgroundColor: '#FEF9C3', textColor: '#854D0E' },
]

/** SubjectColorUtils.getColorScheme, including the Java String.hashCode
 * fallback pick (UTF-16 code units, 32-bit overflow). */
export function subjectColorScheme(subjectName?: string | null): SubjectColorScheme {
  if (!subjectName?.trim()) return SUBJECT_PRESET_COLORS[0]
  const name = subjectName.trim().toLowerCase()
  const named: Array<[string[], SubjectColorScheme]> = [
    [['পৌরনীতি', 'civics'], { backgroundColor: '#FFE4E6', textColor: '#BE123C' }],
    [['ভূগোল', 'geography'], { backgroundColor: '#FFEDD5', textColor: '#C2410C' }],
    [['বাংলা', 'bangla'], { backgroundColor: '#FFEBEB', textColor: '#DC2626' }],
    [['ইংরেজি', 'english'], { backgroundColor: '#F3E8FF', textColor: '#7E22CE' }],
    [['পদার্থ', 'physics'], { backgroundColor: '#E0F2FE', textColor: '#0284C7' }],
    [['রসায়ন', 'chemistry'], { backgroundColor: '#FEF3C7', textColor: '#B45309' }],
    [['জীব', 'biology'], { backgroundColor: '#DCFCE7', textColor: '#15803D' }],
    [['গণিত', 'math'], { backgroundColor: '#E0E7FF', textColor: '#4338CA' }],
    [['তথ্য', 'ict'], { backgroundColor: '#CFFAFE', textColor: '#0E7490' }],
    [['অর্থনীতি', 'economics'], { backgroundColor: '#CCFBF1', textColor: '#0F766E' }],
    [['হিসাব', 'accounting'], { backgroundColor: '#EDE9FE', textColor: '#6D28D9' }],
  ]
  for (const [needles, scheme] of named) {
    if (needles.some((needle) => name.includes(needle))) return scheme
  }
  let hash = 0
  for (let index = 0; index < subjectName.length; index += 1) {
    hash = (Math.imul(31, hash) + subjectName.charCodeAt(index)) | 0
  }
  const presetIndex = Math.abs(hash) % SUBJECT_PRESET_COLORS.length
  return SUBJECT_PRESET_COLORS[presetIndex]
}

export interface RoutineWeekDay {
  dayIndex: number
  dayStartMillis: number
  shortDayName: string
  fullDayName: string
  dateNum: string
  fullDate: string
  dateKey: string
  isToday: boolean
  lessons: StudentLessonItem[]
  classCount: number
  examCount: number
}

/**
 * RoutineCard.kt WeeklyRoutineSection daysList: the current Saturday–Friday
 * Dhaka week, lessons grouped by routine-parser date and sortRoutineLessons
 * order. Counts are that card's own content_type tally (case-sensitive):
 * class = LiveClass/RecordedClass/Lesson/null, exam =
 * LiveExam/ModelTest/Quiz; anything else counts as neither. (FullRoutine
 * counts by isExam instead — see MonthlyRoutinePanel.)
 */
export function weeklyRoutineDays(
  lessons: StudentLessonItem[],
  language: AppLanguage,
  now = Date.now(),
): RoutineWeekDay[] {
  const todayStart = (() => {
    const p = dhakaParts(now)
    return dhakaDayStartMillis(p.year, p.month, p.day)
  })()
  const weekStart = saturdayWeekStart(todayStart)
  return Array.from({ length: 7 }, (_, offset) => {
    const dayStartMillis = addDhakaDays(weekStart, offset)
    const parts = dhakaParts(dayStartMillis)
    const dateKey = dhakaDateKey(dayStartMillis)
    const dayLessons = sortRoutineLessons(
      lessons.filter((lesson) => lessonDhakaDateKey(lesson) === dateKey),
      now,
    )
    const shortDayName = language === 'bn'
      ? ROUTINE_BN_DAYS[parts.weekday]
      : ROUTINE_EN_DAYS[parts.weekday]
    const fullDayName = language === 'bn'
      ? ROUTINE_BN_FULL_DAYS[parts.weekday]
      : ROUTINE_EN_FULL_DAYS[parts.weekday]
    const fullDate = `${fullDayName}, ${localizedDigits(
      `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}/${parts.year}`,
      language,
    )}`
    return {
      dayIndex: offset,
      dayStartMillis,
      shortDayName,
      fullDayName,
      dateNum: localizedDigits(String(parts.day).padStart(2, '0'), language),
      fullDate,
      dateKey,
      isToday: dayStartMillis === todayStart,
      lessons: dayLessons,
      classCount: dayLessons.filter((lesson) =>
        lesson.content_type === 'LiveClass'
        || lesson.content_type === 'RecordedClass'
        || lesson.content_type === 'Lesson'
        || lesson.content_type == null,
      ).length,
      examCount: dayLessons.filter((lesson) =>
        lesson.content_type === 'LiveExam'
        || lesson.content_type === 'ModelTest'
        || lesson.content_type === 'Quiz',
      ).length,
    }
  })
}

/** RoutineCard.kt getDayColorScheme (home day-strip gradients, Sat first). */
export function routineDayColorScheme(dayIndex: number): {
  selectedGradient: readonly [string, string]
  unselectedBg: string
  unselectedText: string
  accentBorder: string
} {
  const schemes = [
    { selectedGradient: ['#4F46E5', '#6366F1'], unselectedBg: '#EEF2FF', unselectedText: '#4338CA', accentBorder: '#818CF8' },
    { selectedGradient: ['#0284C7', '#38BDF8'], unselectedBg: '#E0F2FE', unselectedText: '#0369A1', accentBorder: '#38BDF8' },
    { selectedGradient: ['#059669', '#10B981'], unselectedBg: '#D1FAE5', unselectedText: '#047857', accentBorder: '#34D399' },
    { selectedGradient: ['#EA580C', '#F97316'], unselectedBg: '#FFEDD5', unselectedText: '#C2410C', accentBorder: '#FB923C' },
    { selectedGradient: ['#9333EA', '#C084FC'], unselectedBg: '#F3E8FF', unselectedText: '#7E22CE', accentBorder: '#C084FC' },
    { selectedGradient: ['#E11D48', '#FB7185'], unselectedBg: '#FFE4E6', unselectedText: '#BE123C', accentBorder: '#FB7185' },
    { selectedGradient: ['#0D9488', '#2DD4BF'], unselectedBg: '#CCFBF1', unselectedText: '#0F766E', accentBorder: '#2DD4BF' },
  ] as const
  return schemes[((dayIndex % 7) + 7) % 7]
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
    // Android sortedBy { it.start_time ?: "" }: plain string order.
    .sort((a, b) => {
      const aStart = a.start_time ?? ''
      const bStart = b.start_time ?? ''
      return aStart === bStart ? 0 : aStart < bStart ? -1 : 1
    })
  // Android caches routine lessons and overlays the completed set.
  saveLessonsToCache(lessons, input.programId)
  const completedIds = await getCompletedLessonIds().catch(() => new Set<string>())
  return enrichLessonsWithCompletedState(lessons, completedIds)
}

/** Current Saturday–Friday week, Android fetchWeeklyRoutine(): Saturday
 * 00:00:00 to Friday 23:59:59 Asia/Dhaka, sent as UTC ISO seconds. */
export function fetchWeeklyRoutine(programId: string, phaseId?: string | null) {
  const start = saturdayWeekStart(todayDhakaDayStart())
  return fetchRoutineRange({ programId, phaseId, startMillis: start, endMillis: addDhakaDays(start, 7) - 1000 })
}

/** Whole Dhaka month, Android fetchMonthlyRoutine(year, monthZeroIndexed):
 * 1st 00:00:00 to last day 23:59:59 Asia/Dhaka. */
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
