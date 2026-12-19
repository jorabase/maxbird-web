import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookMarked, CheckCircle2 } from 'lucide-react'
import { extractPassingYear } from '../lib/courses'
import { tr, usePreferences } from '../lib/preferences'
import {
  applySyllabusChange,
  availableGroupsForClass,
  batchYearString,
  classDisplayName,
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

interface SyllabusChangePanelProps {
  currentClassCode?: string | null
  currentGroup?: string | null
  currentPassingYear?: string | null
}

export default function SyllabusChangePanel({
  currentClassCode,
  currentGroup,
  currentPassingYear,
}: SyllabusChangePanelProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const stored = useMemo(() => storedAcademicInfo(), [])
  const effectiveCurrentClass = currentClassCode || stored?.classCode
  const effectiveCurrentGroup = currentGroup || stored?.group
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

  const classesQuery = useQuery({
    queryKey: ['syllabus-classes'],
    queryFn: fetchSyllabusClasses,
  })
  const groups = availableGroupsForClass(selectedClass)
  const batchQuery = useQuery({
    queryKey: ['syllabus-batches', selectedClass?.code],
    enabled: Boolean(selectedClass?.code),
    queryFn: () => fetchBatchOptions(selectedClass!.code),
  })

  useEffect(() => {
    if (!classesQuery.data?.length || selectedClass) return
    const preselected =
      classesQuery.data.find(
        (item) => item.code.toLowerCase() === effectiveCurrentClass?.toLowerCase(),
      ) ?? classesQuery.data[0]
    setSelectedClass(preselected)
    const available = availableGroupsForClass(preselected)
    setSelectedGroup(
      isGroupRequired(preselected)
        ? available.find((group) => groupMatchesCodeOrName(group, effectiveCurrentGroup)) ??
            available[0] ??
            null
        : null,
    )
  }, [classesQuery.data, effectiveCurrentClass, effectiveCurrentGroup, selectedClass])

  useEffect(() => {
    if (!batchQuery.data) return
    // Android selectClass: previously selected batch year wins, then stored
    // passing year, then stored batch label.
    setSelectedBatch(
      pickDefaultBatch(
        batchQuery.data,
        preferredBatchYear || effectiveCurrentYear,
        stored?.batchId,
      ),
    )
  }, [batchQuery.data, effectiveCurrentYear, preferredBatchYear, stored?.batchId])

  const isFormValid = Boolean(
    selectedClass &&
      (!isGroupRequired(selectedClass) || selectedGroup) &&
      (!batchQuery.data?.length || selectedBatch),
  )
  const isSameAsCurrent = useMemo(() => {
    if (!effectiveCurrentClass || !selectedClass) return false
    if (selectedClass.code.toLowerCase() !== effectiveCurrentClass.toLowerCase()) return false
    if (
      isGroupRequired(selectedClass) &&
      effectiveCurrentGroup &&
      !selectedGroup?.code
    ) return false
    if (
      isGroupRequired(selectedClass) &&
      effectiveCurrentGroup &&
      selectedGroup &&
      !groupMatchesCodeOrName(selectedGroup, effectiveCurrentGroup)
    ) return false
    if (batchQuery.data?.length && selectedBatch) {
      const selectedYear = extractPassingYear(batchYearString(selectedBatch)) || batchYearString(selectedBatch).trim()
      const currentYear =
        effectiveCurrentYear ||
        extractPassingYear(stored?.batchId) ||
        currentPassingYear?.trim() ||
        ''
      if (selectedYear && currentYear) {
        if (selectedYear.toLowerCase() !== currentYear.toLowerCase()) return false
      } else if (
        selectedBatch.label?.trim() &&
        stored?.batchId?.trim() &&
        selectedBatch.label.trim().toLowerCase() !== stored.batchId.trim().toLowerCase()
      ) {
        // Android falls back to batch-label comparison when years cannot be
        // compared.
        return false
      }
    }
    return true
  }, [
    batchQuery.data?.length,
    effectiveCurrentClass,
    effectiveCurrentGroup,
    effectiveCurrentYear,
    selectedBatch,
    selectedClass,
    selectedGroup,
    stored?.batchId,
    currentPassingYear,
  ])

  const summary = [
    selectedClass ? classDisplayName(selectedClass, language) : '',
    selectedGroup ? groupDisplayName(selectedGroup, language) : '',
    selectedBatch
      ? language === 'bn'
        ? convertToBengaliDigits(batchYearString(selectedBatch))
        : batchYearString(selectedBatch)
      : '',
  ]
    .filter(Boolean)
    .join(' • ')

  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!selectedClass) throw new Error('Class not selected')
      return applySyllabusChange({ selectedClass, selectedGroup, selectedBatch })
    },
    onSuccess: async () => {
      setShowConfirm(false)
      setError('')
      setMessage(
        tr(language, 'Syllabus updated successfully! ✨', 'সিলেবাস সফলভাবে পরিবর্তন করা হয়েছে! ✨'),
      )
      await queryClient.invalidateQueries()
      window.setTimeout(() => window.location.reload(), 900)
    },
    onError: (caught) => {
      setShowConfirm(false)
      setError(
        `${tr(language, 'Failed to change syllabus', 'সিলেবাস পরিবর্তন ব্যর্থ হয়েছে')}: ${
          caught instanceof Error ? caught.message : tr(language, 'Server error', 'সার্ভার এরর')
        }`,
      )
    },
  })

  const selectClass = (item: ClassItem) => {
    if (selectedClass?.code === item.code) return
    setPreferredBatchYear(batchYearString(selectedBatch).trim() || null)
    const available = availableGroupsForClass(item)
    const preferred = selectedGroup?.code || effectiveCurrentGroup
    setSelectedClass(item)
    setSelectedGroup(
      isGroupRequired(item)
        ? available.find((group) => groupMatchesCodeOrName(group, preferred)) ?? available[0] ?? null
        : null,
    )
    setSelectedBatch(null)
    setError('')
    setMessage('')
  }

  return (
    <section className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
      <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
        <BookMarked className="text-[#0284C7]" />
        {tr(language, 'Change syllabus', 'সিলেবাস পরিবর্তন')}
      </h3>
      <p className="muted mt-2">
        {tr(
          language,
          'Choose class, group and exam batch. Your courses will reload with the new syllabus.',
          'শ্রেণি, বিভাগ ও পরীক্ষার ব্যাচ নির্বাচন করুন। নতুন সিলেবাস অনুযায়ী কোর্স আবার লোড হবে।',
        )}
      </p>

      {message && (
        <p className="mt-5 inline-flex items-center gap-2 rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 size={19} /> {message}
        </p>
      )}
      {error && (
        <p className="mt-5 rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300">
          {error}
        </p>
      )}

      {classesQuery.isLoading ? (
        <p className="muted mt-6 font-bold">{tr(language, 'Loading class list…', 'ক্লাসের তালিকা লোড হচ্ছে…')}</p>
      ) : classesQuery.isError ? (
        <p className="mt-6 font-bold text-rose-500">
          {classesQuery.error instanceof Error
            ? classesQuery.error.message
            : tr(language, 'Could not load class list', 'ক্লাসের তালিকা লোড করা যায়নি')}
        </p>
      ) : (
        <div className="mt-6 space-y-6">
          <div>
            <p className="mb-3 font-extrabold">{tr(language, 'Class', 'শ্রেণি')}</p>
            <div className="flex flex-wrap gap-2">
              {(classesQuery.data ?? []).map((item) => (
                <button
                  className={`rounded-full px-5 py-3 font-extrabold transition ${
                    selectedClass?.code === item.code
                      ? 'bg-[#0284C7] text-white shadow-lg'
                      : 'bg-sky-500/10 text-[#0284C7]'
                  }`}
                  key={item.code}
                  onClick={() => selectClass(item)}
                  type="button"
                >
                  {classDisplayName(item, language)}
                </button>
              ))}
            </div>
          </div>

          {isGroupRequired(selectedClass) && (
            <div>
              <p className="mb-3 font-extrabold">{tr(language, 'Group', 'বিভাগ')}</p>
              <div className="flex flex-wrap gap-2">
                {groups.map((group) => (
                  <button
                    className={`rounded-full px-5 py-3 font-extrabold transition ${
                      selectedGroup?.code === group.code
                        ? 'bg-[#10B981] text-white shadow-lg'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    }`}
                    key={group.code}
                    onClick={() => setSelectedGroup(group)}
                    type="button"
                  >
                    {groupDisplayName(group, language)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <p className="mb-3 font-extrabold">{tr(language, 'Exam batch', 'পরীক্ষার ব্যাচ')}</p>
            {batchQuery.isLoading ? (
              <p className="muted font-bold">{tr(language, 'Loading batches…', 'ব্যাচ লোড হচ্ছে…')}</p>
            ) : batchQuery.data?.length ? (
              <div className="flex flex-wrap gap-2">
                {batchQuery.data.map((batch, index) => {
                  const selected =
                    selectedBatch?.label === batch.label &&
                    batchYearString(selectedBatch) === batchYearString(batch)
                  return (
                    <button
                      className={`rounded-full px-5 py-3 font-extrabold transition ${
                        selected
                          ? 'bg-[#8B5CF6] text-white shadow-lg'
                          : 'bg-purple-500/10 text-purple-700 dark:text-purple-300'
                      }`}
                      key={`${batch.label}-${batchYearString(batch)}-${index}`}
                      onClick={() => setSelectedBatch(batch)}
                      type="button"
                    >
                      {batch.label || (language === 'bn' ? convertToBengaliDigits(batchYearString(batch)) : batchYearString(batch))}
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="muted font-bold">{tr(language, 'No batch option returned for this class.', 'এই শ্রেণির জন্য কোনো ব্যাচ অপশন পাওয়া যায়নি।')}</p>
            )}
          </div>

          <button
            className="primary-btn !w-auto px-8 disabled:opacity-50"
            disabled={!isFormValid || applyMutation.isPending}
            onClick={() => {
              if (!isFormValid) {
                setError(tr(language, 'Please select all fields properly', 'অনুগ্রহ করে সকল তথ্য সঠিকভাবে নির্বাচন করো'))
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
            {tr(language, 'Change syllabus', 'সিলেবাস পরিবর্তন করুন')}
          </button>
        </div>
      )}

      {showConfirm && (
        <div className="fixed inset-0 z-50 grid place-items-end bg-slate-950/60 p-4 backdrop-blur-sm sm:place-items-center">
          <div className="surface w-full max-w-lg rounded-[2rem] p-7 shadow-2xl">
            <h4 className="font-display text-2xl font-extrabold">
              {tr(language, 'Confirm syllabus change', 'সিলেবাস পরিবর্তন নিশ্চিত করুন')}
            </h4>
            <p className="muted mt-3">{summary}</p>
            <p className="muted mt-3">
              {tr(
                language,
                'MaxBird will refresh your session and reload courses for this syllabus.',
                'MaxBird আপনার সেশন রিফ্রেশ করে এই সিলেবাসের কোর্স আবার লোড করবে।',
              )}
            </p>
            <div className="mt-7 flex flex-wrap justify-end gap-3">
              <button className="ghost-btn" onClick={() => setShowConfirm(false)} type="button">
                {tr(language, 'Cancel', 'বাতিল')}
              </button>
              <button
                className="primary-btn !w-auto px-7 disabled:opacity-50"
                disabled={applyMutation.isPending}
                onClick={() => applyMutation.mutate()}
                type="button"
              >
                {applyMutation.isPending
                  ? tr(language, 'Changing…', 'পরিবর্তন হচ্ছে…')
                  : tr(language, 'Confirm', 'নিশ্চিত করুন')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
