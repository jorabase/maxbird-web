// Subject/chapter presentation logic ported from MaxBirdN:
// - utils/SubjectColorUtils.kt (scheme lookup lives in routine.ts, which
//   ported it first; reused here so there is one preset table)
// - utils/SubjectIconUtils.kt getFallbackIcon + SubjectIconBadge colors
// - utils/ClassTypeUtils.kt translateClassType / getClassTypeBangla /
//   getClassTypeBadgeStyle / getClassPositionBadgeStyle / formatLessonTitle
// - utils/AcademicLocalizationUtils.kt translateContentType /
//   translateClassType (note: different defaults/order than ClassTypeUtils)
// - ui/screens/CourseSubjectsScreen.kt SubjectGridCard color/progress rules
// - ui/screens/SubjectChaptersScreen.kt subjectColor fallback (#0072EC,
//   NOT the SubjectColorUtils scheme) and ChapterCard status precedence
// - course/CourseUiState.kt SubjectWithProgress derived values
//
// Locked/free: Android's subject, chapter and lesson cards render no
// locked/free badge (isFree/isLocked/all_topics_free are never read by
// those screens), so the web cards show none either. The flags themselves
// are never rewritten here; isLessonFree/isLessonLocked in lessons.ts keep
// Android's exact direction.

import {
  academicChapterIsCompleted,
  academicChapterIsInProgress,
  type AcademicChapter,
  type AcademicSubject,
  type SubjectProgress,
} from './courses'
import { isLessonFree, isLessonLocked, type StudentLessonItem } from './lessons'
import {
  isLessonExamExact,
  isLessonLiveExam,
  isLessonLiveNow,
  isLessonModelTest,
  isLessonRecorded,
  lessonClassPositionLabel,
} from './liveClass'
import { formatRoutineLessonTitle, subjectColorScheme } from './routine'

export type SubjectChapterLanguage = 'bn' | 'en'

function tr(language: SubjectChapterLanguage, en: string, bn: string): string {
  return language === 'bn' ? bn : en
}

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

// android.graphics.Color.parseColor accepts #RRGGBB, #AARRGGBB and a fixed
// set of named colors; anything else throws and the Android callers fall
// back. Mirror that instead of handing an invalid value to CSS.
const ANDROID_NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  dkgray: '#444444',
  gray: '#888888',
  ltgray: '#CCCCCC',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#00FF00',
  blue: '#0000FF',
  yellow: '#FFFF00',
  cyan: '#00FFFF',
  magenta: '#FF00FF',
  aqua: '#00FFFF',
  fuchsia: '#FF00FF',
  darkgray: '#444444',
  grey: '#888888',
  lightgrey: '#CCCCCC',
  lime: '#00FF00',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  purple: '#800080',
  silver: '#C0C0C0',
  teal: '#008080',
}

export function parseAndroidColor(value?: string | null): string | null {
  if (!value?.trim()) return null
  const raw = value.trim()
  const hex = raw.match(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
  if (hex) {
    const digits = hex[1]
    if (digits.length === 6) return `#${digits.toUpperCase()}`
    const alpha = parseInt(digits.slice(0, 2), 16) / 255
    const r = parseInt(digits.slice(2, 4), 16)
    const g = parseInt(digits.slice(4, 6), 16)
    const b = parseInt(digits.slice(6, 8), 16)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  return ANDROID_NAMED_COLORS[raw.toLowerCase()] ?? null
}

/** Compose Color.copy(alpha = x) as a CSS color. */
export function colorWithAlpha(color: string, alpha: number): string {
  return `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`
}

/**
 * SubjectGridCard parsedColor: color_code when parseable, otherwise
 * SubjectColorUtils.getColorScheme(display_bn).textColor.
 */
export function subjectGridColor(
  subject: Pick<AcademicSubject, 'color_code' | 'display_bn'>,
): string {
  return (
    parseAndroidColor(subject.color_code) ??
    subjectColorScheme(subject.display_bn).textColor
  )
}

/**
 * SubjectChaptersScreen / ChapterLessonsScreen subjectColor: color_code
 * when parseable, otherwise the fixed #0072EC (no scheme lookup here).
 */
export function subjectChapterColor(colorCode?: string | null): string {
  return parseAndroidColor(colorCode) ?? '#0072EC'
}

// ---------------------------------------------------------------------------
// Subject icon (SubjectIconUtils.getFallbackIcon, exact needle order)
// ---------------------------------------------------------------------------

export type SubjectIconKey =
  | 'bangla'
  | 'english'
  | 'ict'
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'math'
  | 'economics'
  | 'civics'
  | 'geography'
  | 'history'
  | 'logic'
  | 'accounting'
  | 'social'
  | 'islam'
  | 'agriculture'
  | 'statistics'
  | 'home'
  | 'book'

const SUBJECT_ICON_RULES: Array<[SubjectIconKey, string[]]> = [
  ['bangla', ['বাংলা', 'bangla', 'bng']],
  ['english', ['ইংরেজি', 'english', 'eng']],
  ['ict', ['তথ্য', 'ict', 'কম্পিউটার']],
  ['physics', ['পদার্থ', 'physics', 'phy']],
  ['chemistry', ['রসায়ন', 'রসায়ন', 'chemistry', 'chm']],
  ['biology', ['জীব', 'biology', 'bio']],
  ['math', ['গণিত', 'math', 'উচ্চতর']],
  ['economics', ['অর্থনীতি', 'economics', 'eco']],
  ['civics', ['পৌরনীতি', 'civics', 'সুশাসন']],
  ['geography', ['ভূগোল', 'geography', 'geo']],
  ['history', ['ইতিহাস', 'history']],
  ['logic', ['যুক্তি', 'logic', 'মনোবিজ্ঞান']],
  ['accounting', ['হিসাব', 'accounting', 'ফিন্যান্স', 'ব্যবসায়', 'ব্যবস্থাপনা']],
  ['social', ['সমাজ', 'social']],
  ['islam', ['ইসলাম', 'islam']],
  ['agriculture', ['কৃষি', 'agri']],
  ['statistics', ['পরিসংখ্যান', 'stat']],
  ['home', ['গার্হস্থ্য', 'home']],
]

export function subjectFallbackIconKey(
  subjectName?: string | null,
  subjectCode?: string | null,
): SubjectIconKey {
  const raw = `${subjectName ?? ''} ${subjectCode ?? ''}`.toLowerCase()
  for (const [key, needles] of SUBJECT_ICON_RULES) {
    if (needles.some((needle) => raw.includes(needle))) return key
  }
  return 'book'
}

// ---------------------------------------------------------------------------
// Subject progress (SubjectWithProgress)
// ---------------------------------------------------------------------------

/**
 * CourseViewModel.loadSubjects: first progress bar whose code equals the
 * subject code ignoring case (both-null also matches, as in Kotlin).
 */
export function subjectProgressFor(
  subjectCode: string | null | undefined,
  progressBars: SubjectProgress[] | null | undefined,
): SubjectProgress | undefined {
  return (progressBars ?? []).find((item) => {
    if (item.code == null || subjectCode == null) return item.code == null && subjectCode == null
    return item.code.toLowerCase() === subjectCode.toLowerCase()
  })
}

export interface SubjectProgressValues {
  /** progressBar.percentage.toInt() — truncated, NOT clamped for display. */
  percentage: number
  completedChapters: number
  totalChapters: number
  /** Bar fill fraction: (percentage/100) coerced to 0..1, min 5% if > 0. */
  fillFraction: number
}

export function subjectProgressValues(
  progress: SubjectProgress | null | undefined,
): SubjectProgressValues {
  const percentage = Math.trunc(progress?.percentage ?? 0)
  const fraction = Math.min(1, Math.max(0, percentage / 100))
  return {
    percentage,
    completedChapters: progress?.completed_chapters ?? 0,
    totalChapters: progress?.total_chapters ?? 0,
    fillFraction: fraction > 0 ? Math.max(fraction, 0.05) : 0,
  }
}

// ---------------------------------------------------------------------------
// Chapter status (ChapterCard badge precedence: completed > ongoing >
// upcoming; a chapter can be both completed and in-progress in the model,
// the completed badge wins)
// ---------------------------------------------------------------------------

export type ChapterStatusKind = 'completed' | 'ongoing' | 'upcoming'

export function chapterStatusKind(chapter: AcademicChapter): ChapterStatusKind {
  if (academicChapterIsCompleted(chapter)) return 'completed'
  if (academicChapterIsInProgress(chapter)) return 'ongoing'
  return 'upcoming'
}

// ---------------------------------------------------------------------------
// Class-type classification (ClassTypeUtils)
// ---------------------------------------------------------------------------

/** ClassTypeUtils.translateClassType: null when blank or unrecognized. */
export function translateClassType(
  raw: string | null | undefined,
  language: SubjectChapterLanguage,
): string | null {
  if (!raw?.trim()) return null
  const lower = raw.trim().toLowerCase()
  if (lower.includes('modeltest') || lower.includes('model_test') || lower.includes('model test')) {
    return tr(language, 'Model Test', 'মডেল টেস্ট')
  }
  if (lower.includes('liveexam') || lower.includes('live_exam') || lower.includes('chapter_exam')) {
    return tr(language, 'Chapter Exam', 'চ্যাপ্টার এক্সাম')
  }
  if (lower.includes('doubt')) return tr(language, 'Doubt Class', 'ডাউট ক্লাস')
  if (lower.includes('orientation')) return tr(language, 'Orientation', 'ওরিয়েনটেশন ক্লাস')
  if (lower.includes('solving') || lower.includes('solution')) return tr(language, 'Solving Class', 'সলভিং ক্লাস')
  if (lower.includes('concept')) return tr(language, 'Concept Class', 'কনসেপ্ট ক্লাস')
  if (lower.includes('analysis') || lower.includes('analytic')) return tr(language, 'Analysis Class', 'অ্যানালাইসিস ক্লাস')
  if (lower.includes('extra')) return tr(language, 'Extra Class', 'এক্সট্রা ক্লাস')
  if (lower.includes('lecture')) return tr(language, 'Lecture', 'লেকচার ক্লাস')
  if (lower.includes('practice')) return tr(language, 'Practice Class', 'অনুশীলন ক্লাস')
  if (lower.includes('revision')) return tr(language, 'Revision Class', 'রিভিশন ক্লাস')
  if (lower.includes('exam') || lower.includes('test') || lower.includes('quiz')) {
    return tr(language, 'Chapter Exam', 'চ্যাপ্টার এক্সাম')
  }
  return null
}

/** ClassTypeUtils.getClassTypeBangla (label follows the app language). */
export function classTypeLabel(
  lesson: StudentLessonItem,
  language: SubjectChapterLanguage,
): string {
  if (isLessonModelTest(lesson) || lesson.content_type?.toLowerCase() === 'modeltest') {
    return tr(language, 'Model Test', 'মডেল টেস্ট')
  }
  if (isLessonLiveExam(lesson) || lesson.content_type?.toLowerCase() === 'liveexam') {
    return tr(language, 'Chapter Exam', 'চ্যাপ্টার এক্সাম')
  }

  const fromFields =
    translateClassType(lesson.class_type, language) ??
    translateClassType(lesson.live_class?.class_type, language) ??
    translateClassType(lesson.live_class?.type, language) ??
    translateClassType(lesson.type, language)
  if (fromFields) return fromFields

  const titleLower = (lesson.title ?? '').toLowerCase()
  if (titleLower.includes('model test') || titleLower.includes('মডেল টেস্ট')) {
    return tr(language, 'Model Test', 'মডেল টেস্ট')
  }
  if (titleLower.includes('doubt')) return tr(language, 'Doubt Class', 'ডাউট ক্লাস')
  if (titleLower.includes('orientation')) return tr(language, 'Orientation', 'ওরিয়েনটেশন ক্লাস')
  if (titleLower.includes('solving') || titleLower.includes('solution')) return tr(language, 'Solving Class', 'সলভিং ক্লাস')
  if (titleLower.includes('concept')) return tr(language, 'Concept Class', 'কনসেপ্ট ক্লাস')
  if (titleLower.includes('analysis') || titleLower.includes('analytic')) return tr(language, 'Analysis Class', 'অ্যানালাইসিস ক্লাস')
  if (titleLower.includes('extra')) return tr(language, 'Extra Class', 'এক্সট্রা ক্লাস')
  if (titleLower.includes('lecture')) return tr(language, 'Lecture', 'লেকচার ক্লাস')
  if (titleLower.includes('practice')) return tr(language, 'Practice Class', 'অনুশীলন ক্লাস')
  if (titleLower.includes('revision')) return tr(language, 'Revision Class', 'রিভিশন ক্লাস')

  if (isLessonModelTest(lesson)) return tr(language, 'Model Test', 'মডেল টেস্ট')
  if (isLessonExamExact(lesson)) return tr(language, 'Chapter Exam', 'চ্যাপ্টার এক্সাম')
  if (isLessonLiveNow(lesson)) return tr(language, 'Live Class', 'লাইভ ক্লাস')
  if (isLessonRecorded(lesson)) return tr(language, 'Lecture', 'লেকচার ক্লাস')
  return tr(language, 'Lecture', 'লেকচার ক্লাস')
}

export interface ClassTypeBadgeStyle {
  label: string
  textColor: string
  backgroundColor: string
}

const CLASS_TYPE_BADGE_COLORS: Record<string, [string, string]> = {
  'Model Test': ['#7C3AED', '#EDE9FE'],
  'মডেল টেস্ট': ['#7C3AED', '#EDE9FE'],
  'Doubt Class': ['#7C3AED', '#EDE9FE'],
  'ডাউট  ক্লাস': ['#7C3AED', '#EDE9FE'],
  'ডাউট ক্লাস': ['#7C3AED', '#EDE9FE'],
  Lecture: ['#2563EB', '#EFF6FF'],
  'লেকচার ক্লাস': ['#2563EB', '#EFF6FF'],
  Orientation: ['#0D9488', '#CCFBF1'],
  'ওরিয়েনটেশন ক্লাস': ['#0D9488', '#CCFBF1'],
  'Extra Class': ['#D97706', '#FEF3C7'],
  'এক্সট্রা ক্লাস': ['#D97706', '#FEF3C7'],
  'Solving Class': ['#0284C7', '#E0F2FE'],
  'সলভিং ক্লাস': ['#0284C7', '#E0F2FE'],
  'Concept Class': ['#DB2777', '#FCE7F3'],
  'কনসেপ্ট ক্লাস': ['#DB2777', '#FCE7F3'],
  'Analysis Class': ['#4F46E5', '#EEF2FF'],
  'অ্যানালাইসিস ক্লাস': ['#4F46E5', '#EEF2FF'],
  'Practice Class': ['#059669', '#D1FAE5'],
  'অনুশীলন ক্লাস': ['#059669', '#D1FAE5'],
  'Revision Class': ['#9333EA', '#F3E8FF'],
  'রিভিশন ক্লাস': ['#9333EA', '#F3E8FF'],
  'Chapter Exam': ['#EA580C', '#FFEDD5'],
  'চ্যাপ্টার এক্সাম': ['#EA580C', '#FFEDD5'],
  'পরীক্ষা': ['#EA580C', '#FFEDD5'],
  'Live Class': ['#DC2626', '#FEE2E2'],
  'লাইভ ক্লাস': ['#DC2626', '#FEE2E2'],
  'Upcoming Class': ['#0284C7', '#E0F2FE'],
  'আপকামিং ক্লাস': ['#0284C7', '#E0F2FE'],
  'Recorded Class': ['#2563EB', '#EFF6FF'],
  'রেকর্ড ক্লাস': ['#2563EB', '#EFF6FF'],
  'Live Exam': ['#EA580C', '#FFEDD5'],
  'লাইভ এক্সাম': ['#EA580C', '#FFEDD5'],
  'Upcoming Exam': ['#7C3AED', '#EDE9FE'],
  'আপকামিং এক্সাম': ['#7C3AED', '#EDE9FE'],
  'Recorded Exam': ['#D97706', '#FEF3C7'],
  'রেকর্ড এক্সাম': ['#D97706', '#FEF3C7'],
}

/** ClassTypeUtils.getClassTypeBadgeStyle. */
export function classTypeBadgeStyle(
  lesson: StudentLessonItem,
  language: SubjectChapterLanguage,
): ClassTypeBadgeStyle {
  const label = classTypeLabel(lesson, language)
  const [textColor, backgroundColor] =
    CLASS_TYPE_BADGE_COLORS[label] ?? ['#475569', '#F1F5F9']
  return { label, textColor, backgroundColor }
}

/**
 * ClassTypeUtils.getClassPositionBadgeStyle. Android quirk preserved:
 * classPositionLabel is already localized, but the style/label mapping
 * only matches the Bengali strings, so English labels keep their text and
 * fall through to the slate style.
 */
export function classPositionBadgeStyle(
  lesson: StudentLessonItem,
  language: SubjectChapterLanguage,
): ClassTypeBadgeStyle {
  const rawLabel = lessonClassPositionLabel(lesson, language)
  const label =
    rawLabel === 'লাইভ ক্লাস'
      ? tr(language, 'Live Class', 'লাইভ ক্লাস')
      : rawLabel === 'আপকামিং ক্লাস'
        ? tr(language, 'Upcoming', 'আপকামিং ক্লাস')
        : rawLabel === 'রেকর্ড ক্লাস'
          ? tr(language, 'Recorded', 'রেকর্ড ক্লাস')
          : rawLabel === 'লাইভ এক্সাম'
            ? tr(language, 'Live Exam', 'লাইভ এক্সাম')
            : rawLabel === 'আপকামিং এক্সাম'
              ? tr(language, 'Upcoming Exam', 'আপকামিং এক্সাম')
              : rawLabel === 'রেকর্ড এক্সাম'
                ? tr(language, 'Recorded Exam', 'রেকর্ড এক্সাম')
                : rawLabel
  const [textColor, backgroundColor] =
    CLASS_TYPE_BADGE_COLORS[rawLabel] ?? ['#475569', '#F1F5F9']
  return { label, textColor, backgroundColor }
}

/** ClassTypeUtils.formatLessonTitle (ported in routine.ts). */
export const formatLessonTitle = formatRoutineLessonTitle

// ---------------------------------------------------------------------------
// AcademicLocalizationUtils (different defaults than ClassTypeUtils)
// ---------------------------------------------------------------------------

/** AcademicLocalizationUtils.translateContentType. */
export function academicTranslateContentType(
  type: string | null | undefined,
  language: SubjectChapterLanguage,
): string {
  if (!type?.trim()) return tr(language, 'Live Class', 'লাইভ ক্লাস')
  const lower = type.trim().toLowerCase()
  if (lower === 'live' || lower === 'liveclass' || lower.includes('live')) {
    return tr(language, 'Live Class', 'লাইভ ক্লাস')
  }
  if (lower === 'video' || lower.includes('video')) {
    return tr(language, 'Video Lecture', 'ভিডিও লেকচার')
  }
  if (
    lower === 'smartnotes' ||
    lower === 'smart_notes' ||
    lower === 'ebook' ||
    lower.includes('note')
  ) {
    return tr(language, 'E-Book', 'ই-বুক')
  }
  if (
    lower === 'exam' ||
    lower === 'liveexam' ||
    lower === 'quiz' ||
    lower === 'modeltest' ||
    lower.includes('exam') ||
    lower.includes('quiz')
  ) {
    return tr(language, 'Quiz & Exam', 'কুইজ এবং এক্সাম')
  }
  return tr(language, 'Live Class', 'লাইভ ক্লাস')
}

/**
 * AcademicLocalizationUtils.translateClassType: never null — blank or
 * unrecognized input is a Lecture. No model-test/exam/practice/revision
 * branches here, unlike ClassTypeUtils.translateClassType.
 */
export function academicTranslateClassType(
  raw: string | null | undefined,
  language: SubjectChapterLanguage,
): string {
  if (!raw?.trim()) return tr(language, 'Lecture', 'লেকচার ক্লাস')
  const lower = raw.trim().toLowerCase()
  if (lower.includes('doubt')) return tr(language, 'Doubt Class', 'ডাউট ক্লাস')
  if (lower.includes('orientation')) return tr(language, 'Orientation', 'ওরিয়েনটেশন ক্লাস')
  if (lower.includes('solving') || lower.includes('solution')) return tr(language, 'Solving Class', 'সলভিং ক্লাস')
  if (lower.includes('concept')) return tr(language, 'Concept Class', 'কনসেপ্ট ক্লাস')
  if (lower.includes('analysis') || lower.includes('analytic')) return tr(language, 'Analysis Class', 'অ্যানালাইসিস ক্লাস')
  if (lower.includes('extra')) return tr(language, 'Extra Class', 'এক্সট্রা ক্লাস')
  if (lower.includes('lecture')) return tr(language, 'Lecture', 'লেকচার ক্লাস')
  return tr(language, 'Lecture', 'লেকচার ক্লাস')
}

// ---------------------------------------------------------------------------
// Locked/free (exact flags; both can be true at once, as in Android)
// ---------------------------------------------------------------------------

export function lessonAccessFlags(lesson: StudentLessonItem): {
  isFree: boolean
  isLocked: boolean
} {
  return { isFree: isLessonFree(lesson), isLocked: isLessonLocked(lesson) }
}
