import { useEffect, useMemo, useRef, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  CircleAlert,
  Info,
  LoaderCircle,
  RefreshCw,
  School,
} from 'lucide-react'
import { extractPassingYear } from '../lib/courses'
import { tr, usePreferences } from '../lib/preferences'
import {
  applySyllabusChange,
  availableGroupsForClass,
  batchYearString,
  classDisplayName,
  classDisplaySubtitle,
  convertToBengaliDigits,
  fetchBatchOptions,
  fetchSyllabusClasses,
  groupDisplayName,
  groupMatchesCodeOrName,
  isGroupRequired,
  pickDefaultBatch,
  storedAcademicInfo,
  type BatchOptionItem,
  type ClassItem,
  type StudyGroupItem,
} from '../lib/syllabus'

// Ported from MaxBirdN ChangeSyllabusScreen.kt + ChangeSyllabusViewModel.kt.
// This is a full view that replaces Settings (Android navigates to a separate
// ChangeSyllabus screen from the Settings "Batch & Syllabus" row), with a
// back button, the same sections/strings/validation, and a sticky Continue
// bar. Grids widen on larger screens; selection logic is Android's.
interface SyllabusChangePanelProps {
  currentClassCode?: string | null
  currentGroup?: string | null
  currentPassingYear?: string | null
  /** False while the profile (the web stand-in for SessionManager's stored
   *  class/group/year) is still loading, so preselection waits for it. */
  currentReady?: boolean
  onBack: () => void
}

interface CurrentSnapshot {
  classCode: string | null
  group: string | null
  passingYear: string | null
  batchLabel: string | null
}

export default function SyllabusChangePanel({
  currentClassCode,
  currentGroup,
  currentPassingYear,
  currentReady = true,
  onBack,
}: SyllabusChangePanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const stored = useMemo(() => storedAcademicInfo(), [])
  const effectiveCurrentClass = currentClassCode || stored?.classCode || null
  const effectiveCurrentGroup = currentGroup || stored?.group || null
  const effectiveCurrentYear =
    extractPassingYear(currentPassingYear) ||
    extractPassingYear(stored?.passingYear) ||
    extractPassingYear(stored?.batchId)
  const [selectedClass, setSelectedClass] = useState<ClassItem | null>(null)
  const [selectedGroup, setSelectedGroup] = useState<StudyGroupItem | null>(null)
  const [selectedBatch, setSelectedBatch] = useState<BatchOptionItem | null>(null)
  const [preferredBatchYear, setPreferredBatchYear] = useState<string | null>(null)
  const [showConfirm, setShowConfirm] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  // Android captures current* once in loadClassList; later profile refetches
  // must not move the "current"/same-as-current baseline mid-edit.
  const [current, setCurrent] = useState<CurrentSnapshot | null>(null)

  // Android loads the class list once per screen entry (manual Retry on
  // failure) and reloads batches on every class selection, clearing the old
  // options first — so neither query is served from cache here.
  const classesQuery = useQuery({
    queryKey: ['syllabus-classes'],
    queryFn: fetchSyllabusClasses,
    staleTime: 0,
    gcTime: 0,
  })
  const groups = availableGroupsForClass(selectedClass)
  const batchQuery = useQuery({
    queryKey: ['syllabus-batches', selectedClass?.code],
    enabled: Boolean(selectedClass?.code),
    queryFn: () => fetchBatchOptions(selectedClass!.code),
    staleTime: 0,
    gcTime: 0,
  })
  const batchOptions = batchQuery.data ?? []

  useEffect(() => {
    if (!currentReady || !classesQuery.data?.length || selectedClass) return
    const preselected =
      classesQuery.data.find(
        (item) => item.code.toLowerCase() === effectiveCurrentClass?.toLowerCase(),
      ) ?? classesQuery.data[0]
    setCurrent({
      classCode: effectiveCurrentClass,
      group: effectiveCurrentGroup,
      passingYear: effectiveCurrentYear,
      batchLabel: stored?.batchId ?? null,
    })
    setSelectedClass(preselected)
    const available = availableGroupsForClass(preselected)
    setSelectedGroup(
      isGroupRequired(preselected)
        ? available.find((group) => groupMatchesCodeOrName(group, effectiveCurrentGroup)) ??
            available[0] ??
            null
        : null,
    )
  }, [
    classesQuery.data,
    currentReady,
    effectiveCurrentClass,
    effectiveCurrentGroup,
    effectiveCurrentYear,
    selectedClass,
    stored?.batchId,
  ])

  // Pick the default batch once per fetched option list (Android picks in
  // fetchBatchOptions); a later current-year change must not override a
  // batch the user already chose.
  const pickedForRef = useRef<BatchOptionItem[] | null>(null)
  useEffect(() => {
    if (!batchQuery.data || pickedForRef.current === batchQuery.data) return
    pickedForRef.current = batchQuery.data
    // Android selectClass: previously selected batch year wins, then stored
    // passing year, then stored batch label (inside pickDefaultBatch).
    setSelectedBatch(
      pickDefaultBatch(
        batchQuery.data,
        preferredBatchYear || current?.passingYear || effectiveCurrentYear,
        stored?.batchId,
      ),
    )
  }, [batchQuery.data, current?.passingYear, effectiveCurrentYear, preferredBatchYear, stored?.batchId])

  const isFormValid = Boolean(
    selectedClass &&
      (!isGroupRequired(selectedClass) || selectedGroup) &&
      (!batchOptions.length || selectedBatch),
  )
  const isSameAsCurrent = useMemo(() => {
    const currentClassCodeSnapshot = current?.classCode ?? effectiveCurrentClass
    const currentGroupSnapshot = current?.group ?? effectiveCurrentGroup
    if (!currentClassCodeSnapshot?.trim() || !selectedClass) return false
    if (selectedClass.code.toLowerCase() !== currentClassCodeSnapshot.toLowerCase()) return false
    if (
      isGroupRequired(selectedClass) &&
      currentGroupSnapshot?.trim() &&
      !(selectedGroup && groupMatchesCodeOrName(selectedGroup, currentGroupSnapshot))
    ) {
      return false
    }
    if (batchOptions.length && selectedBatch) {
      const selectedYear =
        extractPassingYear(batchYearString(selectedBatch)) || batchYearString(selectedBatch).trim()
      const currentYear =
        current?.passingYear ||
        extractPassingYear(current?.batchLabel ?? stored?.batchId) ||
        currentPassingYear?.trim() ||
        ''
      const currentBatchLabel = current?.batchLabel ?? stored?.batchId
      if (selectedYear && currentYear) {
        if (selectedYear.toLowerCase() !== currentYear.toLowerCase()) return false
      } else if (
        selectedBatch.label?.trim() &&
        currentBatchLabel?.trim() &&
        selectedBatch.label.trim().toLowerCase() !== currentBatchLabel.trim().toLowerCase()
      ) {
        // Android falls back to batch-label comparison when years cannot be
        // compared.
        return false
      }
    }
    return true
  }, [
    batchOptions.length,
    current,
    currentPassingYear,
    effectiveCurrentClass,
    effectiveCurrentGroup,
    selectedBatch,
    selectedClass,
    selectedGroup,
    stored?.batchId,
  ])

  // Android summaryLine: class • group • year, year always in Bengali digits.
  const summary = [
    selectedClass ? classDisplayName(selectedClass, language) : '',
    selectedGroup ? groupDisplayName(selectedGroup, language) : '',
    selectedBatch ? convertToBengaliDigits(batchYearString(selectedBatch)) : '',
  ]
    .filter((part) => part.trim())
    .join(' • ')

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!selectedClass) throw new Error('Class not selected')
      return applySyllabusChange({ selectedClass, selectedGroup, selectedBatch })
    },
    onMutate: () => {
      // Android dismisses the confirm sheet as soon as submitting starts and
      // shows the spinner on the Continue button instead.
      setShowConfirm(false)
      setError('')
      setMessage('')
    },
    onSuccess: async () => {
      setError('')
      setMessage(
        tr(language, 'Syllabus updated successfully! ✨', 'সিলেবাস সফলভাবে পরিবর্তন করা হয়েছে! ✨'),
      )
      // Android purges course/lesson/active-program caches and restarts.
      await queryClient.invalidateQueries()
      window.setTimeout(() => window.location.reload(), 900)
    },
    onError: (caught) => {
      setShowConfirm(false)
      setError(
        `${tr(language, 'Failed to change syllabus', 'সিলেবাস পরিবর্তন ব্যর্থ হয়েছে')}: ${
          caught instanceof Error
            ? caught.message
            : tr(language, 'Server error', 'সার্ভার এরর')
        }`,
      )
    },
  })

  const selectClass = (item: ClassItem) => {
    if (selectedClass?.code === item.code) return
    setPreferredBatchYear(extractPassingYear(batchYearString(selectedBatch)))
    const available = availableGroupsForClass(item)
    // Android: selectedGroup?.code ?: stored group (empty string stays).
    const preferred = selectedGroup?.code ?? effectiveCurrentGroup
    setSelectedClass(item)
    setSelectedGroup(
      isGroupRequired(item)
        ? available.find((group) => groupMatchesCodeOrName(group, preferred)) ?? available[0] ?? null
        : null,
    )
    setSelectedBatch(null)
    setError('')
  }

  const classLoadError = classesQuery.isError
    ? tr(
        language,
        `Could not load class list: ${
          classesQuery.error instanceof Error && classesQuery.error.message
            ? classesQuery.error.message
            : 'Network error'
        }`,
        `ক্লাসের তালিকা লোড করা যায়নি: ${
          classesQuery.error instanceof Error && classesQuery.error.message
            ? classesQuery.error.message
            : 'নেটওয়ার্ক সমস্যা'
        }`,
      )
    : ''
  const bannerError = error || classLoadError
  const isLoadingClasses = classesQuery.isLoading || !currentReady

  return (
    <section className="mx-auto w-full max-w-3xl">
      <div className="mb-5 flex items-center gap-3">
        <button
          aria-label={tr(language, 'Back', 'পেছনে')}
          className="ghost-btn !rounded-full !p-2.5"
          onClick={onBack}
          type="button"
        >
          <ArrowLeft size={20} />
        </button>
        <h2 className="font-display text-2xl font-extrabold">
          {tr(language, 'Syllabus', 'সিলেবাস')}
        </h2>
      </div>

      <div className="surface rounded-[2rem] p-5 shadow-sm sm:p-8">
        <div className="flex items-center gap-3 rounded-2xl bg-sky-500/10 p-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-500/15 text-[#0284C7]">
            <School size={22} />
          </span>
          <span className="min-w-0">
            <span className="block font-extrabold">
              {tr(language, 'Select Your Class', 'তোমার শ্রেণি নির্বাচন করো')}
            </span>
            <span className="muted block text-sm font-semibold">
              {tr(
                language,
                'Your courses and lessons will be tailored to your selected class.',
                'সঠিক শ্রেণি নির্বাচন করলে তোমার জন্য নির্দিষ্ট কোর্স ও লেসন সাজানো হবে।',
              )}
            </span>
          </span>
        </div>

        {message && (
          <p className="mt-5 flex items-center gap-2 rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="shrink-0" size={19} /> {message}
          </p>
        )}
        {bannerError && (
          <p className="mt-5 flex items-center gap-2 rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300">
            <CircleAlert className="shrink-0" size={19} /> {bannerError}
          </p>
        )}

        <div className="mt-7 space-y-7">
          <div>
            <p className="mb-3 text-lg font-extrabold">{tr(language, 'Class', 'শ্রেণি')}</p>
            {isLoadingClasses ? (
              <div className="grid h-36 place-items-center">
                <LoaderCircle className="animate-spin text-[#0284C7]" size={32} />
              </div>
            ) : classesQuery.data?.length ? (
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-4">
                {classesQuery.data.map((item) => {
                  const isSelected =
                    selectedClass?.code.toLowerCase() === item.code.toLowerCase()
                  const isCurrent = Boolean(
                    (current?.classCode ?? effectiveCurrentClass)?.trim() &&
                      item.code.toLowerCase() ===
                        (current?.classCode ?? effectiveCurrentClass)!.toLowerCase(),
                  )
                  const subtitle = classDisplaySubtitle(item)
                  return (
                    <button
                      aria-pressed={isSelected}
                      className={`rounded-2xl border p-3.5 text-left transition ${
                        isSelected
                          ? 'border-2 border-[#0284C7] bg-sky-500/15 shadow-sm'
                          : 'surface-2 hover:border-sky-400/60'
                      }`}
                      key={item.code}
                      onClick={() => selectClass(item)}
                      type="button"
                    >
                      <span className="flex items-start justify-between gap-1">
                        <span
                          className={`truncate ${isSelected ? 'font-extrabold text-[#0284C7]' : 'font-bold'}`}
                        >
                          {classDisplayName(item, language)}
                        </span>
                        {isSelected && (
                          <CheckCircle2 className="shrink-0 text-[#0284C7]" size={18} />
                        )}
                      </span>
                      {subtitle.trim() && (
                        <span className="muted mt-0.5 block truncate text-xs font-semibold">
                          {subtitle}
                        </span>
                      )}
                      {isCurrent && (
                        <span className="mt-2 inline-block rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                          {tr(language, 'Current', 'বর্তমান')}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ) : (
              <button
                className="primary-btn flex items-center justify-center gap-2"
                onClick={() => void classesQuery.refetch()}
                type="button"
              >
                <RefreshCw size={18} />
                {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
              </button>
            )}
          </div>

          {isGroupRequired(selectedClass) && (
            <div>
              <p className="mb-3 text-lg font-extrabold">
                {tr(language, 'Group', 'বিভাগ / গ্রুপ')}
              </p>
              <div className="grid grid-cols-3 gap-2.5">
                {groups.map((group) => {
                  const isSelected =
                    selectedGroup?.code.toLowerCase() === group.code.toLowerCase()
                  return (
                    <button
                      aria-pressed={isSelected}
                      className={`truncate rounded-2xl border px-2 py-3.5 font-bold transition ${
                        isSelected
                          ? 'border-[#0284C7] bg-[#0284C7] font-extrabold text-white shadow-md'
                          : 'surface-2 hover:border-sky-400/60'
                      }`}
                      key={group.code}
                      onClick={() => setSelectedGroup(group)}
                      type="button"
                    >
                      {groupDisplayName(group, language)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {batchQuery.isLoading && selectedClass ? (
            <div className="flex h-20 items-center justify-center gap-2">
              <LoaderCircle className="animate-spin text-[#0284C7]" size={18} />
              <span className="muted text-sm font-bold">
                {tr(language, 'Loading batches...', 'ব্যাচ লোড হচ্ছে...')}
              </span>
            </div>
          ) : batchOptions.length ? (
            <div>
              <p className="mb-3 text-lg font-extrabold">
                {tr(language, 'Exam Year / Batch', 'পরীক্ষার সাল / ব্যাচ')}
              </p>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
                {batchOptions.map((batch, index) => {
                  // Android marks selection by yearString equality only.
                  const isSelected =
                    selectedBatch !== null &&
                    batchYearString(selectedBatch) === batchYearString(batch)
                  const year = convertToBengaliDigits(batchYearString(batch))
                  return (
                    <button
                      aria-pressed={isSelected}
                      className={`rounded-2xl border px-3 py-3 text-center transition ${
                        isSelected
                          ? 'border-[#0284C7] bg-[#0284C7] text-white shadow-md'
                          : 'surface-2 hover:border-sky-400/60'
                      }`}
                      key={`${batch.label}-${batchYearString(batch)}-${index}`}
                      onClick={() => setSelectedBatch(batch)}
                      type="button"
                    >
                      <span className="block text-lg font-extrabold">{year.trim() ? year : '—'}</span>
                      {batch.label?.trim() && (
                        <span
                          className={`mt-0.5 block truncate text-xs font-semibold ${
                            isSelected ? 'text-white/90' : 'muted'
                          }`}
                        >
                          {batch.label}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="surface sticky bottom-3 z-20 mt-5 rounded-[1.5rem] p-3 shadow-lg sm:bottom-5">
        <button
          className="primary-btn flex items-center justify-center gap-2 disabled:opacity-50"
          disabled={!isFormValid || isLoadingClasses || applyMutation.isPending}
          onClick={() => {
            if (!isFormValid) {
              setError(
                tr(
                  language,
                  'Please select all fields properly',
                  'অনুগ্রহ করে সকল তথ্য সঠিকভাবে নির্বাচন করো',
                ),
              )
              return
            }
            if (isSameAsCurrent) {
              setError(
                tr(
                  language,
                  'You are already on this syllabus. Please choose a different one.',
                  'তুমি ইতিমধ্যে এই সিলেবাসেই আছো। ভিন্ন কিছু নির্বাচন করো।',
                ),
              )
              return
            }
            setError('')
            setShowConfirm(true)
          }}
          type="button"
        >
          {applyMutation.isPending ? (
            <LoaderCircle className="animate-spin" size={22} />
          ) : (
            <>
              {tr(language, 'Continue', 'এগিয়ে যাও')}
              <ArrowRight size={18} />
            </>
          )}
        </button>
      </div>

      {showConfirm && (
        <ModalPortal>
        <div
          className="fixed inset-0 z-50 grid place-items-end bg-slate-950/60 backdrop-blur-sm sm:place-items-center sm:p-4"
          onClick={() => setShowConfirm(false)}
        >
          <div
            aria-modal="true"
            className="surface w-full max-w-lg rounded-t-[2rem] p-6 pb-8 shadow-2xl sm:rounded-[2rem] sm:p-7"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-slate-400/50 sm:hidden" />
            <div className="flex flex-col items-center text-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-sky-500/15 text-[#0284C7]">
                <ArrowRightLeft size={28} />
              </span>
              <h3 className="font-display mt-4 text-xl font-extrabold">
                {tr(language, 'Change Syllabus?', 'সিলেবাস পরিবর্তন করতে চাও?')}
              </h3>
            </div>

            <div className="mt-5 rounded-2xl border border-sky-500/25 bg-sky-500/10 p-4">
              <p className="muted text-xs font-semibold">
                {tr(language, 'Selected Summary', 'নির্বাচিত বিবরণ')}
              </p>
              <p className="mt-1 font-bold">{summary.trim() ? summary : '—'}</p>
            </div>

            <p className="muted mt-4 flex items-start gap-2 text-sm font-semibold">
              <Info className="mt-0.5 shrink-0" size={16} />
              {tr(
                language,
                'Changing syllabus will restart the app and reset some cached data.',
                'সিলেবাস পরিবর্তন করলে অ্যাপটি রিস্টার্ট হবে এবং পূর্বের কিছু ক্যাশে রিসেট হতে পারে।',
              )}
            </p>

            <button
              className="primary-btn mt-6 flex items-center justify-center gap-2 disabled:opacity-50"
              disabled={applyMutation.isPending}
              onClick={() => applyMutation.mutate()}
              type="button"
            >
              {applyMutation.isPending ? (
                <>
                  <LoaderCircle className="animate-spin" size={20} />
                  {tr(language, 'Updating...', 'পরিবর্তন হচ্ছে...')}
                </>
              ) : (
                tr(language, 'Confirm Change', 'হ্যাঁ, পরিবর্তন করো')
              )}
            </button>
            <button
              className="ghost-btn mt-2 w-full disabled:opacity-50"
              disabled={applyMutation.isPending}
              onClick={() => setShowConfirm(false)}
              type="button"
            >
              {tr(language, 'Not Now', 'না, এখন নয়')}
            </button>
          </div>
        </div>
        </ModalPortal>
      )}
    </section>
  )
}
