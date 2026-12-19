import { useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  Crown,
  Medal,
  PlayCircle,
  Search,
  Trophy,
  UserRound,
} from 'lucide-react'
import {
  fetchAcademicPrograms,
  fetchAcademicSubjects,
  fetchCourseCommerceStatus,
  fetchProgramPhases,
  formatSyllabusBatchId,
  isCourseActivelyUnlocked,
  type EnrolledProgram,
} from '../lib/courses'
import {
  effectiveLeaderboardAvatar,
  effectiveLeaderboardCollege,
  effectiveLeaderboardName,
  effectiveLeaderboardScore,
  effectiveLeaderboardUserId,
  fetchLeaderboard,
  fetchPerformanceTrend,
  fetchQuarterlyReport,
  prefetchLeaderboard,
  resolveLeaderboardUserRank,
  searchLeaderboard,
  type LeaderboardUserItem,
} from '../lib/report'
import StudentProfileDialog from '../components/StudentProfileDialog'
import { tr, usePreferences } from '../lib/preferences'
import type { CourseProfile } from './CoursesPage'

const METRICS = [
  { id: 'class_completion', en: 'Class completion', bn: 'ক্লাস সম্পন্ন' },
  { id: 'chapter_exam_score', en: 'Chapter exam score', bn: 'অধ্যায় পরীক্ষার স্কোর' },
]

function programTitle(program?: EnrolledProgram | null): string {
  return program?.title_bn?.trim() || 'MaxBird Course'
}

function percent(value?: number | null): string {
  return value == null ? '—' : `${value}%`
}

export default function ReportPage({
  profile,
  userId,
  canViewProfiles = false,
}: {
  profile?: CourseProfile
  userId: string
  /** Server-verified can_view_profiles only (access.ts). Gates profile view. */
  canViewProfiles?: boolean
}) {
  const { language } = usePreferences()
  const [selectedProgramId, setSelectedProgramId] = useState('')
  const [selectedPhaseId, setSelectedPhaseId] = useState('')
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL')
  const [metric, setMetric] = useState('class_completion')
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState<LeaderboardUserItem[] | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [cachedStudentCount, setCachedStudentCount] = useState(0)
  const [selectedStudent, setSelectedStudent] = useState<LeaderboardUserItem | null>(null)
  const className = profile?.class?.code?.trim() ?? ''
  const batchId = formatSyllabusBatchId(className, profile?.passing_year, null)

  const programsQuery = useQuery({
    queryKey: ['academic-programs', batchId, className, profile?.study_group],
    enabled: Boolean(className),
    queryFn: () =>
      fetchAcademicPrograms({ batchId, className, group: profile?.study_group, vendor: 'BD' }),
  })
  const commerceQuery = useQuery({
    queryKey: ['course-commerce', profile?.user?.phone, userId],
    queryFn: () => fetchCourseCommerceStatus({ phone: profile?.user?.phone, userId }),
  })
  const activePrograms = useMemo(() => {
    const enrolled = programsQuery.data?.enrolled ?? []
    const other = programsQuery.data?.other ?? []
    const combined = [
      ...enrolled,
      ...other.filter((program) => !enrolled.some((item) => item.id === program.id)),
    ] as EnrolledProgram[]
    return combined.filter((program) =>
      isCourseActivelyUnlocked(commerceQuery.data, program.id, program.title_bn),
    )
  }, [commerceQuery.data, programsQuery.data])
  const selectedProgram =
    activePrograms.find((program) => program.id === selectedProgramId) ?? activePrograms[0]

  const phasesQuery = useQuery({
    queryKey: ['program-phases', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchProgramPhases(selectedProgram!.id),
  })
  const effectivePhaseId =
    selectedPhaseId ||
    phasesQuery.data?.find((phase) => phase.is_current === true)?.id ||
    phasesQuery.data?.[0]?.id ||
    ''
  const subjectsQuery = useQuery({
    queryKey: ['academic-subjects', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchAcademicSubjects(selectedProgram!.id, effectivePhaseId || null),
  })
  const reportQuery = useQuery({
    queryKey: ['quarterly-report', selectedProgram?.id, effectivePhaseId],
    enabled: Boolean(selectedProgram?.id && effectivePhaseId),
    queryFn: () => fetchQuarterlyReport(selectedProgram!.id, effectivePhaseId),
  })
  const trendQuery = useQuery({
    queryKey: ['performance-trend', effectivePhaseId, metric],
    enabled: Boolean(effectivePhaseId),
    queryFn: () => fetchPerformanceTrend(effectivePhaseId, metric),
  })
  const leaderboardQuery = useInfiniteQuery({
    queryKey: ['leaderboard', selectedProgram?.id, effectivePhaseId, selectedSubjectId],
    enabled: Boolean(selectedProgram?.id && effectivePhaseId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchLeaderboard({
        programId: selectedProgram!.id,
        phaseId: effectivePhaseId,
        subjectId: selectedSubjectId,
        offset: pageParam,
        limit: 50,
      }),
    getNextPageParam: (lastPage, allPages) => {
      const count = lastPage.data?.length ?? 0
      if (count < 50) return undefined
      return allPages.reduce((total, page) => total + (page.data?.length ?? 0), 0)
    },
  })

  const report = reportQuery.data
  const trendPoints = trendQuery.data?.current_phase?.data_points ?? []
  const trendLabels = trendQuery.data?.x_labels ?? []
  const maxTrend = Math.max(100, ...trendPoints)
  const leaderboardItems = leaderboardQuery.data?.pages.flatMap((page) => page.data ?? []) ?? []
  const resolvedRank = resolveLeaderboardUserRank(
    leaderboardItems,
    leaderboardQuery.data?.pages[0]?.user_rank,
    leaderboardQuery.data?.pages[0]?.user_marks,
    userId,
    profile?.user?.phone,
  )
  const userRank = resolvedRank.rank
  const userMarks = resolvedRank.marks
  // Deep prefetch into Dexie for search (Android backgroundPrefetchLeaderboard),
  // once the first leaderboard page has loaded.
  const leaderboardLoaded = (leaderboardQuery.data?.pages[0]?.data?.length ?? 0) > 0
  useEffect(() => {
    if (!leaderboardLoaded || !selectedProgram?.id || !effectivePhaseId) return
    let stopped = false
    void prefetchLeaderboard({
      programId: selectedProgram.id,
      phaseId: effectivePhaseId,
      subjectId: selectedSubjectId,
      shouldStop: () => stopped,
    }).then((count) => {
      if (!stopped) setCachedStudentCount(count)
    })
    return () => {
      stopped = true
    }
  }, [effectivePhaseId, leaderboardLoaded, selectedProgram?.id, selectedSubjectId])

  // Search: local Dexie + loaded matches merged with debounced (250ms) server
  // search, Android setSearchQuery(). Phone matches but is never displayed
  // outside the can_view_profiles-gated profile dialog.
  const loadedItemsRef = useRef(leaderboardItems)
  useEffect(() => {
    loadedItemsRef.current = leaderboardItems
  })
  useEffect(() => {
    const query = search.trim()
    if (!query || !selectedProgram?.id || !effectivePhaseId) {
      setSearchResults(null)
      setIsSearching(false)
      return
    }
    setIsSearching(true)
    const timer = window.setTimeout(async () => {
      const results = await searchLeaderboard({
        programId: selectedProgram.id,
        phaseId: effectivePhaseId,
        subjectId: selectedSubjectId,
        query,
        loadedItems: loadedItemsRef.current,
      }).catch(() => [])
      setSearchResults(results)
      setIsSearching(false)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [effectivePhaseId, search, selectedProgram?.id, selectedSubjectId])

  const filteredLeaderboard = search.trim() ? (searchResults ?? []) : leaderboardItems

  if (!selectedProgram) {
    return (
      <section className="surface rounded-[2rem] p-8 text-center">
        <Trophy className="mx-auto text-[#0284C7]" size={38} />
        <h2 className="font-display mt-4 text-2xl font-extrabold">
          {tr(language, 'Report card', 'রিপোর্ট কার্ড')}
        </h2>
        <p className="muted mx-auto mt-2 max-w-xl">
          {programsQuery.isLoading || commerceQuery.isLoading
            ? tr(language, 'Loading your active courses…', 'আপনার চালু কোর্স লোড হচ্ছে…')
            : tr(
                language,
                'No active course is unlocked yet, so report data cannot be loaded.',
                'এখনো কোনো চালু কোর্স আনলক হয়নি, তাই রিপোর্টের তথ্য লোড করা যাচ্ছে না।',
              )}
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-7">
      <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0369A1] via-[#0284C7] to-[#8B5CF6] p-7 text-white shadow-2xl shadow-sky-950/20 sm:p-10">
        <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-white/15 blur-2xl" />
        <div className="relative">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-sm font-bold">
            <BarChart3 size={16} />
            {programTitle(selectedProgram)}
          </div>
          <h2 className="font-display text-4xl font-extrabold">
            {tr(language, 'Report card and leaderboard', 'রিপোর্ট কার্ড ও লিডারবোর্ড')}
          </h2>
          <div className="mt-7 grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="mb-2 block text-sm font-extrabold text-white/80">
                {tr(language, 'Course', 'কোর্স')}
              </span>
              <select
                className="input !border-white/20 !bg-white/95 text-slate-900"
                onChange={(event) => {
                  setSelectedProgramId(event.target.value)
                  setSelectedPhaseId('')
                  setSelectedSubjectId('ALL')
                }}
                value={selectedProgram.id}
              >
                {activePrograms.map((program) => (
                  <option key={program.id} value={program.id}>
                    {programTitle(program)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-extrabold text-white/80">
                {tr(language, 'Quarter / phase', 'কোয়ার্টার / ফেজ')}
              </span>
              <select
                className="input !border-white/20 !bg-white/95 text-slate-900"
                onChange={(event) => setSelectedPhaseId(event.target.value)}
                value={effectivePhaseId}
              >
                {(phasesQuery.data ?? []).map((phase) => (
                  <option key={phase.id} value={phase.id}>
                    {phase.title || phase.id}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-2 block text-sm font-extrabold text-white/80">
                {tr(language, 'Leaderboard subject', 'লিডারবোর্ডের বিষয়')}
              </span>
              <select
                className="input !border-white/20 !bg-white/95 text-slate-900"
                onChange={(event) => setSelectedSubjectId(event.target.value)}
                value={selectedSubjectId}
              >
                <option value="ALL">{tr(language, 'All subjects', 'সব বিষয়')}</option>
                {(subjectsQuery.data?.subjects ?? selectedProgram.subjects ?? []).filter((subject) => subject.code !== 'ALL').map((subject) => (
                  <option key={subject.code ?? ''} value={subject.code ?? ''}>
                    {subject.display_bn || ('display' in subject ? subject.display : '') || subject.code}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>

      {reportQuery.isLoading ? (
        <div className="surface rounded-[2rem] p-8 text-center font-bold">
          {tr(language, 'Loading report…', 'রিপোর্ট লোড হচ্ছে…')}
        </div>
      ) : !report ? (
        <div className="surface rounded-[2rem] p-8 text-center font-bold">
          {tr(
            language,
            'Report data for this quarter is not available yet.',
            'এই কোয়ার্টারের রিপোর্ট ডেটা এখনো পাওয়া যায়নি।',
          )}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="surface rounded-[1.75rem] p-6 shadow-sm">
              <Trophy className="text-amber-500" />
              <p className="muted mt-4 text-sm font-extrabold uppercase">{tr(language, 'Total score', 'মোট স্কোর')}</p>
              <p className="font-display mt-1 text-4xl font-extrabold">
                {percent(report.performance_report?.total_score?.percentage)}
              </p>
            </div>
            <div className="surface rounded-[1.75rem] p-6 shadow-sm">
              <Crown className="text-[#8B5CF6]" />
              <p className="muted mt-4 text-sm font-extrabold uppercase">{tr(language, 'Class rank', 'ক্লাস র‍্যাংক')}</p>
              <p className="font-display mt-1 text-4xl font-extrabold">
                {report.performance_report?.class_rank?.rank ?? '—'}
              </p>
              {report.performance_report?.class_rank?.total_students != null && (
                <p className="muted text-sm">
                  / {report.performance_report.class_rank.total_students} {tr(language, 'students', 'শিক্ষার্থী')}
                </p>
              )}
            </div>
            <div className="surface rounded-[1.75rem] p-6 shadow-sm">
              <PlayCircle className="text-[#0284C7]" />
              <p className="muted mt-4 text-sm font-extrabold uppercase">{tr(language, 'Class completion', 'ক্লাস সম্পন্ন')}</p>
              <p className="font-display mt-1 text-4xl font-extrabold">
                {percent(report.learning_progress?.class_completion?.percentage)}
              </p>
              <p className="muted text-sm">
                {report.learning_progress?.class_completion?.attended_classes ?? '—'} /{' '}
                {report.learning_progress?.class_completion?.total_classes ?? '—'}
              </p>
            </div>
            <div className="surface rounded-[1.75rem] p-6 shadow-sm">
              <CheckCircle2 className="text-emerald-500" />
              <p className="muted mt-4 text-sm font-extrabold uppercase">{tr(language, 'Chapter exam', 'অধ্যায় পরীক্ষা')}</p>
              <p className="font-display mt-1 text-4xl font-extrabold">
                {percent(report.learning_progress?.chapter_exam_score?.percentage)}
              </p>
              <p className="muted text-sm">
                {report.learning_progress?.chapter_exam_score?.obtained ?? '—'} /{' '}
                {report.learning_progress?.chapter_exam_score?.total ?? '—'}
              </p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="surface rounded-[1.5rem] p-5 text-center shadow-sm">
              <BookOpen className="mx-auto text-[#0284C7]" />
              <p className="font-display mt-2 text-2xl font-extrabold">
                {report.learning_activity_summary?.animated_lessons_watched ?? '—'}
              </p>
              <p className="muted text-sm font-bold">{tr(language, 'Animated lessons watched', 'অ্যানিমেটেড লেসন দেখা')}</p>
            </div>
            <div className="surface rounded-[1.5rem] p-5 text-center shadow-sm">
              <CheckCircle2 className="mx-auto text-emerald-500" />
              <p className="font-display mt-2 text-2xl font-extrabold">
                {report.learning_activity_summary?.practice_quiz_attempted ?? '—'}
              </p>
              <p className="muted text-sm font-bold">{tr(language, 'Practice quizzes attempted', 'প্র্যাকটিস কুইজ দেওয়া')}</p>
            </div>
            <div className="surface rounded-[1.5rem] p-5 text-center shadow-sm">
              <BookOpen className="mx-auto text-[#8B5CF6]" />
              <p className="font-display mt-2 text-2xl font-extrabold">
                {report.learning_activity_summary?.learning_resource_viewed ?? '—'}
              </p>
              <p className="muted text-sm font-bold">{tr(language, 'Resources viewed', 'রিসোর্স দেখা')}</p>
            </div>
          </div>

          {(report.subject_wise_performance?.groups ?? []).map((group, groupIndex) => (
            <div key={`${group.performance_level ?? 'group'}-${groupIndex}`}>
              <h3 className="font-display mb-4 text-2xl font-extrabold">
                {group.label || group.performance_level || tr(language, 'Subject performance', 'বিষয়ভিত্তিক ফলাফল')}
              </h3>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {(group.subjects ?? []).map((subject, index) => (
                  <article
                    className="surface rounded-[1.75rem] p-5 shadow-sm transition hover:-translate-y-1 hover:shadow-xl"
                    key={subject.subject_id ?? `${subject.title}-${index}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <h4 className="font-display text-lg font-extrabold">{subject.title || subject.subject_id}</h4>
                      {subject.is_topper && <Crown className="shrink-0 text-amber-500" />}
                    </div>
                    <div className="mt-5 space-y-3">
                      <div>
                        <div className="mb-1 flex justify-between text-sm font-bold">
                          <span>{tr(language, 'Your average', 'আপনার গড়')}</span>
                          <span>{percent(subject.student_avg_score)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-500/15">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#0284C7] to-[#10B981]"
                            style={{ width: `${Math.min(100, Math.max(0, subject.student_avg_score ?? 0))}%` }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between text-sm font-bold">
                          <span>{tr(language, 'Topper', 'সেরা শিক্ষার্থী')}</span>
                          <span>{percent(subject.topper_score)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-500/15">
                          <div
                            className="h-full rounded-full bg-amber-500"
                            style={{ width: `${Math.min(100, Math.max(0, subject.topper_score ?? 0))}%` }}
                          />
                        </div>
                      </div>
                    </div>
                    <p className="muted mt-4 text-sm">
                      {tr(language, 'Classes', 'ক্লাস')}: {subject.completed_live_class ?? '—'} / {subject.total_live_class ?? '—'}
                      {' • '}
                      {tr(language, 'Exam', 'পরীক্ষা')}: {subject.total_obtained_score ?? '—'} / {subject.total_exam_score ?? '—'}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h3 className="font-display text-2xl font-extrabold">
            {tr(language, 'Performance trend', 'ফলাফলের ধারা')}
          </h3>
          <div className="flex flex-wrap gap-2">
            {METRICS.map((item) => (
              <button
                className={`rounded-full px-4 py-2 text-sm font-extrabold transition ${
                  metric === item.id ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'
                }`}
                key={item.id}
                onClick={() => setMetric(item.id)}
                type="button"
              >
                {language === 'bn' ? item.bn : item.en}
              </button>
            ))}
          </div>
        </div>
        {trendQuery.isLoading ? (
          <p className="muted mt-8 text-center font-bold">{tr(language, 'Loading trend…', 'ধারা লোড হচ্ছে…')}</p>
        ) : trendPoints.length ? (
          <>
            <div className="mt-8 flex h-52 items-end gap-2 overflow-x-auto pb-2">
              {trendPoints.map((point, index) => (
                <div className="flex min-w-10 flex-1 flex-col items-center justify-end gap-2" key={index}>
                  <span className="text-xs font-extrabold">{Math.round(point)}%</span>
                  <div
                    className="w-full max-w-12 rounded-t-2xl bg-gradient-to-t from-[#0369A1] via-[#0284C7] to-[#38BDF8] shadow-lg shadow-sky-500/20 transition-all"
                    style={{ height: `${Math.max(4, (point / maxTrend) * 150)}px` }}
                  />
                  <span className="muted max-w-16 truncate text-xs font-bold">{trendLabels[index] ?? index + 1}</span>
                </div>
              ))}
            </div>
            {trendQuery.data?.summary?.current_average != null && (
              <p className="muted mt-4 font-bold">
                {tr(language, 'Current average', 'বর্তমান গড়')}: {trendQuery.data.summary.current_average}%
              </p>
            )}
          </>
        ) : (
          <p className="muted mt-8 text-center font-bold">
            {tr(language, 'No trend data was returned for this metric.', 'এই মাপকাঠির জন্য কোনো ধারার তথ্য পাওয়া যায়নি।')}
          </p>
        )}
      </div>

      <div>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
              <Medal className="text-amber-500" />
              {tr(language, 'Leaderboard', 'লিডারবোর্ড')}
            </h3>
            {cachedStudentCount > 0 && (
              <p className="muted mt-1 text-sm font-bold">
                {cachedStudentCount} {tr(language, 'students cached for search', 'শিক্ষার্থী সার্চের জন্য সংরক্ষিত')}
              </p>
            )}
            {(userRank != null || userMarks != null) && (
              <p className="muted mt-1 font-bold">
                {tr(language, 'Your rank', 'আপনার র‍্যাংক')}: {userRank ?? '—'} • {tr(language, 'Marks', 'নম্বর')}: {userMarks ?? '—'}
              </p>
            )}
          </div>
          <label className="surface flex min-w-64 items-center gap-3 rounded-full px-5 py-3 shadow-sm">
            <Search className="muted shrink-0" size={19} />
            <input
              className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tr(language, 'Search by name, phone, or college...', 'নাম, মোবাইল বা কলেজ দিয়ে খুঁজুন...')}
              value={search}
            />
          </label>
        </div>

        {leaderboardQuery.isLoading || isSearching ? (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {isSearching
              ? tr(language, 'Searching students…', 'শিক্ষার্থী খোঁজা হচ্ছে…')
              : tr(language, 'Loading leaderboard…', 'লিডারবোর্ড লোড হচ্ছে…')}
          </div>
        ) : filteredLeaderboard.length ? (
          <div className="space-y-3">
            {filteredLeaderboard.map((item, index) => {
              const itemUserId = effectiveLeaderboardUserId(item)
              const isMe = Boolean((itemUserId && itemUserId === userId) || (userRank != null && item.rank === userRank))
              const avatar = effectiveLeaderboardAvatar(item)
              return (
                <article
                  className={`surface flex items-center gap-4 rounded-[1.5rem] p-4 shadow-sm ${
                    isMe ? '!border-[#0284C7] bg-sky-500/10' : ''
                  } ${canViewProfiles ? 'cursor-pointer transition hover:-translate-y-0.5 hover:shadow-lg' : ''}`}
                  key={`${itemUserId || item.rank || index}-${index}`}
                  onClick={canViewProfiles ? () => setSelectedStudent(item) : undefined}
                  onKeyDown={
                    canViewProfiles
                      ? (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            setSelectedStudent(item)
                          }
                        }
                      : undefined
                  }
                  role={canViewProfiles ? 'button' : undefined}
                  tabIndex={canViewProfiles ? 0 : undefined}
                >
                  <span
                    className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl font-display font-extrabold ${
                      (item.rank ?? index + 1) === 1
                        ? 'bg-amber-500 text-white'
                        : (item.rank ?? index + 1) <= 3
                          ? 'bg-[#8B5CF6] text-white'
                          : 'bg-sky-500/12 text-[#0284C7]'
                    }`}
                  >
                    {item.rank ?? index + 1}
                  </span>
                  {avatar ? (
                    <img alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" src={avatar} />
                  ) : (
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-sky-500/12 text-[#0284C7]">
                      <UserRound />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-extrabold">
                      {effectiveLeaderboardName(item)}
                      {isMe && <span className="ml-2 text-sm text-[#0284C7]">({tr(language, 'You', 'আপনি')})</span>}
                    </p>
                    <p className="muted truncate text-sm">
                      {[effectiveLeaderboardCollege(item), item.user?.district?.trim() ? item.user.district : item.district, item.user?.division?.trim() ? item.user.division : item.division].filter((value) => value?.trim()).join(' • ')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-display text-xl font-extrabold">{effectiveLeaderboardScore(item)}</p>
                    <p className="muted text-xs font-bold">{tr(language, 'marks', 'নম্বর')}</p>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {search.trim()
              ? tr(
                  language,
                  `No account found for "${search.trim()}". Check spelling or try searching with a phone number.`,
                  `"${search.trim()}" দিয়ে কোনো অ্যাকাউন্ট পাওয়া যায়নি। বানান চেক করুন বা মোবাইল নম্বর দিয়ে খুঁজুন।`,
                )
              : tr(language, 'No leaderboard data was returned.', 'লিডারবোর্ডের কোনো তথ্য পাওয়া যায়নি।')}
          </div>
        )}

        {canViewProfiles && selectedStudent && (
          <StudentProfileDialog
            canViewProfiles={canViewProfiles}
            item={selectedStudent}
            onClose={() => setSelectedStudent(null)}
          />
        )}

        {leaderboardQuery.hasNextPage && !search.trim() && (
          <button
            className="primary-btn mx-auto mt-6 !w-auto px-8 disabled:opacity-50"
            disabled={leaderboardQuery.isFetchingNextPage}
            onClick={() => void leaderboardQuery.fetchNextPage()}
            type="button"
          >
            {leaderboardQuery.isFetchingNextPage
              ? tr(language, 'Loading…', 'লোড হচ্ছে…')
              : tr(language, 'Load more students', 'আরও শিক্ষার্থী দেখুন')}
          </button>
        )}
      </div>
    </section>
  )
}
