// Ported from MaxBirdN CourseRepository.kt, CourseViewModel.kt,
// CourseCommerceRepository.kt and SyllabusUtils.kt.
// GraphQL operations, variables, status names and branch direction match Android.

import { getWebDeviceId, shikhoApi } from './api'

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
  phase_pricing?: unknown
  trial_enabled?: boolean
  trial_duration?: unknown
  serial?: number
  subjects?: ProgramSubject[]
  quarter_discount_price?: number
  full_program_discount_price?: number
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
  phase_pricing?: unknown
  is_free?: boolean
  has_animated_video?: boolean
  full_program_discount_price?: number
  pricing?: {
    sale_price_quarterly?: number
    sale_price_full?: number
  }
  trial_enabled?: boolean
  trial_duration?: unknown
}

export interface AcademicProgramData {
  listAcademicProgramByEnrollment?: {
    enrolled_programs?: EnrolledProgram[]
    other_programs?: OtherProgram[]
  }
}

export interface PhaseItem {
  id: string
  academic_program_id?: string
  title?: string
  status?: string
  is_current?: boolean
  has_enrolment?: boolean
  has_free_trial_enrolment?: boolean
  course_progress_percentage?: number
  start_date?: string
  end_date?: string
  type?: string
}

export interface AcademicSubject {
  code: string
  color_code?: string
  display_bn?: string
  icon?: string
}

export interface SubjectProgress {
  completed_chapters?: number
  total_chapters?: number
  code?: string
  percentage?: number
}

export interface AcademicChapter {
  id: string
  batch_id?: string
  chapter_id?: string
  chapter_name?: string
  name?: string
  chapter_no?: number
  no?: number
  program_id?: string
  status?: string
  subject_icon?: string
  class_counter?: number
  exam_counter?: number
  chapters_progress_percentage?: number
  all_topics_free?: boolean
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

export function normalizePhone(raw?: string | null): string {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (digits.startsWith('8801') && digits.length === 13) return digits.slice(2)
  if (digits.startsWith('01') && digits.length === 11) return digits
  if (digits.startsWith('1') && digits.length === 10) return `0${digits}`
  return digits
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

export async function fetchCourseCommerceStatus(input: {
  phone?: string | null
  userId: string
}): Promise<CommerceSnapshot> {
  const normPhone = normalizePhone(input.phone)
  const accountKey = normPhone || input.userId
  try {
    return await shikhoApi.supabaseRpc<CommerceSnapshot>('get_student_course_commerce_status', {
      p_device_id: getWebDeviceId(),
      p_shikho_account_key: accountKey,
      p_shikho_user_id: input.userId || accountKey,
      p_user_phone: normPhone,
    })
  } catch {
    // Android falls back to its cached snapshot when commerce fetch fails.
    // Web has no cached snapshot yet, so the safe state is no unlocked course.
    return { enrollments: [], transactions: [] }
  }
}

function parseTime(value?: string | null): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? null : parsed
}

export function commerceEnrollmentFor(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
): CommerceEnrollment | undefined {
  const enrollments = snapshot?.enrollments ?? []
  return (
    enrollments.find((item) => item.program_id === programId) ??
    enrollments.find(
      (item) =>
        Boolean(titleBn?.trim()) &&
        item.program_title?.trim().toLowerCase() === titleBn?.trim().toLowerCase(),
    )
  )
}

export function isCourseActivelyUnlocked(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
): boolean {
  const enrollment = commerceEnrollmentFor(snapshot, programId, titleBn)
  if (!enrollment) return false

  const status = (enrollment.status || enrollment.access_status || '').trim().toUpperCase()
  const paidAmount = Number(enrollment.paid_amount ?? 0)
  const dueAmount = Number(enrollment.due_amount ?? 0)
  const nextDueMillis = parseTime(enrollment.next_due_date)
  const trialEndsMillis = parseTime(enrollment.trial_ends_at || enrollment.trial_expires_at)
  const now = Date.now()

  const trialCurrentlyActive =
    enrollment.trial_enabled === true &&
    status === 'ACTIVE' &&
    paidAmount <= 0 &&
    trialEndsMillis !== null &&
    now < trialEndsMillis

  if (trialCurrentlyActive) return true
  if (status !== 'ACTIVE' && status !== 'TRIAL_ACTIVE' && status !== 'INSTALLMENT_ACTIVE') {
    return false
  }
  if (paidAmount <= 0 && trialEndsMillis !== null && now >= trialEndsMillis) return false
  if (dueAmount > 0 && nextDueMillis !== null && now > nextDueMillis) return false
  return true
}

export function resolveCourseAccessState(
  snapshot: CommerceSnapshot | undefined,
  programId: string,
  titleBn?: string | null,
): CourseAccessState {
  const enrollment = commerceEnrollmentFor(snapshot, programId, titleBn)
  if (!enrollment) return 'LOCKED_BLURRED'
  if (isCourseActivelyUnlocked(snapshot, programId, titleBn)) return 'ACTIVE'

  const status = (enrollment.status || enrollment.access_status || '').trim().toUpperCase()
  switch (status) {
    case 'REQUESTED':
    case 'ACCESS_REQUESTED':
      return 'ACCESS_REQUESTED'
    case 'APPROVED_TO_BUY':
    case 'APPROVED_UNPAID':
      return 'APPROVED_TO_BUY'
    case 'PAYMENT_PENDING':
    case 'PENDING':
      return 'PAYMENT_PENDING'
    case 'PAYMENT_REJECTED':
    case 'REJECTED':
      return 'PAYMENT_REJECTED'
    case 'INSTALLMENT_OVERDUE':
    case 'OVERDUE':
      return 'INSTALLMENT_OVERDUE'
    default:
      return 'LOCKED_BLURRED'
  }
}

export async function fetchProgramPhases(programId: string): Promise<PhaseItem[]> {
  const response = await shikhoApi.graphql<{
    programPhasesByStudent?: { data?: PhaseItem[] }
  }>(
    'ProgramPhasesByStudent',
    `query ProgramPhasesByStudent($program_id: String!) {
      programPhasesByStudent(program_id: $program_id) {
        data {
          id
          academic_program_id
          title
          status
          is_current
          has_enrolment
          has_free_trial_enrolment
          course_progress_percentage
          start_date
          end_date
          type
        }
      }
    }`,
    { program_id: programId },
  )
  if (response.errors?.length) {
    throw new Error(response.errors.map((error) => error.message).filter(Boolean).join(', '))
  }
  return response.data?.programPhasesByStudent?.data ?? []
}

export async function fetchAcademicSubjects(programId: string, phaseId?: string | null) {
  const hasPhase = Boolean(phaseId?.trim())
  const response = await shikhoApi.graphql<{
    academicProgram?: {
      subjects?: AcademicSubject[]
      subjects_progress_bar?: SubjectProgress[]
      trial_subject_list?: string[]
    }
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

export async function fetchPhaseWiseChapters(
  programId: string,
  phaseId: string,
  subjectCode: string,
): Promise<AcademicChapter[]> {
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

function commerceNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function commerceText(value: unknown): string {
  return typeof value === 'string' && value.trim() && value.trim().toLowerCase() !== 'null'
    ? value.trim()
    : ''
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

export function formatTaka(amount: number): string {
  return `৳${Math.round(amount).toLocaleString('en-US')}`
}

function defaultInstallmentPlans(
  totalPrice: number,
  allowInstallments: boolean,
): InstallmentPlanOption[] {
  const price = totalPrice > 0 ? totalPrice : 1000
  const full: InstallmentPlanOption = {
    planId: 'full',
    titleBn: `এককালীন সম্পূর্ণ পেমেন্ট (${formatTaka(price)})`,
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
      titleBn: `২ কিস্তিতে পরিশোধ (প্রথমে ${formatTaka(part2)} + পরে ${formatTaka(price - part2)})`,
      installmentsCount: 2,
      intervalDays: 15,
      firstAmount: part2,
      perInstallmentAmount: price - part2,
    },
    {
      planId: 'inst_5_weekly',
      titleBn: `৫ কিস্তিতে পরিশোধ (প্রতি সপ্তাহে ${formatTaka(part5)} করে)`,
      installmentsCount: 5,
      intervalDays: 7,
      firstAmount: part5,
      perInstallmentAmount: part5,
    },
    {
      planId: 'inst_3_ten_days',
      titleBn: `৩ কিস্তিতে পরিশোধ (প্রতি ১০ দিন পরপর ${formatTaka(part3)} করে)`,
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
): InstallmentPlanOption[] {
  let values: unknown[] = []
  if (Array.isArray(raw)) values = raw
  else if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (Array.isArray(parsed)) values = parsed
    } catch {
      values = []
    }
  }
  const plans: InstallmentPlanOption[] = []
  values.forEach((value, index) => {
    if (!value || typeof value !== 'object') return
    const item = value as Record<string, unknown>
    if (item.is_enabled === false || item.enabled === false) return
    const count = Math.max(
      1,
      commerceNumber(
        item.installments_count,
        commerceNumber(item.installment_count, commerceNumber(item.count, 1)),
      ),
    )
    const interval = commerceNumber(item.interval_days, count > 1 ? 7 : 0)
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
        .find((candidate) => Number.isFinite(candidate) && candidate > 0) ?? defaultPart
    const perInstallmentAmount =
      [
        item.per_installment_amount,
        item.amount_per_installment,
        item.installment_amount,
        item.amount,
      ]
        .map((candidate) => commerceNumber(candidate, Number.NaN))
        .find((candidate) => Number.isFinite(candidate) && candidate > 0) ?? firstAmount
    plans.push({
      planId: commerceText(item.plan_id) || commerceText(item.id) || `plan_${index}`,
      titleBn:
        commerceText(item.title_bn) ||
        commerceText(item.title) ||
        commerceText(item.name) ||
        (count === 1
          ? `এককালীন সম্পূর্ণ পেমেন্ট (${formatTaka(totalPrice)})`
          : `${count} কিস্তিতে পরিশোধ (${formatTaka(firstAmount)} করে)`),
      installmentsCount: count,
      intervalDays: interval,
      firstAmount,
      perInstallmentAmount,
    })
  })
  return plans.length ? plans : defaultInstallmentPlans(totalPrice, allowInstallments)
}

function parsePaymentMethods(snapshot?: CommerceSnapshot): PaymentMethodOption[] {
  const settings = snapshot?.payment_settings ?? {}
  const result: PaymentMethodOption[] = []
  const disabled = new Set<string>()
  const added = new Set<string>()

  const parseArray = (raw: unknown) => {
    let values: unknown[] = []
    if (Array.isArray(raw)) values = raw
    else if (typeof raw === 'string' && raw.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) values = parsed
      } catch {
        values = []
      }
    }
    for (const value of values) {
      if (!value || typeof value !== 'object') continue
      const item = value as Record<string, unknown>
      const rawCode =
        commerceText(item.code) || commerceText(item.method_code) || commerceText(item.id)
      const rawName =
        commerceText(item.name_bn) ||
        commerceText(item.name) ||
        commerceText(item.title_bn) ||
        commerceText(item.title) ||
        rawCode
      const codeKey = (rawCode || rawName).toLowerCase()
      const enabled =
        item.is_enabled !== false &&
        item.enabled !== false &&
        item.is_active !== false &&
        item.active !== false
      if (!enabled) {
        if (codeKey) disabled.add(codeKey)
        continue
      }
      const accountNumber = [
        item.account_number,
        item.number,
        item.wallet_number,
        item.phone,
        item.account_no,
      ]
        .map((candidate) => commerceText(candidate))
        .find((candidate) => isRealPaymentNumber(candidate))
      if (!accountNumber) continue
      const code = rawCode || rawName
      if (codeKey) added.add(codeKey)
      result.push({
        id: commerceText(item.id) || code.toLowerCase(),
        code,
        nameBn: rawName || code,
        accountNumber,
        accountType:
          commerceText(item.account_type) ||
          commerceText(item.type) ||
          commerceText(item.mode) ||
          'Send Money করুন',
        instructionBn:
          commerceText(item.instruction_bn) ||
          commerceText(item.instruction) ||
          commerceText(item.note),
        colorHex: commerceText(item.color_hex) || commerceText(item.color),
      })
    }
  }

  parseArray(snapshot?.payment_methods)
  const rawMethods =
    settings.payment_methods_json ?? settings.payment_methods ?? settings.methods_json
  parseArray(rawMethods)
  const hasExplicitList =
    (Array.isArray(rawMethods) && rawMethods.length > 0) ||
    (typeof rawMethods === 'string' && rawMethods.trim().startsWith('['))
  if (!hasExplicitList) {
    const columns = [
      ['bkash', 'bKash', 'বিকাশ', 'bkash_number', 'bkash_enabled'],
      ['nagad', 'Nagad', 'নগদ', 'nagad_number', 'nagad_enabled'],
      ['rocket', 'Rocket', 'রকেট', 'rocket_number', 'rocket_enabled'],
      ['upay', 'Upay', 'উপায়', 'upay_number', 'upay_enabled'],
      ['cellfin', 'CellFin', 'সেলফিন', 'cellfin_number', 'cellfin_enabled'],
    ] as const
    for (const [id, code, nameBn, numberColumn, enabledColumn] of columns) {
      if (added.has(id) || disabled.has(id)) continue
      const accountNumber = commerceText(settings[numberColumn])
      if (settings[enabledColumn] !== false && isRealPaymentNumber(accountNumber)) {
        result.push({
          id,
          code,
          nameBn,
          accountNumber,
          accountType: 'Send Money করুন',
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
): CourseCommerceDetail {
  const enrollment = commerceEnrollmentFor(snapshot, programId, titleBn)
  const totalPrice = commerceNumber(
    enrollment?.total_price,
    commerceNumber(enrollment?.total_fee),
  )
  const paidAmount = commerceNumber(enrollment?.paid_amount)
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
    return commerceNumber(item.installments_count, commerceNumber(item.installment_count, 1)) > 1
  })
  const allowInstallments = hasMultiPlan
    ? true
    : enrollment?.installment_enabled === true
      ? true
      : enrollment &&
          'installment_enabled' in enrollment &&
          enrollment.installment_enabled !== true &&
          enrollment.allow_installments !== true
        ? false
        : enrollment?.allow_installments === true
  const trialDaysRaw = Math.max(
    0,
    commerceNumber(enrollment?.trial_days, commerceNumber(enrollment?.trial_days_granted)),
  )
  const trialHours = Math.max(0, commerceNumber(enrollment?.trial_hours))
  const trialEndsAt =
    commerceText(enrollment?.trial_ends_at) ||
    commerceText(enrollment?.trial_expires_at) ||
    null
  const trialEndsMillis = parseTime(trialEndsAt)
  const rawStatus = (enrollment?.status || enrollment?.access_status || '').toUpperCase()
  const trialEnabled =
    enrollment?.trial_enabled === true ||
    rawStatus === 'TRIAL_ACTIVE' ||
    (trialEndsMillis !== null && Date.now() < trialEndsMillis) ||
    trialDaysRaw > 0 ||
    trialHours > 0
  const trialDays = trialEnabled && trialDaysRaw === 0 && trialHours === 0 ? 1 : trialDaysRaw
  const isTrialUsed =
    enrollment?.is_trial_used === true ||
    enrollment?.trial_used === true ||
    Boolean(commerceText(enrollment?.trial_started_at)) ||
    rawStatus === 'TRIAL_EXPIRED' ||
    (trialEndsMillis !== null && Date.now() >= trialEndsMillis)
  const trialCurrentlyActive =
    trialEnabled &&
    resolveCourseAccessState(snapshot, programId, titleBn) === 'ACTIVE' &&
    paidAmount <= 0 &&
    trialEndsMillis !== null &&
    Date.now() < trialEndsMillis
  const trialExpired =
    paidAmount <= 0 &&
    ((trialEndsMillis !== null && Date.now() >= trialEndsMillis) ||
      (isTrialUsed && !trialCurrentlyActive && trialEndsMillis !== null))
  const settings = snapshot?.payment_settings ?? {}
  const totalInstallments = Math.max(1, commerceNumber(enrollment?.total_installments, 1))
  const completedInstallments = Math.max(
    0,
    commerceNumber(enrollment?.completed_installments),
  )
  const remainingInstallments = Math.max(1, totalInstallments - completedInstallments)
  const nextInstallmentAmountRaw = commerceNumber(enrollment?.next_installment_amount)
  return {
    enrollment,
    state: resolveCourseAccessState(snapshot, programId, titleBn),
    totalPrice,
    paidAmount,
    dueAmount,
    allowInstallments,
    plans: parseInstallmentPlans(rawPlans, totalPrice, allowInstallments),
    paymentMethods: parsePaymentMethods(snapshot),
    instructionBn:
      commerceText(settings.payment_instruction_bn) ||
      commerceText(settings.payment_instructions_bn) ||
      'উপরের নম্বরে টাকা পাঠিয়ে নিচের ফর্মে আপনার মোবাইল নম্বর, পাঠানো টাকার পরিমাণ এবং Transaction ID (TrxID) সঠিকভাবে প্রদান করুন।',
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
  }
}

interface CommerceActionResponse {
  success?: boolean
  status?: string
  message?: string
}

export async function requestCoursePurchaseAccess(input: {
  phone?: string | null
  userId: string
  studentName: string
  classCode?: string | null
  group?: string | null
  programId: string
  programTitle: string
}): Promise<string> {
  const normPhone = normalizePhone(input.phone)
  const accountKey = normPhone || input.userId
  const response = await shikhoApi.supabaseRpc<CommerceActionResponse>(
    'request_course_purchase_access',
    {
      p_device_id: getWebDeviceId(),
      p_shikho_account_key: accountKey,
      p_student_name: input.studentName,
      p_student_phone: normPhone,
      p_student_class: input.classCode ?? '',
      p_student_group: input.group ?? '',
      p_program_id: input.programId,
      p_program_title: input.programTitle,
    },
  )
  const explicitFailure = 'success' in response && response.success !== true
  if (!explicitFailure && (response.success === true || Boolean(response.status?.trim()))) {
    return (
      response.message ||
      'অ্যাডমিনের কাছে এক্সেস রিকোয়েস্ট পাঠানো হয়েছে! অনুমোদন হলে এখানে দেখতে পাবেন।'
    )
  }
  throw new Error(response.message || 'রিকোয়েস্ট পাঠানো যায়নি।')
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
}): Promise<string> {
  const cleanMobile = input.senderMobile
    .replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
    .trim()
  const cleanTrx = input.transactionId.trim().toUpperCase()
  const amountInt = Math.max(1, Math.trunc(input.amount))
  if (cleanMobile.length < 10) {
    throw new Error('সঠিক ১১ ডিজিটের মোবাইল নম্বর লিখুন।')
  }
  if (input.amount <= 0) throw new Error('পাঠানো টাকার সঠিক পরিমাণ লিখুন।')
  if (cleanTrx.length < 4) throw new Error('সঠিক ট্রানজেকশন আইডি (TrxID) লিখুন।')

  const normPhone = normalizePhone(input.phone)
  const accountKey = normPhone || input.userId
  const response = await shikhoApi.supabaseRpc<CommerceActionResponse>(
    'submit_course_payment_transaction',
    {
      p_device_id: getWebDeviceId(),
      p_shikho_account_key: accountKey,
      p_student_name: input.studentName,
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
  if (response.success === true) {
    return (
      response.message ||
      'পেমেন্ট তথ্য সফলভাবে জমা হয়েছে! অ্যাডমিন যাচাই করলেই কোর্স আনলক হয়ে যাবে।'
    )
  }
  throw new Error(response.message || 'পেমেন্ট জমা দিতে সমস্যা হয়েছে।')
}

export async function startCourseFreeTrial(input: {
  phone?: string | null
  userId: string
  programId: string
  programTitle: string
}): Promise<string> {
  const studentKey = normalizePhone(input.phone) || input.userId || getWebDeviceId()
  const response = await shikhoApi.supabaseRpc<CommerceActionResponse>(
    'start_course_free_trial',
    {
      p_student_key: studentKey,
      p_program_id: input.programId,
      p_program_title: input.programTitle,
    },
  )
  if (response.success === true) {
    return response.message || 'অভিনন্দন! আপনার ফ্রি ট্রায়াল চালু হয়েছে। এখন ক্লাসগুলো ফ্রিতে দেখতে পারবেন।'
  }
  throw new Error(response.message || 'ফ্রি ট্রায়াল চালু করতে সমস্যা হয়েছে। পরে আবার চেষ্টা করুন।')
}
