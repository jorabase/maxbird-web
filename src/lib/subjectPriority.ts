// Ported from home/HomeViewModel.kt subject filter + auth/SessionManager.kt
// priority_subjects_{programId}. Android saves locally first, then (only when
// selection is non-empty) syncs UpsertUserPrioritySubjects; API failure is
// ignored and local selection remains. Web local selection is browser-only.
import { shikhoApi } from './api'
import type { AcademicSubject, EnrolledProgram, ProgramSubject } from './courses'
import type { StudentLessonItem } from './lessons'

// Android subject code is nullable: null falls back to display_bn, an
// empty-string code does not.
export type PrioritySubject = AcademicSubject

// ApiModels.SubjectProgressCardItem / SubjectRunningChapterItem, exact fields.
export interface SubjectRunningChapterItem {
  chapter_id?: string | null
  title?: string | null
  completed_classes_count?: number | null
  total_classes_count?: number | null
  next_exam_start_time?: string | null
  is_urgency_active?: boolean | null
  is_live_exam_completed?: boolean | null
  progress_percentage?: number | null
  status?: string | null
}

export interface SubjectProgressCardItem {
  subject_id?: string | null
  subject_name?: string | null
  subject_icon?: string | null
  running_chapters?: SubjectRunningChapterItem[] | null
}

export interface UserPrioritySubjectsPayload {
  id?: string | null
  user_id?: string | null
  academic_program_id?: string | null
  created_at?: string | null
  updated_at?: string | null
  subjects?: PrioritySubject[] | null
  subject_progress_cards?: SubjectProgressCardItem[] | null
}

const SUBJECT_PROGRESS_CARDS_SELECTION = `
            subject_progress_cards {
              subject_id
              subject_name
              subject_icon
              running_chapters {
                chapter_id
                title
                completed_classes_count
                total_classes_count
                next_exam_start_time
                is_urgency_active
                is_live_exam_completed
                progress_percentage
                status
              }
            }`

/**
 * Home UI helper: subject_progress_cards from UserPrioritySubjects.
 * Separate query (Android's own UserPrioritySubjects selection does not
 * include the cards), so a schema without them returns [] instead of
 * breaking the subject-filter fallback above.
 */
export async function fetchSubjectProgressCards(
  programId: string,
): Promise<SubjectProgressCardItem[]> {
  try {
    const response = await shikhoApi.graphql<{
      userPrioritySubjects?: UserPrioritySubjectsPayload | null
    }>(
      'UserPrioritySubjects',
      `query UserPrioritySubjects($academic_program_id: String!) {
        userPrioritySubjects(academic_program_id: $academic_program_id) {
          id
          academic_program_id${SUBJECT_PROGRESS_CARDS_SELECTION}
        }
      }`,
      { academic_program_id: programId },
    )
    return response.data?.userPrioritySubjects?.subject_progress_cards ?? []
  } catch {
    return []
  }
}

const keyFor = (programId: string) => `priority_subjects_${programId}`

export function getSelectedSubjectCodes(programId: string): Set<string> | null {
  try {
    const raw = localStorage.getItem(keyFor(programId))
    if (raw === null) return null
    const parsed = JSON.parse(raw) as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
  } catch { return null }
}
export function saveSelectedSubjectCodes(programId: string, codes: Iterable<string>): void {
  try { localStorage.setItem(keyFor(programId), JSON.stringify([...codes])) } catch { /* local only */ }
}

function normalizeProgramSubjects(subjects?: ProgramSubject[] | null): PrioritySubject[] {
  // Android maps program subjects to AcademicSubjectItem(code, color_code,
  // display_bn, icon) — display is dropped.
  return (subjects ?? []).map((s) => ({
    code: s.code ?? null, color_code: s.color_code, display_bn: s.display_bn, icon: s.icon,
  }))
}

async function fetchSubjectsOnce(programId: string, phaseId?: string | null): Promise<PrioritySubject[]> {
  const hasPhase = Boolean(phaseId?.trim())
  const response = await shikhoApi.graphql<{
    academicProgram?: { subjects?: PrioritySubject[] }
  }>(
    'GetAcademicSubjects',
    hasPhase
      ? `query GetAcademicSubjects($programId: String!, $phase_id: String) {
          academicProgram(id: $programId, show_subject_progress_bar: true, phase_id: $phase_id) {
            subjects { code color_code display_bn icon }
          }
        }`
      : `query GetAcademicSubjects($programId: String!) {
          academicProgram(id: $programId, show_subject_progress_bar: true) {
            subjects { code color_code display_bn icon }
          }
        }`,
    hasPhase ? { programId, phase_id: phaseId } : { programId },
  )
  return response.data?.academicProgram?.subjects ?? []
}

/** HomeViewModel.loadCourseSubjects() order: program subjects, phase subjects,
 * subjects without phase, then UserPrioritySubjects only if still empty. */
export async function fetchPrioritySubjects(input: {
  program: EnrolledProgram
  phaseId?: string | null
}): Promise<PrioritySubject[]> {
  let subjects = normalizeProgramSubjects(input.program.subjects)
  let fetched: PrioritySubject[] = []
  if (input.phaseId?.trim()) {
    fetched = await fetchSubjectsOnce(input.program.id, input.phaseId).catch(() => [])
  }
  if (!fetched.length) {
    fetched = await fetchSubjectsOnce(input.program.id, null).catch(() => [])
  }
  if (fetched.length) subjects = fetched
  if (!subjects.length) {
    try {
      const response = await shikhoApi.graphql<{
        userPrioritySubjects?: { subjects?: PrioritySubject[] }
      }>(
        'UserPrioritySubjects',
        `query UserPrioritySubjects($academic_program_id: String!) {
          userPrioritySubjects(academic_program_id: $academic_program_id) {
            subjects { code color_code display display_bn icon }
          }
        }`,
        { academic_program_id: input.program.id },
      )
      subjects = (response.data?.userPrioritySubjects?.subjects ?? []).map((s) => ({
        ...s, display_bn: s.display_bn ?? s.display,
      }))
    } catch { /* Android ignores and keeps empty */ }
  }
  const seen = new Set<string>()
  return subjects.filter((s) => {
    if (!s.code?.trim() && !s.display_bn?.trim()) return false
    const key = s.code ?? s.display_bn ?? ''
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function effectiveSelectedSubjectCodes(
  programId: string,
  subjects: PrioritySubject[],
  current?: Set<string>,
): Set<string> {
  const saved = getSelectedSubjectCodes(programId)
  if (saved !== null) return saved
  if (current && current.size) return current
  // Android allCodes = mapNotNull { it.code ?: it.display_bn }: an
  // empty-string code stays selected, a null code falls back to display_bn.
  return new Set(
    subjects
      .map((s) => s.code ?? s.display_bn)
      .filter((code): code is string => code != null),
  )
}

/** Explicit save only. Local first; backend sync only if non-empty (Android). */
export async function saveSubjectFilter(programId: string, selected: Set<string>): Promise<void> {
  saveSelectedSubjectCodes(programId, selected)
  if (!selected.size) return
  try {
    await shikhoApi.graphql(
      'UpsertUserPrioritySubjects',
      `mutation UpsertUserPrioritySubjects($program_id: String!, $subjects: [String]!) {
        upsertUserPrioritySubjects(academic_program_id: $program_id, subjects: $subjects) {
          id
          academic_program_id
        }
      }`,
      { program_id: programId, subjects: [...selected] },
    )
  } catch { /* Android: ignore API error, rely on local storage */ }
}

/** HomeUiState.filteredWeeklyRoutine exact matching. */
export function filterLessonsByPrioritySubjects(
  lessons: StudentLessonItem[],
  selectedSubjectCodes: Set<string>,
  courseSubjects: PrioritySubject[],
): StudentLessonItem[] {
  if (selectedSubjectCodes.size === 0 && courseSubjects.length) return []
  if (selectedSubjectCodes.size === 0) return lessons
  return lessons.filter((lesson) => {
    const code = lesson.subject_id ?? lesson.live_class?.subject_id ?? ''
    const name = lesson.subject_name ?? lesson.live_class?.subject_name ?? ''
    return [...selectedSubjectCodes].some((selected) =>
      selected.toLowerCase() === code.toLowerCase() ||
      selected.toLowerCase() === name.toLowerCase() ||
      courseSubjects.some((sub) =>
        // Kotlin nullable equals: a null sub.code never equals selected/code
        // (not even ""), while code.contains(sub.code ?: "") is always true
        // for a null/empty code — so selecting a subject whose code is null
        // or "" (matched via display_bn) lets every lesson through, exactly
        // as Android does. Both kept literal here.
        ((sub.code != null && sub.code.toLowerCase() === selected.toLowerCase()) ||
          (sub.display_bn != null && sub.display_bn.toLowerCase() === selected.toLowerCase())) &&
        ((sub.code != null && sub.code.toLowerCase() === code.toLowerCase()) ||
          (sub.display_bn != null &&
            (name.toLowerCase().includes(sub.display_bn.toLowerCase()) ||
              code.toLowerCase().includes((sub.code ?? '').toLowerCase())))),
      ),
    )
  })
}

/** HomeViewModel.toggleSubjectSelection. */
export function toggleSubjectCode(selected: Set<string>, code: string): Set<string> {
  const next = new Set(selected)
  if (next.has(code)) next.delete(code)
  else next.add(code)
  return next
}

/** HomeViewModel.selectAllSubjects: mapNotNull { it.code } — subjects with
 * only a display_bn are NOT selected by All, an empty-string code is. */
export function selectAllSubjectCodes(subjects: PrioritySubject[]): Set<string> {
  return new Set(
    subjects
      .map((subject) => subject.code)
      .filter((code): code is string => code != null),
  )
}

/** HomeViewModel.clearAllSubjectSelection (the dialog's Reset). Saving an
 * empty selection is meaningful: with course subjects loaded the routine
 * filters to nothing (see filterLessonsByPrioritySubjects). */
export function clearSubjectSelection(): Set<string> {
  return new Set()
}
