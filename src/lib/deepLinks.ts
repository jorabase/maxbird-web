// Hash-route equivalents of Android AppNavigation Routes + handleDeepLink().
// Android hosts: chapter-report/report/report_card, routine/full-routine/
// routine_full, lesson_player/lesson/class, live/live-class, downloads
// (offline excluded on web). Web adds course/subject/chapter/lesson,
// model-test, library, report and settings hash routes without replacing the
// state-tab shell. Exact lesson objects travel via sessionStorage context
// (never tokens), mirroring Android selectLesson() before navigation.
import type { StudentLessonItem } from './lessons'

export type AppTab = 'home' | 'courses' | 'library' | 'report' | 'settings'

export interface LessonOpenContext {
  lesson?: StudentLessonItem | null
  programId?: string
  phaseId?: string
  subjectCode?: string
  subjectTitle?: string
  chapterId?: string
  chapterName?: string
  nonce: number
}

export interface ParsedRoute {
  tab: AppTab
  showRoutine: boolean
  programId?: string
  subjectCode?: string
  chapterId?: string
  lessonId?: string
  liveClassId?: string
  liveLessonId?: string
  modelTestId?: string
  title?: string
  subject?: string
  userActivityState?: string
  startTime?: string
  endTime?: string
}

const LESSON_CONTEXT_KEY = 'maxbird_lesson_open_context'

export function saveLessonOpenContext(context: Omit<LessonOpenContext, 'nonce'>): LessonOpenContext {
  const full: LessonOpenContext = { ...context, nonce: Date.now() }
  try { sessionStorage.setItem(LESSON_CONTEXT_KEY, JSON.stringify(full)) } catch { /* in-memory state still works */ }
  return full
}
export function loadLessonOpenContext(): LessonOpenContext | null {
  try {
    const raw = sessionStorage.getItem(LESSON_CONTEXT_KEY)
    return raw ? (JSON.parse(raw) as LessonOpenContext) : null
  } catch { return null }
}

const enc = encodeURIComponent

export function tabHash(tab: AppTab): string { return `#/${tab}` }
export function routineHash(): string { return '#/routine' }
export function courseHash(programId: string): string { return `#/courses/${enc(programId)}` }
export function subjectHash(programId: string, subjectCode: string): string {
  return `#/courses/${enc(programId)}/subject/${enc(subjectCode)}`
}
export function chapterHash(programId: string, subjectCode: string, chapterId: string): string {
  return `#/courses/${enc(programId)}/subject/${enc(subjectCode)}/chapter/${enc(chapterId)}`
}
export function lessonHash(context: LessonOpenContext): string {
  const lessonId = context.lesson?.id ?? ''
  const params = new URLSearchParams()
  if (context.programId) params.set('programId', context.programId)
  if (context.phaseId) params.set('phaseId', context.phaseId)
  if (context.subjectCode) params.set('subjectCode', context.subjectCode)
  if (context.chapterId) params.set('chapterId', context.chapterId)
  const query = params.toString()
  return `#/lesson/${enc(lessonId)}${query ? `?${query}` : ''}`
}
export function liveHash(classId: string, lessonId: string, title = '', subject = ''): string {
  const params = new URLSearchParams()
  if (title) params.set('title', title)
  if (subject) params.set('subject', subject)
  const query = params.toString()
  return `#/live/${enc(classId)}/${enc(lessonId || classId)}${query ? `?${query}` : ''}`
}
export function modelTestHash(input: {
  modelTestId: string; lessonId?: string; title?: string
  userActivityState?: string; startTime?: string; endTime?: string
}): string {
  const params = new URLSearchParams()
  if (input.lessonId) params.set('lessonId', input.lessonId)
  if (input.title) params.set('title', input.title)
  if (input.userActivityState) params.set('userActivityState', input.userActivityState)
  if (input.startTime) params.set('startTime', input.startTime)
  if (input.endTime) params.set('endTime', input.endTime)
  const query = params.toString()
  return `#/model-test/${enc(input.modelTestId)}${query ? `?${query}` : ''}`
}

function parseShikhoLink(link: string): ParsedRoute | null {
  const clean = link.trim()
  if (/^https?:\/\//i.test(clean)) return null // Android opens browser; web stays in app
  if (/^lesson_player/i.test(clean)) {
    const url = new URL(`shikho://${clean}`)
    const lessonId = url.searchParams.get('lesson_id')?.trim()
    return lessonId ? { tab: 'courses', showRoutine: false, lessonId } : null
  }
  if (/^shikho:\/\//i.test(clean)) {
    const url = new URL(clean)
    const host = url.hostname.toLowerCase()
    if (['chapter-report', 'report', 'report_card'].includes(host)) {
      return { tab: 'report', showRoutine: false }
    }
    if (['routine', 'full-routine', 'routine_full'].includes(host)) {
      return { tab: 'home', showRoutine: true }
    }
    if (['lesson_player', 'lesson', 'class'].includes(host)) {
      const lessonId = (url.searchParams.get('lesson_id') ?? url.searchParams.get('id'))?.trim()
      return lessonId ? { tab: 'courses', showRoutine: false, lessonId } : null
    }
    if (['live', 'live-class'].includes(host)) {
      const classId = (url.searchParams.get('class_id') ?? url.searchParams.get('id') ?? '').trim()
      if (!classId) return null
      return {
        tab: 'courses', showRoutine: false,
        liveClassId: classId,
        liveLessonId: url.searchParams.get('lesson_id')?.trim() || classId,
        title: url.searchParams.get('title') ?? '',
        subject: url.searchParams.get('subject') ?? '',
      }
    }
    return null // downloads = offline, excluded; unknown hosts ignored like Android
  }
  switch (clean.toLowerCase()) {
    case 'routine': case 'full-routine': case 'routine_full':
      return { tab: 'home', showRoutine: true }
    case 'report': case 'report_card':
      return { tab: 'report', showRoutine: false }
    default:
      return null
  }
}

export function parseHashRoute(hash: string, search = ''): ParsedRoute {
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const deeplink = searchParams.get('deeplink') ?? searchParams.get('deep_link')
  if (deeplink) {
    const parsed = parseShikhoLink(deeplink)
    if (parsed) return parsed
  }
  const raw = hash.replace(/^#/, '')
  if (!raw || raw === '/') return { tab: 'home', showRoutine: false }
  if (/^shikho:\/\//i.test(raw) || /^lesson_player/i.test(raw)) {
    return parseShikhoLink(raw) ?? { tab: 'home', showRoutine: false }
  }
  const [pathPart, queryPart = ''] = raw.split('?')
  const params = new URLSearchParams(queryPart)
  const segments = pathPart.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s) } catch { return s }
  })
  const [head, a, b, c, d, e] = segments
  switch (head) {
    case 'home': return { tab: 'home', showRoutine: false }
    case 'routine': case 'routine_full': case 'full-routine':
      return { tab: 'home', showRoutine: true }
    case 'library': return { tab: 'library', showRoutine: false }
    case 'report': case 'report_card': case 'chapter-report':
      return { tab: 'report', showRoutine: false }
    case 'settings': case 'profile': case 'saved': case 'saved-items':
      // Android Routes.SAVED_ITEMS; on web the saved list lives in Settings
      // and lib/savedItems.openSavedItem() routes each item by type.
      return { tab: 'settings', showRoutine: false }
    case 'courses': {
      if (!a) return { tab: 'courses', showRoutine: false }
      if (b === 'subject' && c) {
        if (d === 'chapter' && e) {
          return { tab: 'courses', showRoutine: false, programId: a, subjectCode: c, chapterId: e }
        }
        return { tab: 'courses', showRoutine: false, programId: a, subjectCode: c }
      }
      return { tab: 'courses', showRoutine: false, programId: a }
    }
    case 'lesson': case 'lesson_player': case 'class':
      return {
        tab: 'courses', showRoutine: false,
        lessonId: a ?? params.get('lesson_id') ?? undefined,
        programId: params.get('programId') ?? undefined,
        subjectCode: params.get('subjectCode') ?? undefined,
        chapterId: params.get('chapterId') ?? undefined,
      }
    case 'live': case 'live-class':
      return {
        tab: 'courses', showRoutine: false,
        liveClassId: a, liveLessonId: b || a,
        title: params.get('title') ?? '', subject: params.get('subject') ?? '',
      }
    case 'model-test': case 'model_test_detail':
      return {
        tab: 'courses', showRoutine: false,
        modelTestId: a,
        lessonId: params.get('lessonId') ?? undefined,
        title: params.get('title') ?? undefined,
        userActivityState: params.get('userActivityState') ?? undefined,
        startTime: params.get('startTime') ?? undefined,
        endTime: params.get('endTime') ?? undefined,
      }
    default:
      return { tab: 'home', showRoutine: false }
  }
}

export function navigateHash(hash: string): void {
  if (window.location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = hash
  }
}
