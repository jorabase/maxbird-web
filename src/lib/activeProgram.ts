// Ported from auth/SessionManager.kt saveActiveProgram /
// saveActiveProgramPhaseId / getActiveProgram* / clearActiveProgram.
// Android SharedPreferences keys are kept verbatim in localStorage.
// Only the Home course switcher writes the active program; browsing in
// Courses must never overwrite it (CourseViewModel.switchProgram NOTE).
import type { EnrolledProgram } from './courses'

const KEY_ID = 'active_program_id'
const KEY_TITLE_BN = 'active_program_title_bn'
const KEY_BATCH_ID = 'active_program_batch_id'
const KEY_CLASS_CODE = 'active_program_class_code'
const KEY_PHASE_ID = 'active_program_phase_id'
// Earlier web builds used this key (syllabus change cleared it); read it
// as a fallback so an already-saved choice is not lost, and keep it in
// sync on save/clear.
const LEGACY_KEY_ID = 'maxbird_active_program_id'

function get(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function getActiveProgramId(): string | null {
  return get(KEY_ID) ?? get(LEGACY_KEY_ID)
}
export function getActiveProgramTitleBn(): string | null {
  return get(KEY_TITLE_BN)
}
export function getActiveProgramBatchId(): string | null {
  return get(KEY_BATCH_ID)
}
export function getActiveProgramClassCode(): string | null {
  return get(KEY_CLASS_CODE)
}
export function getActiveProgramPhaseId(): string | null {
  return get(KEY_PHASE_ID)
}

/** Saved phase only applies to the program it was saved for. */
export function getSavedPhaseIdForProgram(programId: string): string | null {
  if (!programId || getActiveProgramId() !== programId) return null
  return getActiveProgramPhaseId()
}

export function saveActiveProgram(input: {
  programId: string
  titleBn?: string | null
  batchId?: string | null
  classCode?: string | null
  phaseId?: string | null
}): void {
  try {
    const oldProgramId = getActiveProgramId()
    const programChanged = oldProgramId != null && oldProgramId !== input.programId
    localStorage.setItem(KEY_ID, input.programId)
    localStorage.setItem(LEGACY_KEY_ID, input.programId)
    // Course changed with a blank title/batch/class: drop the old course's
    // values so another course's batch/title/class can never leak into
    // the new course (same rule as the phase below).
    if (input.titleBn?.trim()) localStorage.setItem(KEY_TITLE_BN, input.titleBn)
    else if (programChanged) localStorage.removeItem(KEY_TITLE_BN)
    if (input.batchId?.trim()) localStorage.setItem(KEY_BATCH_ID, input.batchId)
    else if (programChanged) localStorage.removeItem(KEY_BATCH_ID)
    if (input.classCode?.trim()) localStorage.setItem(KEY_CLASS_CODE, input.classCode)
    else if (programChanged) localStorage.removeItem(KEY_CLASS_CODE)
    if (input.phaseId?.trim()) {
      localStorage.setItem(KEY_PHASE_ID, input.phaseId)
    } else if (programChanged) {
      // Course changed: drop the old course's phase so it cannot mix
      // into the new course (SessionManager.saveActiveProgram).
      localStorage.removeItem(KEY_PHASE_ID)
    }
  } catch { /* device-local only */ }
}

/** HomeViewModel.switchActiveCourse: phaseId = null on switch. */
export function saveActiveProgramFromHome(program: EnrolledProgram): void {
  saveActiveProgram({
    programId: program.id,
    titleBn: program.title_bn,
    batchId: program.enrollment_details?.batch_id,
    classCode: Array.isArray(program.classes)
      ? program.classes[0]
      : program.classes,
    phaseId: null,
  })
}

export function saveActiveProgramPhaseId(phaseId: string | null): void {
  try {
    if (phaseId?.trim()) localStorage.setItem(KEY_PHASE_ID, phaseId)
    else localStorage.removeItem(KEY_PHASE_ID)
  } catch { /* device-local only */ }
}

export function clearActiveProgram(): void {
  try {
    for (const key of [KEY_ID, KEY_TITLE_BN, KEY_BATCH_ID, KEY_CLASS_CODE, KEY_PHASE_ID, LEGACY_KEY_ID]) {
      localStorage.removeItem(key)
    }
  } catch { /* device-local only */ }
}
