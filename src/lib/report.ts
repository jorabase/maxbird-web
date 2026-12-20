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
  dob?: string | null
  gender?: string | null
  district?: string | null
  division?: string | null
  group?: string | null
  study_group?: string | null
  passing_year?: string | null
  batch?: string | null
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
  dob?: string | null
  gender?: string | null
  district?: string | null
  division?: string | null
  group?: string | null
  study_group?: string | null
  batch?: string | null
  passing_year?: string | null
  roll_no?: string | null
  roll?: string | null
  rank?: number | null
  score?: number | null
  marks?: number | null
  total_marks?: number | null
  user?: LeaderboardUserInfo | null
}

/** Android LeaderboardMeta: only the total is modelled. */
export interface LeaderboardMeta {
  total?: number | null
}

export interface LeaderboardRankingResponse {
  user_rank?: number | null
  user_marks?: number | null
  data?: LeaderboardUserItem[] | null
  meta?: LeaderboardMeta | null
}

const nonBlank = (value?: string | null): string | undefined =>
  value?.trim() ? value : undefined

export function effectiveLeaderboardUserId(item: LeaderboardUserItem): string {
  return (
    nonBlank(item.user_id) ??
    nonBlank(item.user?.id) ??
    nonBlank(item.user?.user_id) ??
    nonBlank(item.user?._id) ??
    nonBlank(item.user?.student_id) ??
    nonBlank(item.id) ??
    nonBlank(item._id) ??
    nonBlank(item.student_id) ??
    ''
  )
}

export function effectiveLeaderboardName(
  item: LeaderboardUserItem,
  language: 'bn' | 'en' = 'bn',
): string {
  // Android: a present user object always supplies the name (falling back
  // to AppLang.tr("Student", "শিক্ষার্থী")); item name is only used when
  // there is no user object.
  const fallback = language === 'bn' ? 'শিক্ষার্থী' : 'Student'
  if (item.user) {
    return (
      nonBlank(item.user.name) ??
      nonBlank(item.user.full_name) ??
      nonBlank(
        `${item.user.first_name?.trim() ?? ''} ${item.user.last_name?.trim() ?? ''}`.trim(),
      ) ??
      fallback
    )
  }
  return nonBlank(item.name) ?? nonBlank(item.full_name) ?? fallback
}

export function effectiveLeaderboardAvatar(item: LeaderboardUserItem): string {
  return (
    nonBlank(item.user?.avatar) ??
    nonBlank(item.user?.photo) ??
    nonBlank(item.user?.profile_pic) ??
    nonBlank(item.user?.image) ??
    nonBlank(item.avatar) ??
    nonBlank(item.photo) ??
    ''
  )
}

export function effectiveLeaderboardCollege(item: LeaderboardUserItem): string {
  return (
    nonBlank(item.user?.college) ??
    nonBlank(item.user?.school) ??
    nonBlank(item.user?.institution) ??
    nonBlank(item.college) ??
    nonBlank(item.school) ??
    nonBlank(item.institution) ??
    ''
  )
}

export function effectiveLeaderboardScore(item: LeaderboardUserItem): number {
  return item.score ?? item.marks ?? 0
}

/** Android LeaderboardStudentEntity.fromUserItem studyGroup order. */
export function effectiveLeaderboardGroup(item: LeaderboardUserItem): string {
  return (
    nonBlank(item.user?.study_group) ??
    nonBlank(item.study_group) ??
    nonBlank(item.group) ??
    ''
  )
}

export function effectiveLeaderboardDob(item: LeaderboardUserItem): string {
  return nonBlank(item.dob) ?? nonBlank(item.user?.dob) ?? ''
}

export function effectiveLeaderboardGender(item: LeaderboardUserItem): string {
  return nonBlank(item.gender) ?? nonBlank(item.user?.gender) ?? ''
}

function effectiveLeaderboardPhone(item: LeaderboardUserItem): string | null {
  return (
    nonBlank(item.user?.phone) ??
    nonBlank(item.user?.mobile) ??
    nonBlank(item.phone) ??
    nonBlank(item.mobile) ??
    null
  )
}

function effectiveLeaderboardRoll(item: LeaderboardUserItem): string | null {
  return (
    nonBlank(item.user?.roll_no) ??
    nonBlank(item.user?.roll) ??
    nonBlank(item.roll_no) ??
    nonBlank(item.roll) ??
    null
  )
}

/**
 * Android resolveUserRankAndMarks, real-data part only: self found in
 * items (effective/user id match, or phone contains my phone) with
 * rank > 0 wins; otherwise the API user_rank/user_marks. Android's
 * fabricated subject/overall defaults are not copied.
 */
export function resolveLeaderboardUserRank(
  items: LeaderboardUserItem[],
  apiRank: number | null | undefined,
  apiMarks: number | null | undefined,
  myUserId: string,
  myPhone?: string | null,
): { rank: number | null; marks: number | null } {
  // Android: myPhone with '-' stripped; item.phone / user.phone (not
  // mobile) with '-' stripped must contain it.
  const phone = myPhone?.replace(/-/g, '').trim() ?? ''
  const self = items.find((item) => {
    const effectiveId = effectiveLeaderboardUserId(item)
    return (
      (Boolean(effectiveId) && effectiveId === myUserId) ||
      (Boolean(item.user?.id) && item.user?.id === myUserId) ||
      (phone !== '' &&
        (item.phone?.replace(/-/g, '').includes(phone) === true ||
          item.user?.phone?.replace(/-/g, '').includes(phone) === true))
    )
  })
  if (self?.rank != null && self.rank > 0) {
    return { rank: self.rank, marks: self.marks ?? self.score ?? apiMarks ?? 0 }
  }
  return { rank: apiRank ?? null, marks: apiMarks ?? null }
}

// Errors propagate (React Query error state / retry); only a successful
// but empty trend resolves to null.
export async function fetchQuarterlyReport(
  programId: string,
  phaseId: string,
): Promise<QuarterlyReportResponse> {
  return shikhoApi.analyticsQuarterly<QuarterlyReportResponse>(programId, phaseId)
}

export async function fetchPerformanceTrend(
  phaseId: string,
  metric: string,
): Promise<PerformanceTrendResponse | null> {
  const trend = await shikhoApi.analyticsTrend<PerformanceTrendResponse>(phaseId, metric)
  return trend.current_phase?.data_points?.length ? trend : null
}

async function cacheLeaderboard(
  items: LeaderboardUserItem[],
  programId: string,
  phaseId: string,
  subjectId: string,
) {
  if (!items.length) return
  const now = Date.now()
  const javaHash = (value: string): number => {
    let hash = 0
    for (let index = 0; index < value.length; index += 1) {
      hash = (Math.imul(31, hash) + value.charCodeAt(index)) | 0
    }
    return hash
  }
  const entities: LeaderboardStudent[] = items.map((item) => {
    const userId = effectiveLeaderboardUserId(item)
    const rank = item.rank ?? 0
    const name = effectiveLeaderboardName(item)
    return {
      id: `${programId}_${phaseId}_${subjectId}_${userId || `${rank}_${javaHash(name)}`}`,
      programId,
      phaseId,
      subjectId: subjectId.toUpperCase() === 'ALL' ? 'all' : subjectId,
      rank,
      score: effectiveLeaderboardScore(item),
      userId,
      name,
      phone: effectiveLeaderboardPhone(item),
      avatar: effectiveLeaderboardAvatar(item) || null,
      college: effectiveLeaderboardCollege(item) || null,
      district: nonBlank(item.user?.district) ?? nonBlank(item.district) ?? null,
      division: nonBlank(item.user?.division) ?? nonBlank(item.division) ?? null,
      studyGroup: effectiveLeaderboardGroup(item) || null,
      // fromUserItem: user.passing_year ?: item.passing_year ?: item.batch
      passingYear:
        nonBlank(item.user?.passing_year) ??
        nonBlank(item.passing_year) ??
        nonBlank(item.batch) ??
        null,
      roll: effectiveLeaderboardRoll(item),
      updatedAt: now,
    }
  })
  await db.leaderboardStudents.bulkPut(entities).catch(() => undefined)
}

function cachedRowToItem(row: LeaderboardStudent): LeaderboardUserItem {
  // Android LeaderboardStudentEntity.toUserItem() exactly: the same stored
  // fields mirrored into the alias fields and the nested user object.
  const userId = row.userId || row.id
  return {
    id: userId,
    user_id: userId,
    name: row.name,
    full_name: row.name,
    avatar: row.avatar,
    college: row.college,
    school: row.college,
    phone: row.phone,
    mobile: row.phone,
    district: row.district,
    division: row.division,
    study_group: row.studyGroup,
    passing_year: row.passingYear,
    roll_no: row.roll,
    rank: row.rank,
    score: row.score,
    marks: row.score,
    user: {
      id: userId,
      user_id: userId,
      name: row.name,
      full_name: row.name,
      avatar: row.avatar,
      college: row.college,
      school: row.college,
      phone: row.phone,
      mobile: row.phone,
      district: row.district,
      division: row.division,
      study_group: row.studyGroup,
      passing_year: row.passingYear,
      roll: row.roll,
    },
  }
}

async function cachedLeaderboard(
  programId: string,
  phaseId: string,
  subjectId: string,
  limit: number,
  offset: number,
): Promise<LeaderboardUserItem[]> {
  // Android DAO getRankings: phase '' matches any phase; subject
  // 'all'/'ALL' matches any subject; order rank ASC, limit/offset.
  const all = await db.leaderboardStudents.toArray().catch(() => [])
  const rows = all
    .filter(
      (row) =>
        row.programId === programId &&
        (phaseId === '' || row.phaseId === phaseId) &&
        (subjectId === 'all' || subjectId === 'ALL' || row.subjectId === subjectId),
    )
    .sort((first, second) => first.rank - second.rank)
    .slice(offset, offset + limit)
  return rows.map(cachedRowToItem)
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
      response = null
    }
  }

  let items = response?.data ?? []
  if (!items.length && offset === 0) {
    // Android cache fallback is first-page only (loadLeaderboard);
    // loadNextLeaderboardPage never falls back to the cache.
    items = await cachedLeaderboard(input.programId, input.phaseId, dbSubjectKey, limit, offset)
  } else if (items.length) {
    await cacheLeaderboard(items, input.programId, input.phaseId, dbSubjectKey)
  }
  return {
    user_rank: response?.user_rank ?? null,
    user_marks: response?.user_marks ?? null,
    data: items,
    meta: response?.meta ?? null,
  }
}

// ---------------------------------------------------------------------------
// Leaderboard search + deep prefetch + student profile view.
// Ported from ReportCardViewModel.setSearchQuery(),
// backgroundPrefetchLeaderboard() and fetchStudentFullProfile().
// Android's inferred/dummy profile fallbacks are NOT copied: only real
// server/leaderboard fields are returned.
// ---------------------------------------------------------------------------

export function leaderboardItemMatches(item: LeaderboardUserItem, query: string): boolean {
  // Android setSearchQuery memory/server filter exactly: name, phone
  // ('-' stripped, contains the lowercased query), college variants and
  // roll only. District/division match via the local DAO search below.
  const q = query.trim().toLowerCase()
  if (!q) return false
  const user = item.user
  const nameMatch =
    user?.name?.toLowerCase().includes(q) === true ||
    item.name?.toLowerCase().includes(q) === true ||
    item.full_name?.toLowerCase().includes(q) === true
  const phoneMatch =
    user?.phone?.replace(/-/g, '').includes(q) === true ||
    item.phone?.replace(/-/g, '').includes(q) === true ||
    item.mobile?.replace(/-/g, '').includes(q) === true
  const collegeMatch =
    effectiveLeaderboardCollege(item).toLowerCase().includes(q) ||
    user?.school?.toLowerCase().includes(q) === true ||
    item.school?.toLowerCase().includes(q) === true ||
    item.college?.toLowerCase().includes(q) === true ||
    item.institution?.toLowerCase().includes(q) === true
  const rollMatch =
    user?.roll?.toLowerCase().includes(q) === true ||
    item.roll_no?.toLowerCase().includes(q) === true
  return nameMatch || phoneMatch || collegeMatch || rollMatch
}

function mergeLeaderboardItems(items: LeaderboardUserItem[]): LeaderboardUserItem[] {
  const seen = new Set<string>()
  return items
    .filter((item) => {
      const key = effectiveLeaderboardUserId(item) || `${item.rank}_${effectiveLeaderboardName(item)}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort(
      (a, b) =>
        (a.rank ?? 999999) - (b.rank ?? 999999) ||
        effectiveLeaderboardScore(b) - effectiveLeaderboardScore(a),
    )
}

async function searchCachedLeaderboard(
  programId: string,
  phaseId: string,
  subjectId: string,
  query: string,
): Promise<LeaderboardUserItem[]> {
  // Android DAO searchStudents: phase ''/'all' any phase, subject
  // ''/'all'/'ALL' any subject; LIKE over name/phone/college/roll/
  // district/division; ORDER BY rank ASC LIMIT 300.
  const rows = await db.leaderboardStudents.toArray().catch(() => [])
  const q = query.trim().toLowerCase()
  return rows
    .filter(
      (row) =>
        row.programId === programId &&
        (phaseId === '' || phaseId === 'all' || row.phaseId === phaseId) &&
        (subjectId === '' || subjectId === 'all' || subjectId === 'ALL' || row.subjectId === subjectId) &&
        (row.name.toLowerCase().includes(q) ||
          row.phone?.includes(query.trim()) === true ||
          row.college?.toLowerCase().includes(q) === true ||
          row.roll?.toLowerCase().includes(q) === true ||
          row.district?.toLowerCase().includes(q) === true ||
          row.division?.toLowerCase().includes(q) === true),
    )
    .sort((first, second) => first.rank - second.rank)
    .slice(0, 300)
    .map(cachedRowToItem)
}

/**
 * setSearchQuery(): instant local (Dexie + loaded) matches are emitted via
 * onLocalResults immediately, then after Android's 250ms delay one server
 * search (search/query/search_query, limit 100, subject '' for ALL with no
 * 'all' retry) is merged in without dropping local matches.
 */
export async function searchLeaderboard(input: {
  programId: string
  phaseId: string
  subjectId: string
  query: string
  loadedItems: LeaderboardUserItem[]
  onLocalResults?: (items: LeaderboardUserItem[]) => void
}): Promise<LeaderboardUserItem[]> {
  const trimmed = input.query.trim()
  if (!trimmed) return []
  const isAll = input.subjectId.toUpperCase() === 'ALL' || !input.subjectId.trim()
  const targetSubjectCode = isAll ? '' : input.subjectId
  const dbSubjectKey = isAll ? 'all' : input.subjectId

  const localItems = await searchCachedLeaderboard(
    input.programId,
    input.phaseId,
    dbSubjectKey,
    trimmed,
  )
  const memoryMatches = input.loadedItems.filter((item) => leaderboardItemMatches(item, trimmed))
  const initialMatches = mergeLeaderboardItems([...localItems, ...memoryMatches])
  input.onLocalResults?.(initialMatches)

  await new Promise((resolve) => window.setTimeout(resolve, 250))
  let serverMatches: LeaderboardUserItem[] = []
  try {
    const response = await shikhoApi.analyticsRankings<LeaderboardRankingResponse>({
      program_id: input.programId,
      result_type: 'phase',
      identifier: input.phaseId,
      scope: 'national',
      subject_id: targetSubjectCode,
      metric: 'total_score',
      pagination: { limit: 100, offset: 0 },
      search: trimmed,
      query: trimmed,
      search_query: trimmed,
    })
    serverMatches = (response.data ?? []).filter((item) =>
      leaderboardItemMatches(item, trimmed),
    )
  } catch {
    serverMatches = []
  }
  if (serverMatches.length) {
    await cacheLeaderboard(serverMatches, input.programId, input.phaseId, dbSubjectKey)
  }
  return mergeLeaderboardItems([...initialMatches, ...serverMatches])
}

const prefetchStarted = new Set<string>()

/**
 * backgroundPrefetchLeaderboard() exactly: offset starts at 20, pages of
 * 100, up to 35 pages, subject_id 'all' for ALL (no '' attempt), 150ms
 * between pages, stops on an empty page or a page smaller than 20.
 * Web-only guard: once per program/phase/subject per session so subject
 * switches cannot stack duplicate prefetches (Android re-runs it on every
 * leaderboard load). Returns Android dbTotalStudentCount (all cached rows).
 */
export async function prefetchLeaderboard(input: {
  programId: string
  phaseId: string
  subjectId: string
  shouldStop?: () => boolean
}): Promise<number> {
  const isAll = input.subjectId.toUpperCase() === 'ALL' || !input.subjectId.trim()
  const dbSubjectKey = isAll ? 'all' : input.subjectId
  const key = `${input.programId}_${input.phaseId}_${dbSubjectKey}`
  const countCached = async () =>
    (await db.leaderboardStudents.count().catch(() => 0)) as number
  if (!input.programId || !input.phaseId || prefetchStarted.has(key)) return countCached()
  prefetchStarted.add(key)
  let fetchedAny = false
  try {
    let offset = 20
    for (let page = 1; page <= 35; page += 1) {
      if (input.shouldStop?.()) break
      let fetched: LeaderboardUserItem[] = []
      try {
        const response = await shikhoApi.analyticsRankings<LeaderboardRankingResponse>({
          program_id: input.programId,
          result_type: 'phase',
          identifier: input.phaseId,
          scope: 'national',
          subject_id: isAll ? 'all' : input.subjectId,
          metric: 'total_score',
          pagination: { limit: 100, offset },
        })
        fetched = response.data ?? []
      } catch {
        fetched = []
      }
      if (!fetched.length) break
      fetchedAny = true
      await cacheLeaderboard(fetched, input.programId, input.phaseId, dbSubjectKey)
      offset += fetched.length
      if (fetched.length < 20) break
      await new Promise((resolve) => window.setTimeout(resolve, 150))
    }
  } catch {
    // Prefetch is best-effort; search still works on loaded/server data.
  }
  // Nothing fetched (offline/server error): allow a later retry this session.
  if (!fetchedAny) prefetchStarted.delete(key)
  return countCached()
}

export interface ReportPhase {
  id: string
  academic_program_id?: string | null
  title?: string | null
  status?: string | null
  is_current?: boolean | null
  course_progress_percentage?: number | null
  start_date?: string | null
  end_date?: string | null
}

export interface ReportSubject {
  code?: string | null
  display_bn?: string | null
  color_code?: string | null
  icon?: string | null
}

/** ReportCardViewModel loadInitialData phase query, exact selection. */
export async function fetchReportPhases(programId: string): Promise<ReportPhase[]> {
  const response = await shikhoApi.graphql<{
    programPhasesByStudent?: { data?: ReportPhase[] | null } | null
  }>(
    'getProgramPhasesByStudent',
    `query getProgramPhasesByStudent($program_id: String!) {
      programPhasesByStudent(program_id: $program_id) {
        data {
          id
          academic_program_id
          title
          status
          is_current
          course_progress_percentage
          start_date
          end_date
        }
      }
    }`,
    { program_id: programId },
  )
  if (response.errors?.length) throw new Error(response.errors[0].message || 'Phase load failed')
  return response.data?.programPhasesByStudent?.data ?? []
}

/** ReportCardViewModel loadInitialData subject query, exact selection. */
export async function fetchReportSubjects(programId: string): Promise<ReportSubject[]> {
  const response = await shikhoApi.graphql<{
    academicProgram?: { id?: string | null; subjects?: ReportSubject[] | null } | null
  }>(
    'getAcademicSubjects',
    `query getAcademicSubjects($program_id: String!) {
      academicProgram(id: $program_id) {
        id
        subjects {
          code
          display_bn
          color_code
          icon
        }
      }
    }`,
    { program_id: programId },
  )
  if (response.errors?.length) throw new Error(response.errors[0].message || 'Subject load failed')
  return response.data?.academicProgram?.subjects ?? []
}

export interface StudentFullProfile {
  first_name?: string | null
  last_name?: string | null
  avatar?: string | null
  gender?: string | null
  dob?: string | null
  shift?: string | null
  guardian_name?: string | null
  guardian_mobile?: string | null
  ssc_board_name?: string | null
  hsc_board_name?: string | null
  board_roll_number?: string | null
  hsc_board_roll_number?: string | null
  board_reg_number?: string | null
  study_group?: string | null
  passing_year?: string | null
  class?: { code?: string | null; display?: string | null } | null
  school?: {
    id?: string | null
    name?: string | null
    address?: {
      district?: { code?: string | null; display?: string | null } | null
      division?: { code?: string | null; display?: string | null } | null
    } | null
  } | null
  user?: { email?: string | null; phone?: string | null } | null
}

/**
 * fetchStudentFullProfile() server call: the same GetProfile query Android
 * uses for another student. Callers must gate this behind the server-verified
 * can_view_profiles permission. Returns null when the server returns no
 * profile (no inferred profile is fabricated).
 */
export async function fetchStudentFullProfile(
  targetUserId: string,
): Promise<StudentFullProfile | null> {
  if (!targetUserId.trim()) return null
  const response = await shikhoApi.graphql<{ profile?: StudentFullProfile | null }>(
    'GetProfile',
    `query GetProfile($user_id: String, $type: String!) {
      profile(user_id: $user_id, type: $type) {
        first_name last_name avatar gender dob shift
        guardian_name guardian_mobile
        ssc_board_name hsc_board_name
        board_roll_number hsc_board_roll_number board_reg_number
        study_group passing_year
        class { code display }
        school {
          id name
          address {
            district { code display }
            division { code display }
          }
        }
        user { email phone }
      }
    }`,
    { user_id: targetUserId, type: 'student' },
  )
  if (response.errors?.length) throw new Error(response.errors[0].message || 'Profile load failed')
  return response.data?.profile ?? null
}
