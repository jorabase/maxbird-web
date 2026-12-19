import { useEffect, useState } from 'react'
import { Check, SlidersHorizontal, X } from 'lucide-react'
import type { PrioritySubject } from '../lib/subjectPriority'
import { tr, usePreferences } from '../lib/preferences'

function bnDigits(value: number, language: 'bn' | 'en'): string {
  return language === 'bn' ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(value)
}

/** ui/components/SubjectFilterDialog.kt: toggle/select-all/reset/cancel/save.
 * Selection is draft until explicit Save (Android saveSubjectFilter). */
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
  const presentCodes = new Set(
    subjects
      .map((subject) => subject.code)
      .filter((code): code is string => Boolean(code?.trim())),
  )
  const totalCount = presentCodes.size
  const selectedCount = [...draft].filter((code) => presentCodes.has(code)).length
  const toggle = (code: string) => setDraft((current) => {
    const next = new Set(current)
    if (next.has(code)) next.delete(code)
    else next.add(code)
    return next
  })
  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-slate-950/55 p-3 backdrop-blur-sm sm:place-items-center" role="dialog" aria-modal="true">
      <div className="surface max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[2rem] p-6 shadow-2xl sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#8B5CF6] text-white">
              <SlidersHorizontal size={22} />
            </span>
            <div>
              <h3 className="font-display text-2xl font-extrabold">{tr(language, 'Filter Subjects', 'সাবজেক্ট সাজাও')}</h3>
              <p className="muted mt-1 font-semibold">
                {courseTitle.trim() || tr(language, 'Selected Course', 'সিলেক্টেড কোর্স')}
              </p>
            </div>
          </div>
          <button aria-label={tr(language, 'Close', 'বন্ধ করুন')} className="ghost-btn !rounded-full !p-2.5 disabled:opacity-50" disabled={isSaving} onClick={onDismiss} type="button">
            <X size={19} />
          </button>
        </div>
        <p className="muted mt-5">
          {tr(language, 'Only classes from selected subjects will appear in your routine.', 'শুধু নির্বাচিত বিষয়ের ক্লাসই আপনার রুটিনে দেখা যাবে।')}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <span className="rounded-full bg-sky-500/12 px-4 py-2 text-sm font-extrabold text-[#0284C7]">
            {!isLoading && subjects.length === 0
              ? tr(language, 'No subjects', 'কোনো বিষয় নেই')
              : selectedCount === 0
              ? tr(language, 'All subjects (Default)', 'সব বিষয় সিলেক্টেড (ডিফল্ট)')
              : tr(
                  language,
                  `${selectedCount}/${totalCount} selected`,
                  `${bnDigits(selectedCount, language)}/${bnDigits(totalCount, language)} টি বিষয় নির্বাচিত`,
                )}
          </span>
          <span className="flex gap-2">
            <button
              className="ghost-btn !px-4 !py-2 text-sm disabled:opacity-50"
              disabled={isSaving}
              onClick={() =>
                // Android selectAllSubjects: mapNotNull { it.code } only.
                setDraft(
                  new Set(
                    subjects
                      .map((subject) => subject.code)
                      .filter((code): code is string => code !== null),
                  ),
                )
              }
              type="button"
            >
              {tr(language, 'All', 'সবগুলো')}
            </button>
            <button className="ghost-btn !px-4 !py-2 text-sm !text-rose-500 disabled:opacity-50" disabled={isSaving} onClick={() => setDraft(new Set())} type="button">
              {tr(language, 'Reset', 'রিসেট')}
            </button>
          </span>
        </div>
        {isLoading ? (
          <p className="muted py-10 text-center font-bold">{tr(language, 'Loading subjects...', 'সাবজেক্ট লোড হচ্ছে...')}</p>
        ) : subjects.length === 0 ? (
          <p className="muted py-10 text-center font-bold">
            {tr(language, 'No subjects found for this course.', 'এই কোর্সের জন্য কোনো সাবজেক্ট পাওয়া যায়নি।')}
          </p>
        ) : (
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {subjects.map((subject) => {
              const code = subject.code ?? subject.display_bn ?? ''
              const selected = draft.has(code)
              return (
                <button
                  className={`flex items-center gap-3 rounded-[1.25rem] border-2 p-4 text-left font-extrabold transition hover:-translate-y-0.5 disabled:opacity-50 ${selected ? 'border-[#0284C7] bg-sky-500/10' : 'border-transparent bg-slate-500/8'}`}
                  disabled={isSaving}
                  key={code}
                  onClick={() => toggle(code)}
                  type="button"
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-white"
                    style={{ background: subject.color_code || '#0284C7' }}
                  >
                    {selected ? <Check size={19} /> : <span className="text-sm">{(subject.display_bn || code).slice(0, 1)}</span>}
                  </span>
                  <span className="min-w-0 flex-1">{subject.display_bn || subject.code || tr(language, 'Subject', 'বিষয়')}</span>
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${selected ? 'border-[#0284C7] bg-[#0284C7] text-white' : 'border-slate-400/50 text-transparent'}`}>
                    <Check size={14} />
                  </span>
                </button>
              )
            })}
          </div>
        )}
        <div className="mt-7 flex gap-3">
          <button className="ghost-btn flex-1 disabled:opacity-50" disabled={isSaving} onClick={onDismiss} type="button">
            {tr(language, 'Cancel', 'বাতিল')}
          </button>
          <button className="primary-btn flex-1 disabled:opacity-50" disabled={isSaving} onClick={() => onSave(draft)} type="button">
            {isSaving ? tr(language, 'Saving...', 'সেভ হচ্ছে...') : tr(language, 'Save', 'সেভ করুন')}
          </button>
        </div>
      </div>
    </div>
  )
}
