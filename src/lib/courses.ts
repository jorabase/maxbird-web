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
  enrollments?: CommerceEnrollment[]
  transactions?: Array<Record<string, unknown>>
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
