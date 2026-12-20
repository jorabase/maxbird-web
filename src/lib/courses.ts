// Ported from MaxBirdN CourseRepository.kt, CourseViewModel.kt,
// CourseCommerceRepository.kt and SyllabusUtils.kt.
// GraphQL operations, variables, status names and branch direction match Android.

import { ApiError, getWebDeviceId, shikhoApi } from './api'

export interface ProgramSubject {
  code?: string
  display?: string
  display_bn?: string
  color_code?: string
  icon?: string
}

export interface EnrolledProgram {
  id: string
  classes?: string[] | string
  title_bn?: string
  facebook_group_url?: string
  banner_url?: string
  color?: string
  course_feature_list?: string[]
  has_animated_video?: boolean
  is_free?: boolean
  phase_pricing?: number | null
  trial_enabled?: boolean
  trial_duration?: number | null
  serial?: number
  subjects?: ProgramSubject[]
  quarter_discount_price?: number
  full_program_discount_price?: string | number | null
  enrollment_details?: {
    expiry_date?: string
    type?: string
    created_at?: string
    batch_id?: string
    is_on_installment?: boolean
    is_active?: boolean
    trial_end_date?: string
    consumable_resources?: unknown
    is_qr?: boolean
    tag?: string
  }
}

export interface OtherProgram {
  id: string
  classes?: string[] | string
  title_bn?: string
  facebook_group_url?: string
  banner_url?: string
  phase_pricing?: number | null
  is_free?: boolean
  has_animated_video?: boolean
  full_program_discount_price?: string | number | null
  pricing?: {
    sale_price_quarterly?: number
    sale_price_full?: number
  }
  trial_enabled?: boolean
  trial_duration?: number | null
}

export interface AcademicProgramData {
  listAcademicProgramByEnrollment?: {
    enrolled_programs?: EnrolledProgram[]
    other_programs?: OtherProgram[]
  }
}

// ApiModels.OtherProgram.full_program_discount_price is String? while
// phase_pricing is Double? and trial_duration Int?. Coerce the discount
// price at use: numbers pass through, numeric strings parse, else null.
export function fullProgramDiscountPriceValue(
  value: string | number | null | undefined,
): number | null {
  if (typeof value === 'number') return Number.isNaN(value) ? null : value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    return Number.isNaN(parsed) ? null : parsed
  }
  return null
}

export interface PhaseItem {
  id: string
  academic_program_id?: string | null
  batch_id?: string | null
  title?: string | null
  status?: string | null
  is_current?: boolean | null
  has_enrolment?: boolean | null
  has_free_trial_enrolment?: boolean | null
  is_backlog?: boolean | null
  is_last_month?: boolean | null
  is_purchasable?: boolean | null
  course_progress_percentage?: number | null
  start_date?: string | null
  end_date?: string | null
  type?: string | null
  facebook_group_url?: string | null
  syllabus_attachment_url?: string | null
  report_exists?: boolean | null
  report_version?: string | null
}

/**
 * Current-phase resolution, CourseViewModel.loadSubjects exact order:
 * saved/target phase id -> is_current -> ACTIVE status -> has_enrolment
 * and not COMPLETED -> not COMPLETED -> first phase. Status comparisons
 * are equals(ignoreCase) with no trimming, as in Kotlin. When the server
 * returned no phases at all, the saved id is still handed back so the
 * caller keeps the phase it saved.
 */
export function resolveCurrentPhase(
  phases: PhaseItem[],
  savedPhaseId?: string | null,
): PhaseItem | undefined {
  const statusIs = (phase: PhaseItem, status: string) =>
    phase.status?.toLowerCase() === status.toLowerCase()
  return (
    (savedPhaseId?.trim()
      ? phases.find((phase) => phase.id === savedPhaseId.trim())
      : undefined) ??
    phases.find((phase) => phase.is_current === true) ??
    phases.find((phase) => statusIs(phase, 'ACTIVE')) ??
    phases.find(
      (phase) => phase.has_enrolment === true && !statusIs(phase, 'COMPLETED'),
    ) ??
    phases.find((phase) => !statusIs(phase, 'COMPLETED')) ??
    phases[0] ??
    (savedPhaseId?.trim() ? { id: savedPhaseId.trim() } : undefined)
  )
}

/** HomeViewModel.fetchWeeklyRoutine/fetchMonthlyRoutine exact tiers:
 * is_current -> ACTIVE -> first. (CourseViewModel uses the wider
 * resolveCurrentPhase tiers above; Home does not.) */
export function resolveHomePhase(phases: PhaseItem[]): PhaseItem | undefined {
  return (
    phases.find((phase) => phase.is_current === true) ??
    phases.find((phase) => phase.status?.toLowerCase() === 'active') ??
    phases[0]
  )
}

export interface AcademicSubject {
  code: string | null
  color_code?: string | null
  display?: string | null
  display_bn?: string | null
  icon?: string | null
}

export interface SubjectProgress {
  completed_chapters?: number
  total_chapters?: number
  code?: string
  percentage?: number
}

export interface AcademicChapter {
  id: string
  batch_id?: string | null
  chapter_id?: string | null
  chapter_name?: string | null
  name?: string | null
  chapter_no?: string | number | null
  no?: string | number | null
  program_id?: string | null
  status?: string | null
  subject_icon?: string | null
  class_counter?: number | null
  exam_counter?: number | null
  chapters_progress_percentage?: number | null
  all_topics_free?: boolean | null
  topics?: { meta?: { count?: number | null } | null } | null
}

// ApiModels.AcademicChapterItem derived values, exact status sets.
export function academicChapterEffectiveName(
  chapter: AcademicChapter,
  language: 'bn' | 'en' = 'bn',
): string {
  return chapter.chapter_name ?? chapter.name ?? (language === 'en' ? 'Chapter' : 'অধ্যায়')
}

export function academicChapterEffectiveNo(
  chapter: AcademicChapter,
): string | number | null {
  return chapter.chapter_no ?? chapter.no ?? null
}

/**
 * SubjectChaptersScreen chapter click: primary id is id, falling back to
 * chapter_id only when id is blank; the alternate is chapter_id when it
 * differs from the primary. (Animated lessons are the exception: they
 * take chapter_id first — see AnimatedLessonChaptersScreen.)
 */
export function academicChapterPrimaryId(chapter: AcademicChapter): string {
  return chapter.id?.trim() ? chapter.id : (chapter.chapter_id ?? '')
}

export function academicChapterAltId(
  chapter: AcademicChapter,
): string | undefined {
  const primaryId = academicChapterPrimaryId(chapter)
  return chapter.chapter_id && chapter.chapter_id !== primaryId
    ? chapter.chapter_id
    : undefined
}

export function academicChapterTopicCount(
  chapter: AcademicChapter,
): number | null {
  return chapter.topics?.meta?.count ?? null
}

export function academicChapterDisplayProgress(chapter: AcademicChapter): number {
  return Math.trunc(chapter.chapters_progress_percentage ?? 0)
}

const ACADEMIC_CHAPTER_COMPLETED_STATUSES = new Set([
  'COMPLETED', 'FINISHED', 'DONE', 'ENDED', 'ATTENDED', 'PASSED',
  'ARCHIVED', 'PAST', 'PUBLISHED', 'COMPLETED_TEACHING',
])
const ACADEMIC_CHAPTER_IN_PROGRESS_STATUSES = new Set([
  'IN_PROGRESS', 'ON_GOING', 'ONGOING', 'ACTIVE', 'RUNNING', 'CURRENT', 'LIVE',
])

export function academicChapterIsCompleted(chapter: AcademicChapter): boolean {
  const status = chapter.status?.toUpperCase() ?? ''
  if (ACADEMIC_CHAPTER_COMPLETED_STATUSES.has(status)) return true
  if (academicChapterDisplayProgress(chapter) >= 100) return true
  if (!status.trim() && ((chapter.class_counter ?? 0) > 0 || (chapter.exam_counter ?? 0) > 0)) return true
  return false
}

export function academicChapterIsInProgress(chapter: AcademicChapter): boolean {
  const status = chapter.status?.toUpperCase() ?? ''
  if (ACADEMIC_CHAPTER_IN_PROGRESS_STATUSES.has(status)) return true
  const progress = academicChapterDisplayProgress(chapter)
  return progress >= 1 && progress <= 99
}

export type CourseAccessState =
  | 'LOCKED_BLURRED'
  | 'ACCESS_REQUESTED'
  | 'APPROVED_TO_BUY'
  | 'PAYMENT_PENDING'
  | 'PAYMENT_REJECTED'
  | 'ACTIVE'
  | 'INSTALLMENT_OVERDUE'

export interface CommerceEnrollment {
  id?: string | number
  program_id?: string
  program_title?: string
  status?: string
  access_status?: string
  total_price?: number
  paid_amount?: number
  due_amount?: number
  next_due_date?: string
  trial_enabled?: boolean
  trial_ends_at?: string
  trial_expires_at?: string
  [key: string]: unknown
}

export interface CommerceSnapshot {
  payment_settings?: Record<string, unknown>
  payment_methods?: Array<Record<string, unknown>>
  enrollments?: CommerceEnrollment[]
  transactions?: Array<Record<string, unknown>>
}

export interface InstallmentPlanOption {
  planId: string
  titleBn: string
  installmentsCount: number
  intervalDays: number
  firstAmount: number
  perInstallmentAmount: number
}

export interface PaymentMethodOption {
  id: string
  code: string
  nameBn: string
  accountNumber: string
  accountType: string
  instructionBn: string
  colorHex: string
}

export interface CourseCommerceDetail {
  enrollment?: CommerceEnrollment
  state: CourseAccessState
  totalPrice: number
  paidAmount: number
  dueAmount: number
  allowInstallments: boolean
  plans: InstallmentPlanOption[]
  paymentMethods: PaymentMethodOption[]
  instructionBn: string
  rejectionReason: string
  adminNote: string
  trialEnabled: boolean
  trialDays: number
  trialHours: number
  trialEndsAt: string | null
  isTrialUsed: boolean
  canStartFreeTrial: boolean
  nextDueDate: string | null
  nextInstallmentAmount: number
  // CourseCommerceItemState fields used by the enrolled-course due banner and
  // the payment sheet's subsequent-installment branch (Android parity).
  activePlanId: string
  totalInstallments: number
  completedInstallments: number
  pendingInstallmentTxId: string
  pendingInstallmentAmount: number
  hasPendingInstallmentPayment: boolean
  lastSenderMobile: string
  isTrialCurrentlyActive: boolean
  // CourseCommerceItemState.isTrialExpiredNow + last-payment fields shown by
  // the PAYMENT_PENDING card (lastPaymentMethod defaults to "bKash").
  isTrialExpiredNow: boolean
  lastTransactionId: string
  lastPaymentAmount: number
  lastPaymentMethod: string
}

export function extractPassingYear(raw?: string | null): string | null {
  if (!raw?.trim()) return null
  return raw.match(/\b(20\d{2})\b/)?.[1] ?? null
}

export function formatSyllabusBatchId(
  classCode?: string | null,
  passingYear?: string | null,
  fallbackBatchLabel?: string | null,
): string | null {
  const cleanYear = extractPassingYear(passingYear) ?? extractPassingYear(fallbackBatchLabel)
  const cls = classCode?.trim().toUpperCase()
  if (cleanYear && cls && ['C11', 'C12', 'HSC'].includes(cls)) return `HSC ${cleanYear}`
  if (cleanYear && cls && ['C9', 'C09', 'C10', 'SSC'].includes(cls)) return `SSC ${cleanYear}`
  if (fallbackBatchLabel?.trim()) return fallbackBatchLabel.trim()
  if (cleanYear) return cleanYear
  return null
}

export function normalizeStudyGroupEnum(
  classCode?: string | null,
  rawGroup?: string | null,
): string {
  const cls = classCode?.trim().toUpperCase()
  if (cls && ['C5', 'C05', 'C6', 'C06', 'C7', 'C07', 'C8', 'C08'].includes(cls)) {
    return 'None'
  }
  if (!rawGroup?.trim()) return 'None'

  switch (rawGroup.trim().toLowerCase()) {
    case 'humanities':
    case 'humanities_group':
    case 'arts':
    case 'hum':
    case 'মানবিক':
    case 'মানবিক বিভাগ':
      return 'Humanities'
    case 'science':
    case 'science_group':
    case 'sci':
    case 'বিজ্ঞান':
    case 'বিজ্ঞান বিভাগ':
      return 'Science'
    case 'business_studies':
    case 'businessstudies':
    case 'business_studies_group':
    case 'business':
    case 'commerce':
    case 'bus':
    case 'bs':
    case 'bba':
    case 'ব্যবসায় শিক্ষা':
    case 'ব্যবসায় শিক্ষা':
    case 'ব্যবসায়':
    case 'ব্যবসায়':
      return 'BusinessStudies'
    case 'none':
    case 'null':
    case 'n/a':
      return 'None'
    default:
      return rawGroup.trim()
  }
}

// SessionManager.normalizePhone, branch for branch: blank or any letter
// (hex device ids / alphanumeric ids) is never a phone; Bengali digits are
// converted; only the exact BD shapes below survive, else "".
export function normalizePhone(raw?: string | null): string {
  if (!raw?.trim()) return ''
  const trimmed = raw.trim()
  if (/\p{L}/u.test(trimmed)) return ''
  const ascii = trimmed.replace(/[০-৯]/g, (digit) =>
    String('০১২৩৪৫৬৭৮৯'.indexOf(digit)),
  )
  const digits = ascii.replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('8801')) return digits.slice(2)
  if (digits.length === 14 && digits.startsWith('008801')) return digits.slice(4)
  if (digits.length === 11 && digits.startsWith('01')) return digits
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`
  if (digits.length > 11 && digits.slice(-11).startsWith('01')) {
    return digits.slice(-11)
  }
  return ''
}

const GET_ACADEMIC_PROGRAM_QUERY = `
query GetAcademicProgram($batch_id: String, $className: AcademicProgramClassEnum, $group: StudyGroupTypeEnum, $vendor: VendorEnum) {
  listAcademicProgramByEnrollment(batch_id: $batch_id, class: $className, group: $group, vendor: $vendor) {
    enrolled_programs {
      id
      classes
      title_bn
      facebook_group_url
      banner_url
      color
      course_feature_list
      has_animated_video
      is_free
      phase_pricing
      trial_enabled
      trial_duration
      serial
      subjects {
        code
        display
        display_bn
        color_code
        icon
      }
      quarter_discount_price
      full_program_discount_price
      enrollment_details {
        expiry_date
        type
        created_at
        batch_id
        is_on_installment
        is_active
        trial_end_date
        consumable_resources
        is_qr
        tag
      }
    }
    other_programs {
      id
      classes
      title_bn
      facebook_group_url
      banner_url
      phase_pricing
      is_free
      has_animated_video
      full_program_discount_price
      pricing {
        sale_price_quarterly
        sale_price_full
      }
      trial_enabled
      trial_duration
    }
  }
}`

export async function fetchAcademicPrograms(input: {
  batchId?: string | null
  className: string
  group?: string | null
  vendor?: string
}) {
  const response = await shikhoApi.graphql<AcademicProgramData>(
    'GetAcademicProgram',
    GET_ACADEMIC_PROGRAM_QUERY,
    {
      batch_id: input.batchId?.trim() || null,
      className: input.className,
      group: normalizeStudyGroupEnum(input.className, input.group),
      vendor: input.vendor ?? 'BD',
    },
  )
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return {
    enrolled: response.data?.listAcademicProgramByEnrollment?.enrolled_programs ?? [],
    other: response.data?.listAcademicProgramByEnrollment?.other_programs ?? [],
  }
}

// ---------------------------------------------------------------------------
// Cached commerce snapshot fallback — port of CourseCommerceRepository.kt
// getCachedSnapshot()/saveCachedSnapshot()/clearCache(), the payment-settings
// 12h cache, the 45s fetch debounce, doesRowBelongToStudent() row filtering
// and the sanitizeAndAddEnrollmentRow() status reset.
//
// Browser-local only (localStorage), keyed to the same account exactly like
// Android's EncryptedSharedPreferences cache: the snapshot is returned only
// when the stored cache key `${normPhone}_${userId}` matches the signed-in
// account, and every unlock check re-applies Android's parse-time rules
// (hijacked-request reset, trial expiry, installment overdue) at read time,
// so the cache can never unlock beyond what Android's fallback would.
// ---------------------------------------------------------------------------

const COMMERCE_SNAPSHOT_KEY = 'maxbird_web_course_commerce_snapshot_json'
const COMMERCE_SNAPSHOT_UID_KEY = 'maxbird_web_course_commerce_for_uid'
const PAYMENT_SETTINGS_KEY = 'maxbird_web_course_payment_settings_json'
const PAYMENT_SETTINGS_AT_KEY = 'maxbird_web_course_payment_settings_fetched_at'
// Android PAYMENT_SETTINGS_CACHE_TTL_MS (12 hours). The commerce snapshot
// itself has no TTL in Android; neither does this port.
const PAYMENT_SETTINGS_CACHE_TTL_MS = 12 * 60 * 60 * 1000
// Android COMMERCE_DEBOUNCE_MS: 45s session debounce / call coalescing.
const COMMERCE_DEBOUNCE_MS = 45_000

interface CommerceAccount {
  normPhone: string
  rawPhone: string
  userId: string
  accountKey: string
  cacheKey: string
  isLoggedIn: boolean
}

// Android resolveStudentAccount(): accountKey is the 11-digit phone, or the
// Shikho userId if the phone is not loaded yet; cacheKey is phone_userId.
function resolveCommerceAccount(input: {
  phone?: string | null
  userId: string
}): CommerceAccount {
  const normPhone = normalizePhone(input.phone)
  const userId = (input.userId ?? '').trim()
  return {
    normPhone,
    rawPhone: (input.phone ?? '').trim(),
    userId,
    accountKey: normPhone || userId,
    cacheKey: `${normPhone}_${userId}`,
    isLoggedIn: Boolean(normPhone || userId),
  }
}

// Android currentTrustedTimeMillis(): trial/installment expiry is judged
// on a monotonic clock anchored once (there, to the server Date header),
// so rolling the device clock back cannot extend a trial or dodge an
// overdue lock. The web proxy does not expose the upstream Date header,
// so the anchor epoch is the wall clock at load; elapsed time after that
// is monotonic (performance.now) exactly like Android's elapsedRealtime.
// Payment-settings TTL below stays wall-clock, as in Android.
const trustedAnchorEpochMs = Date.now()
const trustedAnchorElapsedMs = performance.now()
function currentTrustedTimeMillis(): number {
  return (
    trustedAnchorEpochMs +
    Math.max(0, performance.now() - trustedAnchorElapsedMs)
  )
}

let lastCommerceSnapshot: CommerceSnapshot | null = null
let lastCommerceCacheKey = ''
let lastCommerceFetchedElapsedMs = 0
let inMemoryPaymentSettingsJson: string | null = null
let inMemoryPaymentSettingsFetchedAtMs = 0

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* browser-local cache only; a failed write just means no fallback */
  }
}

function storageRemove(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

// Android clearCache(): drops the snapshot + its account key and the
// in-memory debounce state. Payment settings are intentionally kept.
export function clearCourseCommerceCache() {
  lastCommerceSnapshot = null
  lastCommerceCacheKey = ''
  lastCommerceFetchedElapsedMs = 0
  storageRemove(COMMERCE_SNAPSHOT_KEY)
  storageRemove(COMMERCE_SNAPSHOT_UID_KEY)
}

function getCachedPaymentSettings(
  allowExpired = false,
): Record<string, unknown> | null {
  try {
    const nowMs = Date.now()
    if (
      inMemoryPaymentSettingsJson?.trim() &&
      (allowExpired ||
        (inMemoryPaymentSettingsFetchedAtMs > 0 &&
          nowMs - inMemoryPaymentSettingsFetchedAtMs <
            PAYMENT_SETTINGS_CACHE_TTL_MS))
    ) {
      return JSON.parse(inMemoryPaymentSettingsJson) as Record<string, unknown>
    }
    const savedJson = storageGet(PAYMENT_SETTINGS_KEY)?.trim()
    const savedAt = Number(storageGet(PAYMENT_SETTINGS_AT_KEY) ?? 0)
    if (
      savedJson &&
      savedJson.startsWith('{') &&
      (allowExpired ||
        (savedAt > 0 && nowMs - savedAt < PAYMENT_SETTINGS_CACHE_TTL_MS))
    ) {
      inMemoryPaymentSettingsJson = savedJson
      inMemoryPaymentSettingsFetchedAtMs = savedAt
      return JSON.parse(savedJson) as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

function saveCachedPaymentSettings(settings: Record<string, unknown>) {
  try {
    const serialized = JSON.stringify(settings)
    const nowMs = Date.now()
    inMemoryPaymentSettingsJson = serialized
    inMemoryPaymentSettingsFetchedAtMs = nowMs
    storageSet(PAYMENT_SETTINGS_KEY, serialized)
    storageSet(PAYMENT_SETTINGS_AT_KEY, String(nowMs))
  } catch {
    /* ignore */
  }
}

function saveCachedCommerceSnapshot(snapshot: CommerceSnapshot, cacheKey: string) {
  try {
    storageSet(COMMERCE_SNAPSHOT_KEY, JSON.stringify(snapshot))
    storageSet(COMMERCE_SNAPSHOT_UID_KEY, cacheKey)
  } catch {
    /* ignore */
  }
}

// Android getCachedSnapshot(): empty unless signed in and the stored cache
// key matches this exact account (case-insensitive), so one account's
// snapshot never leaks to another account on the same browser.
export function getCachedCourseCommerceSnapshot(input: {
  phone?: string | null
  userId: string
}): CommerceSnapshot {
  try {
    const account = resolveCommerceAccount(input)
    if (!account.isLoggedIn) return { enrollments: [], transactions: [] }
    const cachedUid = storageGet(COMMERCE_SNAPSHOT_UID_KEY) ?? ''
    if (!cachedUid.trim() || cachedUid.toLowerCase() !== account.cacheKey.toLowerCase()) {
      return { enrollments: [], transactions: [] }
    }
    const raw = storageGet(COMMERCE_SNAPSHOT_KEY)
    if (!raw) return { enrollments: [], transactions: [] }
    const parsed = JSON.parse(raw) as CommerceSnapshot
    if (!parsed || typeof parsed !== 'object') {
      return { enrollments: [], transactions: [] }
    }
    return parsed
  } catch {
    return { enrollments: [], transactions: [] }
  }
}

// JSONObject.optString(key, "").trim(): numbers/booleans coerce to their
// string form, JSON null/missing is "", objects/arrays serialize.
function optStringText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function rowText(row: Record<string, unknown>, key: string): string {
  return optStringText(row[key]).trim()
}

// Android doesRowBelongToStudent(): strict phone / Shikho userId match,
// never by device_id alone, so the same account works on any browser and a
// different account on this browser never inherits courses.
function doesRowBelongToStudent(
  row: Record<string, unknown>,
  account: CommerceAccount,
): boolean {
  if (!account.isLoggedIn) return false
  const rowStudentPhone = normalizePhone(rowText(row, 'student_phone'))
  const rowUserPhone = normalizePhone(rowText(row, 'user_phone'))
  const rowAccountKeyRaw = rowText(row, 'shikho_account_key')
  const rowStudentKeyRaw = rowText(row, 'student_key')
  const rowUserIdRaw = rowText(row, 'shikho_user_id')
  const rowDeviceIdRaw = rowText(row, 'device_id')

  if (account.normPhone) {
    const phones = [
      rowStudentPhone,
      rowUserPhone,
      normalizePhone(rowAccountKeyRaw),
      normalizePhone(rowStudentKeyRaw),
      normalizePhone(rowUserIdRaw),
      normalizePhone(rowDeviceIdRaw),
    ]
    if (phones.includes(account.normPhone)) return true
  }

  if (account.userId && account.userId.toLowerCase() !== 'guest') {
    const rowHasDifferentPhone =
      (Boolean(rowStudentPhone) &&
        Boolean(account.normPhone) &&
        rowStudentPhone !== account.normPhone) ||
      (Boolean(rowUserPhone) &&
        Boolean(account.normPhone) &&
        rowUserPhone !== account.normPhone)
    if (!rowHasDifferentPhone) {
      const userId = account.userId.toLowerCase()
      if (
        rowUserIdRaw.toLowerCase() === userId ||
        rowAccountKeyRaw.toLowerCase() === userId ||
        rowStudentKeyRaw.toLowerCase() === userId
      ) {
        return true
      }
    }
  }
  return false
}

function cleanIso(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const clean = value.trim()
  return clean && clean.toLowerCase() !== 'null' ? clean : null
}

// Android's hijacked/stale-request reset, shared by sanitizeAndAddEnrollmentRow
// (fetch time) and parseEnrollmentItem (cache read time): an unpaid row whose
// requested_at is newer than the last admin stamp, or an ACTIVE/APPROVED row
// with no admin approval/unlock stamp and no live trial, is only REQUESTED.
function needsStatusResetToRequested(
  enrollment: CommerceEnrollment,
  nowMs: number,
): boolean {
  // Android optCleanString: a literal "null"/blank status falls through
  // to access_status, so a hijacked ACTIVE row cannot hide behind it.
  const status = (
    commerceText(enrollment.status) || commerceText(enrollment.access_status)
  ).toUpperCase()
  if (
    !['ACTIVE', 'TRIAL_ACTIVE', 'APPROVED_TO_BUY', 'APPROVED_UNPAID'].includes(status)
  ) {
    return false
  }
  const paidAmount = commerceNumber(enrollment.paid_amount) || 0
  if (paidAmount > 0) return false
  const requestedMs = parseTime(cleanIso(enrollment.requested_at))
  const approvedMs = parseTime(cleanIso(enrollment.approved_at))
  const unlockedMs = parseTime(cleanIso(enrollment.unlocked_at))
  const trialStartedMs = parseTime(cleanIso(enrollment.trial_started_at))
  const trialEndsMs = parseTime(
    cleanIso(enrollment.trial_ends_at) || cleanIso(enrollment.trial_expires_at),
  )
  const latestAdminMs = Math.max(approvedMs ?? 0, unlockedMs ?? 0, trialStartedMs ?? 0)
  return (
    (requestedMs !== null &&
      latestAdminMs > 0 &&
      requestedMs > latestAdminMs + 2000) ||
    (unlockedMs === null &&
      approvedMs === null &&
      (trialEndsMs === null || nowMs >= trialEndsMs))
  )
}

// Android markOptimisticCourseRequested(): after a successful access request
// the cached row becomes REQUESTED (paid/trial/approval stamps cleared) so
// the UI reflects the request before the forced refresh lands.
function markOptimisticCourseRequested(
  account: CommerceAccount,
  programId: string,
  programTitle: string,
) {
  try {
    if (!account.isLoggedIn) return
    const cachedUid = storageGet(COMMERCE_SNAPSHOT_UID_KEY) ?? ''
    const raw =
      cachedUid === account.cacheKey ? storageGet(COMMERCE_SNAPSHOT_KEY) : null
    const root: CommerceSnapshot =
      raw?.trim().startsWith('{') ? (JSON.parse(raw) as CommerceSnapshot) : {}
    const enrollments = [...(root.enrollments ?? [])]
    const index = enrollments.findIndex((item) => item.program_id === programId)
    if (index >= 0) {
      const updated: CommerceEnrollment = {
        ...enrollments[index],
        status: 'REQUESTED',
        access_status: 'REQUESTED',
        paid_amount: 0,
        trial_enabled: false,
      }
      delete updated.trial_ends_at
      delete updated.trial_expires_at
      delete updated.approved_at
      delete updated.unlocked_at
      enrollments[index] = updated
    } else {
      enrollments.push({
        program_id: programId,
        program_title: programTitle,
        student_phone: account.normPhone,
        user_phone: account.normPhone,
        shikho_account_key: account.accountKey,
        shikho_user_id: account.userId || account.accountKey,
        status: 'REQUESTED',
      })
    }
    saveCachedCommerceSnapshot({ ...root, enrollments }, account.cacheKey)
  } catch {
    /* ignore */
  }
}

// Android getOrFetchPaymentSettings(): 12h cache first; on a failed REST
// fetch the expired cache is still allowed (settings only, never unlocks).
let paymentSettingsQueue: Promise<unknown> = Promise.resolve()
let commerceFetchQueue: Promise<unknown> = Promise.resolve()

// Android paymentSettingsMutex: concurrent callers serialize, then re-check
// the 12h cache inside the lock.
function getOrFetchPaymentSettings(): Promise<Record<string, unknown> | null> {
  const run = paymentSettingsQueue.then(
    () => getOrFetchPaymentSettingsLocked(),
    () => getOrFetchPaymentSettingsLocked(),
  )
  paymentSettingsQueue = run.catch(() => undefined)
  return run
}

async function getOrFetchPaymentSettingsLocked(): Promise<Record<
  string,
  unknown
> | null> {
  const cached = getCachedPaymentSettings(false)
  if (cached) return cached
  try {
    const rows = await shikhoApi.supabaseTable<Array<Record<string, unknown>>>(
      'course_payment_settings',
      '?select=*&limit=1',
    )
    if (Array.isArray(rows) && rows.length > 0 && rows[0]) {
      saveCachedPaymentSettings(rows[0])
      return rows[0]
    }
  } catch {
    /* fall through to the expired-cache fallback below */
  }
  return getCachedPaymentSettings(true)
}

// Android commerceFetchMutex: calls serialize; a queued non-force call then
// hits the 45s elapsed-realtime debounce instead of refetching.
export function fetchCourseCommerceStatus(
  input: {
    phone?: string | null
    userId: string
  },
  options?: { forceRefresh?: boolean },
): Promise<CommerceSnapshot> {
  const run = commerceFetchQueue.then(
    () => fetchCourseCommerceStatusLocked(input, options),
    () => fetchCourseCommerceStatusLocked(input, options),
  )
  commerceFetchQueue = run.catch(() => undefined)
  return run
}

async function fetchCourseCommerceStatusLocked(
  input: {
    phone?: string | null
    userId: string
  },
  options?: { forceRefresh?: boolean },
): Promise<CommerceSnapshot> {
  const account = resolveCommerceAccount(input)
  if (!account.isLoggedIn) return { enrollments: [], transactions: [] }

  const nowElapsed = performance.now()
  if (
    !options?.forceRefresh &&
    lastCommerceSnapshot &&
    lastCommerceCacheKey === account.cacheKey &&
    nowElapsed - lastCommerceFetchedElapsedMs < COMMERCE_DEBOUNCE_MS
  ) {
    return lastCommerceSnapshot
  }

  try {
    // Pre-populate payment_settings from the 12h cache (0 network calls);
    // the RPC response overwrites it when it carries fresh settings.
    const root: CommerceSnapshot = {}
    const cachedSettings = getCachedPaymentSettings(false)
    if (cachedSettings) root.payment_settings = cachedSettings

    const rpc = await shikhoApi.supabaseRpc<CommerceSnapshot>(
      'get_student_course_commerce_status',
      {
        p_device_id: getWebDeviceId(),
        p_shikho_account_key: account.accountKey,
        p_shikho_user_id: account.userId || account.accountKey,
        p_user_phone: account.normPhone,
      },
    )
    if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc)) {
      throw new Error('Commerce status unavailable')
    }

    if (
      rpc.payment_settings &&
      typeof rpc.payment_settings === 'object' &&
      !Array.isArray(rpc.payment_settings)
    ) {
      root.payment_settings = rpc.payment_settings
      saveCachedPaymentSettings(rpc.payment_settings)
    }
    // Android copies only payment_settings/enrollments/transactions from
    // the RPC into the snapshot root; rpc.payment_methods is not copied
    // (parseSnapshotJson's separate array is therefore empty on this path).

    // Android sanitizeAndAddEnrollmentRow(): keep only this student's rows,
    // dedupe by row id, and reset hijacked/stale rows to REQUESTED before
    // they are shown or cached.
    const matchedEnrollments: CommerceEnrollment[] = []
    const seenEnrollmentIds = new Set<string>()
    for (const item of rpc.enrollments ?? []) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      if (!doesRowBelongToStudent(row, account)) continue
      const rowId = rowText(row, 'id')
      if (rowId) {
        if (seenEnrollmentIds.has(rowId)) continue
        seenEnrollmentIds.add(rowId)
      }
      const enrollment = { ...(item as CommerceEnrollment) }
      if (needsStatusResetToRequested(enrollment, currentTrustedTimeMillis())) {
        enrollment.status = 'REQUESTED'
        enrollment.access_status = 'REQUESTED'
      }
      matchedEnrollments.push(enrollment)
    }

    const matchedTransactions: Array<Record<string, unknown>> = []
    const seenTxIds = new Set<string>()
    for (const tx of rpc.transactions ?? []) {
      if (!tx || typeof tx !== 'object') continue
      const row = tx as Record<string, unknown>
      const enrollmentId = rowText(row, 'enrollment_id')
      if (
        doesRowBelongToStudent(row, account) ||
        (enrollmentId && seenEnrollmentIds.has(enrollmentId))
      ) {
        const txId = rowText(row, 'id')
        if (!txId || !seenTxIds.has(txId)) {
          if (txId) seenTxIds.add(txId)
          matchedTransactions.push(row)
        }
      }
    }

    // Only query course_payment_settings if neither the 12h cache nor the
    // RPC provided it (Android getOrFetchPaymentSettings call site).
    if (!root.payment_settings) {
      const liveSettings = await getOrFetchPaymentSettings()
      if (liveSettings) root.payment_settings = liveSettings
    }

    root.enrollments = matchedEnrollments
    root.transactions = matchedTransactions
    saveCachedCommerceSnapshot(root, account.cacheKey)
    lastCommerceSnapshot = root
    lastCommerceCacheKey = account.cacheKey
    lastCommerceFetchedElapsedMs = performance.now()
    return root
  } catch {
    // Android fetchCourseCommerceStatus(): any failure (RPC error, missing
    // server config, exception) falls back to the cached snapshot for this
    // exact account — never to an unlocked default.
    return getCachedCourseCommerceSnapshot(input)
  }
}

// CourseCommerceRepository.parseIsoTimestampMillis: only the five listed
// patterns, all interpreted in UTC (naive timestamps are UTC, not browser
// local), then the strip-fraction/offset fallback. SimpleDateFormat is
// lenient, so out-of-range fields roll over like Date.UTC does.
function parseTime(value?: string | null): number | null {
  if (!value || !value.trim() || value.trim().toLowerCase() === 'null') {
    return null
  }
  const clean = value.trim()
  const withOffset =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})$/.exec(
      clean,
    )
  if (withOffset) {
    const [, y, mo, d, h, mi, sec, frac, zone] = withOffset
    // Patterns are SSSXXX / XXX: a fractional part is only in the first.
    if (!frac || frac.length === 3) {
      let ms = Date.UTC(
        Number(y),
        Number(mo) - 1,
        Number(d),
        Number(h),
        Number(mi),
        Number(sec),
        frac ? Number(frac) : 0,
      )
      if (zone !== 'Z') {
        const sign = zone.startsWith('-') ? -1 : 1
        const digits = zone.slice(1).replace(':', '')
        ms -=
          sign *
          (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4))) *
          60_000
      }
      return ms
    }
  }
  const naive =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})$/.exec(clean)
  if (naive) {
    const [, y, mo, d, h, mi, sec] = naive
    return Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(sec),
    )
  }
  // Fallback: substringBefore(".").substringBefore("+").replace("Z", "")
  // parsed as yyyy-MM-dd'T'HH:mm:ss in UTC (prefix parse).
  const base = clean.split('.')[0].split('+')[0].replaceAll('Z', '')
  const fallback =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(base)
  if (fallback) {
    const [, y, mo, d, h, mi, sec] = fallback
    return Date.UTC(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h),
      Number(mi),
      Number(sec),
    )
  }
  return null
}

function enrollmentProgramId(enrollment: CommerceEnrollment): string {
  return commerceText(enrollment.program_id) || commerceText(enrollment.course_id)
}

function enrollmentProgramTitle(enrollment: CommerceEnrollment): string {
  return (
    commerceText(enrollment.program_title) || commerceText(enrollment.course_title)
  )
}

// Android parseEnrollmentItem() mappedState, including the hijacked-request
// reset, trial-expiry and installment-overdue downgrades. Applied on every
// read, so a cached snapshot ages exactly like Android's.
function mappedCourseAccessState(
  enrollment: CommerceEnrollment,
  nowMs: number,
): CourseAccessState {
  const rawStatus = (
    commerceText(enrollment.status) ||
    commerceText(enrollment.access_status) ||
    'REQUESTED'
  ).toUpperCase()
  const effectiveRawStatus = needsStatusResetToRequested(enrollment, nowMs)
    ? 'REQUESTED'
    : rawStatus
  const paidAmount = commerceNumber(enrollment.paid_amount) || 0
  const totalPrice = commerceNumber(
    enrollment.total_price,
    commerceNumber(enrollment.total_fee),
  )
  const dueAmount = commerceNumber(
    enrollment.due_amount,
    Math.max(0, totalPrice - paidAmount),
  )
  const nextDueMs = parseTime(
    cleanIso(enrollment.next_due_date) ||
      cleanIso(enrollment.next_installment_due_at),
  )
  const trialEndsMs = parseTime(
    cleanIso(enrollment.trial_ends_at) || cleanIso(enrollment.trial_expires_at),
  )

  switch (effectiveRawStatus) {
    case 'REQUESTED':
    case 'ACCESS_REQUESTED':
    case 'PENDING_APPROVAL':
      return 'ACCESS_REQUESTED'
    case 'APPROVED_TO_BUY':
    case 'APPROVED_UNPAID':
    case 'TRIAL_EXPIRED':
      return 'APPROVED_TO_BUY'
    case 'TRIAL_ACTIVE':
      return trialEndsMs !== null && nowMs < trialEndsMs
        ? 'ACTIVE'
        : 'APPROVED_TO_BUY'
    case 'PAYMENT_PENDING':
    case 'PENDING_VERIFICATION':
      return 'PAYMENT_PENDING'
    case 'PAYMENT_REJECTED':
    case 'REJECTED':
      return 'PAYMENT_REJECTED'
    case 'ACTIVE':
    case 'INSTALLMENT_ACTIVE':
    case 'PARTIAL_PAID':
      if (paidAmount <= 0 && trialEndsMs !== null && nowMs >= trialEndsMs) {
        return 'APPROVED_TO_BUY'
      }
      if (
        paidAmount > 0 &&
        dueAmount > 0 &&
        nextDueMs !== null &&
        nowMs > nextDueMs
      ) {
        return 'INSTALLMENT_OVERDUE'
      }
      return 'ACTIVE'
    case 'OVERDUE':
    case 'INSTALLMENT_OVERDUE':
      return 'INSTALLMENT_OVERDUE'
    case 'REVOKED':
    case 'BLOCKED':
    case 'LOCKED_BLURRED':
      return 'LOCKED_BLURRED'
    default:
      return 'LOCKED_BLURRED'
  }
}

function trialEnabledFor(
  enrollment: CommerceEnrollment,
  nowMs: number,
): boolean {
  const rawStatus = (
    commerceText(enrollment.status) || commerceText(enrollment.access_status)
  ).toUpperCase()
  const trialEndsMs = parseTime(
    cleanIso(enrollment.trial_ends_at) || cleanIso(enrollment.trial_expires_at),
  )
  return (
    commerceBool(enrollment.trial_enabled) ||
    rawStatus === 'TRIAL_ACTIVE' ||
    (trialEndsMs !== null && nowMs < trialEndsMs) ||
    commerceInt(enrollment.trial_days, commerceInt(enrollment.trial_days_granted)) > 0 ||
    commerceInt(enrollment.trial_hours) > 0
  )
}

function isTrialCurrentlyActiveFor(
  enrollment: CommerceEnrollment,
  nowMs: number,
): boolean {
  const trialEndsMs = parseTime(
    cleanIso(enrollment.trial_ends_at) || cleanIso(enrollment.trial_expires_at),
  )
  return (
    trialEnabledFor(enrollment, nowMs) &&
    mappedCourseAccessState(enrollment, nowMs) === 'ACTIVE' &&
    commerceNumber(enrollment.paid_amount) <= 0 &&
    trialEndsMs !== null &&
    nowMs < trialEndsMs
  )
}

function isTrialExpiredFor(
  enrollment: CommerceEnrollment,
  nowMs: number,
): boolean {
  const trialEndsMs = parseTime(
    cleanIso(enrollment.trial_ends_at) || cleanIso(enrollment.trial_expires_at),
  )
  const isTrialUsed =
    commerceBool(enrollment.is_trial_used) ||
    commerceBool(enrollment.trial_used) ||
    Boolean(cleanIso(enrollment.trial_started_at)) ||
    (commerceText(enrollment.status) || commerceText(enrollment.access_status))
      .toUpperCase() === 'TRIAL_EXPIRED' ||
    (trialEndsMs !== null && nowMs >= trialEndsMs)
  return (
    commerceNumber(enrollment.paid_amount) <= 0 &&
    ((trialEndsMs !== null && nowMs >= trialEndsMs) ||
      (isTrialUsed &&
        !isTrialCurrentlyActiveFor(enrollment, nowMs) &&
        trialEndsMs !== null))
  )
}

function isOverdueNowFor(enrollment: CommerceEnrollment, nowMs: number): boolean {
  const mapped = mappedCourseAccessState(enrollment, nowMs)
  if (mapped === 'INSTALLMENT_OVERDUE') return true
  const paidAmount = commerceNumber(enrollment.paid_amount) || 0
  const totalPrice = commerceNumber(
    enrollment.total_price,
    commerceNumber(enrollment.total_fee),
  )
  const dueAmount = commerceNumber(
    enrollment.due_amount,
    Math.max(0, totalPrice - paidAmount),
  )
  const nextDueMs = parseTime(
    cleanIso(enrollment.next_due_date) ||
      cleanIso(enrollment.next_installment_due_at),
  )
  return (
    mapped === 'ACTIVE' &&
    paidAmount > 0 &&
    dueAmount > 0 &&
    nextDueMs !== null &&
    nowMs > nextDueMs
  )
}

// Android CourseCommerceItemState.effectiveState.
function effectiveCourseAccessState(
  enrollment: CommerceEnrollment,
  nowMs: number,
): CourseAccessState {
  if (isOverdueNowFor(enrollment, nowMs)) return 'INSTALLMENT_OVERDUE'
  if (isTrialCurrentlyActiveFor(enrollment, nowMs)) return 'ACTIVE'
  const mapped = mappedCourseAccessState(enrollment, nowMs)
  if (
    mapped === 'ACTIVE' &&
    commerceNumber(enrollment.paid_amount) <= 0 &&
    isTrialExpiredFor(enrollment, nowMs)
  ) {
    return 'APPROVED_TO_BUY'
  }
  return mapped
}

// Android statePriority(): when several rows exist for one program, the
// highest-priority effective state wins (parseSnapshotJson map building).
function statePriority(state: CourseAccessState): number {
  switch (state) {
    case 'ACTIVE':
      return 7
    case 'PAYMENT_PENDING':
      return 6
    case 'INSTALLMENT_OVERDUE':
      return 5
    case 'APPROVED_TO_BUY':
      return 4
    case 'PAYMENT_REJECTED':
      return 3
    case 'ACCESS_REQUESTED':
      return 2
    case 'LOCKED_BLURRED':
      return 1
  }
}

export function commerceEnrollmentFor(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
): CommerceEnrollment | undefined {
  // Android parseSnapshotJson builds enrollmentsByProgramId: one row per
  // programId (blank programId rows dropped by parseEnrollmentItem), the
  // highest effective-state priority wins and ties go to the later row
  // (>=), map order is first-insertion order of each programId. Lookup is
  // direct id first, else the FIRST map value whose title matches.
  const nowMs = currentTrustedTimeMillis()
  const byProgramId = new Map<string, CommerceEnrollment>()
  for (const item of snapshot?.enrollments ?? []) {
    if (!item || typeof item !== 'object') continue
    const progId = enrollmentProgramId(item)
    if (!progId) continue
    const existing = byProgramId.get(progId)
    if (
      !existing ||
      statePriority(effectiveCourseAccessState(item, nowMs)) >=
        statePriority(effectiveCourseAccessState(existing, nowMs))
    ) {
      byProgramId.set(progId, item)
    }
  }
  const direct = byProgramId.get(programId)
  if (direct) return direct
  if (!titleBn?.trim()) return undefined
  const wanted = titleBn.trim().toLowerCase()
  for (const item of byProgramId.values()) {
    if (enrollmentProgramTitle(item).toLowerCase() === wanted) return item
  }
  return undefined
}

// Android CourseCommerceSnapshot.isCourseActivelyUnlocked() +
// CourseCommerceItemState.isCurrentlyUnlockedForStudy: unlocked only for an
// ACTIVE (non-overdue, trial-not-expired) enrollment. An overdue installment
// locks immediately, including when the row came from the cached snapshot.
export function isCourseActivelyUnlocked(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
): boolean {
  const enrollment = commerceEnrollmentFor(snapshot, programId, titleBn)
  if (!enrollment) return false
  const nowMs = currentTrustedTimeMillis()
  if (isOverdueNowFor(enrollment, nowMs)) return false
  if (isTrialCurrentlyActiveFor(enrollment, nowMs)) return true
  if (mappedCourseAccessState(enrollment, nowMs) !== 'ACTIVE') return false
  if (
    commerceNumber(enrollment.paid_amount) <= 0 &&
    isTrialExpiredFor(enrollment, nowMs)
  ) {
    return false
  }
  const paidAmount = commerceNumber(enrollment.paid_amount) || 0
  const totalPrice = commerceNumber(
    enrollment.total_price,
    commerceNumber(enrollment.total_fee),
  )
  const dueAmount = commerceNumber(
    enrollment.due_amount,
    Math.max(0, totalPrice - paidAmount),
  )
  const nextDueMs = parseTime(
    cleanIso(enrollment.next_due_date) ||
      cleanIso(enrollment.next_installment_due_at),
  )
  if (dueAmount > 0 && nextDueMs !== null && nowMs > nextDueMs) return false
  return true
}

// Android CourseCommerceSnapshot.resolveCourseItemState(): the enrollment's
// effective state, or LOCKED_BLURRED when there is no enrollment row.
export function resolveCourseAccessState(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
): CourseAccessState {
  const enrollment = commerceEnrollmentFor(snapshot, programId, titleBn)
  if (!enrollment) return 'LOCKED_BLURRED'
  return effectiveCourseAccessState(enrollment, currentTrustedTimeMillis())
}

// CourseEnrollmentDetailsScreen.kt: exact GetEnrolledAcademicProgram query
// and variables (batch_id / className / normalized group / vendor).
export async function fetchEnrolledProgramsForEnrollmentDetails(input: {
  batchId?: string | null
  className?: string | null
  group?: string | null
  vendor?: string
}): Promise<EnrolledProgram[]> {
  const className = input.className?.trim() || null
  const response = await shikhoApi.graphql<AcademicProgramData>(
    'GetEnrolledAcademicProgram',
    `query GetEnrolledAcademicProgram($batch_id: String, $className: AcademicProgramClassEnum, $group: StudyGroupTypeEnum, $vendor: VendorEnum) {
      listAcademicProgramByEnrollment(batch_id: $batch_id, class: $className, group: $group, vendor: $vendor) {
        enrolled_programs {
          id
          title_bn
          banner_url
          enrollment_details {
            expiry_date
            type
          }
        }
      }
    }`,
    {
      batch_id: input.batchId?.trim() || null,
      className,
      group: normalizeStudyGroupEnum(className, input.group),
      vendor: input.vendor ?? 'BD',
    },
  )
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return response.data?.listAcademicProgramByEnrollment?.enrolled_programs ?? []
}

const PHASE_ITEM_FIELDS = `
          id
          academic_program_id
          batch_id
          title
          status
          is_current
          has_enrolment
          has_free_trial_enrolment
          is_backlog
          is_last_month
          is_purchasable
          course_progress_percentage
          start_date
          end_date
          type
          facebook_group_url
          syllabus_attachment_url
          report_exists
          report_version`

// ProgramPhasesByStudent, split exactly as Android calls it:
// CourseRepository.getProgramPhases (Courses + enrollment details) sends
// only $program_id — no course_progress_percentage variable or argument.
// HomeViewModel.fetchWeeklyRoutine/fetchMonthlyRoutine send
// course_progress_percentage: true. Android queries programPhasesByStudent
// only; there is no programPhases fallback root field.
async function fetchProgramPhasesVariant(
  programId: string,
  withCourseProgress: boolean,
): Promise<PhaseItem[]> {
  const response = await shikhoApi.graphql<{
    programPhasesByStudent?: { data?: PhaseItem[] } | null
  }>(
    'ProgramPhasesByStudent',
    withCourseProgress
      ? `query ProgramPhasesByStudent($program_id: String!, $course_progress_percentage: Boolean) {
          programPhasesByStudent(program_id: $program_id, course_progress_percentage: $course_progress_percentage) {
            data { ${PHASE_ITEM_FIELDS}
            }
          }
        }`
      : `query ProgramPhasesByStudent($program_id: String!) {
          programPhasesByStudent(program_id: $program_id) {
            data { ${PHASE_ITEM_FIELDS}
            }
          }
        }`,
    withCourseProgress
      ? { program_id: programId, course_progress_percentage: true }
      : { program_id: programId },
  )
  if (response.data?.programPhasesByStudent) {
    return response.data.programPhasesByStudent.data ?? []
  }
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return []
}

export async function fetchProgramPhases(programId: string): Promise<PhaseItem[]> {
  return fetchProgramPhasesVariant(programId, false)
}

export async function fetchProgramPhasesForHome(programId: string): Promise<PhaseItem[]> {
  return fetchProgramPhasesVariant(programId, true)
}

// CourseEnrollmentDetailsScreen's own ProgramPhasesByStudent query: same
// Courses variant (no course_progress_percentage variable).
export async function fetchProgramPhasesForEnrollmentDetails(
  programId: string,
): Promise<PhaseItem[]> {
  return fetchProgramPhasesVariant(programId, false)
}

type AcademicSubjectsResult = {
  id?: string | null
  subjects?: AcademicSubject[]
  subjects_progress_bar?: SubjectProgress[]
  trial_subject_list?: string[]
}

async function fetchAcademicSubjectsOnce(
  programId: string,
  phaseId?: string | null,
): Promise<AcademicSubjectsResult | undefined> {
  const hasPhase = Boolean(phaseId?.trim())
  const response = await shikhoApi.graphql<{
    academicProgram?: AcademicSubjectsResult
  }>(
    'GetAcademicSubjects',
    hasPhase
      ? `query GetAcademicSubjects($programId: String!, $phase_id: String!) {
          academicProgram(id: $programId, show_subject_progress_bar: true, phase_id: $phase_id) {
            subjects { code color_code display_bn icon }
            subjects_progress_bar { completed_chapters total_chapters code percentage }
            trial_subject_list
          }
        }`
      : `query GetAcademicSubjects($programId: String!) {
          academicProgram(id: $programId, show_subject_progress_bar: true) {
            subjects { code color_code display_bn icon }
            subjects_progress_bar { completed_chapters total_chapters code percentage }
            trial_subject_list
          }
        }`,
    hasPhase ? { programId, phase_id: phaseId } : { programId },
  )
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return response.data?.academicProgram
}

/**
 * CourseViewModel.loadSubjects subject fetch: with a phase, query that
 * phase first; when it yields no subjects (or fails), retry without a
 * phase and use that result — subjects AND progress bars together, never
 * mixed across the two responses. A phaseless result with subjects wins
 * over an empty phased one; when both are empty the phased response is
 * kept. Only when every attempt fails does the error surface.
 */
export async function fetchAcademicSubjects(programId: string, phaseId?: string | null) {
  if (!phaseId?.trim()) return fetchAcademicSubjectsOnce(programId, null)

  let phased: AcademicSubjectsResult | undefined
  let phasedError: unknown
  try {
    phased = await fetchAcademicSubjectsOnce(programId, phaseId)
  } catch (error) {
    phasedError = error
  }
  if (phased?.subjects?.length) return phased

  try {
    const phaseless = await fetchAcademicSubjectsOnce(programId, null)
    if (phaseless?.subjects?.length) return phaseless
    return phased ?? phaseless
  } catch (error) {
    if (phased) return phased
    throw phasedError ?? error
  }
}

export async function fetchPhaseWiseChapters(
  programId: string,
  phaseId: string,
  subjectCode: string,
): Promise<AcademicChapter[]> {
  // Android CourseRepository.getPhaseWiseChapters exactly: operation,
  // variables (subject_id carries the subject CODE) and field selection.
  // Extra fields (name/no/topics) are NOT selected here: if the server
  // rejects them the whole query fails and no chapters load.
  const response = await shikhoApi.graphql<{
    listAcademicProgramChapters?: { data?: AcademicChapter[] }
  }>(
    'PhaseWiseChapters',
    `query PhaseWiseChapters($program_id: String!, $phase_id: String!, $subject_id: String!) {
      listAcademicProgramChapters(program_id: $program_id, phase_id: $phase_id, subject_id: $subject_id, show_chapter_progress_bar: true) {
        data {
          id
          batch_id
          chapter_id
          chapter_name
          chapter_no
          program_id
          status
          subject_icon
          class_counter
          exam_counter
          chapters_progress_percentage
        }
      }
    }`,
    { program_id: programId, phase_id: phaseId, subject_id: subjectCode },
  )
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return response.data?.listAcademicProgramChapters?.data ?? []
}

/**
 * Phaseless programs (CourseRepository.fetchProgramChapters): chapters come
 * straight from AcademicProgramChapters with program_id + subject_id, no
 * phase_id. Field selection is Android's exact phaseless selection.
 */
export async function fetchProgramChapters(
  programId: string,
  subjectCode: string,
): Promise<AcademicChapter[]> {
  const response = await shikhoApi.graphql<{
    listAcademicProgramChapters?: { data?: AcademicChapter[] }
  }>(
    'AcademicProgramChapters',
    `query AcademicProgramChapters($program_id: String!, $subject_id: String!) {
      listAcademicProgramChapters(program_id: $program_id, subject_id: $subject_id, show_chapter_progress_bar: true) {
        data {
          id
          chapter_id
          chapter_name
          chapter_no
          status
          class_counter
          exam_counter
          chapters_progress_percentage
        }
      }
    }`,
    { program_id: programId, subject_id: subjectCode },
  )
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return response.data?.listAcademicProgramChapters?.data ?? []
}

// JSONObject.optDouble(key, fallback): numbers pass through, numeric
// strings parse, everything else (null, boolean, object, blank/garbage
// string) yields the fallback. Callers apply Android's NaN -> 0 where it
// does; plan-candidate selection keeps NaN as its sentinel.
function commerceNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const clean = value.trim()
    if (!clean) return fallback
    const parsed = Number(clean)
    return Number.isNaN(parsed) ? fallback : parsed
  }
  return fallback
}

// JSONObject.optInt(key, fallback): truncates toward zero.
function commerceInt(value: unknown, fallback = 0): number {
  const parsed = commerceNumber(value, Number.NaN)
  return Number.isNaN(parsed) ? fallback : Math.trunc(parsed)
}

// JSONObject.optBoolean(key, fallback): booleans pass through, the strings
// "true"/"false" (any case) parse, everything else yields the fallback.
function commerceBool(value: unknown, fallback = false): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true
    if (value.toLowerCase() === 'false') return false
  }
  return fallback
}

function hasField(row: Record<string, unknown> | undefined, key: string): boolean {
  return Boolean(row) && key in (row as Record<string, unknown>)
}

// JSONObject.optCleanString(key): optString coercion, trimmed, blank or
// literal "null" becomes "".
function commerceText(value: unknown): string {
  const clean = optStringText(value).trim()
  return clean && clean.toLowerCase() !== 'null' ? clean : ''
}

const DUMMY_PAYMENT_NUMBERS = new Set([
  '01700000000',
  '01800000000',
  '01900000000',
  '01600000000',
  '01500000000',
  '01300000000',
  '01400000000',
  '00000000000',
  '1234567890',
  '12345678901',
])

export function isRealPaymentNumber(raw?: string | null): boolean {
  if (!raw?.trim()) return false
  const clean = raw.trim()
  if (clean.toLowerCase() === 'null' || clean.length < 6) return false
  const digits = clean.replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit))).replace(/\D/g, '')
  if (!digits || DUMMY_PAYMENT_NUMBERS.has(digits)) return false
  if (digits.length === 11 && digits.endsWith('00000000')) return false
  return true
}

export function formatTaka(amount: number, language: 'bn' | 'en' = 'bn'): string {
  return formatTakaBn(amount, language)
}

type CommerceLanguage = 'bn' | 'en'

function commerceTr(language: CommerceLanguage, en: string, bn: string): string {
  return language === 'bn' ? bn : en
}

// JSONObject.optString(key, fallback): fallback only when missing/JSON null.
function optStringOr(
  row: Record<string, unknown>,
  key: string,
  fallback: string,
): string {
  return key in row && row[key] !== null && row[key] !== undefined
    ? optStringText(row[key])
    : fallback
}

function defaultInstallmentPlans(
  totalPrice: number,
  allowInstallments: boolean,
  language: CommerceLanguage = 'bn',
): InstallmentPlanOption[] {
  const price = totalPrice > 0 ? totalPrice : 1000
  const full: InstallmentPlanOption = {
    planId: 'full',
    titleBn: commerceTr(
      language,
      `One-Time Full Payment (${formatTakaBn(price, language)})`,
      `এককালীন সম্পূর্ণ পেমেন্ট (${formatTakaBn(price, language)})`,
    ),
    installmentsCount: 1,
    intervalDays: 0,
    firstAmount: price,
    perInstallmentAmount: price,
  }
  if (!allowInstallments || price <= 0) return [full]
  const part2 = Math.round(price / 2)
  const part5 = Math.round(price / 5)
  const part3 = Math.round(price / 3)
  return [
    full,
    {
      planId: 'inst_2_weekly',
      titleBn: commerceTr(
        language,
        `2 Installments (${formatTakaBn(part2, language)} now + ${formatTakaBn(price - part2, language)} later)`,
        `২ কিস্তিতে পরিশোধ (প্রথমে ${formatTakaBn(part2, language)} + পরে ${formatTakaBn(price - part2, language)})`,
      ),
      installmentsCount: 2,
      intervalDays: 15,
      firstAmount: part2,
      perInstallmentAmount: price - part2,
    },
    {
      planId: 'inst_5_weekly',
      titleBn: commerceTr(
        language,
        `5 Installments (${formatTakaBn(part5, language)} / week)`,
        `৫ কিস্তিতে পরিশোধ (প্রতি সপ্তাহে ${formatTakaBn(part5, language)} করে)`,
      ),
      installmentsCount: 5,
      intervalDays: 7,
      firstAmount: part5,
      perInstallmentAmount: part5,
    },
    {
      planId: 'inst_3_ten_days',
      titleBn: commerceTr(
        language,
        `3 Installments (${formatTakaBn(part3, language)} every 10 days)`,
        `৩ কিস্তিতে পরিশোধ (প্রতি ১০ দিন পরপর ${formatTakaBn(part3, language)} করে)`,
      ),
      installmentsCount: 3,
      intervalDays: 10,
      firstAmount: part3,
      perInstallmentAmount: part3,
    },
  ]
}

function parseInstallmentPlans(
  raw: unknown,
  totalPrice: number,
  allowInstallments: boolean,
  language: CommerceLanguage = 'bn',
): InstallmentPlanOption[] {
  let values: unknown[] | null = null
  if (Array.isArray(raw)) values = raw
  else if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw.trim()) as unknown
      if (Array.isArray(parsed)) values = parsed
    } catch {
      values = null
    }
  }
  if (values && values.length > 0) {
    const plans: InstallmentPlanOption[] = []
    values.forEach((value, index) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return
      const item = value as Record<string, unknown>
      // Android: has(is_enabled) && !optBoolean(is_enabled, true) skips,
      // same for enabled; other flags do not disable a plan.
      if (hasField(item, 'is_enabled') && !commerceBool(item.is_enabled, true)) return
      if (hasField(item, 'enabled') && !commerceBool(item.enabled, true)) return
      const count = Math.max(
        1,
        commerceInt(
          item.installments_count,
          commerceInt(item.installment_count, commerceInt(item.count, 1)),
        ),
      )
      const interval = commerceInt(item.interval_days, count > 1 ? 7 : 0)
      const defaultPart = totalPrice > 0 ? Math.round(totalPrice / count) : 0
      const firstAmount =
        [
          item.first_amount,
          item.first_payment,
          item.amount_per_installment,
          item.per_installment_amount,
          item.installment_amount,
          item.amount,
        ]
          .map((candidate) => commerceNumber(candidate, Number.NaN))
          .find((candidate) => !Number.isNaN(candidate) && candidate > 0) ??
        defaultPart
      const perInstallmentAmount =
        [
          item.per_installment_amount,
          item.amount_per_installment,
          item.installment_amount,
          item.amount,
        ]
          .map((candidate) => commerceNumber(candidate, Number.NaN))
          .find((candidate) => !Number.isNaN(candidate) && candidate > 0) ??
        firstAmount
      const rawTitle =
        [optStringOr(item, 'title_bn', ''), optStringOr(item, 'title', ''), optStringOr(item, 'name', '')].find(
          (candidate) => candidate.trim(),
        ) ?? ''
      plans.push({
        planId: optStringOr(item, 'plan_id', optStringOr(item, 'id', `plan_${index}`)),
        titleBn:
          rawTitle.trim()
            ? rawTitle
            : count === 1
              ? commerceTr(
                  language,
                  `One-Time Full Payment (${formatTakaBn(totalPrice, language)})`,
                  `এককালীন সম্পূর্ণ পেমেন্ট (${formatTakaBn(totalPrice, language)})`,
                )
              : commerceTr(
                  language,
                  `${count} Installments (${formatTakaBn(firstAmount, language)} each)`,
                  `${toLocalizedDigits(count, language)} কিস্তিতে পরিশোধ (${formatTakaBn(firstAmount, language)} করে)`,
                ),
        installmentsCount: count,
        intervalDays: interval,
        firstAmount,
        perInstallmentAmount,
      })
    })
    if (plans.length) return plans
  }
  return defaultInstallmentPlans(totalPrice, allowInstallments, language)
}

function parsePaymentMethods(
  snapshot?: CommerceSnapshot,
  language: CommerceLanguage = 'bn',
): PaymentMethodOption[] {
  const settings = snapshot?.payment_settings ?? {}
  const result: PaymentMethodOption[] = []
  const disabled = new Set<string>()
  const added = new Set<string>()

  const parseArray = (values: unknown[] | null) => {
    if (!values) return
    for (const value of values) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const item = value as Record<string, unknown>
      const rawCode = optStringOr(
        item,
        'code',
        optStringOr(item, 'method_code', optStringOr(item, 'id', '')),
      ).trim()
      const rawName = optStringOr(
        item,
        'name_bn',
        optStringOr(
          item,
          'name',
          optStringOr(item, 'title_bn', optStringOr(item, 'title', rawCode)),
        ),
      ).trim()
      const codeKey = (rawCode || rawName).toLowerCase()
      // Android: first present flag wins, in this order.
      const enabled = hasField(item, 'is_enabled')
        ? commerceBool(item.is_enabled, true)
        : hasField(item, 'enabled')
          ? commerceBool(item.enabled, true)
          : hasField(item, 'is_active')
            ? commerceBool(item.is_active, true)
            : hasField(item, 'active')
              ? commerceBool(item.active, true)
              : true
      if (!enabled) {
        if (codeKey) disabled.add(codeKey)
        continue
      }
      const accountNumber = [
        optStringOr(item, 'account_number', ''),
        optStringOr(item, 'number', ''),
        optStringOr(item, 'wallet_number', ''),
        optStringOr(item, 'phone', ''),
        optStringOr(item, 'account_no', ''),
      ]
        .find((candidate) => isRealPaymentNumber(candidate))
        ?.trim()
      if (!accountNumber) continue
      const code = rawCode || rawName
      const nameBn = rawName || code
      const accountTypeRaw = optStringOr(
        item,
        'account_type',
        optStringOr(
          item,
          'type',
          optStringOr(
            item,
            'mode',
            commerceTr(language, 'Send Money', 'Send Money করুন'),
          ),
        ),
      ).trim()
      const instructionRaw = optStringOr(
        item,
        'instruction_bn',
        optStringOr(item, 'instruction', optStringOr(item, 'note', '')),
      ).trim()
      const colorRaw = optStringOr(
        item,
        'color_hex',
        optStringOr(item, 'color', ''),
      ).trim()
      if (codeKey) added.add(codeKey)
      result.push({
        id: optStringOr(item, 'id', code.toLowerCase()),
        code,
        nameBn,
        accountNumber,
        accountType:
          accountTypeRaw || commerceTr(language, 'Send Money', 'Send Money করুন'),
        instructionBn:
          instructionRaw.toLowerCase() === 'null' ? '' : instructionRaw,
        colorHex: colorRaw.toLowerCase() === 'null' ? '' : colorRaw,
      })
    }
  }

  parseArray(
    Array.isArray(snapshot?.payment_methods) ? snapshot.payment_methods : null,
  )
  // Android settingsObj.opt("payment_methods_json") ?: opt("payment_methods")
  // ?: opt("methods_json"): JSONObject.NULL is not null, so an explicit
  // JSON null does NOT fall through to the next key.
  const rawMethods = hasField(settings, 'payment_methods_json')
    ? settings.payment_methods_json
    : hasField(settings, 'payment_methods')
      ? settings.payment_methods
      : hasField(settings, 'methods_json')
        ? settings.methods_json
        : undefined
  let jsonArr: unknown[] | null = null
  if (Array.isArray(rawMethods)) jsonArr = rawMethods
  else if (typeof rawMethods === 'string' && rawMethods.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(rawMethods.trim()) as unknown
      if (Array.isArray(parsed)) jsonArr = parsed
    } catch {
      jsonArr = null
    }
  }
  parseArray(jsonArr)
  const hasExplicitList = jsonArr !== null && jsonArr.length > 0
  if (!hasExplicitList) {
    const columns = [
      ['bkash', 'bKash', 'bKash', 'বিকাশ', 'bkash_number', 'bkash_enabled'],
      ['nagad', 'Nagad', 'Nagad', 'নগদ', 'nagad_number', 'nagad_enabled'],
      ['rocket', 'Rocket', 'Rocket', 'রকেট', 'rocket_number', 'rocket_enabled'],
      ['upay', 'Upay', 'Upay', 'উপায়', 'upay_number', 'upay_enabled'],
      ['cellfin', 'CellFin', 'CellFin', 'সেলফিন', 'cellfin_number', 'cellfin_enabled'],
    ] as const
    for (const [id, code, nameEn, nameBn, numberColumn, enabledColumn] of columns) {
      if (added.has(id) || disabled.has(id)) continue
      const colEnabled = hasField(settings, enabledColumn)
        ? commerceBool(settings[enabledColumn], true)
        : true
      const accountNumber = optStringOr(settings, numberColumn, '').trim()
      if (colEnabled && isRealPaymentNumber(accountNumber)) {
        added.add(id)
        result.push({
          id,
          code,
          nameBn: commerceTr(language, nameEn, nameBn),
          accountNumber,
          accountType: commerceTr(language, 'Send Money', 'Send Money করুন'),
          instructionBn: '',
          colorHex: '',
        })
      }
    }
  }
  return result
}

export function courseCommerceDetail(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
  language: CommerceLanguage = 'bn',
): CourseCommerceDetail {
  const enrollment = commerceEnrollmentFor(snapshot, programId, titleBn)
  const totalPrice = commerceNumber(
    enrollment?.total_price,
    commerceNumber(enrollment?.total_fee),
  )
  const paidAmount = commerceNumber(enrollment?.paid_amount) || 0
  const dueAmount = commerceNumber(
    enrollment?.due_amount,
    Math.max(0, totalPrice - paidAmount),
  )
  const rawPlans = enrollment?.installment_plans_json ?? enrollment?.installment_plans
  let hasMultiPlan = false
  const planValues = Array.isArray(rawPlans)
    ? rawPlans
    : typeof rawPlans === 'string' && rawPlans.trim().startsWith('[')
      ? (() => {
          try {
            const parsed = JSON.parse(rawPlans) as unknown
            return Array.isArray(parsed) ? parsed : []
          } catch {
            return []
          }
        })()
      : []
  hasMultiPlan = planValues.some((value) => {
    if (!value || typeof value !== 'object') return false
    const item = value as Record<string, unknown>
    return commerceInt(item.installments_count, commerceInt(item.installment_count, 1)) > 1
  })
  const allowInstallments = hasMultiPlan
    ? true
    : commerceBool(enrollment?.installment_enabled)
      ? true
      : enrollment &&
          'installment_enabled' in enrollment &&
          !commerceBool(enrollment.installment_enabled) &&
          !commerceBool(enrollment.allow_installments)
        ? false
        : commerceBool(enrollment?.allow_installments)
  const trialDaysRaw = Math.max(
    0,
    commerceInt(enrollment?.trial_days, commerceInt(enrollment?.trial_days_granted)),
  )
  const trialHours = Math.max(0, commerceInt(enrollment?.trial_hours))
  const trialEndsAt =
    commerceText(enrollment?.trial_ends_at) ||
    commerceText(enrollment?.trial_expires_at) ||
    null
  const trialEndsMillis = parseTime(trialEndsAt)
  const rawStatus = (
    commerceText(enrollment?.status) || commerceText(enrollment?.access_status)
  ).toUpperCase()
  const nowMs = currentTrustedTimeMillis()
  const trialEnabled =
    commerceBool(enrollment?.trial_enabled) ||
    rawStatus === 'TRIAL_ACTIVE' ||
    (trialEndsMillis !== null && nowMs < trialEndsMillis) ||
    trialDaysRaw > 0 ||
    trialHours > 0
  const trialDays = trialEnabled && trialDaysRaw === 0 && trialHours === 0 ? 1 : trialDaysRaw
  const isTrialUsed =
    commerceBool(enrollment?.is_trial_used) ||
    commerceBool(enrollment?.trial_used) ||
    Boolean(commerceText(enrollment?.trial_started_at)) ||
    rawStatus === 'TRIAL_EXPIRED' ||
    (trialEndsMillis !== null && nowMs >= trialEndsMillis)
  const trialCurrentlyActive =
    trialEnabled &&
    resolveCourseAccessState(snapshot, programId, titleBn) === 'ACTIVE' &&
    paidAmount <= 0 &&
    trialEndsMillis !== null &&
    nowMs < trialEndsMillis
  const trialExpired =
    paidAmount <= 0 &&
    ((trialEndsMillis !== null && nowMs >= trialEndsMillis) ||
      (isTrialUsed && !trialCurrentlyActive && trialEndsMillis !== null))
  const settings = snapshot?.payment_settings ?? {}
  const totalInstallments = Math.max(1, commerceInt(enrollment?.total_installments, 1))
  const completedInstallments = Math.max(
    0,
    commerceInt(enrollment?.completed_installments),
  )
  const remainingInstallments = Math.max(1, totalInstallments - completedInstallments)
  const nextInstallmentAmountRaw = commerceNumber(enrollment?.next_installment_amount)
  // Android parseSnapshotJson(): first PENDING transaction by enrollment
  // id and first by program id are indexed separately; enrollment-id match
  // wins over program-id match, and both pending fields are filled from
  // that transaction only when the enrollment's pending tx id is blank.
  const txByEnrollmentId = new Map<string, Record<string, unknown>>()
  const txByProgramId = new Map<string, Record<string, unknown>>()
  for (const tx of snapshot?.transactions ?? []) {
    if (!tx || typeof tx !== 'object') continue
    const row = tx as Record<string, unknown>
    if (optStringOr(row, 'status', '').toUpperCase() !== 'PENDING') continue
    const enrId = optStringOr(row, 'enrollment_id', '').trim()
    const progId = optStringOr(row, 'program_id', '').trim()
    if (enrId && !txByEnrollmentId.has(enrId)) txByEnrollmentId.set(enrId, row)
    if (progId && !txByProgramId.has(progId)) txByProgramId.set(progId, row)
  }
  const enrollmentId = commerceText(enrollment?.id)
  const pendingTx = enrollment
    ? (txByEnrollmentId.get(enrollmentId) ??
      txByProgramId.get(enrollmentProgramId(enrollment)))
    : undefined
  const enrollmentPendingTxId = commerceText(enrollment?.pending_installment_tx_id)
  const pendingInstallmentTxId =
    pendingTx && !enrollmentPendingTxId
      ? optStringOr(pendingTx, 'transaction_id', '')
      : enrollmentPendingTxId
  const pendingInstallmentAmount =
    pendingTx && !enrollmentPendingTxId
      ? commerceNumber(pendingTx.amount) || 0
      : commerceNumber(enrollment?.pending_installment_amount) || 0
  return {
    enrollment,
    state: resolveCourseAccessState(snapshot, programId, titleBn),
    totalPrice,
    paidAmount,
    dueAmount,
    allowInstallments,
    plans: parseInstallmentPlans(rawPlans, totalPrice, allowInstallments, language),
    paymentMethods: parsePaymentMethods(snapshot, language),
    instructionBn:
      commerceText(settings.payment_instruction_bn) ||
      commerceText(settings.payment_instructions_bn) ||
      commerceTr(
        language,
        'Send money to the number above, then enter your sender number, amount, and Transaction ID (TrxID) below.',
        'উপরের নম্বরে টাকা পাঠিয়ে নিচের ফর্মে আপনার মোবাইল নম্বর, পাঠানো টাকার পরিমাণ এবং Transaction ID (TrxID) সঠিকভাবে প্রদান করুন।',
      ),
    rejectionReason: commerceText(enrollment?.rejection_reason),
    adminNote: commerceText(enrollment?.admin_note),
    trialEnabled,
    trialDays,
    trialHours,
    trialEndsAt,
    isTrialUsed,
    canStartFreeTrial:
      trialEnabled &&
      (trialDays > 0 || trialHours > 0) &&
      paidAmount <= 0 &&
      !trialCurrentlyActive &&
      !trialExpired &&
      !isTrialUsed &&
      trialEndsMillis === null,
    nextDueDate:
      commerceText(enrollment?.next_due_date) ||
      commerceText(enrollment?.next_installment_due_at) ||
      null,
    nextInstallmentAmount:
      nextInstallmentAmountRaw > 0
        ? nextInstallmentAmountRaw
        : dueAmount > 0
          ? Math.round(dueAmount / remainingInstallments)
          : 0,
    activePlanId:
      commerceText(enrollment?.active_plan_id) ||
      commerceText(enrollment?.selected_plan_id),
    totalInstallments,
    completedInstallments,
    pendingInstallmentTxId,
    pendingInstallmentAmount,
    hasPendingInstallmentPayment:
      pendingInstallmentTxId.trim().length > 0 && pendingInstallmentAmount > 0,
    lastSenderMobile: commerceText(enrollment?.last_sender_mobile),
    isTrialCurrentlyActive: trialCurrentlyActive,
    isTrialExpiredNow: trialExpired,
    lastTransactionId: commerceText(enrollment?.last_transaction_id),
    lastPaymentAmount: commerceNumber(enrollment?.last_payment_amount) || 0,
    lastPaymentMethod:
      commerceText(enrollment?.last_payment_method) || 'bKash',
  }
}

// ---------------------------------------------------------------------------
// Localized commerce text — ports of CourseCommerceItemState.formatTakaBn(),
// getFormattedNextDueDateBn(), getRemainingDaysTextBn(),
// getRemainingTrialTimeTextBn() and CourseEnrollmentDetailsScreen's
// formatToLocalizedDate(). Digits follow AppLanguage.formatLocalizedDigits:
// Bengali digits in Bangla mode, ASCII digits in English mode.
// ---------------------------------------------------------------------------

export function toLocalizedDigits(
  input: string | number,
  language: 'bn' | 'en',
): string {
  const text = String(input)
  if (language === 'bn') {
    return text.replace(/[0-9]/g, (digit) => '০১২৩৪৫৬৭৮৯'[Number(digit)])
  }
  return text.replace(/[০-৯]/g, (digit) =>
    String('০১২৩৪৫৬৭৮৯'.indexOf(digit)),
  )
}

// CourseCommerceItemState.formatTakaBn: no thousands separators; integer
// amounts print as the long value, others as %.0f (half-up); digits are
// localized (Bengali in Bangla mode, ASCII in English mode).
export function formatTakaBn(amount: number, language: 'bn' | 'en'): string {
  const longVal = Math.trunc(amount)
  const formatted =
    amount === longVal
      ? String(longVal)
      : String(Math.sign(amount) * Math.round(Math.abs(amount)))
  return `৳${toLocalizedDigits(formatted, language)}`
}

// CourseCommerceItemState.getTrialDurationLabelBn()
export function trialDurationLabel(
  trialDays: number,
  trialHours: number,
  language: 'bn' | 'en',
): string {
  const bn = language === 'bn'
  if (trialDays > 0 && trialHours > 0) {
    return bn
      ? `${toLocalizedDigits(trialDays, language)} দিন ${toLocalizedDigits(trialHours, language)} ঘণ্টা`
      : `${trialDays}d ${trialHours}h`
  }
  if (trialDays > 0) {
    return bn
      ? `${toLocalizedDigits(trialDays, language)} দিন`
      : trialDays === 1
        ? '1 Day'
        : `${trialDays} Days`
  }
  if (trialHours > 0) {
    return bn
      ? `${toLocalizedDigits(trialHours, language)} ঘণ্টা`
      : trialHours === 1
        ? '1 Hour'
        : `${trialHours} Hours`
  }
  return bn ? '১ দিন' : '1 Day'
}

// CourseEnrollmentDetailsScreen.formatToLocalizedDate()
export function formatEnrollmentExpiryDate(
  dateString: string | null | undefined,
  language: 'bn' | 'en',
): string {
  const fallback = language === 'bn' ? 'সক্রিয়' : 'Active'
  if (!dateString?.trim()) return fallback
  try {
    const parts = dateString.split('T')[0].split('-')
    if (parts.length !== 3) return fallback
    const monthInt = Number.parseInt(parts[1], 10) || 12
    const monthsBn = [
      'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
      'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
    ]
    const monthsEn = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ]
    const monthName =
      language === 'bn'
        ? (monthsBn[monthInt - 1] ?? 'ডিসেম্বর')
        : (monthsEn[monthInt - 1] ?? 'Dec')
    const day = Number.parseInt(parts[2], 10)
    const dayFormatted = toLocalizedDigits(
      Number.isNaN(day) ? parts[2] : day,
      language,
    )
    return `${dayFormatted} ${monthName}, ${toLocalizedDigits(parts[0], language)}`
  } catch {
    return fallback
  }
}

// CourseCommerceItemState.getFormattedNextDueDateBn()
export function formatNextDueDate(
  iso: string | null | undefined,
  language: 'bn' | 'en',
): string {
  if (!iso) return ''
  try {
    const parts = iso.split('T')[0].split('-')
    if (parts.length !== 3) return iso
    const months =
      language === 'bn'
        ? ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে']
        : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const month = Math.min(12, Math.max(1, Number.parseInt(parts[1], 10) || 1))
    const day = parts[2].replace(/^0+/, '') || '0'
    return `${toLocalizedDigits(day, language)} ${months[month - 1]}, ${toLocalizedDigits(parts[0], language)}`
  } catch {
    return iso
  }
}

// CourseCommerceItemState.getRemainingDaysTextBn()
export function remainingDueTimeText(
  nextDueDate: string | null | undefined,
  language: 'bn' | 'en',
): string {
  const dueMs = parseTime(nextDueDate)
  if (dueMs === null) return ''
  const diff = dueMs - currentTrustedTimeMillis()
  if (diff <= 0) return language === 'bn' ? 'মেয়াদ শেষ!' : 'Overdue'
  const days = Math.floor(diff / (1000 * 60 * 60 * 24))
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60))
  if (days > 0) {
    return language === 'bn'
      ? `${toLocalizedDigits(days, language)} দিন ${toLocalizedDigits(hours, language)} ঘণ্টা বাকি`
      : `${days}d ${hours}h left`
  }
  const h = Math.max(1, hours)
  return language === 'bn'
    ? `${toLocalizedDigits(h, language)} ঘণ্টা বাকি`
    : `${h}h left`
}

// CourseCommerceItemState.getRemainingTrialTimeTextBn()
export function remainingTrialTimeText(
  trialEndsAt: string | null | undefined,
  language: 'bn' | 'en',
): string {
  const endMs = parseTime(trialEndsAt)
  if (endMs === null) return ''
  const diff = endMs - currentTrustedTimeMillis()
  if (diff <= 0) return language === 'bn' ? 'ট্রায়ালের মেয়াদ শেষ!' : 'Trial expired'
  const totalMinutes = Math.max(1, Math.floor(diff / (1000 * 60)))
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const mins = totalMinutes % 60
  if (days > 0 && hours > 0) {
    return language === 'bn'
      ? `${toLocalizedDigits(days, language)} দিন ${toLocalizedDigits(hours, language)} ঘণ্টা বাকি`
      : `${days}d ${hours}h left`
  }
  if (days > 0) {
    return language === 'bn'
      ? `${toLocalizedDigits(days, language)} দিন বাকি`
      : `${days}d left`
  }
  if (hours > 0 && mins > 0) {
    return language === 'bn'
      ? `${toLocalizedDigits(hours, language)} ঘণ্টা ${toLocalizedDigits(mins, language)} মিনিট বাকি`
      : `${hours}h ${mins}m left`
  }
  if (hours > 0) {
    return language === 'bn'
      ? `${toLocalizedDigits(hours, language)} ঘণ্টা বাকি`
      : `${hours}h left`
  }
  return language === 'bn'
    ? `${toLocalizedDigits(mins, language)} মিনিট বাকি`
    : `${mins}m left`
}

interface CommerceActionResponse {
  success?: boolean
  status?: string
  message?: string
}

function asCommerceActionResponse(
  response: unknown,
): CommerceActionResponse | null {
  return response && typeof response === 'object' && !Array.isArray(response)
    ? (response as CommerceActionResponse)
    : null
}

// Shikho free-program / free-trial enrolment mutations (CourseRepository
// .generateFreeTrialEnrolment / .enrollInFreeProgram), used by
// CourseViewModel.ensureCourseJoinedOnShikhoServer after an admin trial
// starts and by the separate join-on-main-server action.
// Android distinguishes a GraphQL `errors` payload (always failure) from
// an HTTP error body: AvailTrial treats an HTTP body containing "already
// enrolled" or "success" as success; EnrollInFreeProgram treats an HTTP
// body containing "already enrolled" as success. The web proxy surfaces
// HTTP failures as ApiError carrying the upstream payload.
function httpErrorBodyText(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null
  const payload =
    typeof error.payload === 'string'
      ? error.payload
      : JSON.stringify(error.payload ?? '')
  return `${payload} ${error.message}`
}

function httpErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const payload = error.payload as { message?: unknown } | null
    if (payload && typeof payload.message === 'string' && payload.message.trim()) {
      return payload.message
    }
  }
  return error instanceof Error ? error.message : String(error)
}

export async function generateFreeTrialEnrolment(
  programId: string,
  userId: string,
  language: CommerceLanguage = 'bn',
): Promise<string> {
  let response
  try {
    response = await shikhoApi.graphql<{
      generateFreeTrialEnrolment?: { message?: string }
    }>(
      'AvailTrial',
      `mutation AvailTrial($program_id: String = "" , $user_id: String = "" ) {
        generateFreeTrialEnrolment(program_id: $program_id, user_id: $user_id) {
          message
        }
      }`,
      { program_id: programId, user_id: userId },
    )
  } catch (error) {
    const body = httpErrorBodyText(error)
    if (body && (/already enrolled/i.test(body) || /success/i.test(body))) {
      return 'success'
    }
    throw new Error(httpErrorMessage(error))
  }
  if (response.errors?.length) {
    const errMsg = response.errors
      .map((error) => error.message)
      .filter(Boolean)
      .join(', ')
    throw new Error(
      errMsg ||
        commerceTr(language, 'Server error occurred', 'সার্ভার থেকে ত্রুটি এসেছে'),
    )
  }
  return response.data?.generateFreeTrialEnrolment?.message || 'success'
}

export async function enrollInFreeProgram(
  programId: string,
  language: CommerceLanguage = 'bn',
): Promise<string> {
  let response
  try {
    response = await shikhoApi.graphql<{
      enrollInFreeProgram?: { message?: string }
    }>(
      'EnrollInFreeProgram',
      `mutation EnrollInFreeProgram($academic_program_id: String!) {
        enrollInFreeProgram(academic_program_id: $academic_program_id) {
          message
        }
      }`,
      { academic_program_id: programId },
    )
  } catch (error) {
    const body = httpErrorBodyText(error)
    if (body && /already enrolled/i.test(body)) {
      return 'user already enrolled in this academic program'
    }
    throw new Error(httpErrorMessage(error))
  }
  if (response.errors?.length) {
    const errMsg = response.errors
      .map((error) => error.message)
      .filter(Boolean)
      .join(', ')
    throw new Error(
      errMsg ||
        commerceTr(language, 'Server error occurred', 'সার্ভার থেকে ত্রুটি এসেছে'),
    )
  }
  return response.data?.enrollInFreeProgram?.message || 'success'
}

// CourseViewModel.getSavedShikhoServerJoinedIds(): joined_ids_<phone>
// (normalized phone, "default" when blank). Read side of the set
// markCourseJoinedOnShikhoServer writes.
export function getSavedShikhoServerJoinedIds(
  phone: string | null | undefined,
): Set<string> {
  try {
    const phoneKey = normalizePhone(phone) || 'default'
    const parsed = JSON.parse(storageGet(`joined_ids_${phoneKey}`) ?? '[]') as unknown
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : [],
    )
  } catch {
    return new Set()
  }
}

function markCourseJoinedOnShikhoServer(phone: string | null | undefined, programId: string) {
  if (!programId.trim()) return
  try {
    const phoneKey = normalizePhone(phone) || 'default'
    const key = `joined_ids_${phoneKey}`
    const current = new Set<string>(JSON.parse(storageGet(key) ?? '[]') as string[])
    current.add(programId)
    storageSet(key, JSON.stringify([...current]))
  } catch {
    /* ignore */
  }
}

// CourseViewModel.ensureCourseJoinedOnShikhoServer: free course tries
// EnrollInFreeProgram then AvailTrial; paid course tries AvailTrial then
// EnrollInFreeProgram, returning the first result on double failure
// (free: the trial fallback result; paid: the trial result).
export async function ensureCourseJoinedOnShikhoServer(input: {
  programId: string
  isFreeCourse: boolean
  userId: string
  phone?: string | null
  language?: CommerceLanguage
}): Promise<string> {
  const language = input.language ?? 'bn'
  if (!input.programId.trim()) {
    throw new Error(
      commerceTr(language, 'Course ID not found', 'কোর্স আইডি পাওয়া যায়নি'),
    )
  }
  if (input.isFreeCourse) {
    try {
      const message = await enrollInFreeProgram(input.programId, language)
      markCourseJoinedOnShikhoServer(input.phone, input.programId)
      return message
    } catch {
      const message = await generateFreeTrialEnrolment(
        input.programId,
        input.userId,
        language,
      )
      markCourseJoinedOnShikhoServer(input.phone, input.programId)
      return message
    }
  }
  try {
    const message = await generateFreeTrialEnrolment(
      input.programId,
      input.userId,
      language,
    )
    markCourseJoinedOnShikhoServer(input.phone, input.programId)
    return message
  } catch (trialError) {
    try {
      const message = await enrollInFreeProgram(input.programId, language)
      markCourseJoinedOnShikhoServer(input.phone, input.programId)
      return message
    } catch {
      throw trialError
    }
  }
}

// CourseViewModel.fetchEnrolledPrograms background auto-join: raw
// enrolled_programs ids are already joined on the Shikho server (marked
// locally); admin-unlocked courses not yet joined are joined sequentially
// in the background, errors swallowed. openCourse does the same for the
// single opened course. The in-flight guard keeps Home + Courses (and a
// course-open click) from double-joining the same program; it never
// rewrites enrolment — it only calls the same AvailTrial /
// EnrollInFreeProgram mutations Android calls.
const shikhoServerJoinInFlight = new Set<string>()

export function markRawEnrolledIdsJoinedOnShikhoServer(
  phone: string | null | undefined,
  rawEnrolledIds: Iterable<string>,
): void {
  for (const programId of rawEnrolledIds) {
    markCourseJoinedOnShikhoServer(phone, programId)
  }
}

export async function joinCoursesOnShikhoServerInBackground(input: {
  programs: Array<{ id: string; is_free?: boolean }>
  rawEnrolledIds?: Iterable<string>
  phone?: string | null
  userId: string
  language?: CommerceLanguage
}): Promise<string[]> {
  if (input.rawEnrolledIds) {
    markRawEnrolledIdsJoinedOnShikhoServer(input.phone, input.rawEnrolledIds)
  }
  const joined = getSavedShikhoServerJoinedIds(input.phone)
  const phoneKey = normalizePhone(input.phone) || 'default'
  const targets = input.programs.filter(
    (program) =>
      program.id.trim() &&
      !joined.has(program.id) &&
      !shikhoServerJoinInFlight.has(`${phoneKey}:${program.id}`),
  )
  const newlyJoined: string[] = []
  for (const program of targets) {
    const guardKey = `${phoneKey}:${program.id}`
    shikhoServerJoinInFlight.add(guardKey)
    try {
      await ensureCourseJoinedOnShikhoServer({
        programId: program.id,
        isFreeCourse: program.is_free === true,
        userId: input.userId,
        phone: input.phone,
        language: input.language,
      })
      newlyJoined.push(program.id)
    } catch {
      /* Android swallows background join failures */
    } finally {
      shikhoServerJoinInFlight.delete(guardKey)
    }
  }
  return newlyJoined
}

function commerceActionAccount(input: {
  phone?: string | null
  userId: string
  studentName?: string | null
  language?: CommerceLanguage
}) {
  const account = resolveCommerceAccount(input)
  const language = input.language ?? 'bn'
  if (!account.isLoggedIn) {
    throw new Error(
      commerceTr(language, 'Please sign in first.', 'অনুগ্রহ করে আগে লগইন করুন।'),
    )
  }
  return {
    account,
    language,
    accountKey: account.accountKey,
    // Android normPhone.ifBlank { rawPhone } for RPC phone fields.
    rpcPhone: account.normPhone || account.rawPhone,
    studentName:
      input.studentName ??
      commerceTr(language, 'Student', 'শিক্ষার্থী'),
  }
}

export async function requestCoursePurchaseAccess(input: {
  phone?: string | null
  userId: string
  studentName: string
  classCode?: string | null
  group?: string | null
  programId: string
  programTitle: string
  language?: CommerceLanguage
}): Promise<string> {
  const { account, language, accountKey, rpcPhone, studentName } =
    commerceActionAccount(input)
  const rawResponse = await shikhoApi.supabaseRpc<CommerceActionResponse>(
    'request_course_purchase_access',
    {
      p_device_id: getWebDeviceId(),
      p_shikho_account_key: accountKey,
      p_student_name: studentName,
      p_student_phone: rpcPhone,
      p_student_class: input.classCode ?? '',
      p_student_group: input.group ?? '',
      p_program_id: input.programId,
      p_program_title: input.programTitle,
    },
  )
  const response = asCommerceActionResponse(rawResponse)
  if (!response) {
    throw new Error(
      commerceTr(language, 'Could not send request.', 'রিকোয়েস্ট পাঠানো যায়নি।'),
    )
  }
  const explicitFailure = 'success' in response && !commerceBool(response.success, true)
  if (
    !explicitFailure &&
    (commerceBool(response.success) || Boolean(optStringText(response.status).trim()))
  ) {
    markOptimisticCourseRequested(account, input.programId, input.programTitle)
    await fetchCourseCommerceStatus(input, { forceRefresh: true })
    return 'message' in response && response.message != null
      ? optStringText(response.message)
      : commerceTr(
          language,
          'Access request sent to Admin. Once approved, pricing and trial options will appear here.',
          'অ্যাডমিনের কাছে এক্সেস রিকোয়েস্ট পাঠানো হয়েছে! অনুমোদন হলে এখানে দেখতে পাবেন।',
        )
  }
  throw new Error(
    optStringOr(response as Record<string, unknown>, 'message', '') ||
      commerceTr(language, 'Could not send request.', 'রিকোয়েস্ট পাঠানো যায়নি।'),
  )
}

export async function submitCoursePaymentTransaction(input: {
  phone?: string | null
  userId: string
  studentName: string
  programId: string
  programTitle: string
  paymentMethod: string
  senderMobile: string
  amount: number
  transactionId: string
  selectedPlan: InstallmentPlanOption
  language?: CommerceLanguage
}): Promise<string> {
  const { language, accountKey, studentName } = commerceActionAccount(input)
  const cleanMobile = input.senderMobile
    .replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
    .trim()
  const cleanTrx = input.transactionId.trim().toUpperCase()
  const amountInt = Math.max(1, Math.trunc(input.amount))
  if (cleanMobile.length < 10) {
    throw new Error(
      commerceTr(
        language,
        'Enter a valid 11-digit sender mobile number.',
        'সঠিক ১১ ডিজিটের মোবাইল নম্বর লিখুন।',
      ),
    )
  }
  if (!(input.amount > 0)) {
    throw new Error(
      commerceTr(language, 'Enter a valid amount.', 'পাঠানো টাকার সঠিক পরিমাণ লিখুন।'),
    )
  }
  if (cleanTrx.length < 4) {
    throw new Error(
      commerceTr(
        language,
        'Enter a valid Transaction ID (TrxID).',
        'সঠিক ট্রানজেকশন আইডি (TrxID) লিখুন।',
      ),
    )
  }
  const rawResponse = await shikhoApi.supabaseRpc<CommerceActionResponse>(
    'submit_course_payment_transaction',
    {
      p_device_id: getWebDeviceId(),
      p_shikho_account_key: accountKey,
      p_student_name: studentName,
      p_program_id: input.programId,
      p_program_title: input.programTitle,
      p_plan_id: input.selectedPlan.planId,
      p_plan_title: input.selectedPlan.titleBn,
      p_total_installments: input.selectedPlan.installmentsCount,
      p_installment_interval_days: input.selectedPlan.intervalDays,
      p_payment_method: input.paymentMethod,
      p_sender_mobile: cleanMobile,
      p_amount: amountInt,
      p_transaction_id: cleanTrx,
    },
  )
  const response = asCommerceActionResponse(rawResponse)
  if (!response) {
    throw new Error(
      commerceTr(
        language,
        'Failed to submit payment.',
        'পেমেন্ট জমা দিতে সমস্যা হয়েছে।',
      ),
    )
  }
  if (commerceBool(response.success)) {
    await fetchCourseCommerceStatus(input, { forceRefresh: true })
    return 'message' in response && response.message != null
      ? optStringText(response.message)
      : commerceTr(
          language,
          'Payment submitted! Course will unlock once verified by Admin.',
          'পেমেন্ট তথ্য সফলভাবে জমা হয়েছে! অ্যাডমিন যাচাই করলেই কোর্স আনলক হয়ে যাবে।',
        )
  }
  throw new Error(
    optStringOr(response as Record<string, unknown>, 'message', '') ||
      commerceTr(language, 'Failed to submit payment.', 'পেমেন্ট জমা দিতে সমস্যা হয়েছে।'),
  )
}

export async function startCourseFreeTrial(input: {
  phone?: string | null
  userId: string
  programId: string
  programTitle: string
  isFreeCourse?: boolean
  language?: CommerceLanguage
}): Promise<string> {
  const { account, language } = commerceActionAccount({
    ...input,
    studentName: null,
  })
  // Android reads trial days/hours from the cached snapshot item for the
  // duration label (defaults 1 day / 0 hours when absent).
  const cached = getCachedCourseCommerceSnapshot(input)
  const cachedDetail = courseCommerceDetail(
    cached,
    input.programId,
    input.programTitle,
    language,
  )
  const trialDays = cachedDetail.enrollment
    ? Math.max(0, cachedDetail.trialDays)
    : 1
  const trialHours = cachedDetail.enrollment
    ? Math.max(0, cachedDetail.trialHours)
    : 0
  const durationLabel =
    trialDays > 0
      ? commerceTr(
          language,
          `${trialDays}-day`,
          `${toLocalizedDigits(trialDays, language)} দিনের`,
        )
      : trialHours > 0
        ? commerceTr(
            language,
            `${trialHours}-hour`,
            `${toLocalizedDigits(trialHours, language)} ঘণ্টার`,
          )
        : commerceTr(language, '1-day', '১ দিনের')
  const studentKey =
    account.normPhone || account.accountKey || getWebDeviceId()
  const rawResponse = await shikhoApi.supabaseRpc<CommerceActionResponse>(
    'start_course_free_trial',
    {
      p_student_key: studentKey,
      p_program_id: input.programId,
      p_program_title: input.programTitle,
    },
  )
  const response = asCommerceActionResponse(rawResponse)
  if (!response) {
    throw new Error(
      commerceTr(
        language,
        'Failed to start free trial. Please try again later.',
        'ফ্রি ট্রায়াল চালু করতে সমস্যা হয়েছে। পরে আবার চেষ্টা করুন।',
      ),
    )
  }
  if (commerceBool(response.success)) {
    // CourseViewModel.startCourseFreeTrial: after the admin trial starts,
    // join the course on the main Shikho server (failure ignored), then
    // refresh commerce status.
    try {
      await ensureCourseJoinedOnShikhoServer({
        programId: input.programId,
        isFreeCourse: input.isFreeCourse === true,
        userId: input.userId,
        phone: input.phone,
        language,
      })
    } catch {
      /* Android ignores Shikho-join failure here */
    }
    await fetchCourseCommerceStatus(input, { forceRefresh: true })
    return (
      optStringOr(response as Record<string, unknown>, 'message', '') ||
      commerceTr(
        language,
        `Your ${durationLabel} free trial is active! You can start exploring classes now.`,
        `অভিনন্দন! আপনার ${durationLabel} ফ্রি ট্রায়াল চালু হয়েছে। এখন ক্লাসগুলো ফ্রিতে দেখতে পারবেন।`,
      )
    )
  }
  const serverMessage = optStringOr(
    response as Record<string, unknown>,
    'message',
    '',
  )
  throw new Error(
    serverMessage ||
      commerceTr(
        language,
        'Failed to start free trial. Please try again later.',
        'ফ্রি ট্রায়াল চালু করতে সমস্যা হয়েছে। পরে আবার চেষ্টা করুন।',
      ),
  )
}
