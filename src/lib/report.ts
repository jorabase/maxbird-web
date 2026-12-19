// Ported from MaxBirdN ReportCardModels.kt, ShikhoApiService.kt analytics
// endpoints and ReportCardViewModel.kt. No dummy scores or fallback ranks.
import { shikhoApi } from './api'
import { db, type LeaderboardStudent } from './db'

export interface QuarterlyReportResponse {
  performance_report?: {
    total_score?: { percentage?: number | null } | null
    class_rank?: { rank?: number | null; total_students?: number | null } | null
  } | null
  learning_progress?: {
    class_completion?: {
      percentage?: number | null
      attended_classes?: number | null
      total_classes?: number | null
    } | null
    chapter_exam_score?: {
      percentage?: number | null
      obtained?: number | null
      total?: number | null
    } | null
  } | null
  subject_wise_performance?: {
    groups?: Array<{
      performance_level?: string | null
      label?: string | null
      subjects?: Array<{
        subject_id?: string | null
        title?: string | null
        student_avg_score?: number | null
        topper_score?: number | null
        is_topper?: boolean | null
        icon?: string | null
        color_code?: string | null
        total_live_class?: number | null
        completed_live_class?: number | null
        total_exam_score?: number | null
        total_obtained_score?: number | null
      }> | null
    }> | null
  } | null
  learning_activity_summary?: {
    animated_lessons_watched?: number | null
    practice_quiz_attempted?: number | null
    learning_resource_viewed?: number | null
  } | null
}

export interface PerformanceTrendResponse {
  metric_type?: string | null
  x_labels?: string[] | null
  current_phase?: {
    phase_id?: string | null
    data_points?: number[] | null
  } | null
  summary?: {
    current_average?: number | null
    compare_average?: number | null
  } | null
}

export interface LeaderboardUserInfo {
  id?: string | null
  _id?: string | null
  user_id?: string | null
  student_id?: string | null
  name?: string | null
  full_name?: string | null
  first_name?: string | null
  last_name?: string | null
  avatar?: string | null
  photo?: string | null
  profile_pic?: string | null
  image?: string | null
  school?: string | null
  college?: string | null
  institution?: string | null
  phone?: string | null
  mobile?: string | null
  district?: string | null
  division?: string | null
  group?: string | null
  study_group?: string | null
  passing_year?: string | null
  roll_no?: string | null
  roll?: string | null
}

export interface LeaderboardUserItem {
  id?: string | null
  _id?: string | null
  user_id?: string | null
  student_id?: string | null
  name?: string | null
  full_name?: string | null
  avatar?: string | null
  photo?: string | null
  school?: string | null
  college?: string | null
  institution?: string | null
  phone?: string | null
  mobile?: string | null
  district?: string | null
  division?: string | null
  group?: string | null
  study_group?: string | null
  passing_year?: string | null
  roll_no?: string | null
  roll?: string | null
  rank?: number | null
  score?: number | null
  marks?: number | null
  total_marks?: number | null
  user?: LeaderboardUserInfo | null
}

export interface LeaderboardRankingResponse {
  user_rank?: number | null
  user_marks?: number | null
  data?: LeaderboardUserItem[] | null
  meta?: Record<string, unknown> | null
}

export function effectiveLeaderboardUserId(item: LeaderboardUserItem): string {
  return (
    item.user_id ||
    item.user?.user_id ||
    item.user?.id ||
    item.user?._id ||
    item.user?.student_id ||
    item.id ||
    item._id ||
    item.student_id ||
    ''
  )
}

export function effectiveLeaderboardName(item: LeaderboardUserItem): string {
  return (
    item.user?.name ||
    item.user?.full_name ||
    [item.user?.first_name, item.user?.last_name].filter(Boolean).join(' ') ||
    item.name ||
    item.full_name ||
    'শিক্ষার্থী'
  )
}

export function effectiveLeaderboardAvatar(item: LeaderboardUserItem): string {
  return (
    item.user?.avatar ||
    item.user?.photo ||
    item.user?.profile_pic ||
    item.user?.image ||
    item.avatar ||
    item.photo ||
    ''
  )
}

export function effectiveLeaderboardCollege(item: LeaderboardUserItem): string {
  return (
    item.user?.college ||
    item.user?.school ||
    item.user?.institution ||
    item.college ||
    item.school ||
    item.institution ||
    ''
  )
}

export function effectiveLeaderboardScore(item: LeaderboardUserItem): number {
  return item.score ?? item.marks ?? 0
}

export async function fetchQuarterlyReport(
  programId: string,
  phaseId: string,
): Promise<QuarterlyReportResponse | null> {
  try {
    return await shikhoApi.analyticsQuarterly<QuarterlyReportResponse>(programId, phaseId)
  } catch {
    return null
  }
}

export async function fetchPerformanceTrend(
  phaseId: string,
  metric: string,
): Promise<PerformanceTrendResponse | null> {
  try {
    const trend = await shikhoApi.analyticsTrend<PerformanceTrendResponse>(phaseId, metric)
    return trend.current_phase?.data_points?.length ? trend : null
  } catch {
    return null
  }
}

async function cacheLeaderboard(
  items: LeaderboardUserItem[],
  programId: string,
  phaseId: string,
  subjectId: string,
) {
  if (!items.length) return
  const now = Date.now()
  const entities: LeaderboardStudent[] = items.map((item, index) => {
    const userId = effectiveLeaderboardUserId(item)
    return {
      id: `${programId}_${phaseId}_${subjectId}_${userId || item.rank || index}`,
      programId,
      phaseId,
      subjectId,
      rank: item.rank ?? index + 1,
      score: effectiveLeaderboardScore(item),
      userId,
      name: effectiveLeaderboardName(item),
      phone: item.user?.phone || item.user?.mobile || item.phone || item.mobile || null,
      avatar: effectiveLeaderboardAvatar(item) || null,
      college: effectiveLeaderboardCollege(item) || null,
      district: item.user?.district || item.district || null,
      division: item.user?.division || item.division || null,
      studyGroup: item.user?.study_group || item.user?.group || item.study_group || item.group || null,
      passingYear: item.user?.passing_year || item.passing_year || null,
      roll: item.user?.roll_no || item.user?.roll || item.roll_no || item.roll || null,
      updatedAt: now,
    }
  })
  await db.leaderboardStudents.bulkPut(entities).catch(() => undefined)
}

async function cachedLeaderboard(
  programId: string,
  phaseId: string,
  subjectId: string,
  limit: number,
  offset: number,
): Promise<LeaderboardUserItem[]> {
  const all = await db.leaderboardStudents.toArray().catch(() => [])
  const rows = all
    .filter(
      (row) => row.programId === programId && row.phaseId === phaseId && row.subjectId === subjectId,
    )
    .sort((first, second) => first.rank - second.rank)
    .slice(offset, offset + limit)
  return rows.map((row) => ({
    user_id: row.userId,
    name: row.name,
    avatar: row.avatar,
    college: row.college,
    district: row.district,
    division: row.division,
    study_group: row.studyGroup,
    passing_year: row.passingYear,
    roll: row.roll,
    rank: row.rank,
    score: row.score,
  }))
}

export async function fetchLeaderboard(input: {
  programId: string
  phaseId: string
  subjectId: string
  offset?: number
  limit?: number
}): Promise<LeaderboardRankingResponse> {
  const isAll = input.subjectId.toUpperCase() === 'ALL' || !input.subjectId.trim()
  const targetSubjectCode = isAll ? '' : input.subjectId
  const dbSubjectKey = isAll ? 'all' : input.subjectId
  const offset = input.offset ?? 0
  const limit = input.limit ?? 50
  const request = {
    program_id: input.programId,
    result_type: 'phase',
    identifier: input.phaseId,
    scope: 'national',
    subject_id: targetSubjectCode,
    metric: 'total_score',
    pagination: { limit, offset },
  }

  let response: LeaderboardRankingResponse | null = null
  try {
    response = await shikhoApi.analyticsRankings<LeaderboardRankingResponse>(request)
  } catch {
    response = null
  }
  if ((!response || !response.data?.length) && isAll) {
    try {
      response = await shikhoApi.analyticsRankings<LeaderboardRankingResponse>({
        ...request,
        subject_id: 'all',
      })
    } catch {
      // Keep the first response, matching Android fallback direction.
    }
  }

  let items = response?.data ?? []
  if (!items.length) {
    items = await cachedLeaderboard(input.programId, input.phaseId, dbSubjectKey, limit, offset)
  } else {
    void cacheLeaderboard(items, input.programId, input.phaseId, dbSubjectKey)
  }
  return {
    user_rank: response?.user_rank ?? null,
    user_marks: response?.user_marks ?? null,
    data: items,
    meta: response?.meta ?? null,
  }
}
