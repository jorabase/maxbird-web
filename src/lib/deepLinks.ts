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

/**
 * NotificationDeepLinkDispatcher.extractScreenHint(): ?screen= wins, else
 * the URI path without its leading "/". Null only on parse failure; a
 * host-only shikho:// link yields "" exactly like Android Uri.getPath().
 */
export function extractScreenHint(deeplink: string): string | null {
  try {
    const clean = deeplink.trim()
    if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) {
      const url = new URL(clean)
      return url.searchParams.get('screen') ?? url.pathname.replace(/^\//, '')
    }
    const [pathPart, queryPart = ''] = clean.split('?')
    return new URLSearchParams(queryPart).get('screen') ?? pathPart.replace(/^\//, '')
  } catch {
    return null
  }
}

/** NotificationDeepLinkDispatcher.isUrgentLiveEvent(). */
export function isUrgentLiveEvent(deeplink: string): boolean {
  const lower = deeplink.toLowerCase()
  return lower.includes('live') || lower.includes('exam') || lower.includes('quiz')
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
  // Android precedence: lesson_id extra beats url/deeplink.
  const earlyLessonId = searchParams.get('lesson_id')?.trim()
  if (earlyLessonId) return { tab: 'courses', showRoutine: false, lessonId: earlyLessonId }
  const deeplink =
    searchParams.get('deeplink') ?? searchParams.get('deep_link') ??
    searchParams.get('url') ?? searchParams.get('link') ??
    searchParams.get('click_action') ?? searchParams.get('action_url')
  if (deeplink) {
    const parsed = parseShikhoLink(deeplink)
    if (parsed) return parsed
  }
  const contentId =
    searchParams.get('content_id')?.trim() || searchParams.get('live_class_id')?.trim() ||
    searchParams.get('model_test_id')?.trim()
  if (contentId) {
    const type = (searchParams.get('type') ?? searchParams.get('notification_type') ?? '').toLowerCase()
    if (searchParams.get('model_test_id') || type.includes('model')) {
      return { tab: 'courses', showRoutine: false, modelTestId: contentId }
    }
    return { tab: 'courses', showRoutine: false, lessonId: contentId }
  }
  // MainActivity.handleNotificationIntent(): class-alarm tap carries a
  // lesson_id extra -> lesson_player?lesson_id=. The web equivalent is a
  // ?lesson_id= search param. (OPEN_SCREEN=DOWNLOADS has no web route:
  // offline/Downloads are excluded.)
  const searchLessonId = searchParams.get('lesson_id')?.trim()
  if (searchLessonId) {
    return { tab: 'courses', showRoutine: false, lessonId: searchLessonId }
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
    case 'downloads':
      // Android Routes.downloadsRoute(); offline/Downloads excluded on web.
      return { tab: 'home', showRoutine: false }
    case 'lesson': case 'lesson_player': case 'class': {
      // Android ignores lesson deep links with a blank lesson_id.
      const lessonId = a ?? params.get('lesson_id')?.trim() ?? undefined
      if (!lessonId) return { tab: 'home', showRoutine: false }
      return {
        tab: 'courses', showRoutine: false,
        lessonId,
        programId: params.get('programId') ?? undefined,
        subjectCode: params.get('subjectCode') ?? undefined,
        chapterId: params.get('chapterId') ?? undefined,
      }
    }
    case 'live': case 'live-class':
      // Android ignores live deep links with a blank class_id.
      if (!a) return { tab: 'home', showRoutine: false }
      return {
        tab: 'courses', showRoutine: false,
        liveClassId: a, liveLessonId: b || a,
        title: params.get('title') ?? '', subject: params.get('subject') ?? '',
      }
    case 'model-test': case 'model_test_detail':
      if (!a) return { tab: 'home', showRoutine: false }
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

/**
 * NotificationDeepLinkDispatcher.consumePendingDeepLink(): a notification
 * deep link is handled once. Strip the consumed search params so later
 * hash navigation in the same tab is not bounced back to the deep-link
 * destination on every hashchange. Call after the initial route parse.
 */
export function consumeDeepLinkSearchParams(): void {
  try {
    const url = new URL(window.location.href)
    let changed = false
    for (const key of ['deeplink', 'deep_link', 'lesson_id', 'url', 'link', 'click_action', 'action_url', 'content_id', 'live_class_id', 'model_test_id', 'program_id', 'type', 'notification_type']) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key)
        changed = true
      }
    }
    if (changed) window.history.replaceState(null, '', url.toString())
  } catch {
    // Non-browser or malformed URL; route parsing already happened.
  }
}

export function navigateHash(hash: string): void {
  if (window.location.hash === hash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = hash
  }
}
