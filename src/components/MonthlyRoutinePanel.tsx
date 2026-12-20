import { useEffect, useMemo, useRef, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  CalendarDays,
  CalendarX2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  X,
} from 'lucide-react'
import type { StudentLessonItem } from '../lib/lessons'
import { isLessonExamExact, isLessonLiveNow } from '../lib/liveClass'
import {
  addDhakaDays,
  dhakaDateKey,
  dhakaDayStartMillis,
  dhakaParts,
  fetchMonthlyRoutine,
  formatRoutineLessonTitle,
  isRoutineExamNow,
  isRoutineModelTestNow,
  lessonDhakaDateKey,
  localizedDigits,
  routineLessonAccent,
  routineLessonBadge,
  routineLessonTimeLabel,
  ROUTINE_BN_DAYS,
  ROUTINE_BN_FULL_DAYS,
  ROUTINE_BN_MONTHS,
  ROUTINE_EN_DAYS,
  ROUTINE_EN_FULL_DAYS,
  ROUTINE_EN_MONTHS,
  saturdayWeekStart,
  sortRoutineLessons,
  subjectColorScheme,
  todayDhakaDayStart,
  type RoutineBadgeKind,
} from '../lib/routine'
import {
  filterLessonsByPrioritySubjects,
  type PrioritySubject,
} from '../lib/subjectPriority'
import { tr, usePreferences, type AppLanguage } from '../lib/preferences'

type RoutineTabFilter = 'ALL' | 'LIVE' | 'EXAM'

// TimelineRoutineCard position-badge tints (light values; alpha backgrounds
// keep them readable on the dark surface too).
const BADGE_STYLES: Record<RoutineBadgeKind, { background: string; color: string }> = {
  liveClass: { background: '#EF4444', color: '#FFFFFF' },
  liveExam: { background: '#EA580C', color: '#FFFFFF' },
  upcomingExam: { background: 'rgb(124 58 237 / 0.14)', color: '#7C3AED' },
  recordedExam: { background: 'rgb(217 119 6 / 0.16)', color: '#D97706' },
  upcomingClass: { background: 'rgb(2 132 199 / 0.14)', color: '#0284C7' },
  recorded: { background: 'rgb(37 99 235 / 0.13)', color: '#2563EB' },
}

/** routine/TimelineRoutineCard.kt: rail dot + gradient track, subject chip,
 * Live/position badge, formatted title, time-range • duration pill. */
function TimelineRoutineCard({
  lesson,
  language,
  now,
  onOpenLesson,
}: {
  lesson: StudentLessonItem
  language: AppLanguage
  now: number
  onOpenLesson: (lesson: StudentLessonItem) => void
}) {
  const accent = routineLessonAccent(lesson, now)
  const badge = routineLessonBadge(lesson, language, now)
  const badgeStyle = BADGE_STYLES[badge.kind]
  const liveNow = isLessonLiveNow(lesson, now)
  const pulsing = liveNow || isRoutineExamNow(lesson, now) || isRoutineModelTestNow(lesson, now)
  // Android: lesson.subject_name ?: tr("Subject", "বিষয়") — no live_class
  // fallback, and an empty-string name stays an empty chip.
  const subjectName = lesson.subject_name ?? tr(language, 'Subject', 'বিষয়')
  const subjectColors = subjectColorScheme(subjectName)
  const title = formatRoutineLessonTitle(
    lesson.title ?? lesson.live_class?.chapter_name ?? tr(language, 'Online Class', 'অনলাইন ক্লাস'),
    language,
  )
  const timeLabel = routineLessonTimeLabel(lesson, language)
  const strongBorder = liveNow || isRoutineModelTestNow(lesson, now) || isRoutineExamNow(lesson, now)

  return (
    <div className="flex min-w-0">
      <div aria-hidden className="flex w-8 shrink-0 flex-col items-center">
        <span
          className="mt-3.5 grid h-6 w-6 place-items-center rounded-full"
          style={{ background: `${accent}2E` }}
        >
          <span
            className={`rounded-full ${pulsing ? 'h-2.5 w-2.5 animate-ping [animation-duration:1.3s]' : 'h-2 w-2'}`}
            style={{ background: accent }}
          />
        </span>
        <span
          className="mt-1 w-0.5 flex-1 rounded-full"
          style={{ background: `linear-gradient(to bottom, ${accent}73, ${accent}1A)` }}
        />
      </div>
      <button
        className="group mb-2.5 min-w-0 flex-1 rounded-[1.125rem] border p-3.5 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.985] sm:p-4"
        onClick={() => onOpenLesson(lesson)}
        style={{
          borderColor: strongBorder ? accent : `${accent}59`,
          borderWidth: strongBorder ? 1.5 : 1,
          background: `linear-gradient(135deg, ${accent}14, transparent 55%), var(--surface)`,
          outlineColor: accent,
        }}
        type="button"
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-extrabold"
                style={{ background: badgeStyle.background, color: badgeStyle.color }}
              >
                {(badge.kind === 'liveClass' || badge.kind === 'liveExam') && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                )}
                {badge.label}
              </span>
              <span
                className="inline-block max-w-full truncate rounded-lg border px-2 py-0.5 text-[11px] font-bold"
                style={{
                  background: subjectColors.backgroundColor,
                  borderColor: `${subjectColors.textColor}40`,
                  color: subjectColors.textColor,
                }}
              >
                {subjectName}
              </span>
            </span>
            <span
              className={`mt-2 line-clamp-2 block font-display font-bold leading-snug ${
                title.length > 50 ? 'text-[13px]' : title.length > 30 ? 'text-sm' : 'text-[15px]'
              }`}
            >
              {title}
            </span>
            {timeLabel && (
              <span
                className="mt-2 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold"
                style={{ background: `${accent}1F`, color: accent }}
              >
                <Clock3 size={12} />
                {timeLabel}
              </span>
            )}
          </span>
          <span
            aria-hidden
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full transition group-hover:translate-x-0.5"
            style={{ background: `${accent}24`, color: accent }}
          >
            <ArrowRight size={15} />
          </span>
        </span>
      </button>
    </div>
  )
}

/** routine/MonthYearPickerDialog.kt: draft year/month, applied only on OK. */
function MonthYearPickerDialog({
  initialYear,
  initialMonthZeroIndexed,
  language,
  onDismiss,
  onSelect,
}: {
  initialYear: number
  initialMonthZeroIndexed: number
  language: AppLanguage
  onDismiss: () => void
  onSelect: (year: number, monthZeroIndexed: number) => void
}) {
  const [selectedYear, setSelectedYear] = useState(initialYear)
  const [selectedMonth, setSelectedMonth] = useState(initialMonthZeroIndexed)
  const todayParts = dhakaParts()
  const monthNames = language === 'bn' ? ROUTINE_BN_MONTHS : ROUTINE_EN_MONTHS

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onDismiss])

  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4 backdrop-blur-sm"
      onClick={onDismiss}
      role="presentation"
    >
      <div
        aria-label={tr(language, 'Select Month & Year', 'মাস ও বছর নির্বাচন')}
        aria-modal="true"
        className="surface w-full max-w-md rounded-[1.5rem] p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <h4 className="text-center font-display text-[17px] font-bold">
          {tr(language, 'Select Month & Year', 'মাস ও বছর নির্বাচন')}
        </h4>
        <div className="mt-4 flex items-center justify-between px-2">
          <button
            aria-label="Previous Year"
            className="ghost-btn !rounded-full !p-2"
            onClick={() => setSelectedYear((year) => year - 1)}
            type="button"
          >
            <ChevronLeft size={20} />
          </button>
          <strong className="font-display text-xl font-extrabold text-[#0284C7]">
            {localizedDigits(selectedYear, language)}
          </strong>
          <button
            aria-label="Next Year"
            className="ghost-btn !rounded-full !p-2"
            onClick={() => setSelectedYear((year) => year + 1)}
            type="button"
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {monthNames.map((month, index) => {
            const selected = index === selectedMonth
            const isCurrentMonth = selectedYear === todayParts.year && index === todayParts.month - 1
            return (
              <button
                aria-pressed={selected}
                className={`relative rounded-xl px-2 py-2.5 text-[13px] transition hover:-translate-y-0.5 ${
                  selected
                    ? 'bg-[#0284C7] font-bold text-white shadow-lg shadow-sky-500/25'
                    : 'surface-2 font-medium hover:bg-sky-500/12'
                }`}
                key={month}
                onClick={() => setSelectedMonth(index)}
                type="button"
              >
                {month}
                {isCurrentMonth && (
                  <span
                    aria-hidden
                    className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${
                      selected ? 'bg-white' : 'bg-[#0284C7]'
                    }`}
                  />
                )}
              </button>
            )
          })}
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <button className="ghost-btn !px-4 !py-2" onClick={onDismiss} type="button">
            {tr(language, 'Cancel', 'বাতিল')}
          </button>
          <button
            className="primary-btn !w-auto !px-6 !py-2"
            onClick={() => onSelect(selectedYear, selectedMonth)}
            type="button"
          >
            {tr(language, 'OK', 'ঠিক আছে')}
          </button>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}

/** FullRoutineScreen.kt ShimmerRoutineList: 4 timeline skeletons. */
function ShimmerRoutineList() {
  return (
    <div aria-hidden className="mt-5 grid gap-x-8 lg:grid-cols-2">
      {Array.from({ length: 4 }, (_, index) => (
        <div className="flex animate-pulse" key={index}>
          <div className="flex w-8 shrink-0 flex-col items-center">
            <span className="surface-2 mt-3 h-5 w-5 rounded-full" />
          </div>
          <div className="surface-2 mb-2.5 flex-1 rounded-[1.125rem] p-3.5">
            <div className="flex gap-1.5">
              <span className="bg-[var(--surface-3)] h-[18px] w-16 rounded-lg" />
              <span className="bg-[var(--surface-3)] h-[18px] w-13 rounded-lg" />
            </div>
            <span className="bg-[var(--surface-3)] mt-2.5 block h-[15px] w-[85%] rounded-md" />
            <span className="bg-[var(--surface-3)] mt-2 block h-3 w-[45%] rounded-md" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** ui/screens/FullRoutineScreen.kt: Saturday–Friday week pager, month/year
 * picker, All/Live/Exam tabs, subject-priority filtered monthly lessons on
 * a timeline. The Android top-bar Filter button and back arrow live in the
 * surrounding web chrome (HomePage owns the subject filter dialog). */
export default function MonthlyRoutinePanel({
  programId,
  phaseId,
  selectedSubjectCodes,
  courseSubjects,
  onOpenLesson,
  onClose,
}: {
  programId: string
  phaseId?: string | null
  selectedSubjectCodes: Set<string>
  courseSubjects: PrioritySubject[]
  onOpenLesson: (lesson: StudentLessonItem) => void
  onClose: () => void
}) {
  const { language } = usePreferences()
  // Android todayCal is remembered once per screen entry.
  const [todayStart] = useState(todayDhakaDayStart)
  const [weekStart, setWeekStart] = useState(() => saturdayWeekStart(todayStart))
  const [selectedDayStart, setSelectedDayStart] = useState(todayStart)
  const [tab, setTab] = useState<RoutineTabFilter>('ALL')
  const [showMonthPicker, setShowMonthPicker] = useState(false)
  // Live badges re-evaluate as time passes instead of freezing at mount.
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const selectedParts = dhakaParts(selectedDayStart)

  const monthQuery = useQuery({
    queryKey: ['monthly-routine', programId, phaseId, selectedParts.year, selectedParts.month],
    queryFn: () => fetchMonthlyRoutine({
      programId, phaseId, year: selectedParts.year, monthZeroIndexed: selectedParts.month - 1,
    }),
    // Android keeps the previous month's lessons (day dots) while the new
    // month loads, shows the shimmer over the list, and never refetches on
    // focus or retries — a failed fetch is an empty routine.
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    retry: false,
  })
  const filtered = useMemo(
    () => filterLessonsByPrioritySubjects(monthQuery.data ?? [], selectedSubjectCodes, courseSubjects),
    [courseSubjects, monthQuery.data, selectedSubjectCodes],
  )
  const weekDays = Array.from({ length: 7 }, (_, index) => addDhakaDays(weekStart, index))
  const selectedKey = dhakaDateKey(selectedDayStart)
  const selectedDayLessons = useMemo(
    () => sortRoutineLessons(
      filtered.filter((lesson) => lessonDhakaDateKey(lesson) === selectedKey),
      now,
    ),
    [filtered, now, selectedKey],
  )
  // FullRoutineScreen counts/tabs split on isExam (model tests included):
  // LIVE tab is every non-exam lesson, not only ones live right now.
  const classCount = selectedDayLessons.filter((lesson) => !isLessonExamExact(lesson)).length
  const examCount = selectedDayLessons.filter((lesson) => isLessonExamExact(lesson)).length
  const displayed = tab === 'ALL'
    ? selectedDayLessons
    : tab === 'LIVE'
      ? selectedDayLessons.filter((lesson) => !isLessonExamExact(lesson))
      : selectedDayLessons.filter((lesson) => isLessonExamExact(lesson))
  const monthYearText = `${language === 'bn' ? ROUTINE_BN_MONTHS[selectedParts.month - 1] : ROUTINE_EN_MONTHS[selectedParts.month - 1]} ${localizedDigits(selectedParts.year, language)}`
  const fullDateText = `${language === 'bn' ? ROUTINE_BN_FULL_DAYS[selectedParts.weekday] : ROUTINE_EN_FULL_DAYS[selectedParts.weekday]}, ${localizedDigits(
    `${String(selectedParts.day).padStart(2, '0')}/${String(selectedParts.month).padStart(2, '0')}/${selectedParts.year}`,
    language,
  )}`

  const moveWeek = (offset: number) => {
    const nextWeek = addDhakaDays(weekStart, offset * 7)
    setWeekStart(nextWeek)
    // Android selectedDayIndex: today if it falls in the new week, else 0.
    const nextDays = Array.from({ length: 7 }, (_, index) => addDhakaDays(nextWeek, index))
    const todayIndex = nextDays.findIndex((day) => day === todayStart)
    setSelectedDayStart(addDhakaDays(nextWeek, todayIndex >= 0 ? todayIndex : 0))
  }
  const pickMonth = (year: number, monthZeroIndexed: number) => {
    // Android jumps to the Saturday on/before the 1st and selects it.
    const first = dhakaDayStartMillis(year, monthZeroIndexed + 1, 1)
    const start = saturdayWeekStart(first)
    setWeekStart(start)
    setSelectedDayStart(start)
    setShowMonthPicker(false)
  }

  // HorizontalPager swipe on the day strip.
  const swipeStartX = useRef<number | null>(null)
  const onStripPointerDown = (event: React.PointerEvent) => {
    swipeStartX.current = event.clientX
  }
  const onStripPointerUp = (event: React.PointerEvent) => {
    if (swipeStartX.current === null) return
    const delta = event.clientX - swipeStartX.current
    swipeStartX.current = null
    if (delta <= -56) moveWeek(1)
    else if (delta >= 56) moveWeek(-1)
  }

  const isLoading = monthQuery.isLoading || monthQuery.isFetching

  return (
    <section className="surface rounded-[2rem] p-5 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
          <CalendarDays className="text-[#0284C7]" />
          {tr(language, 'Routine', 'রুটিন')}
        </h3>
        <button className="ghost-btn inline-flex items-center gap-2" onClick={onClose} type="button">
          <X size={17} /> {tr(language, 'Close', 'বন্ধ করুন')}
        </button>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <button
          aria-haspopup="dialog"
          className="surface-2 inline-flex items-center gap-2 rounded-[0.625rem] px-3 py-2 text-sm font-bold transition hover:bg-sky-500/12"
          onClick={() => setShowMonthPicker(true)}
          type="button"
        >
          <CalendarDays className="text-[#0284C7]" size={17} />
          {monthYearText}
          <ChevronDown className="muted" size={18} />
        </button>
        <span className="flex gap-2">
          <button
            aria-label={tr(language, 'Previous week', 'পূর্ববর্তী সপ্তাহ')}
            className="ghost-btn !rounded-full !p-2"
            onClick={() => moveWeek(-1)}
            type="button"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            aria-label={tr(language, 'Next week', 'পরবর্তী সপ্তাহ')}
            className="ghost-btn !rounded-full !p-2"
            onClick={() => moveWeek(1)}
            type="button"
          >
            <ChevronRight size={18} />
          </button>
        </span>
      </div>

      {showMonthPicker && (
        <MonthYearPickerDialog
          initialMonthZeroIndexed={selectedParts.month - 1}
          initialYear={selectedParts.year}
          language={language}
          onDismiss={() => setShowMonthPicker(false)}
          onSelect={pickMonth}
        />
      )}

      <div
        className="mt-4 grid touch-pan-y grid-cols-7 gap-1.5 sm:gap-2"
        onPointerDown={onStripPointerDown}
        onPointerUp={onStripPointerUp}
      >
        {weekDays.map((dayStart) => {
          const parts = dhakaParts(dayStart)
          const key = dhakaDateKey(dayStart)
          const dayLessons = filtered.filter((lesson) => lessonDhakaDateKey(lesson) === key)
          const hasClasses = dayLessons.some((lesson) => !isLessonExamExact(lesson))
          const hasExams = dayLessons.some((lesson) => isLessonExamExact(lesson))
          const selected = dayStart === selectedDayStart
          const isToday = dayStart === todayStart
          const dayName = language === 'bn' ? ROUTINE_BN_DAYS[parts.weekday] : ROUTINE_EN_DAYS[parts.weekday]
          const fullDayName = language === 'bn'
            ? ROUTINE_BN_FULL_DAYS[parts.weekday]
            : ROUTINE_EN_FULL_DAYS[parts.weekday]
          return (
            <button
              aria-label={`${fullDayName} ${localizedDigits(parts.day, language)}`}
              aria-pressed={selected}
              className={`rounded-xl border px-1 py-2.5 text-center transition duration-150 hover:-translate-y-0.5 active:scale-95 ${
                selected
                  ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-lg shadow-sky-500/25'
                  : isToday
                    ? 'border-[#0284C7]/40 bg-sky-500/10'
                    : 'surface-2 border-transparent'
              }`}
              key={dayStart}
              onClick={() => setSelectedDayStart(dayStart)}
              title={tr(
                language,
                `Class ${dayLessons.filter((lesson) => !isLessonExamExact(lesson)).length} • Exam ${dayLessons.filter((lesson) => isLessonExamExact(lesson)).length}`,
                `ক্লাস ${localizedDigits(dayLessons.filter((lesson) => !isLessonExamExact(lesson)).length, language)} • এক্সাম ${localizedDigits(dayLessons.filter((lesson) => isLessonExamExact(lesson)).length, language)}`,
              )}
              type="button"
            >
              <span className={`block text-[11px] font-medium ${selected ? 'text-white/90' : 'muted'}`}>
                {dayName}
              </span>
              <span className="font-display mt-1 block text-[15px] font-bold leading-none">
                {localizedDigits(parts.day, language)}
              </span>
              <span className="mt-1.5 flex h-1.5 items-center justify-center gap-1">
                {hasClasses && (
                  <span className={`h-1.5 w-1.5 rounded-full ${selected ? 'bg-white' : 'bg-[#0284C7]'}`} />
                )}
                {hasExams && (
                  <span className={`h-1.5 w-1.5 rounded-full ${selected ? 'bg-amber-100' : 'bg-[#F59E0B]'}`} />
                )}
              </span>
            </button>
          )
        })}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <strong className="text-sm">{fullDateText}</strong>
        <span className="flex gap-1.5 text-[11px] font-bold">
          <span className="rounded-md bg-sky-500/12 px-1.5 py-0.5 text-[#0284C7]">
            {tr(language, `Class ${classCount}`, `ক্লাস ${localizedDigits(classCount, language)}`)}
          </span>
          <span className="rounded-md bg-amber-500/12 px-1.5 py-0.5 text-[#D97706]">
            {tr(language, `Exam ${examCount}`, `এক্সাম ${localizedDigits(examCount, language)}`)}
          </span>
        </span>
      </div>
      <div className="mt-3 flex gap-2" role="group">
        {([
          ['ALL', tr(language, `All (${selectedDayLessons.length})`, `সব (${localizedDigits(selectedDayLessons.length, language)})`), '#0284C7', 1],
          ['LIVE', tr(language, `🔴 Live (${classCount})`, `🔴 লাইভ (${localizedDigits(classCount, language)})`), '#EF4444', 1.1],
          ['EXAM', tr(language, `✍️ Exam (${examCount})`, `✍️ পরীক্ষা (${localizedDigits(examCount, language)})`), '#F59E0B', 1],
        ] as Array<[RoutineTabFilter, string, string, number]>).map(([id, label, color, flex]) => (
          <button
            aria-pressed={tab === id}
            className={`truncate rounded-[0.625rem] px-2 py-2 text-[12px] transition duration-150 hover:-translate-y-0.5 active:scale-[0.98] ${
              tab === id ? 'font-bold text-white shadow-md' : 'surface-2 muted font-medium'
            }`}
            key={id}
            onClick={() => setTab(id)}
            style={{ flex, ...(tab === id ? { background: color } : {}) }}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <ShimmerRoutineList />
      ) : displayed.length === 0 ? (
        // Android has no routine error state: a failed fetch is an empty
        // list and lands here.
        <div className="flex flex-col items-center px-8 py-12 text-center">
          <span className="grid h-[4.25rem] w-[4.25rem] place-items-center rounded-full bg-sky-500/10">
            <CalendarX2 className="text-[#0284C7]/60" size={32} />
          </span>
          <p className="muted mt-3 text-sm">
            {tab === 'LIVE'
              ? tr(language, 'No live classes on this day', 'এই দিনে কোনো লাইভ ক্লাস নেই')
              : tab === 'EXAM'
                ? tr(language, 'No exams on this day', 'এই দিনে কোনো পরীক্ষা নেই')
                : tr(language, 'No classes or exams scheduled for this day', 'এই দিনের জন্য কোনো রুটিন পাওয়া যায়নি')}
          </p>
        </div>
      ) : (
        <div className="mt-5 grid gap-x-8 lg:grid-cols-2" key={`${selectedKey}-${tab}`}>
          {displayed.map((lesson) => (
            <TimelineRoutineCard
              key={lesson.id}
              language={language}
              lesson={lesson}
              now={now}
              onOpenLesson={onOpenLesson}
            />
          ))}
        </div>
      )}
    </section>
  )
}
