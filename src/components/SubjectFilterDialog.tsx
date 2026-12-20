import { useEffect, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import {
  Atom,
  BarChart3,
  Book,
  BookOpen,
  Brain,
  Calculator,
  Check,
  Circle,
  CircleCheck,
  Earth,
  FlaskConical,
  History,
  Home,
  Landmark,
  Languages,
  Leaf,
  ListFilter,
  LoaderCircle,
  Monitor,
  ReceiptText,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  TrendingUp,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  clearSubjectSelection,
  selectAllSubjectCodes,
  toggleSubjectCode,
  type PrioritySubject,
} from '../lib/subjectPriority'
import { localizedDigits, subjectColorScheme } from '../lib/routine'
import { tr, usePreferences } from '../lib/preferences'

/** utils/SubjectIconUtils.getFallbackIcon, same match order. */
function subjectFallbackIcon(subjectName: string, subjectCode: string): LucideIcon {
  // Returns an existing lucide component reference, never a new component.
  const raw = `${subjectName} ${subjectCode}`.toLowerCase()
  if (raw.includes('বাংলা') || raw.includes('bangla') || raw.includes('bng')) return BookOpen
  if (raw.includes('ইংরেজি') || raw.includes('english') || raw.includes('eng')) return Languages
  if (raw.includes('তথ্য') || raw.includes('ict') || raw.includes('কম্পিউটার')) return Monitor
  if (raw.includes('পদার্থ') || raw.includes('physics') || raw.includes('phy')) return Atom
  if (raw.includes('রসায়ন') || raw.includes('রসায়ন') || raw.includes('chemistry') || raw.includes('chm')) return FlaskConical
  if (raw.includes('জীব') || raw.includes('biology') || raw.includes('bio')) return Leaf
  if (raw.includes('গণিত') || raw.includes('math') || raw.includes('উচ্চতর')) return Calculator
  if (raw.includes('অর্থনীতি') || raw.includes('economics') || raw.includes('eco')) return TrendingUp
  if (raw.includes('পৌরনীতি') || raw.includes('civics') || raw.includes('সুশাসন')) return Landmark
  if (raw.includes('ভূগোল') || raw.includes('geography') || raw.includes('geo')) return Earth
  if (raw.includes('ইতিহাস') || raw.includes('history')) return History
  if (raw.includes('যুক্তি') || raw.includes('logic') || raw.includes('মনোবিজ্ঞান')) return Brain
  if (raw.includes('হিসাব') || raw.includes('accounting') || raw.includes('ফিন্যান্স') || raw.includes('ব্যবসায়') || raw.includes('ব্যবস্থাপনা')) return ReceiptText
  if (raw.includes('সমাজ') || raw.includes('social')) return Users
  if (raw.includes('ইসলাম') || raw.includes('islam')) return BookOpen
  if (raw.includes('কৃষি') || raw.includes('agri')) return Sprout
  if (raw.includes('পরিসংখ্যান') || raw.includes('stat')) return BarChart3
  if (raw.includes('গার্হস্থ্য') || raw.includes('home')) return Home
  return Book
}

/** utils/SubjectIconUtils.SubjectIconBadge: subject icon image when present,
 * subject fallback icon while loading / on error / when absent. */
function SubjectIconBadge({
  iconUrl,
  subjectName,
  subjectCode,
  color,
}: {
  iconUrl?: string | null
  subjectName: string
  subjectCode: string
  color: string
}) {
  const [imageFailed, setImageFailed] = useState(false)
  const FallbackIcon = subjectFallbackIcon(subjectName, subjectCode)
  const showImage = Boolean(iconUrl?.trim()) && !imageFailed
  return (
    <span
      className="grid h-8 w-8 shrink-0 place-items-center rounded-[0.8125rem] border"
      style={{ background: `${color}1F`, borderColor: `${color}38` }}
    >
      {showImage ? (
        <img
          alt=""
          className="h-[18px] w-[18px] object-contain"
          onError={() => setImageFailed(true)}
          src={iconUrl ?? undefined}
        />
      ) : (
        <FallbackIcon size={18} style={{ color }} />
      )}
    </span>
  )
}

/**
 * ui/components/SubjectFilterDialog.kt: toggle / All / Reset / Cancel /
 * Save, gradient header badge and save button, subject-color cards with a
 * spring check circle.
 *
 * Android toggles mutate HomeUiState.selectedSubjectCodes immediately (the
 * routine behind the dialog re-filters live, and dismissing without saving
 * keeps the toggles until the dialog is reopened, which re-reads the saved
 * set). This component only receives onSave/onDismiss from its parents, so
 * the selection stays a draft until Save; wiring live toggles needs a
 * parent-side onChange (HomePage/CoursesPage) — see round report.
 * While saving, Android guards only dismiss + save; toggles/All/Reset stay
 * enabled, and that is kept here.
 */
export default function SubjectFilterDialog({
  courseTitle,
  subjects,
  selectedSubjectCodes,
  isLoading,
  isSaving,
  onSave,
  onDismiss,
}: {
  courseTitle: string
  subjects: PrioritySubject[]
  selectedSubjectCodes: Set<string>
  isLoading: boolean
  isSaving: boolean
  onSave: (selected: Set<string>) => void
  onDismiss: () => void
}) {
  const { language } = usePreferences()
  const [draft, setDraft] = useState<Set<string>>(new Set(selectedSubjectCodes))
  // Draft syncs when the dialog opens / subjects (or the saved selection)
  // load in; keyed by content so parent re-renders never wipe user toggles.
  const syncKey = `${subjects.map((subject) => subject.code ?? '').join(',')}|${[...selectedSubjectCodes].sort().join(',')}`
  useEffect(() => {
    setDraft(new Set(selectedSubjectCodes))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSaving) onDismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isSaving, onDismiss])

  // Android counts: totalCount = subjects.size, selectedCount =
  // selectedSubjectCodes.size — raw sizes, even for codes not in the list.
  const totalCount = subjects.length
  const selectedCount = draft.size
  const dismiss = () => {
    if (!isSaving) onDismiss()
  }

  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-slate-950/55 p-0 backdrop-blur-sm sm:place-items-center sm:p-4"
      onClick={dismiss}
      role="presentation"
    >
      <div
        aria-label={tr(language, 'Filter Subjects', 'সাবজেক্ট সাজাও')}
        aria-modal="true"
        className="surface flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-y-auto rounded-t-[1.5rem] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-[1.5rem] sm:p-6"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="grid h-[2.125rem] w-[2.125rem] shrink-0 place-items-center rounded-[0.625rem] bg-gradient-to-br from-[#0284C7] to-[#8B5CF6] text-white">
                <SlidersHorizontal size={18} />
              </span>
              <h3 className="font-display text-lg font-bold">
                {tr(language, 'Filter Subjects', 'সাবজেক্ট সাজাও')}
              </h3>
            </div>
            <p className="mt-1 truncate text-xs font-medium text-[#0284C7]">
              {courseTitle.trim()
                ? courseTitle
                : tr(language, 'Selected Course', 'সিলেক্টেড কোর্স')}
            </p>
          </div>
          <button
            aria-label={tr(language, 'Close', 'বন্ধ করুন')}
            className="ghost-btn !rounded-full !p-2"
            onClick={dismiss}
            type="button"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2">
          <Sparkles className="shrink-0 text-[#0284C7]" size={18} />
          <p className="text-xs leading-4">
            {tr(
              language,
              'Only classes from selected subjects will appear in your routine.',
              'যে সাবজেক্টগুলো সিলেক্ট করবেন শুধু সেগুলোর রুটিন দেখাবে।',
            )}
          </p>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="muted text-xs font-semibold">
            {selectedCount === 0
              ? tr(language, 'All subjects (Default)', 'সব বিষয় সিলেক্টেড (ডিফল্ট)')
              : tr(
                  language,
                  `${localizedDigits(selectedCount, language)}/${localizedDigits(totalCount, language)} selected`,
                  `${localizedDigits(selectedCount, language)}/${localizedDigits(totalCount, language)} টি বিষয় নির্বাচিত`,
                )}
          </span>
          <span className="flex gap-1">
            <button
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-[#0284C7] transition hover:bg-sky-500/12 active:scale-95"
              onClick={() => setDraft(selectAllSubjectCodes(subjects))}
              type="button"
            >
              <ListFilter size={14} />
              {tr(language, 'All', 'সবগুলো')}
            </button>
            <button
              className="rounded-lg px-2 py-1 text-xs font-medium text-rose-500 transition hover:bg-rose-500/10 active:scale-95"
              onClick={() => setDraft(clearSubjectSelection())}
              type="button"
            >
              {tr(language, 'Reset', 'রিসেট')}
            </button>
          </span>
        </div>

        <hr className="my-2 border-[var(--border)] opacity-60" />

        {isLoading ? (
          <div className="flex flex-col items-center py-12 text-center">
            <LoaderCircle className="animate-spin text-[#0284C7]" size={36} />
            <p className="muted mt-2.5 text-[13px] font-semibold">
              {tr(language, 'Loading subjects...', 'সাবজেক্ট লোড হচ্ছে...')}
            </p>
          </div>
        ) : subjects.length === 0 ? (
          <p className="muted py-12 text-center text-[13px] font-semibold">
            {tr(language, 'No subjects found for this course.', 'এই কোর্সের জন্য কোনো সাবজেক্ট পাওয়া যায়নি।')}
          </p>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {subjects.map((subject, index) => {
              const code = subject.code ?? subject.display_bn ?? ''
              const selected = draft.has(code)
              const subjectName = subject.display_bn ?? subject.code ?? tr(language, 'Subject', 'বিষয়')
              const colors = subjectColorScheme(subjectName)
              return (
                <button
                  aria-pressed={selected}
                  className={`flex items-center gap-2 rounded-2xl border p-3 text-left transition duration-150 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] ${selected ? '' : 'surface-2'}`}
                  key={`${code}-${index}`}
                  onClick={() => setDraft((current) => toggleSubjectCode(current, code))}
                  style={selected
                    ? { background: colors.backgroundColor, borderColor: colors.textColor, borderWidth: 1.5 }
                    : undefined}
                  type="button"
                >
                  <SubjectIconBadge
                    color={colors.textColor}
                    iconUrl={subject.icon}
                    subjectCode={code}
                    subjectName={subjectName}
                  />
                  <span
                    className={`line-clamp-2 min-w-0 flex-1 text-[13px] ${selected ? 'font-bold' : 'font-medium'}`}
                    style={selected ? { color: colors.textColor } : undefined}
                  >
                    {subjectName}
                  </span>
                  <span className="relative grid h-5 w-5 shrink-0 place-items-center">
                    {!selected && <Circle className="muted opacity-50" size={18} />}
                    <span
                      aria-hidden
                      className="absolute grid h-5 w-5 place-items-center rounded-full text-white transition-transform duration-200 [transition-timing-function:cubic-bezier(0.34,1.56,0.64,1)]"
                      style={{
                        background: colors.textColor,
                        transform: `scale(${selected ? 1 : 0})`,
                        opacity: selected ? 1 : 0,
                      }}
                    >
                      <Check size={13} strokeWidth={3} />
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <div className="mt-4 flex gap-2.5">
          <button
            className="ghost-btn flex-1 !rounded-xl !py-3 text-sm"
            onClick={dismiss}
            type="button"
          >
            {tr(language, 'Cancel', 'বাতিল')}
          </button>
          <button
            className="inline-flex flex-[1.4] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0284C7] to-[#8B5CF6] px-4 py-3 text-sm font-bold text-white shadow-lg shadow-sky-500/25 transition hover:brightness-110 active:scale-[0.97] disabled:opacity-60"
            disabled={isSaving}
            onClick={() => onSave(draft)}
            type="button"
          >
            {isSaving ? (
              <>
                <LoaderCircle className="animate-spin" size={18} />
                {tr(language, 'Saving...', 'সেভ হচ্ছে...')}
              </>
            ) : (
              <>
                <CircleCheck size={18} />
                {tr(language, 'Save', 'সেভ করুন')}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}
