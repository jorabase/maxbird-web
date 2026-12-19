import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, X } from 'lucide-react'
import type { StudentLessonItem } from '../lib/lessons'
import {
  isLessonExamExact,
  isLessonLiveNow,
  isLessonRecorded,
  isLessonRecordingProcessing,
  isLessonUpcoming,
  lessonClassPositionLabel,
  parseIsoToDhakaMillis,
} from '../lib/liveClass'
import { isModelTestLesson } from '../lib/modelTest'
import {
  addDhakaDays,
  dhakaDateKey,
  dhakaDayStartMillis,
  dhakaParts,
  fetchMonthlyRoutine,
  lessonDhakaDateKey,
  saturdayWeekStart,
  sortRoutineLessons,
  todayDhakaDayStart,
} from '../lib/routine'
import {
  filterLessonsByPrioritySubjects,
  type PrioritySubject,
} from '../lib/subjectPriority'
import { tr, usePreferences } from '../lib/preferences'

type RoutineTabFilter = 'ALL' | 'LIVE' | 'EXAM'
const BN_DAYS = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহ', 'শুক্র', 'শনি']
const EN_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর']
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const BN_FULL_DAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার']
const EN_FULL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

function digits(value: string | number, language: 'bn' | 'en'): string {
  return language === 'bn' ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(value)
}
function timeLabel(lesson: StudentLessonItem, language: 'bn' | 'en'): string {
  const start = lesson.start_time ?? lesson.live_class?.start_time
  if (!start) return ''
  const millis = parseIsoToDhakaMillis(start)
  if (millis === null) return start
  const date = new Date(millis)
  return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
    timeZone: 'Asia/Dhaka', hour: 'numeric', minute: '2-digit',
  }).format(date)
}

/** ui/screens/FullRoutineScreen.kt: Saturday-start week pager, month/year
 * picker, All/Live/Exam tabs, subject-priority filtered monthly lessons. */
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
  const todayStart = todayDhakaDayStart()
  const [weekStart, setWeekStart] = useState(() => saturdayWeekStart(todayStart))
  const [selectedDayStart, setSelectedDayStart] = useState(todayStart)
  const [tab, setTab] = useState<RoutineTabFilter>('ALL')
  const [showMonthPicker, setShowMonthPicker] = useState(false)
  const selectedParts = dhakaParts(selectedDayStart)
  const [pickerYear, setPickerYear] = useState(selectedParts.year)

  const monthQuery = useQuery({
    queryKey: ['monthly-routine', programId, phaseId, selectedParts.year, selectedParts.month],
    queryFn: () => fetchMonthlyRoutine({
      programId, phaseId, year: selectedParts.year, monthZeroIndexed: selectedParts.month - 1,
    }),
  })
  const filtered = useMemo(
    () => filterLessonsByPrioritySubjects(monthQuery.data ?? [], selectedSubjectCodes, courseSubjects),
    [courseSubjects, monthQuery.data, selectedSubjectCodes],
  )
  const weekDays = Array.from({ length: 7 }, (_, index) => addDhakaDays(weekStart, index))
  const selectedKey = dhakaDateKey(selectedDayStart)
  const selectedDayLessons = useMemo(
    () => sortRoutineLessons(filtered.filter((lesson) => lessonDhakaDateKey(lesson) === selectedKey)),
    [filtered, selectedKey],
  )
  const classCount = selectedDayLessons.filter((lesson) => !isLessonExamExact(lesson)).length
  const examCount = selectedDayLessons.filter((lesson) => isLessonExamExact(lesson)).length
  const displayed = tab === 'ALL'
    ? selectedDayLessons
    : tab === 'LIVE'
      ? selectedDayLessons.filter((lesson) => !isLessonExamExact(lesson))
      : selectedDayLessons.filter((lesson) => isLessonExamExact(lesson))
  const monthYearText = `${language === 'bn' ? BN_MONTHS[selectedParts.month - 1] : EN_MONTHS[selectedParts.month - 1]} ${digits(selectedParts.year, language)}`
  const fullDateText = `${language === 'bn' ? BN_FULL_DAYS[selectedParts.weekday] : EN_FULL_DAYS[selectedParts.weekday]}, ${digits(String(selectedParts.day).padStart(2, '0'), language)}/${digits(String(selectedParts.month).padStart(2, '0'), language)}/${digits(selectedParts.year, language)}`

  const moveWeek = (offset: number) => {
    const nextWeek = addDhakaDays(weekStart, offset * 7)
    setWeekStart(nextWeek)
    // Android selectedDayIndex: today if it falls in the new week, else 0.
    const nextDays = Array.from({ length: 7 }, (_, index) => addDhakaDays(nextWeek, index))
    const todayIndex = nextDays.findIndex((day) => day === todayStart)
    setSelectedDayStart(addDhakaDays(nextWeek, todayIndex >= 0 ? todayIndex : 0))
  }
  const pickMonth = (year: number, monthZeroIndexed: number) => {
    const first = dhakaDayStartMillis(year, monthZeroIndexed + 1, 1)
    const start = saturdayWeekStart(first)
    setWeekStart(start)
    setSelectedDayStart(start)
    setShowMonthPicker(false)
  }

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
          className="surface-2 inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 font-extrabold"
          onClick={() => { setPickerYear(selectedParts.year); setShowMonthPicker((v) => !v) }}
          type="button"
        >
          <CalendarDays className="text-[#0284C7]" size={18} /> {monthYearText}
        </button>
        <span className="flex gap-2">
          <button aria-label={tr(language, 'Previous week', 'পূর্ববর্তী সপ্তাহ')} className="ghost-btn !rounded-full !p-2.5" onClick={() => moveWeek(-1)} type="button">
            <ChevronLeft size={19} />
          </button>
          <button aria-label={tr(language, 'Next week', 'পরবর্তী সপ্তাহ')} className="ghost-btn !rounded-full !p-2.5" onClick={() => moveWeek(1)} type="button">
            <ChevronRight size={19} />
          </button>
        </span>
      </div>

      {showMonthPicker && (
        <div className="surface-2 mt-4 rounded-[1.5rem] p-4">
          <div className="flex items-center justify-between">
            <button className="ghost-btn !px-3 !py-1.5" onClick={() => setPickerYear((y) => y - 1)} type="button">‹</button>
            <strong className="font-display text-lg">{digits(pickerYear, language)}</strong>
            <button className="ghost-btn !px-3 !py-1.5" onClick={() => setPickerYear((y) => y + 1)} type="button">›</button>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
            {(language === 'bn' ? BN_MONTHS : EN_MONTHS).map((month, index) => (
              <button
                className={`rounded-xl px-3 py-2.5 font-bold transition hover:bg-sky-500/12 ${pickerYear === selectedParts.year && index === selectedParts.month - 1 ? 'bg-[#0284C7] text-white' : ''}`}
                key={month}
                onClick={() => pickMonth(pickerYear, index)}
                type="button"
              >
                {month}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5 grid grid-cols-7 gap-1.5 sm:gap-2">
        {weekDays.map((dayStart) => {
          const parts = dhakaParts(dayStart)
          const key = dhakaDateKey(dayStart)
          const dayLessons = filtered.filter((lesson) => lessonDhakaDateKey(lesson) === key)
          const hasClasses = dayLessons.some((lesson) => !isLessonExamExact(lesson))
          const hasExams = dayLessons.some((lesson) => isLessonExamExact(lesson))
          const selected = dayStart === selectedDayStart
          const isToday = dayStart === todayStart
          return (
            <button
              className={`rounded-2xl border px-1 py-3 text-center transition hover:-translate-y-0.5 ${selected ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-lg shadow-sky-500/25' : isToday ? 'border-[#0284C7]/40 bg-sky-500/10' : 'surface-2 border-transparent'}`}
              key={dayStart}
              onClick={() => setSelectedDayStart(dayStart)}
              type="button"
            >
              <span className={`block text-[11px] font-bold ${selected ? 'text-white/85' : 'muted'}`}>
                {language === 'bn' ? BN_DAYS[parts.weekday] : EN_DAYS[parts.weekday]}
              </span>
              <span className="font-display mt-1 block text-base font-extrabold sm:text-lg">{digits(parts.day, language)}</span>
              <span className="mt-1.5 flex h-1.5 items-center justify-center gap-1">
                {hasClasses && <span className={`h-1.5 w-1.5 rounded-full ${selected ? 'bg-white' : 'bg-[#0284C7]'}`} />}
                {hasExams && <span className={`h-1.5 w-1.5 rounded-full ${selected ? 'bg-amber-100' : 'bg-[#F59E0B]'}`} />}
              </span>
            </button>
          )
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <strong>{fullDateText}</strong>
        <span className="flex gap-2 text-xs font-extrabold">
          <span className="rounded-full bg-sky-500/12 px-3 py-1.5 text-[#0284C7]">
            {tr(language, `Class ${classCount}`, `ক্লাস ${digits(classCount, language)}`)}
          </span>
          <span className="rounded-full bg-amber-500/12 px-3 py-1.5 text-amber-700 dark:text-amber-300">
            {tr(language, `Exam ${examCount}`, `এক্সাম ${digits(examCount, language)}`)}
          </span>
        </span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {([
          ['ALL', tr(language, `All (${selectedDayLessons.length})`, `সব (${digits(selectedDayLessons.length, language)})`), '#0284C7'],
          ['LIVE', tr(language, `🔴 Live (${classCount})`, `🔴 লাইভ (${digits(classCount, language)})`), '#EF4444'],
          ['EXAM', tr(language, `✍️ Exam (${examCount})`, `✍️ পরীক্ষা (${digits(examCount, language)})`), '#F59E0B'],
        ] as Array<[RoutineTabFilter, string, string]>).map(([id, label, color]) => (
          <button
            className="rounded-2xl px-3 py-2.5 text-sm font-extrabold transition"
            key={id}
            onClick={() => setTab(id)}
            style={tab === id ? { background: color, color: '#fff' } : undefined}
            type="button"
          >
            <span className={tab === id ? '' : 'muted'}>{label}</span>
          </button>
        ))}
      </div>

      {monthQuery.isLoading ? (
        <p className="muted py-12 text-center font-bold">{tr(language, 'Loading routine…', 'রুটিন লোড হচ্ছে…')}</p>
      ) : monthQuery.isError ? (
        <p className="py-12 text-center font-bold text-rose-500">
          {monthQuery.error instanceof Error ? monthQuery.error.message : tr(language, 'Could not load routine', 'রুটিন লোড করা যায়নি')}
        </p>
      ) : displayed.length === 0 ? (
        <p className="muted py-12 text-center font-bold">
          {tab === 'LIVE'
            ? tr(language, 'No live classes on this day', 'এই দিনে কোনো লাইভ ক্লাস নেই')
            : tab === 'EXAM'
              ? tr(language, 'No exams on this day', 'এই দিনে কোনো পরীক্ষা নেই')
              : tr(language, 'No classes or exams scheduled for this day', 'এই দিনের জন্য কোনো রুটিন পাওয়া যায়নি')}
        </p>
      ) : (
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          {displayed.map((lesson) => {
            const live = isLessonLiveNow(lesson) && !isLessonExamExact(lesson)
            const badge = isModelTestLesson(lesson)
              ? tr(language, 'Model Test', 'মডেল টেস্ট')
              : isLessonExamExact(lesson)
                ? tr(language, 'Exam / Quiz', 'পরীক্ষা / কুইজ')
                : live
                  ? 'LIVE'
                  : isLessonRecordingProcessing(lesson)
                    ? tr(language, 'Recording processing', 'রেকর্ডিং প্রস্তুত হচ্ছে')
                    : isLessonRecorded(lesson)
                      ? tr(language, 'Recorded', 'রেকর্ডেড')
                      : isLessonUpcoming(lesson)
                        ? tr(language, 'Upcoming', 'আসন্ন')
                        : lessonClassPositionLabel(lesson, language)
            return (
              <button
                className="surface-2 group rounded-[1.5rem] p-5 text-left transition hover:-translate-y-0.5 hover:shadow-xl"
                key={lesson.id || `${lesson.content_id}-${lesson.start_time}`}
                onClick={() => onOpenLesson(lesson)}
                type="button"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${live ? 'bg-rose-500 text-white' : 'bg-sky-500/12 text-[#0284C7]'}`}>
                    {badge}
                  </span>
                  <span className="muted inline-flex items-center gap-1 text-xs font-bold">
                    <Clock3 size={14} /> {timeLabel(lesson, language)}
                  </span>
                </span>
                <span className="font-display mt-3 line-clamp-2 block text-lg font-extrabold leading-snug">
                  {lesson.title || tr(language, 'Untitled lesson', 'শিরোনামহীন লেসন')}
                </span>
                <span className="muted mt-1.5 block text-sm">
                  {[lesson.subject_name ?? lesson.live_class?.subject_name, lesson.chapter_name ?? lesson.live_class?.chapter_name].filter(Boolean).join(' • ')}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
