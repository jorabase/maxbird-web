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

export function effectiveLeaderboardName(item: LeaderboardUserItem): string {
  // Android: a present user object always supplies the name (falling back
  // to "Student"); item name is only used when there is no user object.
  if (item.user) {
    return (
      nonBlank(item.user.name) ??
      nonBlank(item.user.full_name) ??
      nonBlank(
        `${item.user.first_name?.trim() ?? ''} ${item.user.last_name?.trim() ?? ''}`.trim(),
      ) ??
      'শিক্ষার্থী'
    )
  }
  return nonBlank(item.name) ?? nonBlank(item.full_name) ?? 'শিক্ষার্থী'
}

export function effectiveLeaderboardAvatar(item: LeaderboardUserItem): string {
  return (
    nonBlank(item.user?.avatar) ??
    nonBlank(item.user?.photo) ??
    nonBlank(item.user?.profile_pic) ??
    nonBlank(item.user?.image) ??
    nonBlank(item.avatar) ??
    nonBlank(item.photo) ??
    nonBlank(item.profile_pic) ??
    nonBlank(item.image) ??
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

/** Digits only (Bengali digits folded), +880/880 prefix folded to 0…. */
export function normalizeLeaderboardPhone(value?: string | null): string {
  const digits = (value ?? '')
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/\D/g, '')
  if (digits.startsWith('880') && digits.length > 10) return `0${digits.slice(3)}`
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`
  return digits
}

/** Android LeaderboardUserInfo.effectiveGroup, then the item-level fields. */
export function effectiveLeaderboardGroup(item: LeaderboardUserItem): string {
  return (
    nonBlank(item.user?.group) ??
    nonBlank(item.user?.study_group) ??
    nonBlank(item.group) ??
    nonBlank(item.study_group) ??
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
  const phone = normalizeLeaderboardPhone(myPhone)
  const self = items.find((item) => {
    const effectiveId = effectiveLeaderboardUserId(item)
    const phones = [item.user?.phone, item.user?.mobile, item.phone, item.mobile]
    return (
      (Boolean(effectiveId) && effectiveId === myUserId) ||
      (Boolean(item.user?.id?.trim()) && item.user?.id?.trim() === myUserId) ||
      (phone.length >= 7 &&
        phones.some((value) => normalizeLeaderboardPhone(value).includes(phone)))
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
      passingYear:
        nonBlank(item.user?.passing_year) ??
        nonBlank(item.passing_year) ??
        nonBlank(item.user?.batch) ??
        nonBlank(item.batch) ??
        null,
      roll: effectiveLeaderboardRoll(item),
      updatedAt: now,
    }
  })
  await db.leaderboardStudents.bulkPut(entities).catch(() => undefined)
}

function cachedRowToItem(row: LeaderboardStudent): LeaderboardUserItem {
  // Only fields actually stored in the cache row are restored: no invented
  // user object and no duplicated aliases (school/mobile/marks/full_name).
  const userId = row.userId?.trim() ? row.userId : undefined
  return {
    id: userId,
    user_id: userId,
    name: row.name,
    avatar: row.avatar,
    college: row.college,
    phone: row.phone,
    district: row.district,
    division: row.division,
    study_group: row.studyGroup,
    passing_year: row.passingYear,
    roll_no: row.roll,
    rank: row.rank,
    score: row.score,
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
  if (!items.length) {
    items = await cachedLeaderboard(input.programId, input.phaseId, dbSubjectKey, limit, offset)
  } else {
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
  const q = query.trim().toLowerCase()
  if (!q) return false
  const user = item.user
  const values: Array<string | null | undefined> = [
    item.id, item._id, item.user_id, item.student_id,
    item.name, item.full_name, item.first_name, item.last_name,
    `${item.first_name?.trim() ?? ''} ${item.last_name?.trim() ?? ''}`,
    item.avatar, item.photo, item.profile_pic, item.image,
    item.school, item.college, item.institution,
    item.dob, item.gender, item.district, item.division,
    item.group, item.study_group, item.batch, item.passing_year,
    item.roll_no, item.roll,
    user?.id, user?._id, user?.user_id, user?.student_id,
    user?.name, user?.full_name, user?.first_name, user?.last_name,
    `${user?.first_name?.trim() ?? ''} ${user?.last_name?.trim() ?? ''}`,
    user?.avatar, user?.photo, user?.profile_pic, user?.image,
    user?.school, user?.college, user?.institution,
    user?.dob, user?.gender, user?.district, user?.division,
    user?.group, user?.study_group, user?.batch, user?.passing_year,
    user?.roll_no, user?.roll,
    effectiveLeaderboardName(item),
    effectiveLeaderboardCollege(item),
    effectiveLeaderboardGroup(item),
  ]
  if (values.some((value) => value?.toLowerCase().includes(q) === true)) return true
  const queryPhone = normalizeLeaderboardPhone(query)
  if (queryPhone.length < 3) return false
  return [item.phone, item.mobile, user?.phone, user?.mobile].some(
    (value) =>
      value?.toLowerCase().includes(q) === true ||
      normalizeLeaderboardPhone(value).includes(queryPhone),
  )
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
  const queryPhone = normalizeLeaderboardPhone(query)
  return rows
    .filter(
      (row) =>
        row.programId === programId &&
        (phaseId === '' || phaseId === 'all' || row.phaseId === phaseId) &&
        (subjectId === '' || subjectId === 'all' || subjectId === 'ALL' || row.subjectId === subjectId) &&
        (row.name.toLowerCase().includes(q) ||
          row.userId?.toLowerCase().includes(q) === true ||
          (queryPhone.length >= 3 &&
            normalizeLeaderboardPhone(row.phone).includes(queryPhone)) ||
          row.college?.toLowerCase().includes(q) === true ||
          row.roll?.toLowerCase().includes(q) === true ||
          row.district?.toLowerCase().includes(q) === true ||
          row.division?.toLowerCase().includes(q) === true ||
          row.studyGroup?.toLowerCase().includes(q) === true ||
          row.passingYear?.toLowerCase().includes(q) === true),
    )
    .sort((first, second) => first.rank - second.rank)
    .slice(0, 300)
    .map(cachedRowToItem)
}

/**
 * setSearchQuery(): instant local (Dexie + loaded) matches merged with the
 * debounced server search (search/query/search_query, limit 100). The caller
 * debounces; server matches are filtered client-side exactly like Android.
 */
export async function searchLeaderboard(input: {
  programId: string
  phaseId: string
  subjectId: string
  query: string
  loadedItems: LeaderboardUserItem[]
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

  const serverSearch = async (subjectCode: string): Promise<LeaderboardUserItem[]> => {
    try {
      const response = await shikhoApi.analyticsRankings<LeaderboardRankingResponse>({
        program_id: input.programId,
        result_type: 'phase',
        identifier: input.phaseId,
        scope: 'national',
        subject_id: subjectCode,
        metric: 'total_score',
        pagination: { limit: 100, offset: 0 },
        search: trimmed,
        query: trimmed,
        search_query: trimmed,
      })
      return (response.data ?? []).filter((item) => leaderboardItemMatches(item, trimmed))
    } catch {
      return []
    }
  }
  let serverMatches = await serverSearch(targetSubjectCode)
  if (!serverMatches.length && isAll) {
    // Same '' -> 'all' retry as fetchLeaderboard/Android.
    serverMatches = await serverSearch('all')
  }
  if (serverMatches.length) {
    await cacheLeaderboard(serverMatches, input.programId, input.phaseId, dbSubjectKey)
  }
  return mergeLeaderboardItems([...initialMatches, ...serverMatches])
}

const prefetchStarted = new Set<string>()

/**
 * backgroundPrefetchLeaderboard(): pages of 100 from offset 0, up to 35
 * pages, 150ms apart, cached into Dexie for search. Runs once per
 * program/phase/subject per session and stops when `shouldStop` says so.
 * Returns the cached student count for that leaderboard.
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
  const countCached = async () => {
    const rows = await db.leaderboardStudents.toArray().catch(() => [])
    return rows.filter(
      (row) =>
        row.programId === input.programId &&
        row.phaseId === input.phaseId &&
        (isAll || row.subjectId === dbSubjectKey),
    ).length
  }
  if (!input.programId || !input.phaseId || prefetchStarted.has(key)) return countCached()
  prefetchStarted.add(key)
  let fetchedAny = false
  try {
    // From offset 0 in pages of 100 (web's first page is 50, so Android's
    // offset-20 start would leave a gap/overlap); '' subject falls back to
    // 'all' exactly like fetchLeaderboard, then sticks with what worked.
    let offset = 0
    let subjectCode = isAll ? '' : input.subjectId
    for (let page = 0; page < 35; page += 1) {
      if (input.shouldStop?.()) break
      const fetchPage = async (code: string): Promise<LeaderboardUserItem[]> => {
        try {
          const response = await shikhoApi.analyticsRankings<LeaderboardRankingResponse>({
            program_id: input.programId,
            result_type: 'phase',
            identifier: input.phaseId,
            scope: 'national',
            subject_id: code,
            metric: 'total_score',
            pagination: { limit: 100, offset },
          })
          return response.data ?? []
        } catch {
          return []
        }
      }
      let fetched = await fetchPage(subjectCode)
      if (!fetched.length && isAll && subjectCode !== 'all') {
        fetched = await fetchPage('all')
        if (fetched.length) subjectCode = 'all'
      }
      if (!fetched.length) break
      fetchedAny = true
      await cacheLeaderboard(fetched, input.programId, input.phaseId, dbSubjectKey)
      offset += fetched.length
      if (fetched.length < 100) break
      await new Promise((resolve) => window.setTimeout(resolve, 150))
    }
  } catch {
    // Prefetch is best-effort; search still works on loaded/server data.
  }
  // Nothing fetched (offline/server error): allow a later retry this session.
  if (!fetchedAny) prefetchStarted.delete(key)
  return countCached()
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
