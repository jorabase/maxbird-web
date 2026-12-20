// Ported from MaxBirdN EditProfileViewModel.kt and ApiModels.kt.
// GraphQL operations, variables, validation and save order match Android:
// name first (non-fatal), other fields second, school third (non-fatal).
import { shikhoApi } from './api'
import { tr, type AppLanguage } from './preferences'

export interface AddressItem {
  code?: string | null
  display?: string | null
  ref?: string | null
  _key?: string | null
}

export interface SchoolItem {
  id?: string | null
  name?: string | null
}

export interface EditableProfile {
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
  other_tutoring_source?: string[] | null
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

const EDIT_PROFILE_QUERY = `
query GetProfile($user_id: String, $type: String!) {
  profile(user_id: $user_id, type: $type) {
    first_name last_name avatar gender dob shift
    guardian_name guardian_mobile
    ssc_board_name hsc_board_name
    board_roll_number hsc_board_roll_number board_reg_number
    study_group passing_year other_tutoring_source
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
}`

export async function fetchEditableProfile(
  userId: string,
  language: AppLanguage = 'bn',
): Promise<EditableProfile | undefined> {
  try {
    const response = await shikhoApi.graphql<{ profile?: EditableProfile }>(
      'GetProfile',
      EDIT_PROFILE_QUERY,
      { user_id: userId, type: 'student' },
    )
    if (response.errors?.length) throw new Error(response.errors[0].message || undefined)
    return response.data?.profile
  } catch (error) {
    // Android loadInitialData catch: localized prefix + server message.
    const detail = error instanceof Error && error.message ? error.message : undefined
    throw new Error(
      tr(
        language,
        `Could not load profile info: ${detail ?? 'Network error'}`,
        `প্রোফাইল তথ্য লোড করা যায়নি: ${detail ?? 'নেটওয়ার্ক সমস্যা'}`,
      ),
    )
  }
}

export async function fetchDivisions(): Promise<AddressItem[]> {
  try {
    const response = await shikhoApi.address<{ body?: AddressItem[] }>('BD')
    return response.body ?? []
  } catch {
    return []
  }
}

export async function fetchDistricts(divisionId: string): Promise<AddressItem[]> {
  try {
    const response = await shikhoApi.address<{ body?: AddressItem[] }>('', divisionId)
    return response.body ?? []
  } catch {
    return []
  }
}

const GET_SCHOOLS_QUERY = `
query GetSchools($district: String, $division: String, $limit: Int, $offset: Int, $name: String) {
  searchSchoolV1(district: $district, division: $division, limit: $limit, offset: $offset, name: $name) {
    data { id name }
  }
}`

export async function searchSchools(input: {
  districtCode?: string
  divisionCode?: string
  name?: string
}): Promise<SchoolItem[]> {
  const response = await shikhoApi.graphql<{
    searchSchoolV1?: { data?: SchoolItem[] } | null
  }>('GetSchools', GET_SCHOOLS_QUERY, {
    // Android: takeIf { it.isNotBlank() } — blank becomes null, non-blank
    // values are sent untrimmed.
    district: input.districtCode?.trim() ? input.districtCode : null,
    division: input.divisionCode?.trim() ? input.divisionCode : null,
    limit: 100,
    offset: 0,
    name: input.name?.trim() ? input.name : null,
  })
  if (response.errors?.length) throw new Error(response.errors[0].message || 'School search failed')
  return response.data?.searchSchoolV1?.data ?? []
}

export interface ProfileFormState {
  firstName: string
  avatarUrl: string
  gender: string
  dobIso: string
  guardianName: string
  guardianMobile: string
  sscBoardName: string
  sscRollNumber: string
  boardRegNumber: string
  hscBoardName: string
  hscRollNumber: string
  shift: string
  otherTutoringSources: string[]
  selectedSchoolId: string
}

export function validateProfileForm(
  state: ProfileFormState,
  language: AppLanguage = 'bn',
): Record<string, string> {
  const errors: Record<string, string> = {}
  const name = state.firstName.trim()
  if (!name) errors.firstName = tr(language, 'Name cannot be empty', 'নাম খালি রাখা যাবে না')
  else if (name.length < 2)
    errors.firstName = tr(language, 'Name must be at least 2 characters', 'নাম অন্তত ২ অক্ষরের হতে হবে')
  else if (name.length > 50)
    errors.firstName = tr(
      language,
      'Name is too long (max 50 characters)',
      'নাম অনেক বড় (সর্বোচ্চ ৫০ অক্ষর)',
    )

  const guardianMobile = state.guardianMobile.trim()
  if (guardianMobile && !/^01\d{9}$/.test(guardianMobile)) {
    errors.guardianMobile = tr(
      language,
      'Enter a valid Bangladeshi number (01XXXXXXXXX)',
      'সঠিক বাংলাদেশি নম্বর দিন (01XXXXXXXXX)',
    )
  }
  const roll = state.sscRollNumber.trim()
  if (roll && !/^\d{1,10}$/.test(roll)) {
    errors.sscRoll = tr(
      language,
      'Roll must be digits only, max 10 digits',
      'রোল শুধু সংখ্যা, সর্বোচ্চ ১০ ডিজিট',
    )
  }
  const reg = state.boardRegNumber.trim()
  if (reg && !/^\d{1,12}$/.test(reg)) {
    errors.regNo = tr(
      language,
      'Registration must be digits only, max 12 digits',
      'রেজিস্ট্রেশন শুধু সংখ্যা, সর্বোচ্চ ১২ ডিজিট',
    )
  }
  const hscRoll = state.hscRollNumber.trim()
  if (hscRoll && !/^\d{1,10}$/.test(hscRoll)) {
    errors.hscRoll = tr(language, 'HSC roll must be digits only', 'এইচএসসি রোল শুধু সংখ্যা')
  }
  return errors
}

/** Android genderVal: FEMALE/F/FEMALE_/2 -> Female, everything else Male. */
export function normalizeGender(raw?: string | null): string {
  return ['FEMALE', 'F', 'FEMALE_', '2'].includes((raw ?? '').trim().toUpperCase())
    ? 'Female'
    : 'Male'
}

export function isNameChanged(form: ProfileFormState, originalFirstName: string): boolean {
  return form.firstName.trim() !== originalFirstName.trim() && Boolean(form.firstName.trim())
}

export function isSchoolChanged(form: ProfileFormState, originalSchoolId: string): boolean {
  return Boolean(form.selectedSchoolId) && form.selectedSchoolId !== originalSchoolId
}

/** Android EditProfileUiState.hasUnsavedChanges, field for field. */
export function hasUnsavedProfileChanges(
  form: ProfileFormState,
  original: ProfileFormState,
): boolean {
  return (
    isNameChanged(form, original.firstName) ||
    isSchoolChanged(form, original.selectedSchoolId) ||
    form.avatarUrl !== original.avatarUrl ||
    form.gender !== original.gender ||
    form.dobIso !== original.dobIso ||
    form.guardianName.trim() !== original.guardianName.trim() ||
    form.guardianMobile.trim() !== original.guardianMobile.trim() ||
    form.sscBoardName !== original.sscBoardName ||
    form.sscRollNumber.trim() !== original.sscRollNumber.trim() ||
    form.boardRegNumber.trim() !== original.boardRegNumber.trim() ||
    form.hscBoardName !== original.hscBoardName ||
    form.hscRollNumber.trim() !== original.hscRollNumber.trim() ||
    form.shift !== original.shift
  )
}

/** Android localizedGroupName() in EditProfileScreen.kt. */
export function localizedGroupName(raw: string | null | undefined, language: AppLanguage): string {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'hum':
    case 'humanities':
    case 'humanities_group':
      return tr(language, 'Humanities', 'মানবিক')
    case 'sci':
    case 'science':
    case 'science_group':
      return tr(language, 'Science', 'বিজ্ঞান')
    case 'bs':
    case 'bsc':
    case 'business':
    case 'business_studies':
    case 'commerce':
      return tr(language, 'Business Studies', 'ব্যবসায় শিক্ষা')
    default:
      return raw?.trim() ? raw : tr(language, 'General', 'সাধারণ')
  }
}

/** Android formatIsoDateToDisplay: "dd MMMM yyyy" (Locale.US) in both languages. */
export function formatDobDisplay(iso: string): string {
  if (!iso.trim()) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!match) return iso
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

// Android transforms the 60-day message only for the name mutation's HTTP
// error; GraphQL errors and other-fields errors are shown raw.
function nameHttpMessage(message: string | undefined, language: AppLanguage): string {
  if (!message)
    return tr(
      language,
      'Could not change name — please try again later',
      'নাম পরিবর্তন করা যায়নি — অনুগ্রহ করে পরে চেষ্টা করুন',
    )
  if (/60 days|wait 60/i.test(message)) {
    return tr(
      language,
      'Name cannot be changed within 60 days. Please try again later.',
      '৬০ দিনের মধ্যে নাম পরিবর্তন করা যাবে না। অনুগ্রহ করে পরে চেষ্টা করো।',
    )
  }
  return message
}

/** raw=true: Android shows the message as-is (other-fields GraphQL error).
 *  raw=false: Android's outer catch prefixes "Save failed: ". */
export class ProfileSaveError extends Error {
  raw: boolean
  constructor(message: string, raw: boolean) {
    super(message)
    this.raw = raw
  }
}

// Kotlin ifBlank { null }: blank -> null, otherwise the original string.
function ifBlankNull(value: string): string | null {
  return value.trim() ? value : null
}

export async function saveProfile(input: {
  form: ProfileFormState
  originalFirstName: string
  originalSchoolId: string
  language?: AppLanguage
}): Promise<{ message: string; nameWarning?: string }> {
  const { form } = input
  const language = input.language ?? 'bn'
  let nameWarning: string | undefined
  const nameChanged = isNameChanged(form, input.originalFirstName)
  const schoolChanged = isSchoolChanged(form, input.originalSchoolId)

  if (nameChanged) {
    try {
      const response = await shikhoApi.graphql(
        'UpdateProfile',
        `mutation UpdateProfile($first_name: String, $type: PrimaryUserTypeEnum!) {
          updateProfile(first_name: $first_name, type: $type) { first_name }
        }`,
        { first_name: form.firstName.trim(), type: 'student' },
      )
      if (response.errors?.length)
        nameWarning =
          response.errors[0].message ||
          tr(
            language,
            'Could not change name — please try again later',
            'নাম পরিবর্তন করা যায়নি — অনুগ্রহ করে পরে চেষ্টা করুন',
          )
    } catch (error) {
      nameWarning = nameHttpMessage(error instanceof Error ? error.message : undefined, language)
    }
  }

  let otherResponse
  try {
    otherResponse = await shikhoApi.graphql(
    'UpdateProfileWithoutUseName',
    `mutation UpdateProfileWithoutUseName(
      $avatar: String,
      $dob: String,
      $gender: GenderTypeEnum,
      $shift: ShiftEnum,
      $ssc_board_name: String,
      $hsc_board_name: String,
      $board_roll_number: String,
      $hsc_board_roll_number: String,
      $board_reg_number: String,
      $other_tutoring_source: [OtherTutoringSourceEnum],
      $guardian_name: String,
      $guardian_mobile: String
    ) {
      updateProfile(
        type: student,
        avatar: $avatar,
        dob: $dob,
        gender: $gender,
        shift: $shift,
        ssc_board_name: $ssc_board_name,
        hsc_board_name: $hsc_board_name,
        board_roll_number: $board_roll_number,
        hsc_board_roll_number: $hsc_board_roll_number,
        board_reg_number: $board_reg_number,
        other_tutoring_source: $other_tutoring_source,
        guardian_name: $guardian_name,
        guardian_mobile: $guardian_mobile
      ) {
        id first_name avatar dob gender
        guardian_name guardian_mobile
        ssc_board_name hsc_board_name
        board_roll_number hsc_board_roll_number board_reg_number
        shift
        school { id name }
      }
    }`,
    {
      avatar: ifBlankNull(form.avatarUrl),
      dob: ifBlankNull(form.dobIso),
      gender: form.gender,
      shift: form.shift.trim() ? form.shift : 'NA',
      ssc_board_name: ifBlankNull(form.sscBoardName),
      hsc_board_name: ifBlankNull(form.hscBoardName),
      board_roll_number: ifBlankNull(form.sscRollNumber),
      hsc_board_roll_number: ifBlankNull(form.hscRollNumber),
      board_reg_number: ifBlankNull(form.boardRegNumber),
      other_tutoring_source: form.otherTutoringSources.length ? form.otherTutoringSources : ['NA'],
      guardian_name: ifBlankNull(form.guardianName),
      guardian_mobile: ifBlankNull(form.guardianMobile),
    },
  )
  } catch (error) {
    throw new ProfileSaveError(
      error instanceof Error && error.message
        ? error.message
        : tr(language, 'Network error', 'নেটওয়ার্ক সমস্যা'),
      false,
    )
  }
  if (otherResponse.errors?.length) {
    throw new ProfileSaveError(
      otherResponse.errors[0].message ||
        tr(language, 'Could not update profile', 'প্রোফাইল আপডেট করা যায়নি'),
      true,
    )
  }

  if (schoolChanged) {
    try {
      await shikhoApi.graphql(
        'UpdateUserSchool',
        `mutation UpdateUserSchool($school_id: String, $type: PrimaryUserTypeEnum!) {
          updateProfile(school_id: $school_id, type: $type) { school { id name } }
        }`,
        { school_id: form.selectedSchoolId, type: 'student' },
      )
    } catch {
      // Android treats school update failure as non-fatal.
    }
  }

  return {
    message: nameWarning
      ? tr(language, 'Other details saved successfully', 'অন্যান্য তথ্য সফলভাবে সংরক্ষিত হয়েছে')
      : tr(language, 'Profile updated successfully', 'প্রোফাইল সফলভাবে আপডেট হয়েছে'),
    nameWarning,
  }
}

export const EDUCATION_BOARDS = [
  'Dhaka',
  'Chattogram',
  'Rajshahi',
  'Cumilla',
  'Jessore',
  'Barishal',
  'Sylhet',
  'Dinajpur',
  'Mymensingh',
  'Madrasah',
  'Technical',
  'Other',
]
