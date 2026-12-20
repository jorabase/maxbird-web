// Ported from MaxBirdN ChangeSyllabusViewModel.kt, SyllabusUtils.kt and ApiModels.kt.
// Class filtering, group matching, batch default, mutation order and strings match Android.
// Fresh ChangeSyllabus tokens are stored by the Pages Function in HttpOnly cookies.
import { ApiError, shikhoApi } from './api'
import { clearActiveProgram } from './activeProgram'
import { extractPassingYear, formatSyllabusBatchId } from './courses'

export interface StudyGroupItem {
  code: string
  name_en?: string | null
  name_bn?: string | null
  title_bn?: string | null
  title_en?: string | null
}

export interface ClassItem {
  serial?: number | null
  code: string
  name_en?: string | null
  name_bn?: string | null
  title_bn?: string | null
  title_en?: string | null
  is_group_required?: boolean | null
  has_batch_selection?: boolean | null
  show_on_boarding?: boolean | null
  parent_name?: string | null
  parent_name_bn?: string | null
  is_active?: boolean | null
  vendor?: string | null
  groups?: StudyGroupItem[] | null
}

export interface BatchOptionItem {
  year?: string | number | null
  label?: string | null
}

export const STANDARD_STUDY_GROUPS: StudyGroupItem[] = [
  { code: 'Science', name_bn: 'বিজ্ঞান', name_en: 'Science' },
  { code: 'Humanities', name_bn: 'মানবিক', name_en: 'Humanities' },
  { code: 'BusinessStudies', name_bn: 'ব্যবসায় শিক্ষা', name_en: 'Business Studies' },
]

export function isGroupRequired(item?: ClassItem | null): boolean {
  return Boolean(
    item &&
      (item.is_group_required === true ||
        ['C9', 'C09', 'C10', 'C11', 'C12'].includes(
          (item.code ?? '').toUpperCase(),
        )),
  )
}

export function classDisplayName(item: ClassItem, language: 'bn' | 'en'): string {
  switch ((item.code ?? '').trim().toUpperCase()) {
    case 'C5':
    case 'C05':
      return language === 'bn' ? 'পঞ্চম শ্রেণি' : 'Class 5'
    case 'C6':
    case 'C06':
      return language === 'bn' ? 'ষষ্ঠ শ্রেণি' : 'Class 6'
    case 'C7':
    case 'C07':
      return language === 'bn' ? 'সপ্তম শ্রেণি' : 'Class 7'
    case 'C8':
    case 'C08':
      return language === 'bn' ? 'অষ্টম শ্রেণি' : 'Class 8'
    case 'C9':
    case 'C09':
      return language === 'bn' ? 'নবম শ্রেণি' : 'Class 9'
    case 'C10':
      return language === 'bn' ? 'দশম শ্রেণি' : 'Class 10'
    case 'C11':
      return language === 'bn' ? 'একাদশ শ্রেণি' : 'Class 11'
    case 'C12':
      return language === 'bn' ? 'দ্বাদশ শ্রেণি' : 'Class 12'
    default:
      // SyllabusUtils.bengaliClassName fallback order exactly (no title_en):
      // bn skips blank name_bn/title_bn but then takes name_en as-is;
      // en skips blank name_en/name_bn/title_bn.
      if (language === 'bn') {
        if (item.name_bn?.trim()) return item.name_bn
        if (item.title_bn?.trim()) return item.title_bn
        return item.name_en ?? item.code ?? ''
      }
      if (item.name_en?.trim()) return item.name_en
      if (item.name_bn?.trim()) return item.name_bn
      if (item.title_bn?.trim()) return item.title_bn
      return item.code ?? ''
  }
}

// ApiModels.ClassItem.displaySubtitle (no trim on code, as in Android).
export function classDisplaySubtitle(item: ClassItem): string {
  switch ((item.code ?? '').toUpperCase()) {
    case 'C5':
    case 'C05':
      return 'Class 5'
    case 'C6':
    case 'C06':
      return 'Class 6'
    case 'C7':
    case 'C07':
      return 'Class 7'
    case 'C8':
    case 'C08':
      return 'Class 8'
    case 'C9':
    case 'C09':
      return 'Class 9'
    case 'C10':
      return 'Class 10'
    case 'C11':
      return 'HSC'
    case 'C12':
      return 'Admission'
    default:
      return item.name_en ?? item.title_en ?? ''
  }
}

export function groupDisplayName(group: StudyGroupItem, language: 'bn' | 'en'): string {
  switch ((group.code ?? '').toLowerCase()) {
    case 'science':
      return language === 'bn' ? 'বিজ্ঞান' : 'Science'
    case 'humanities':
    case 'hum':
      return language === 'bn' ? 'মানবিক' : 'Humanities'
    case 'business_studies':
    case 'business':
    case 'business studies':
    case 'commerce':
      return language === 'bn' ? 'ব্যবসায় শিক্ষা' : 'Business Studies'
    default:
      // ApiModels.StudyGroupItem.displayNameBn: "businessstudies" is NOT in
      // Android's map, so it falls through to the API names (the standard
      // group's name_bn/name_en give the same visible text). Null-coalesce
      // only, as in Kotlin `?:` — a blank name stays blank.
      return language === 'bn'
        ? group.name_bn ?? group.title_bn ?? group.name_en ?? group.title_en ?? group.code ?? ''
        : group.name_en ?? group.title_en ?? group.name_bn ?? group.title_bn ?? group.code ?? ''
  }
}

export function groupMatchesCodeOrName(group: StudyGroupItem, raw?: string | null): boolean {
  if (!raw?.trim()) return false
  const normalized = raw.trim().toLowerCase()
  return [group.code, group.name_en, group.title_en, group.name_bn]
    .map((value) => value?.trim().toLowerCase() ?? '')
    .filter(Boolean)
    .some(
      (field) =>
        field === normalized ||
        field.startsWith(normalized) ||
        normalized.startsWith(field) ||
        field.includes(normalized),
    )
}

export function availableGroupsForClass(item?: ClassItem | null): StudyGroupItem[] {
  if (!item || !isGroupRequired(item)) return []
  return item.groups?.length ? item.groups : STANDARD_STUDY_GROUPS
}

export function batchYearString(batch?: BatchOptionItem | null): string {
  if (!batch || batch.year === null || batch.year === undefined) return ''
  return typeof batch.year === 'number' ? String(Math.trunc(batch.year)) : String(batch.year)
}

export function pickDefaultBatch(
  options: BatchOptionItem[],
  storedPassingYear?: string | null,
  storedBatchLabel?: string | null,
): BatchOptionItem | null {
  if (!options.length) return null
  const effectiveYear = extractPassingYear(storedPassingYear) || extractPassingYear(storedBatchLabel)
  if (effectiveYear) {
    const byYear = options.find(
      (option) => batchYearString(option).toLowerCase() === effectiveYear.toLowerCase(),
    )
    if (byYear) return byYear
  }
  if (storedBatchLabel?.trim()) {
    // Android compares the option label untrimmed against the trimmed stored label.
    const byLabel = options.find(
      (option) => option.label?.toLowerCase() === storedBatchLabel.trim().toLowerCase(),
    )
    if (byLabel) return byLabel
  }
  return (
    options.find((option) => {
      const label = option.label ?? ''
      return (/running/i.test(label) || /new/i.test(label)) && !/old/i.test(label)
    }) ??
    options[0] ??
    null
  )
}

export async function fetchSyllabusClasses(): Promise<ClassItem[]> {
  const response = await shikhoApi.classList<{
    classes?: ClassItem[] | null
    data?: ClassItem[] | null
  }>('BD', 'syllabus')
  return (response.classes ?? response.data ?? [])
    .filter(
      (item) =>
        typeof item.code === 'string' &&
        /^C\d+$/i.test(item.code) &&
        item.is_active !== false &&
        item.show_on_boarding !== false,
    )
    .sort((first, second) => (first.serial ?? Number.MAX_SAFE_INTEGER) - (second.serial ?? Number.MAX_SAFE_INTEGER))
}

export async function fetchBatchOptions(classCode: string): Promise<BatchOptionItem[]> {
  // Android catches batch-fetch failures and leaves options empty.
  try {
    return await fetchBatchOptionsOrThrow(classCode)
  } catch {
    return []
  }
}

async function fetchBatchOptionsOrThrow(classCode: string): Promise<BatchOptionItem[]> {
  const response = await shikhoApi.graphql<{
    batchOptions?: { options?: BatchOptionItem[] | null } | null
  }>(
    'BatchOptions',
    `query BatchOptions($classCode: ClassEnumCommon) {
      batchOptions(classCode: $classCode) {
        classCode
        date
        options {
          year
          label
        }
      }
    }`,
    { classCode },
  )
  return response.data?.batchOptions?.options ?? []
}

function normalizeStudyGroup(raw?: string | null): string | null {
  if (!raw?.trim()) return null
  switch (raw.trim().toLowerCase()) {
    case 'humanities':
    case 'hum':
    case 'arts':
      return 'Humanities'
    case 'science':
    case 'sci':
      return 'Science'
    case 'businessstudies':
    case 'business_studies':
    case 'business':
    case 'commerce':
    case 'bus':
      return 'BusinessStudies'
    case 'bcs':
      return 'BCS'
    case 'bank':
      return 'Bank'
    case 'all':
      return 'All'
    case 'others':
      return 'Others'
    case 'none':
      return 'None'
    default:
      return raw.trim()
  }
}

const CHANGE_SYLLABUS_MUTATION = `mutation ChangeSyllabus($study_group: StudyGroupTypeEnum, $userclass: ClassEnumCommon) {
  changeSyllabus(study_group: $study_group, class: $userclass) {
    access_token
    id_token
    refresh_token
  }
}`

async function changeSyllabusOnce(
  classCode: string,
  studyGroup?: string | null,
): Promise<void> {
  const variables: Record<string, unknown> = { userclass: classCode }
  // Android adds study_group whenever the candidate is non-null (even "").
  if (studyGroup !== null && studyGroup !== undefined) variables.study_group = studyGroup
  // Android parity: Retrofit only throws on HTTP errors. A 200 body carrying
  // GraphQL errors / a null changeSyllabus payload does not throw in
  // ChangeSyllabusViewModel — it proceeds (token update is skipped when no
  // access_token came back; the proxy likewise stores fresh tokens in
  // HttpOnly cookies only when the upstream response actually carries them).
  await shikhoApi.graphql<{
    changeSyllabus?: { authenticated?: boolean } | null
  }>('ChangeSyllabus', CHANGE_SYLLABUS_MUTATION, variables)
}

export interface SyllabusChangeResult {
  batchId: string | null
  classCode: string
  group: string | null
  vendor: string
  passingYear: string | null
}

export async function applySyllabusChange(input: {
  selectedClass: ClassItem
  selectedGroup?: StudyGroupItem | null
  selectedBatch?: BatchOptionItem | null
}): Promise<SyllabusChangeResult> {
  // Android: listOfNotNull(normalized, selectedGroup.code).distinct() —
  // only null is dropped, an empty-string code stays a candidate.
  const candidates: Array<string | null> =
    isGroupRequired(input.selectedClass) && input.selectedGroup
      ? [
          ...new Set(
            [normalizeStudyGroup(input.selectedGroup.code), input.selectedGroup.code ?? ''].filter(
              (value): value is string => value !== null,
            ),
          ),
        ]
      : [null]

  let successfulEnum: string | null = null
  let lastError: Error | null = null
  let succeeded = false
  for (const candidate of candidates) {
    try {
      await changeSyllabusOnce(input.selectedClass.code, candidate)
      successfulEnum = candidate
      succeeded = true
      break
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
      // Android retries the next enum candidate only for HTTP 400 (bad enum);
      // every other HTTP/network error fails immediately. The proxy forwards
      // the upstream status, so ApiError.status is that signal — no message
      // heuristics, which could re-run the mutation on a non-400 failure.
      if (!(error instanceof ApiError && error.status === 400)) throw lastError
    }
  }
  if (!succeeded && lastError) throw lastError

  const passingYear = batchYearString(input.selectedBatch).trim()
  if (passingYear) {
    let examYearUpdated = false
    try {
      const response = await shikhoApi.graphql<{
        updateProfile?: { passing_year?: string | null } | null
      }>(
        'UpdateExamYear',
        `mutation UpdateExamYear($passing_year: String, $type: PrimaryUserTypeEnum!) {
          updateProfile(passing_year: $passing_year, type: $type) {
            passing_year
          }
        }`,
        { passing_year: passingYear, type: 'student' },
      )
      examYearUpdated = !response.errors?.length
    } catch {
      examYearUpdated = false
    }
    if (examYearUpdated) {
      await changeSyllabusOnce(input.selectedClass.code, successfulEnum).catch(() => undefined)
    }
  }

  const result: SyllabusChangeResult = {
    batchId: formatSyllabusBatchId(
      input.selectedClass.code,
      passingYear,
      input.selectedBatch?.label,
    ),
    classCode: input.selectedClass.code ?? '',
    group: isGroupRequired(input.selectedClass)
      ? successfulEnum ?? input.selectedGroup?.code ?? null
      : null,
    vendor: input.selectedClass.vendor ?? 'BD',
    passingYear: passingYear || null,
  }
  localStorage.setItem('maxbird_academic_info', JSON.stringify(result))
  clearActiveProgram()
  return result
}

export function storedAcademicInfo(): SyllabusChangeResult | null {
  try {
    const raw = localStorage.getItem('maxbird_academic_info')
    return raw ? (JSON.parse(raw) as SyllabusChangeResult) : null
  } catch {
    return null
  }
}

export function convertToBengaliDigits(input?: string | null): string {
  if (!input) return ''
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯']
  return input.replace(/[0-9]/g, (digit) => digits[Number(digit)])
}

/** Android Home/Course/Report batch resolution: profile passing year,
 * else stored academic_passing_year, else stored academic_batch_id label.
 * Vendor likewise from stored academic_vendor, default BD. */
export function effectiveAcademicBatchId(
  classCode?: string | null,
  passingYear?: string | null,
): string | null {
  const stored = storedAcademicInfo()
  return formatSyllabusBatchId(
    classCode,
    extractPassingYear(passingYear) ?? extractPassingYear(stored?.passingYear),
    stored?.batchId,
  )
}
export function effectiveAcademicVendor(): string {
  return storedAcademicInfo()?.vendor?.trim() || 'BD'
}
