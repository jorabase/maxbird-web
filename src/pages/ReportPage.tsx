import { getActiveProgramId } from '../lib/activeProgram'
import { effectiveAcademicBatchId, effectiveAcademicVendor } from '../lib/syllabus'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  FileText,
  Medal,
  PlayCircle,
  RefreshCw,
  Search,
  SearchX,
  Share2,
  Trophy,
  UserRound,
  X,
} from 'lucide-react'
import {
  fetchAcademicPrograms,
  fetchCourseCommerceStatus,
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
  fetchReportPhases,
  fetchReportSubjects,
  prefetchLeaderboard,
  resolveLeaderboardUserRank,
  searchLeaderboard,
  type LeaderboardUserItem,
} from '../lib/report'
import StudentProfileDialog from '../components/StudentProfileDialog'
import { tr, usePreferences } from '../lib/preferences'
import { formatAvatarUrl } from '../lib/avatar'
import type { CourseProfile } from './CoursesPage'

// ReportCardScreen.kt layout: quarter chips, Overview/Leaderboard tabs,
// performance banner, progress cards, activity, trend, subject performance;
// leaderboard tab has subject chips, search, top-3 podium, ranked rows,
// auto-pagination and the sticky my-rank bar. Android's fabricated defaults
// (0/90 scores, dummy trend points, inferred ranks) are shown as "—".
const METRICS = [
  { id: 'class_completion', en: 'Class', bn: 'ক্লাস' },
  { id: 'chapter_exam_score', en: 'Exam', bn: 'এক্সাম' },
]

function programTitle(program?: EnrolledProgram | null): string {
  return program?.title_bn?.trim() || 'MaxBird Course'
}

async function shareText(text: string) {
  try {
    if (navigator.share) await navigator.share({ text })
    else await navigator.clipboard.writeText(text)
  } catch {
    // User dismissed the share sheet / clipboard unavailable.
  }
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
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'overview' | 'leaderboard'>('overview')
  const [selectedProgramId, setSelectedProgramId] = useState(() => getActiveProgramId() ?? '')
  const [selectedPhaseId, setSelectedPhaseId] = useState('')
  const [selectedSubjectId, setSelectedSubjectId] = useState('ALL')
  const [metric, setMetric] = useState('class_completion')
  const [search, setSearch] = useState('')
  const [searchResults, setSearchResults] = useState<LeaderboardUserItem[] | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  const [selectedStudent, setSelectedStudent] = useState<LeaderboardUserItem | null>(null)
  const [expandedSubjects, setExpandedSubjects] = useState<Set<string>>(new Set())
  const className = profile?.class?.code?.trim() ?? ''
  const batchId = effectiveAcademicBatchId(className, profile?.passing_year)

  // Android Number.toBn(): Bengali digits in Bengali UI.
  const num = (value: number | string): string =>
    language === 'bn'
      ? String(value).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
      : String(value)
  const percent = (value?: number | null): string =>
    value == null ? '—' : `${num(value)}%`

  const programsQuery = useQuery({
    queryKey: ['academic-programs', batchId, className, profile?.study_group],
    enabled: Boolean(className),
    queryFn: () =>
      fetchAcademicPrograms({ batchId, className, group: profile?.study_group, vendor: effectiveAcademicVendor() }),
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
    queryKey: ['report-phases', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchReportPhases(selectedProgram!.id),
  })
  const phases = phasesQuery.data ?? []
  // Android: target phase, else is_current, else first.
  const effectivePhaseId =
    phases.find((phase) => phase.id === selectedPhaseId)?.id ??
    phases.find((phase) => phase.is_current === true)?.id ??
    phases[0]?.id ??
    ''
  const subjectsQuery = useQuery({
    queryKey: ['report-subjects', selectedProgram?.id],
    enabled: Boolean(selectedProgram?.id),
    queryFn: () => fetchReportSubjects(selectedProgram!.id),
  })
  const subjects = [
    { code: 'ALL', display_bn: tr(language, 'All Subjects', 'সকল বিষয়'), color_code: '#3B82F6', icon: null },
    ...(subjectsQuery.data ?? []).filter((subject) => subject.code !== 'ALL'),
  ]
  const selectedSubjectName =
    subjects.find((subject) => subject.code === selectedSubjectId)?.display_bn ??
    tr(language, 'All Subjects', 'সকল বিষয়')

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
    // Android loads the leaderboard lazily on first opening the tab.
    enabled: tab === 'leaderboard' && Boolean(selectedProgram?.id && effectivePhaseId),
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
  const leaderboardItems = useMemo(
    () => leaderboardQuery.data?.pages.flatMap((page) => page.data ?? []) ?? [],
    [leaderboardQuery.data],
  )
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
  // once the first leaderboard page has loaded with items.
  const leaderboardLoaded = (leaderboardQuery.data?.pages[0]?.data?.length ?? 0) > 0
  useEffect(() => {
    if (!leaderboardLoaded || !selectedProgram?.id || !effectivePhaseId) return
    let stopped = false
    void prefetchLeaderboard({
      programId: selectedProgram.id,
      phaseId: effectivePhaseId,
      subjectId: selectedSubjectId,
      shouldStop: () => stopped,
    })
    return () => {
      stopped = true
    }
  }, [effectivePhaseId, leaderboardLoaded, selectedProgram?.id, selectedSubjectId])

  // Search: instant local matches, then Android's 250ms-debounced server
  // search merged in (setSearchQuery). Phone matches but is never displayed
  // outside the can_view_profiles-gated profile dialog.
  const loadedItemsRef = useRef(leaderboardItems)
  useEffect(() => {
    loadedItemsRef.current = leaderboardItems
  })
  const searchSeqRef = useRef(0)
  useEffect(() => {
    const query = search.trim()
    const seq = ++searchSeqRef.current
    if (!query || !selectedProgram?.id || !effectivePhaseId) {
      setSearchResults(null)
      setIsSearching(false)
      return
    }
    setIsSearching(true)
    void searchLeaderboard({
      programId: selectedProgram.id,
      phaseId: effectivePhaseId,
      subjectId: selectedSubjectId,
      query,
      loadedItems: loadedItemsRef.current,
      onLocalResults: (items) => {
        if (searchSeqRef.current === seq) setSearchResults(items)
      },
    })
      .then((results) => {
        if (searchSeqRef.current !== seq) return
        setSearchResults(results)
        setIsSearching(false)
      })
      .catch(() => {
        if (searchSeqRef.current !== seq) return
        setSearchResults([])
        setIsSearching(false)
      })
  }, [effectivePhaseId, search, selectedProgram?.id, selectedSubjectId])

  // Android auto-pagination: load next page when near the list end, only on
  // the leaderboard tab with no active search.
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const fetchNextRef = useRef(leaderboardQuery.fetchNextPage)
  useEffect(() => {
    fetchNextRef.current = leaderboardQuery.fetchNextPage
  })
  const canLoadMore =
    tab === 'leaderboard' &&
    !search.trim() &&
    leaderboardQuery.hasNextPage &&
    !leaderboardQuery.isFetchingNextPage &&
    !leaderboardQuery.isLoading
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !canLoadMore) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchNextRef.current()
      },
      { rootMargin: '400px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [canLoadMore, leaderboardItems.length])

  const searching = Boolean(search.trim())
  const filteredLeaderboard = searching ? (searchResults ?? []) : leaderboardItems
  const myName =
    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim() ||
    tr(language, 'Student', 'শিক্ষার্থী')

  const openProfile = (item: LeaderboardUserItem) => {
    if (canViewProfiles) setSelectedStudent(item)
  }
  const openMyProfile = () => {
    if (!canViewProfiles) return
    setSelectedStudent({
      user_id: userId,
      rank: userRank,
      score: userMarks,
      user: {
        id: userId,
        user_id: userId,
        name: myName,
        avatar: profile?.avatar,
        school: profile?.school?.name,
        phone: profile?.user?.phone,
      },
    })
  }

  const shareCurrentTab = () => {
    if (tab === 'overview') {
      const score = report?.performance_report?.total_score?.percentage
      const rank = report?.performance_report?.class_rank?.rank
      const lines = [
        tr(language, 'My Quarter Report Card:', 'আমার কোয়ার্টার রিপোর্ট কার্ড:'),
        ...(score != null
          ? [tr(language, `Total Score: ${score}%`, `মোট স্কোর: ${score}%`)]
          : []),
        ...(rank != null
          ? [tr(language, `Rank: #${rank}`, `র‍্যাঙ্ক: ${rank}তম`)]
          : []),
        tr(language, 'Join me on MaxBird!', 'MaxBird অ্যাপে আমার সাথে যুক্ত হও!'),
      ]
      void shareText(lines.join('\n'))
    } else {
      const lines = [
        tr(
          language,
          `Subject: ${selectedSubjectName}${userRank != null ? ` | My Rank: #${userRank}` : ''}${userMarks != null ? ` (Score: ${userMarks}%)` : ''}`,
          `বিষয়: ${selectedSubjectName}${userRank != null ? ` | আমার মেধা র‍্যাঙ্ক: ${userRank}তম` : ''}${userMarks != null ? ` (প্রাপ্ত নম্বর: ${userMarks}%)` : ''}`,
        ),
        tr(language, 'From MaxBird.', 'MaxBird অ্যাপ থেকে।'),
      ]
      void shareText(lines.join('\n'))
    }
  }

  const refresh = () => {
    void reportQuery.refetch()
    void trendQuery.refetch()
    // Android refreshData reloads leaderboard page 1, not every loaded page.
    if (tab === 'leaderboard') {
      void queryClient.resetQueries({
        queryKey: ['leaderboard', selectedProgram.id, effectivePhaseId, selectedSubjectId],
      })
    }
  }

  if (!selectedProgram) {
    return (
      <section className="surface rounded-[1.75rem] p-6 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-8">
        <Trophy className="mx-auto text-[#0284C7]" size={38} />
        <h2 className="font-display mt-4 break-words text-xl font-extrabold leading-tight sm:text-2xl">
          {tr(language, 'Report Card', 'রিপোর্ট কার্ড')}
        </h2>
        <p className="muted mx-auto mt-2 max-w-xl">
          {programsQuery.isLoading || commerceQuery.isLoading
            ? tr(language, 'Loading your active courses…', 'আপনার চালু কোর্স লোড হচ্ছে…')
            : tr(
                language,
                'No active course found for report card.',
                'রিপোর্ট কার্ড দেখার জন্য কোনো সক্রিয় কোর্স পাওয়া যায়নি।',
              )}
        </p>
      </section>
    )
  }

  const classComp = report?.learning_progress?.class_completion
  const examProg = report?.learning_progress?.chapter_exam_score
  const derivedPercent = (
    percentage?: number | null,
    obtained?: number | null,
    total?: number | null,
  ): number | null =>
    percentage ??
    (obtained != null && total != null && total > 0
      ? Math.trunc((obtained / total) * 100)
      : null)
  const activity = report?.learning_activity_summary
  const subjectGroups = report?.subject_wise_performance?.groups ?? []
  const totalScore = report?.performance_report?.total_score?.percentage
  const classRank = report?.performance_report?.class_rank

  const gauge = (value: number | null, color: string) => {
    const radius = 34
    const circumference = 2 * Math.PI * radius
    const arc = circumference * 0.75
    const filled = value == null ? 0 : (Math.min(100, Math.max(0, value)) / 100) * arc
    return (
      <div className="relative mx-auto h-24 w-24">
        <svg className="h-full w-full -rotate-[225deg]" viewBox="0 0 80 80">
          <circle cx="40" cy="40" fill="none" r={radius} stroke={color} strokeDasharray={`${arc} ${circumference}`} strokeLinecap="round" strokeOpacity="0.18" strokeWidth="8" />
          <circle cx="40" cy="40" fill="none" r={radius} stroke={color} strokeDasharray={`${filled} ${circumference}`} strokeLinecap="round" strokeWidth="8" />
        </svg>
        <span className="font-display absolute inset-0 grid place-items-center text-lg font-extrabold">
          {percent(value)}
        </span>
      </div>
    )
  }

  const leaderboardRow = (item: LeaderboardUserItem, index: number) => {
    const itemUserId = effectiveLeaderboardUserId(item)
    const isMe = Boolean(itemUserId && itemUserId === userId)
    const avatar = effectiveLeaderboardAvatar(item)
    const name = effectiveLeaderboardName(item, language)
    const school = effectiveLeaderboardCollege(item)
    return (
      <article
        className={`surface flex min-w-0 items-center gap-2.5 rounded-[1.25rem] p-3 shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:gap-4 sm:p-4 ${
          isMe ? '!border-[#0284C7] bg-sky-500/10' : ''
        } ${canViewProfiles ? 'cursor-pointer transition duration-200 hover:-translate-y-0.5 hover:border-sky-500/35 hover:shadow-[0_16px_38px_rgb(15_23_42/0.11)] active:scale-[0.99]' : ''}`}
        key={`${itemUserId || item.rank || index}-${index}`}
        onClick={canViewProfiles ? () => openProfile(item) : undefined}
        onKeyDown={
          canViewProfiles
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  openProfile(item)
                }
              }
            : undefined
        }
        role={canViewProfiles ? 'button' : undefined}
        tabIndex={canViewProfiles ? 0 : undefined}
      >
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sky-500/12 font-display text-[13px] font-extrabold text-[#0284C7] sm:h-10 sm:w-10 sm:text-sm">
          {item.rank != null ? num(item.rank) : '—'}
        </span>
        {avatar ? (
          <img decoding="async" alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" loading="lazy" src={formatAvatarUrl(avatar, item.name)} />
        ) : (
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-500/12 text-[#0284C7]">
            <UserRound size={20} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-extrabold">{name}</p>
          {school && <p className="muted truncate text-sm">{school}</p>}
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-xl bg-sky-500/12 px-2.5 py-1.5 font-display text-sm font-extrabold text-[#0284C7] sm:px-3 sm:text-base">
          {num(effectiveLeaderboardScore(item))}%
        </span>
      </article>
    )
  }

  const podiumColumn = (item: LeaderboardUserItem | undefined, place: 1 | 2 | 3) => {
    if (!item) return <div className="flex-1" />
    const avatar = effectiveLeaderboardAvatar(item)
    const name = effectiveLeaderboardName(item, language)
    const school = effectiveLeaderboardCollege(item)
    const badge = tr(
      language,
      place === 1 ? '1st' : place === 2 ? '2nd' : '3rd',
      place === 1 ? '১ম' : place === 2 ? '২য়' : '৩য়',
    )
    const winner = place === 1
    const inner = (
      <>
        {winner && <Crown className="mx-auto mb-1 text-amber-500" size={26} />}
        {avatar ? (
          <img decoding="async" alt="" className={`mx-auto rounded-full object-cover ${winner ? 'h-16 w-16 shrink-0 sm:h-20 sm:w-20 ring-4 ring-amber-400/50' : 'h-16 w-16'}`} loading="lazy" src={formatAvatarUrl(avatar, item.name)} />
        ) : (
          <span className={`mx-auto grid place-items-center rounded-full bg-sky-500/12 text-[#0284C7] ${winner ? 'h-16 w-16 shrink-0 sm:h-20 sm:w-20' : 'h-16 w-16'}`}>
            <UserRound size={winner ? 34 : 28} />
          </span>
        )}
        <p className={`mt-2 truncate font-extrabold ${winner ? 'text-base' : 'text-sm'}`}>{name}</p>
        {school && <p className="muted truncate text-xs">{school}</p>}
        <p className="font-display mt-1 font-extrabold text-[#0284C7]">
          {num(effectiveLeaderboardScore(item))}%
        </p>
        <span className={`mt-2 inline-block max-w-full whitespace-nowrap rounded-t-xl px-3 py-1.5 font-display font-extrabold text-white sm:px-4 sm:py-2 ${winner ? 'bg-amber-500 text-xl' : 'bg-[#8B5CF6]'}`}>
          {badge}
        </span>
      </>
    )
    const className2 = `min-w-0 flex-1 rounded-[1.5rem] p-2.5 text-center sm:p-4 ${winner ? 'surface shadow-[0_16px_38px_rgb(15_23_42/0.12)]' : ''} ${canViewProfiles ? 'cursor-pointer transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_34px_rgb(15_23_42/0.10)] active:scale-[0.99]' : ''}`
    return canViewProfiles ? (
      <button className={className2} onClick={() => openProfile(item)} type="button">
        {inner}
      </button>
    ) : (
      <div className={className2}>{inner}</div>
    )
  }

  return (
    <section className="min-w-0 space-y-4 sm:space-y-5">
      <div className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#1E3A8A] p-5 text-white shadow-[0_20px_50px_rgb(8_47_73/0.28)] sm:p-6 lg:p-7">
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="font-display break-words text-2xl font-extrabold leading-tight sm:text-[28px]">
              {tab === 'overview'
                ? tr(language, 'Report Card', 'রিপোর্ট কার্ড')
                : tr(language, 'Leaderboard', 'লিডারবোর্ড')}
            </h2>
            <p className="mt-1 line-clamp-2 break-words text-sm font-semibold leading-snug text-white/70 sm:text-[15px]">{programTitle(selectedProgram)}</p>
          </div>
          <div className="flex items-center gap-2">
            {activePrograms.length > 1 && (
              <select
                aria-label={tr(language, 'Course', 'কোর্স')}
                className="input !w-auto max-w-[11rem] truncate !border-white/20 !bg-white/95 !px-3 !py-2.5 text-sm text-slate-900 sm:max-w-[14rem]"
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
            )}
            <button
              aria-label={tr(language, 'Refresh', 'রিফ্রেশ')}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-white/25 active:scale-95"
              onClick={refresh}
              type="button"
            >
              <RefreshCw size={19} />
            </button>
            <button
              aria-label={tr(language, 'Share', 'শেয়ার')}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-white/25 active:scale-95"
              onClick={shareCurrentTab}
              type="button"
            >
              <Share2 size={19} />
            </button>
          </div>
        </div>
      </div>

      {/* Quarter switcher chips */}
      {phases.length > 0 && (
        <div className="-mx-2 flex snap-x gap-2 overflow-x-auto scroll-px-2 px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden gap-2.5">
          {phases.map((phase) => {
            const selected = phase.id === effectivePhaseId
            const isActive = phase.is_current === true || phase.status?.toUpperCase() === 'ACTIVE'
            const isCompleted = phase.status?.toUpperCase() === 'COMPLETED'
            return (
              <button
                className={`max-w-[16rem] shrink-0 snap-start rounded-2xl border px-4 py-2.5 text-left shadow-[0_8px_24px_rgb(15_23_42/0.07)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_32px_rgb(15_23_42/0.11)] active:scale-[0.98] ${
                  selected
                    ? 'border-[#3B82F6] bg-[#1E3A8A] text-white'
                    : 'surface hover:-translate-y-0.5'
                }`}
                key={phase.id}
                onClick={() => setSelectedPhaseId(phase.id)}
                type="button"
              >
                <span className="flex min-w-0 items-center gap-2 truncate font-bold leading-snug">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      isActive ? 'bg-emerald-500' : isCompleted ? 'bg-[#3B82F6]' : 'bg-slate-400'
                    }`}
                  />
                  {phase.title || tr(language, 'Quarter', 'কোয়ার্টার')}
                </span>
                {phase.course_progress_percentage != null && phase.course_progress_percentage > 0 && (
                  <span className={`mt-0.5 block text-xs font-semibold ${selected ? 'text-sky-300' : 'muted'}`}>
                    {tr(
                      language,
                      `Progress: ${Math.trunc(phase.course_progress_percentage)}%`,
                      `অগ্রগতি: ${num(Math.trunc(phase.course_progress_percentage))}%`,
                    )}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}

      {/* Tab switcher */}
      <div className="surface grid grid-cols-2 gap-1 rounded-[1.25rem] p-1 shadow-[0_10px_30px_rgb(15_23_42/0.06)]" role="tablist">
        {(
          [
            { id: 'overview', en: 'Overview', bn: 'রেজাল্ট', Icon: FileText },
            { id: 'leaderboard', en: 'Leaderboard', bn: 'লিডারবোর্ড', Icon: Medal },
          ] as const
        ).map(({ id, en, bn, Icon }) => (
          <button
            aria-selected={tab === id}
            className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-2xl px-2 py-2.5 text-sm font-extrabold leading-tight transition duration-200 active:scale-[0.98] sm:gap-2 sm:px-4 sm:py-3 sm:text-base ${
              tab === id ? 'bg-[#1E3A8A] text-white shadow-md shadow-sky-950/20' : 'muted hover:bg-sky-500/10'
            }`}
            key={id}
            onClick={() => setTab(id)}
            role="tab"
            type="button"
          >
            <Icon size={18} />
            {tr(language, en, bn)}
          </button>
        ))}
      </div>

      {tab === 'overview' ? (
        <>
          {reportQuery.isLoading ? (
            <div className="surface rounded-[1.75rem] p-6 text-center font-bold shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-8">
              {tr(language, 'Loading report…', 'রিপোর্ট লোড হচ্ছে…')}
            </div>
          ) : (
            <>
              {!report && (
                <p className="surface break-words rounded-[1.5rem] p-4 text-center font-bold leading-relaxed shadow-[0_10px_30px_rgb(15_23_42/0.06)]">
                  {tr(
                    language,
                    'Report data for this quarter is not available yet.',
                    'এই কোয়ার্টারের রিপোর্ট ডেটা এখনো পাওয়া যায়নি।',
                  )}
                </p>
              )}
              {/* Performance report banner */}
              <div className="overflow-hidden rounded-[1.75rem] bg-gradient-to-r from-[#0F172A] via-[#1E293B] to-[#1E3A8A] p-5 text-white shadow-[0_18px_45px_rgb(8_47_73/0.24)] sm:p-6 lg:p-7">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/20 px-2.5 py-1 text-xs font-extrabold text-amber-300">
                  <Trophy size={14} />
                  {tr(language, 'Performance Report', 'পারফরম্যান্স রিপোর্ট')}
                </span>
                <p className="mt-4 text-sm font-semibold text-slate-400">
                  {tr(language, 'Total Score', 'সর্বমোট স্কোর')}
                </p>
                <p className="font-display text-4xl font-extrabold leading-none sm:text-5xl">{percent(totalScore)}</p>
                {classRank?.rank != null && classRank.rank > 0 && (
                  <p className="mt-2 inline-flex items-center gap-1.5 font-bold text-sky-400">
                    <Trophy size={16} />
                    {tr(
                      language,
                      `Rank: #${classRank.rank}${classRank.total_students != null ? ` (of ${classRank.total_students})` : ''}`,
                      `মেধা র‍্যাঙ্ক: ${num(classRank.rank)}তম ${classRank.total_students != null ? `(${num(classRank.total_students)} জনের মধ্যে)` : ''}`,
                    )}
                  </p>
                )}
              </div>

              {/* Learning progress */}
              <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
                <div className="surface rounded-[1.5rem] p-5 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)] sm:p-6">
                  <p className="mb-3 text-left text-sm font-extrabold">
                    {tr(language, 'Classes', 'ক্লাস কমপ্লিশন')}
                  </p>
                  {gauge(
                    derivedPercent(classComp?.percentage, classComp?.attended_classes, classComp?.total_classes),
                    '#3B82F6',
                  )}
                  <p className="font-display mt-2 text-lg font-extrabold">
                    {classComp?.attended_classes != null ? num(classComp.attended_classes) : '—'}/
                    {classComp?.total_classes != null ? num(classComp.total_classes) : '—'}
                  </p>
                  <p className="muted text-sm font-semibold">{tr(language, 'Attended', 'উপস্থিতি সংখ্যা')}</p>
                </div>
                <div className="surface rounded-[1.5rem] p-5 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)] sm:p-6">
                  <p className="mb-3 text-left text-sm font-extrabold">
                    {tr(language, 'Exams', 'চ্যাপ্টার এক্সাম')}
                  </p>
                  {gauge(
                    derivedPercent(examProg?.percentage, examProg?.obtained, examProg?.total),
                    '#10B981',
                  )}
                  <p className="font-display mt-2 text-lg font-extrabold">
                    {examProg?.obtained != null ? num(examProg.obtained) : '—'}/
                    {examProg?.total != null ? num(examProg.total) : '—'}
                  </p>
                  <p className="muted text-sm font-semibold">{tr(language, 'Marks Obtained', 'প্রাপ্ত মোট নম্বর')}</p>
                </div>
              </div>

              {/* Learning activity */}
              <div>
                <h3 className="font-display mb-3 text-lg font-extrabold">
                  {tr(language, 'Learning Activity', 'লার্নিং এক্টিভিটি')}
                </h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
                  <div className="surface min-w-0 rounded-[1.25rem] p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)]">
                    <CheckCircle2 className="text-amber-600" />
                    <p className="font-display mt-2 break-words text-xl font-extrabold leading-tight sm:text-2xl">
                      {activity?.practice_quiz_attempted != null
                        ? tr(language, `${activity.practice_quiz_attempted}`, `${num(activity.practice_quiz_attempted)}টি`)
                        : '—'}
                    </p>
                    <p className="muted break-words text-[13px] font-bold leading-snug sm:text-sm">{tr(language, 'Quizzes Attempted', 'প্র্যাকটিস কুইজ দিয়েছো')}</p>
                  </div>
                  <div className="surface min-w-0 rounded-[1.25rem] p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)]">
                    <BookOpen className="text-[#7C3AED]" />
                    <p className="font-display mt-2 break-words text-xl font-extrabold leading-tight sm:text-2xl">
                      {activity?.learning_resource_viewed != null
                        ? tr(language, `${activity.learning_resource_viewed}`, `${num(activity.learning_resource_viewed)}টি`)
                        : '—'}
                    </p>
                    <p className="muted break-words text-[13px] font-bold leading-snug sm:text-sm">{tr(language, 'Resources Viewed', 'লার্নিং রিসোর্স দেখেছো')}</p>
                  </div>
                  {activity?.animated_lessons_watched != null && activity.animated_lessons_watched > 0 && (
                    <div className="surface min-w-0 rounded-[1.25rem] p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)]">
                      <PlayCircle className="text-pink-600" />
                      <p className="font-display mt-2 break-words text-xl font-extrabold leading-tight sm:text-2xl">
                        {tr(language, `${activity.animated_lessons_watched}`, `${num(activity.animated_lessons_watched)}টি`)}
                      </p>
                      <p className="muted break-words text-[13px] font-bold leading-snug sm:text-sm">{tr(language, 'Animated Watched', 'অ্যানিমেটেড লেসন দেখেছো')}</p>
                    </div>
                  )}
                </div>
              </div>

              {/* Performance trend */}
              <div className="surface rounded-[1.75rem] p-5 shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-6 lg:p-7">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="font-display break-words text-lg font-extrabold leading-tight sm:text-xl">
                      {tr(language, 'Performance Trend', 'পারফরম্যান্স ট্রেন্ড')}
                    </h3>
                    {trendQuery.data?.summary?.current_average != null && (
                      <p className="font-bold text-[#0284C7]">
                        {tr(
                          language,
                          `Current Avg: ${trendQuery.data.summary.current_average}%`,
                          `বর্তমান গড়: ${num(trendQuery.data.summary.current_average)}%`,
                        )}
                      </p>
                    )}
                  </div>
                  <div className="flex max-w-full shrink-0 gap-1 overflow-x-auto rounded-xl bg-sky-500/10 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    {METRICS.map((item) => (
                      <button
                        className={`shrink-0 whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-extrabold leading-tight transition duration-200 active:scale-[0.97] ${
                          metric === item.id ? 'bg-[#1E3A8A] text-white' : 'muted'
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
                  <p className="muted mt-8 text-center font-bold">
                    {tr(language, 'Loading trend…', 'ধারা লোড হচ্ছে…')}
                  </p>
                ) : trendPoints.length ? (
                  <>
                    <svg className="mt-6 h-44 w-full" preserveAspectRatio="none" viewBox="0 0 600 180">
                      {[0, 0.5, 1].map((ratio) => (
                        <line key={ratio} stroke="currentColor" strokeDasharray="6 6" strokeOpacity="0.15" x1="0" x2="600" y1={170 - ratio * 160} y2={170 - ratio * 160} />
                      ))}
                      <polyline
                        fill="none"
                        points={trendPoints
                          .map((point, index) => {
                            const x = trendPoints.length === 1 ? 300 : (index / (trendPoints.length - 1)) * 580 + 10
                            const y = 170 - (Math.min(100, Math.max(0, point)) / 100) * 160
                            return `${x},${y}`
                          })
                          .join(' ')}
                        stroke="#0284C7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="3"
                        vectorEffect="non-scaling-stroke"
                      />
                      {trendPoints.map((point, index) => {
                        const x = trendPoints.length === 1 ? 300 : (index / (trendPoints.length - 1)) * 580 + 10
                        const y = 170 - (Math.min(100, Math.max(0, point)) / 100) * 160
                        return <circle cx={x} cy={y} fill="#2563EB" key={index} r="4" stroke="#fff" strokeWidth="2" />
                      })}
                    </svg>
                    <div className="muted flex justify-between gap-1 text-[11px] font-bold sm:gap-2 sm:text-xs">
                      {(trendLabels.length > 8
                        ? trendLabels.filter((_, index) => index % 2 === 0 || index === trendLabels.length - 1)
                        : trendLabels
                      ).map((label, index) => (
                        <span className="min-w-0 flex-1 truncate text-center" key={`${label}-${index}`}>{label}</span>
                      ))}
                    </div>
                    <p className="muted mt-3 break-words text-sm font-semibold leading-relaxed">
                      {trendPoints.map((point) => `${num(Math.round(point))}%`).join(' • ')}
                    </p>
                  </>
                ) : (
                  <p className="muted mt-8 text-center font-bold">
                    {tr(language, 'No trend data was returned for this metric.', 'এই মাপকাঠির জন্য কোনো ধারার তথ্য পাওয়া যায়নি।')}
                  </p>
                )}
              </div>

              {/* Subject-wise performance */}
              <div>
                <h3 className="font-display mb-3 break-words text-lg font-extrabold leading-tight sm:text-xl">
                  {tr(language, 'Subject Performance', 'বিষয়ভিত্তিক পারফরম্যান্স')}
                </h3>
                {subjectGroups.length === 0 ? (
                  <p className="surface muted break-words rounded-[1.5rem] p-6 text-center font-bold leading-relaxed shadow-[0_10px_30px_rgb(15_23_42/0.06)]">
                    {tr(language, 'No subject performance data found', 'কোনো বিষয়ভিত্তিক তথ্য পাওয়া যায়নি')}
                  </p>
                ) : (
                  <div className="space-y-5">
                    {subjectGroups.map((group, groupIndex) => (
                      <div key={`${group.performance_level ?? 'group'}-${groupIndex}`}>
                        <div className="mb-3 flex items-center gap-3">
                          <span className="max-w-full break-words rounded-lg bg-sky-500/12 px-3 py-1 text-sm font-extrabold leading-snug text-[#0284C7] sm:text-base">
                            {group.label || tr(language, 'Performance', 'পারফরম্যান্স')}
                          </span>
                          <span className="muted break-words text-[13px] font-bold leading-snug sm:text-sm">
                            {tr(
                              language,
                              `${group.subjects?.length ?? 0} subjects`,
                              `${num(group.subjects?.length ?? 0)}টি বিষয়`,
                            )}
                          </span>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          {(group.subjects ?? []).map((subject, index) => {
                            const key = `${groupIndex}-${subject.subject_id ?? subject.title ?? index}`
                            const expanded = expandedSubjects.has(key)
                            return (
                              <article className="surface min-w-0 rounded-[1.5rem] p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:border-sky-500/30 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)] sm:p-5" key={key}>
                                <button
                                  aria-expanded={expanded}
                                  aria-label={expanded ? tr(language, 'Collapse', 'সংকুচিত করুন') : tr(language, 'Expand', 'বিস্তারিত দেখুন')}
                                  className="flex w-full min-w-0 items-center gap-3 rounded-xl text-left"
                                  onClick={() =>
                                    setExpandedSubjects((current) => {
                                      const next = new Set(current)
                                      if (next.has(key)) next.delete(key)
                                      else next.add(key)
                                      return next
                                    })
                                  }
                                  type="button"
                                >
                                  {subject.icon ? (
                                    <img decoding="async" alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" loading="lazy" src={subject.icon} />
                                  ) : (
                                    <span
                                      className="grid h-11 w-11 shrink-0 place-items-center rounded-xl font-display font-extrabold text-white"
                                      style={{ backgroundColor: subject.color_code?.startsWith('#') ? subject.color_code : '#0284C7' }}
                                    >
                                      {subject.title?.slice(0, 1) || tr(language, 'S', 'ব')}
                                    </span>
                                  )}
                                  <span className="min-w-0 flex-1">
                                    <span className="flex flex-wrap items-center gap-2 font-extrabold">
                                      {subject.title || tr(language, 'Subject', 'বিষয়')}
                                      {subject.is_topper && (
                                        <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-extrabold leading-tight text-amber-600">
                                          {tr(language, 'Topper 👑', 'টপার 👑')}
                                        </span>
                                      )}
                                    </span>
                                    <span className="muted block break-words text-[13px] font-semibold leading-snug sm:text-sm">
                                      {tr(
                                        language,
                                        `Yours: ${subject.student_avg_score != null ? `${subject.student_avg_score}%` : '—'}`,
                                        `তোমার: ${subject.student_avg_score != null ? `${num(subject.student_avg_score)}%` : '—'}`,
                                      )}
                                      {' • '}
                                      {tr(
                                        language,
                                        `Topper: ${subject.topper_score != null ? `${subject.topper_score}%` : '—'}`,
                                        `টপার: ${subject.topper_score != null ? `${num(subject.topper_score)}%` : '—'}`,
                                      )}
                                    </span>
                                  </span>
                                  {expanded ? <ChevronUp className="muted shrink-0" /> : <ChevronDown className="muted shrink-0" />}
                                </button>
                                <div className="mt-3 space-y-2">
                                  {(
                                    [
                                      [subject.student_avg_score, 'from-[#0284C7] to-[#10B981]'],
                                      [subject.topper_score, 'from-amber-500 to-amber-400'],
                                    ] as const
                                  ).map(([value, gradient], barIndex) => (
                                    <div className="h-2 overflow-hidden rounded-full bg-slate-500/15" key={barIndex}>
                                      <div
                                        className={`h-full rounded-full bg-gradient-to-r ${gradient}`}
                                        style={{ width: `${Math.min(100, Math.max(0, value ?? 0))}%` }}
                                      />
                                    </div>
                                  ))}
                                </div>
                                {expanded && (
                                  <dl className="mt-4 space-y-2 text-sm">
                                    <div className="flex justify-between gap-4">
                                      <dt className="muted font-semibold">{tr(language, 'Live Classes Completed', 'লাইভ ক্লাস সম্পন্ন')}</dt>
                                      <dd className="font-extrabold">
                                        {subject.completed_live_class != null ? num(subject.completed_live_class) : '—'}/
                                        {subject.total_live_class != null ? num(subject.total_live_class) : '—'}
                                        {language === 'bn' ? 'টি' : ''}
                                      </dd>
                                    </div>
                                    <div className="flex justify-between gap-4">
                                      <dt className="muted font-semibold">{tr(language, 'Chapter Exam Score', 'চ্যাপ্টার এক্সাম নম্বর')}</dt>
                                      <dd className="font-extrabold">
                                        {subject.total_obtained_score != null ? num(subject.total_obtained_score) : '—'}/
                                        {subject.total_exam_score != null ? num(subject.total_exam_score) : '—'}
                                      </dd>
                                    </div>
                                  </dl>
                                )}
                              </article>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          {/* Subject picker chips */}
          <div className="-mx-2 flex snap-x gap-2 overflow-x-auto scroll-px-2 px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {subjects.map((subject) => {
              const code = subject.code ?? ''
              const selected = code === selectedSubjectId
              return (
                <button
                  className={`flex max-w-[15rem] shrink-0 snap-start items-center gap-2 truncate whitespace-nowrap rounded-full border px-4 py-2 text-sm font-extrabold leading-tight shadow-[0_8px_24px_rgb(15_23_42/0.07)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_32px_rgb(15_23_42/0.11)] active:scale-[0.98] sm:text-base ${
                    selected ? 'border-transparent text-white' : 'surface hover:-translate-y-0.5'
                  }`}
                  key={code || subject.display_bn}
                  onClick={() => setSelectedSubjectId(code)}
                  style={
                    selected
                      ? { backgroundColor: subject.color_code?.startsWith('#') ? subject.color_code : '#0284C7' }
                      : undefined
                  }
                  type="button"
                >
                  {code === 'ALL' && <BarChart3 size={16} />}
                  {subject.display_bn || subject.code || tr(language, 'Subject', 'বিষয়')}
                </button>
              )
            })}
          </div>

          {/* Search */}
          <label className="surface flex min-w-0 items-center gap-3 rounded-2xl px-4 py-3 shadow-[0_10px_30px_rgb(15_23_42/0.06)] ring-sky-500/35 transition duration-200 focus-within:ring-2">
            <Search className={`shrink-0 ${search ? 'text-[#2563EB]' : 'muted'}`} size={19} />
            <input
              className="min-w-0 flex-1 bg-transparent font-semibold outline-none"
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tr(language, 'Search by name, phone, or college...', 'নাম, মোবাইল বা কলেজ দিয়ে খুঁজুন...')}
              value={search}
            />
            {search && (
              <button
                aria-label={tr(language, 'Clear', 'মুছুন')}
                className="muted shrink-0"
                onClick={() => setSearch('')}
                type="button"
              >
                <X size={19} />
              </button>
            )}
          </label>

          {leaderboardQuery.isLoading && !leaderboardQuery.data ? (
            <div className="surface rounded-[1.75rem] p-6 text-center font-bold shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-8">
              {tr(language, 'Loading leaderboard…', 'লিডারবোর্ড লোড হচ্ছে…')}
            </div>
          ) : searching ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="rounded-lg bg-sky-500/12 px-2.5 py-1 text-xs font-extrabold text-[#0284C7]">
                    {tr(language, 'Live Search', 'ডাটাবেজ সার্চ')}
                  </span>
                  <span className="font-bold">
                    {tr(
                      language,
                      `Results (${filteredLeaderboard.length})`,
                      `ফলাফল (${num(filteredLeaderboard.length)} জন)`,
                    )}
                  </span>
                </div>
                {isSearching && (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-sky-500/30 border-t-[#2563EB]" />
                )}
              </div>
              {filteredLeaderboard.length ? (
                <div className="space-y-2.5">
                  {filteredLeaderboard.map((item, index) => leaderboardRow(item, index))}
                </div>
              ) : (
                !isSearching && (
                  <div className="surface rounded-[1.75rem] p-6 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-8">
                    <SearchX className="muted mx-auto" size={44} />
                    <p className="mt-3 font-bold">
                      {tr(
                        language,
                        `No account found for "${search.trim()}"`,
                        `"${search.trim()}" দিয়ে কোনো অ্যাকাউন্ট পাওয়া যায়নি`,
                      )}
                    </p>
                    <p className="muted mt-1 text-sm">
                      {tr(
                        language,
                        'Check spelling or try searching with a phone number',
                        'নামের বানান যাচাই করুন অথবা মোবাইল নম্বর দিয়ে চেষ্টা করুন',
                      )}
                    </p>
                  </div>
                )
              )}
            </>
          ) : filteredLeaderboard.length ? (
            <>
              <div className="surface rounded-[1.75rem] p-3.5 shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-6">
                <h3 className="font-display mb-4 text-center text-lg font-extrabold">
                  {tr(language, '🏆 Top 3 Students', '🏆 শীর্ষ ৩ মেধাবী শিক্ষার্থী')}
                </h3>
                <div className="flex items-end gap-1.5 sm:gap-4">
                  {podiumColumn(filteredLeaderboard[1], 2)}
                  {podiumColumn(filteredLeaderboard[0], 1)}
                  {podiumColumn(filteredLeaderboard[2], 3)}
                </div>
              </div>
              {filteredLeaderboard.length > 3 && (
                <>
                  <h3 className="font-display break-words text-base font-extrabold leading-tight sm:text-lg">
                    {tr(
                      language,
                      `Top Students (${filteredLeaderboard.length})`,
                      `অন্যান্য শীর্ষ শিক্ষার্থী (${num(filteredLeaderboard.length)} জন)`,
                    )}
                  </h3>
                  <div className="space-y-2.5">
                    {filteredLeaderboard.slice(3).map((item, index) => leaderboardRow(item, index + 3))}
                  </div>
                </>
              )}
              <div ref={sentinelRef} />
              {leaderboardQuery.isFetchingNextPage && (
                <p className="muted flex items-center justify-center gap-2.5 py-2 font-semibold">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-sky-500/30 border-t-[#2563EB]" />
                  {tr(language, 'Loading more...', 'আরও লোড হচ্ছে...')}
                </p>
              )}
            </>
          ) : (
            <div className="surface rounded-[1.75rem] p-6 text-center shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-8">
              <SearchX className="muted mx-auto" size={44} />
              <p className="muted mt-3 font-bold">
                {tr(
                  language,
                  'No leaderboard data for this subject yet',
                  'এই বিষয়ের জন্য এখনো লিডারবোর্ড ডেটা পাওয়া যায়নি',
                )}
              </p>
            </div>
          )}

          {/* Sticky my-rank bar (Android bottomBar) */}
          {leaderboardQuery.data && (
            <div
              className={`sticky bottom-[calc(5.625rem+env(safe-area-inset-bottom))] z-20 flex min-w-0 items-center gap-2.5 rounded-[1.5rem] border border-white/10 bg-[#0F172A] p-3.5 text-white shadow-[0_20px_50px_rgb(2_12_27/0.38)] transition duration-200 sm:gap-3 sm:p-4 lg:bottom-4 ${
                canViewProfiles ? 'cursor-pointer' : ''
              }`}
              onClick={canViewProfiles ? openMyProfile : undefined}
              onKeyDown={
                canViewProfiles
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        openMyProfile()
                      }
                    }
                  : undefined
              }
              role={canViewProfiles ? 'button' : undefined}
              tabIndex={canViewProfiles ? 0 : undefined}
            >
              {profile?.avatar ? (
                <img decoding="async" alt="" className="h-11 w-11 shrink-0 rounded-full border-2 border-sky-400 object-cover" src={formatAvatarUrl(profile.avatar, profile.first_name)} />
              ) : (
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-sky-400 bg-slate-800">
                  <UserRound size={20} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-display font-extrabold">
                  {tr(
                    language,
                    `Your Rank: ${userRank != null ? `#${userRank}` : '—'}`,
                    `তোমার র‍্যাঙ্ক: ${userRank != null ? `${num(userRank)}তম` : '—'}`,
                  )}
                </p>
                <p className="truncate text-sm font-semibold text-slate-400">
                  {tr(
                    language,
                    `Score: ${userMarks != null ? `${userMarks}%` : '—'}`,
                    `প্রাপ্ত নম্বর: ${userMarks != null ? `${num(userMarks)}%` : '—'}`,
                  )}
                </p>
              </div>
              <button
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#2563EB] px-3 py-2 text-sm font-extrabold leading-tight shadow-md shadow-blue-950/30 transition duration-200 hover:-translate-y-0.5 hover:bg-[#1D4ED8] active:scale-[0.97] sm:px-4 sm:text-base"
                onClick={(event) => {
                  event.stopPropagation()
                  const lines = [
                    tr(language, `Subject: ${selectedSubjectName}`, `বিষয়: ${selectedSubjectName}`),
                    ...(userRank != null
                      ? [tr(language, `My Merit Rank: #${userRank}`, `আমার জাতীয় মেধা র‍্যাঙ্ক: ${userRank}তম`)]
                      : []),
                    ...(userMarks != null
                      ? [tr(language, `Score: ${userMarks}%`, `প্রাপ্ত নম্বর: ${userMarks}%`)]
                      : []),
                    tr(language, 'Join live classes on MaxBird!', 'MaxBird লাইভ ক্লাসে অংশ নাও!'),
                  ]
                  void shareText(lines.join('\n'))
                }}
                type="button"
              >
                <Share2 size={16} />
                {tr(language, 'Share', 'শেয়ার')}
              </button>
            </div>
          )}
        </>
      )}

      {canViewProfiles && selectedStudent && (
        <StudentProfileDialog
          canViewProfiles={canViewProfiles}
          item={selectedStudent}
          onClose={() => setSelectedStudent(null)}
        />
      )}
    </section>
  )
}
