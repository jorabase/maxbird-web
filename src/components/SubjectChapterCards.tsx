// Subject/chapter cards ported from MaxBirdN:
// - CourseSubjectsScreen.kt SubjectGridCard (2-column grid card, icon badge,
//   completed/total chapters pill, percentage, progress bar, View Chapters
//   pill when the subject has no chapter progress)
// - SubjectIconUtils.kt SubjectIconBadge (44dp, 13dp radius, color at
//   12% background / 22% border, remote icon with per-subject fallback)
// - SubjectChaptersScreen.kt ChapterCard (circular progress, status badge,
//   chapter number, class/exam counters, arrow) and CourseFeatureShortcuts
// - ChapterFeatureShortcuts.kt (same three shortcuts with subtitles)
//
// Layout is responsive beyond Android's phone grid: subject cards stay
// 2-up at 360px and widen on desktop; chapter cards stack on mobile and
// pair up on large screens. No stats beyond what Android shows.

import { useState, type ComponentType } from 'react'
import {
  ArrowRight,
  Book,
  BookOpenText,
  Brain,
  Calculator,
  ChartColumn,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  Compass,
  Computer,
  Dna,
  FlaskConical,
  Globe,
  House,
  Landmark,
  Languages,
  Leaf,
  LibraryBig,
  ListChecks,
  MonitorPlay,
  PlayCircle,
  ReceiptText,
  ScrollText,
  Tractor,
  TrendingUp,
  Users,
  type LucideProps,
} from 'lucide-react'
import {
  academicChapterDisplayProgress,
  academicChapterEffectiveName,
  academicChapterEffectiveNo,
  toLocalizedDigits,
  type AcademicChapter,
  type SubjectProgress,
} from '../lib/courses'
import { tr, type AppLanguage } from '../lib/preferences'
import {
  academicTranslateContentType,
  chapterStatusKind,
  colorWithAlpha,
  subjectChapterColor,
  subjectFallbackIconKey,
  subjectGridColor,
  subjectProgressValues,
  type SubjectIconKey,
} from '../lib/subjectChapter'

// SubjectIconUtils.getFallbackIcon -> closest Lucide equivalent.
const SUBJECT_ICONS: Record<SubjectIconKey, ComponentType<LucideProps>> = {
  bangla: BookOpenText, // MenuBook
  english: Languages, // Translate
  ict: Computer,
  physics: FlaskConical, // Science
  chemistry: Dna, // Biotech
  biology: Leaf, // Eco
  math: Calculator, // Calculate
  economics: TrendingUp,
  civics: Landmark, // AccountBalance
  geography: Globe, // Public
  history: ScrollText, // HistoryEdu
  logic: Brain, // Psychology
  accounting: ReceiptText, // ReceiptLong
  social: Users, // Groups
  islam: LibraryBig, // AutoStories
  agriculture: Tractor, // Agriculture
  statistics: ChartColumn, // BarChart
  home: House, // HomeWork
  book: Book,
}

export function SubjectIconBadge({
  iconUrl,
  subjectName,
  subjectCode,
  color,
}: {
  iconUrl?: string | null
  subjectName?: string | null
  subjectCode?: string | null
  color: string
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const FallbackIcon = SUBJECT_ICONS[subjectFallbackIconKey(subjectName, subjectCode)]
  const showImage = Boolean(iconUrl?.trim()) && !imageFailed
  return (
    <span
      aria-hidden
      className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border shadow-sm sm:h-12 sm:w-12"
      style={{
        background: colorWithAlpha(color, 0.12),
        borderColor: colorWithAlpha(color, 0.22),
        color,
      }}
    >
      {showImage ? (
        <img
          alt=""
          className="h-6 w-6 object-contain sm:h-7 sm:w-7"
          loading="lazy"
          onError={() => setImageFailed(true)}
          src={iconUrl ?? undefined}
        />
      ) : (
        <FallbackIcon size={24} strokeWidth={2.1} />
      )}
    </span>
  )
}

export interface SubjectCardSubject {
  code?: string | null
  color_code?: string | null
  display_bn?: string | null
  icon?: string | null
}

export function SubjectGridCard({
  subject,
  progress,
  language,
  selected,
  onClick,
}: {
  subject: SubjectCardSubject
  progress?: SubjectProgress
  language: AppLanguage
  selected: boolean
  onClick: () => void
}) {
  const color = subjectGridColor(subject)
  const values = subjectProgressValues(progress)
  // SubjectGridCard: display_bn ?: code ?: Subject/বিষয় (null-only chain,
  // and the Bengali display name is used in both languages).
  const title = subject.display_bn ?? subject.code ?? tr(language, 'Subject', 'বিষয়')
  return (
    <button
      aria-pressed={selected}
      className="surface group h-full min-w-0 overflow-hidden rounded-[20px] text-left shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.985] motion-reduce:transform-none motion-reduce:transition-none"
      onClick={onClick}
      style={{
        borderColor: colorWithAlpha(color, selected ? 0.75 : 0.32),
        borderWidth: 1.2,
        boxShadow: selected
          ? `0 0 0 1.5px ${colorWithAlpha(color, 0.45)}`
          : undefined,
        // @ts-expect-error CSS custom property for the focus ring color.
        '--tw-ring-color': colorWithAlpha(color, 0.55),
      }}
      type="button"
    >
      <span
        className="block h-full p-3.5 sm:p-4 lg:p-[18px]"
        style={{
          background: `linear-gradient(180deg, ${colorWithAlpha(color, 0.08)}, ${colorWithAlpha(color, 0.02)})`,
        }}
      >
        <span className="flex items-center justify-between gap-2">
          <SubjectIconBadge
            color={color}
            iconUrl={subject.icon}
            subjectCode={subject.code}
            subjectName={subject.display_bn}
          />
          <span
            aria-hidden
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full shadow-sm transition duration-200 group-hover:translate-x-0.5 group-active:translate-x-0"
            style={{ background: colorWithAlpha(color, 0.14), color }}
          >
            <ArrowRight size={13} strokeWidth={2.6} />
          </span>
        </span>

        <span className="mt-3 block min-h-[40px] text-[15px] font-extrabold leading-snug [overflow-wrap:anywhere] sm:min-h-[44px] sm:text-base [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
          {title}
        </span>

        {values.totalChapters > 0 ? (
          <span className="mt-2.5 block">
            <span className="flex items-center justify-between gap-2">
              <span
                className="inline-flex min-w-0 max-w-full items-center rounded-full px-2 py-1 text-center text-[10px] font-extrabold leading-tight ring-1 ring-inset ring-current/15 [overflow-wrap:anywhere] sm:text-[11px]"
                style={{ background: colorWithAlpha(color, 0.12), color }}
              >
                {tr(
                  language,
                  `${values.completedChapters}/${values.totalChapters} Chapters`,
                  `${toLocalizedDigits(values.completedChapters, language)}/${toLocalizedDigits(values.totalChapters, language)} অধ্যায়`,
                )}
              </span>
              <span className="shrink-0 text-[11px] font-extrabold tabular-nums sm:text-xs" style={{ color }}>
                {toLocalizedDigits(values.percentage, language)}%
              </span>
            </span>
            <span
              aria-hidden
              className="mt-2 block h-[7px] overflow-hidden rounded-full"
              style={{ background: colorWithAlpha(color, 0.15) }}
            >
              {values.fillFraction > 0 && (
                <span
                  className="block h-full rounded-full transition-[width] duration-500"
                  style={{ background: color, width: `${values.fillFraction * 100}%` }}
                />
              )}
            </span>
          </span>
        ) : (
          <span
            className="mt-2.5 inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-center text-[10px] font-extrabold leading-tight ring-1 ring-inset ring-current/15 sm:text-[11px]"
            style={{ background: colorWithAlpha(color, 0.12), color }}
          >
            <Compass aria-hidden className="shrink-0" size={11} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{tr(language, 'View Chapters', 'অধ্যায় দেখুন')}</span>
          </span>
        )}
      </span>
    </button>
  )
}

function ChapterProgressRing({
  progressPct,
  color,
  language,
}: {
  progressPct: number
  color: string
  language: AppLanguage
}) {
  const ringColor = progressPct >= 100 ? '#10B981' : color
  const radius = 20.5
  const circumference = 2 * Math.PI * radius
  const fraction = Math.min(1, Math.max(0, progressPct / 100))
  return (
    <span aria-hidden className="relative grid h-12 w-12 shrink-0 place-items-center">
      <svg className="absolute inset-0 -rotate-90" height="48" viewBox="0 0 48 48" width="48">
        <circle
          cx="24"
          cy="24"
          fill="none"
          r={radius}
          stroke="rgb(100 116 139 / 0.22)"
          strokeWidth="3.5"
        />
        <circle
          cx="24"
          cy="24"
          fill="none"
          r={radius}
          stroke={ringColor}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - fraction)}
          strokeLinecap="round"
          strokeWidth="3.5"
          style={{ transition: 'stroke-dashoffset 500ms ease' }}
        />
      </svg>
      <span className="text-[10px] font-bold" style={{ color: ringColor }}>
        {toLocalizedDigits(progressPct, language)}%
      </span>
    </span>
  )
}

export function ChapterCard({
  chapter,
  subjectColorCode,
  language,
  selected,
  onClick,
}: {
  chapter: AcademicChapter
  subjectColorCode?: string | null
  language: AppLanguage
  selected: boolean
  onClick: () => void
}) {
  const color = subjectChapterColor(subjectColorCode)
  const progressPct = academicChapterDisplayProgress(chapter)
  const status = chapterStatusKind(chapter)
  const effectiveNo = academicChapterEffectiveNo(chapter)
  const classCount = chapter.class_counter ?? 0
  const examCount = chapter.exam_counter ?? 0
  return (
    <button
      aria-pressed={selected}
      className="surface group flex h-full w-full min-w-0 items-center gap-3 rounded-[20px] p-3.5 text-left shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none sm:gap-3.5 sm:p-4"
      onClick={onClick}
      style={{
        borderColor: selected ? colorWithAlpha(color, 0.75) : undefined,
        boxShadow: selected
          ? `0 0 0 1.5px ${colorWithAlpha(color, 0.45)}`
          : undefined,
        // @ts-expect-error CSS custom property for the focus ring color.
        '--tw-ring-color': colorWithAlpha(color, 0.55),
      }}
      type="button"
    >
      <ChapterProgressRing color={color} language={language} progressPct={progressPct} />

      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          {status === 'completed' ? (
            <span
              className="inline-flex max-w-full items-center gap-1 rounded-full px-2 py-1 text-center text-[11px] font-extrabold leading-none text-[#059669] ring-1 ring-inset ring-emerald-500/25"
              style={{ background: colorWithAlpha('#10B981', 0.14) }}
            >
              <CircleCheck aria-hidden size={11} />
              {tr(language, 'Completed', 'সম্পন্ন')}
            </span>
          ) : status === 'ongoing' ? (
            <span
              className="inline-flex max-w-full items-center gap-1 rounded-full px-2 py-1 text-center text-[11px] font-extrabold leading-none ring-1 ring-inset ring-current/20"
              style={{ background: colorWithAlpha(color, 0.14), color }}
            >
              <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
              {tr(language, 'Ongoing', 'চলমান')}
            </span>
          ) : (
            <span className="inline-flex max-w-full items-center rounded-full bg-slate-500/10 px-2 py-1 text-center text-[11px] font-bold leading-none text-[var(--muted)] ring-1 ring-inset ring-slate-500/15">
              {tr(language, 'Upcoming', 'আসন্ন')}
            </span>
          )}
          {effectiveNo != null && (
            <span className="text-[11px] font-semibold leading-tight text-[var(--muted)]">
              • {tr(language, 'Chapter ', 'অধ্যায় ')}
              {toLocalizedDigits(String(effectiveNo), language)}
            </span>
          )}
        </span>

        <span className="mt-1.5 block text-[15px] font-bold leading-snug [overflow-wrap:anywhere] [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
          {academicChapterEffectiveName(chapter, language)}
        </span>

        <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium leading-tight text-[var(--muted)] sm:text-xs">
          {(classCount > 0 || examCount === 0) && (
            <span className="inline-flex items-center gap-[3px]">
              <PlayCircle aria-hidden className="opacity-70" size={13} />
              {tr(
                language,
                `Classes: ${classCount}`,
                `ক্লাস: ${toLocalizedDigits(classCount, language)}টি`,
              )}
            </span>
          )}
          {examCount > 0 && (
            <span className="inline-flex items-center gap-[3px]">
              <ClipboardList aria-hidden className="opacity-70" size={13} />
              {tr(
                language,
                `Exams: ${examCount}`,
                `এক্সাম: ${toLocalizedDigits(examCount, language)}টি`,
              )}
            </span>
          )}
        </span>
      </span>

      <span
        aria-hidden
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full shadow-sm transition duration-200 group-hover:translate-x-0.5 group-active:translate-x-0"
        style={{ background: colorWithAlpha(color, 0.12), color }}
      >
        <ChevronRight size={14} strokeWidth={2.6} />
      </span>
    </button>
  )
}

export type CourseShortcutKey = 'quiz' | 'notes' | 'animated'

/**
 * CourseFeatureShortcuts (subject level, no subtitles) and
 * ChapterFeatureShortcuts (chapter level, with subtitles) share the same
 * three buttons/colors; only the subtitle row differs.
 */
export function CourseFeatureShortcuts({
  language,
  selected,
  withSubtitles,
  onSelect,
}: {
  language: AppLanguage
  selected: CourseShortcutKey | null
  withSubtitles: boolean
  onSelect: (key: CourseShortcutKey) => void
}) {
  const shortcuts: Array<{
    key: CourseShortcutKey
    title: string
    subtitle: string
    color: string
    icon: ComponentType<LucideProps>
  }> = [
    {
      key: 'quiz',
      title: academicTranslateContentType('Exam', language),
      subtitle: tr(language, 'Practice', 'অনুশীলন'),
      color: '#10B981',
      icon: ListChecks, // FactCheck
    },
    {
      key: 'notes',
      title: tr(language, 'E-Book', 'ই-বুক'),
      subtitle: tr(language, 'Notes', 'নোটস'),
      color: '#F59E0B',
      icon: BookOpenText, // MenuBook
    },
    {
      key: 'animated',
      title: tr(language, 'Animated', 'অ্যানিমেটেড'),
      subtitle: tr(language, 'Lessons', 'লেসনস'),
      color: '#8B5CF6',
      icon: MonitorPlay, // SmartDisplay
    },
  ]
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3" role="group">
      {shortcuts.map((shortcut) => {
        const Icon = shortcut.icon
        const isSelected = selected === shortcut.key
        return (
          <button
            aria-expanded={isSelected}
            aria-label={
              withSubtitles ? `${shortcut.title} — ${shortcut.subtitle}` : shortcut.title
            }
            className="surface group min-w-0 rounded-2xl px-1.5 py-3 text-center shadow-sm transition duration-200 ease-out hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 active:translate-y-0 active:scale-[0.97] motion-reduce:transform-none motion-reduce:transition-none sm:px-2.5 sm:py-3.5"
            key={shortcut.key}
            onClick={() => onSelect(shortcut.key)}
            style={{
              background: isSelected ? colorWithAlpha(shortcut.color, 0.12) : undefined,
              borderColor: isSelected ? shortcut.color : undefined,
              boxShadow: isSelected
                ? `inset 0 0 0 0.5px ${shortcut.color}`
                : undefined,
              // @ts-expect-error CSS custom property for the focus ring color.
              '--tw-ring-color': colorWithAlpha(shortcut.color, 0.55),
            }}
            type="button"
          >
            <span
              aria-hidden
              className="mx-auto grid h-10 w-10 place-items-center rounded-full shadow-sm transition duration-200 group-hover:scale-105 sm:h-11 sm:w-11"
              style={{
                background: colorWithAlpha(shortcut.color, isSelected ? 0.25 : 0.12),
                color: shortcut.color,
              }}
            >
              <Icon size={18} strokeWidth={2.2} />
            </span>
            <span
              className={`mt-2 block min-h-[28px] text-[11px] leading-tight [overflow-wrap:anywhere] [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden sm:min-h-0 sm:text-[13px] ${
                isSelected ? 'font-bold' : 'font-semibold'
              }`}
              style={isSelected ? { color: shortcut.color } : undefined}
            >
              {shortcut.title}
            </span>
            {withSubtitles && (
              <span className="muted mt-0.5 block truncate text-[10px] font-semibold leading-tight sm:text-[11px]">
                {shortcut.subtitle}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
