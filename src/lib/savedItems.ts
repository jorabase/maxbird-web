// Ported from MaxBirdN database/SavedItemEntity.kt, saved/SavedViewModel.kt
// and ui/screens/SavedItemsScreen.kt action rules:
//  - NOTE (or any non-CLASS item with a url)  -> "Open Note / PDF"
//  - CLASS (or non-QUESTION item with lesson_id) -> "Watch Class"
//  - QUESTION -> inline options/explanation, no navigation
// Saved items stay in web-local IndexedDB (db.savedItems), mirroring Room;
// nothing is written to the Android app or the server.
import { db, type SavedItem } from './db'
import { navigateHash } from './deepLinks'
import type { LibraryHtmlFile } from './library'

export const SAVED_TYPE_QUESTION = 'QUESTION'
export const SAVED_TYPE_NOTE = 'NOTE'
export const SAVED_TYPE_CLASS = 'CLASS'

export type SavedItemFilterId = 'ALL' | 'QUESTION' | 'NOTE' | 'CLASS' | 'OTHERS'

export function filterSavedItems(items: SavedItem[], filter: SavedItemFilterId): SavedItem[] {
  switch (filter) {
    case 'ALL':
      return items
    case 'QUESTION':
      return items.filter((item) => item.type === SAVED_TYPE_QUESTION)
    case 'NOTE':
      return items.filter((item) => item.type === SAVED_TYPE_NOTE)
    case 'CLASS':
      return items.filter((item) => item.type === SAVED_TYPE_CLASS)
    case 'OTHERS':
      return items.filter(
        (item) =>
          item.type !== SAVED_TYPE_QUESTION &&
          item.type !== SAVED_TYPE_NOTE &&
          item.type !== SAVED_TYPE_CLASS,
      )
  }
}

// SavedItemEntity.buildNoteContentJson / buildClassContentJson /
// buildQuestionContentJson — same JSON keys as Android. `libraryFile` is a
// web-only extension so a library bookmark reopens in the library reader
// instead of the generic PDF viewer; Android keys are unchanged.
export function buildNoteContentJson(input: {
  url: string
  pdfTitle?: string | null
  chapterName?: string | null
  subjectName?: string | null
  libraryFile?: LibraryHtmlFile | null
}): string {
  return JSON.stringify({
    url: input.url,
    title: input.pdfTitle ?? '',
    chapter_name: input.chapterName ?? '',
    subject_name: input.subjectName ?? '',
    ...(input.libraryFile ? { library_file: input.libraryFile } : {}),
  })
}

export function buildClassContentJson(input: {
  lessonId: string
  streamUrl?: string | null
  teacherName?: string | null
  chapterName?: string | null
  subjectName?: string | null
}): string {
  return JSON.stringify({
    lesson_id: input.lessonId,
    stream_url: input.streamUrl ?? '',
    teacher_name: input.teacherName ?? '',
    chapter_name: input.chapterName ?? '',
    subject_name: input.subjectName ?? '',
  })
}

export function buildQuestionContentJson(input: {
  options: Array<{ no: string; description: string }>
  correctOption?: string | null
  userGivenAns?: string | null
  explanation?: string | null
  chapterName?: string | null
}): string {
  return JSON.stringify({
    options: input.options.map((option) => ({ no: option.no, description: option.description })),
    correct_option: input.correctOption ?? '',
    user_given_ans: input.userGivenAns ?? '',
    explanation: input.explanation ?? '',
    chapter_name: input.chapterName ?? '',
  })
}

type JsonRecord = Record<string, unknown>

function parseContent(contentJson?: string | null): JsonRecord | null {
  if (!contentJson?.trim()) return null
  try {
    const value = JSON.parse(contentJson) as unknown
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as JsonRecord)
      : null
  } catch {
    return null
  }
}

function textField(record: JsonRecord | null, ...keys: string[]): string | null {
  if (!record) return null
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

/** SavedItemEntity.extractUrl, plus nested playback_url from web animated-lesson saves. */
export function extractSavedUrl(contentJson?: string | null): string | null {
  const record = parseContent(contentJson)
  const direct = textField(record, 'url', 'stream_url', 'download_url', 'file_url', 'playback_url')
  if (direct) return direct
  const videos = record?.videos
  if (videos && typeof videos === 'object' && !Array.isArray(videos)) {
    const data = (videos as JsonRecord).data
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const url = textField(entry as JsonRecord, 'playback_url', 'url')
          if (url) return url
        }
      }
    }
  }
  return null
}

/** SavedItemEntity.extractLessonId. */
export function extractSavedLessonId(contentJson?: string | null): string | null {
  return textField(parseContent(contentJson), 'lesson_id', 'lessonId')
}

export function extractSavedLibraryFile(contentJson?: string | null): LibraryHtmlFile | null {
  const record = parseContent(contentJson)
  const file = record?.library_file
  if (!file || typeof file !== 'object' || Array.isArray(file)) return null
  const candidate = file as Partial<LibraryHtmlFile>
  if (!candidate.id || !candidate.fileUrl || !candidate.title) return null
  return {
    id: candidate.id,
    chapterId: candidate.chapterId ?? '',
    classTitle: candidate.classTitle ?? '',
    subjectTitle: candidate.subjectTitle ?? '',
    chapterTitle: candidate.chapterTitle ?? '',
    title: candidate.title,
    description: candidate.description ?? '',
    fileUrl: candidate.fileUrl,
    fileSizeBytes: candidate.fileSizeBytes ?? 0,
    version: candidate.version ?? 1,
    order: candidate.order ?? 0,
  }
}

export interface ParsedQuestionContent {
  options: Array<{ no: string; description: string }>
  correctOption: string | null
  userGivenAns: string | null
  explanation: string | null
  chapterName: string | null
}

/** SavedItemEntity.parseQuestionContent; also accepts the camelCase keys
 *  earlier web quiz saves wrote, so existing bookmarks still expand. */
export function parseQuestionContent(contentJson?: string | null): ParsedQuestionContent {
  const record = parseContent(contentJson)
  const rawOptions = Array.isArray(record?.options) ? record.options : []
  const options = rawOptions.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const option = entry as JsonRecord
    return [
      {
        no: typeof option.no === 'string' ? option.no : String(option.no ?? ''),
        description: typeof option.description === 'string' ? option.description : '',
      },
    ]
  })
  return {
    options,
    correctOption: textField(record, 'correct_option', 'correctOption'),
    userGivenAns: textField(record, 'user_given_ans', 'userGivenAns'),
    explanation: textField(record, 'explanation'),
    chapterName: textField(record, 'chapter_name', 'chapterName'),
  }
}

export async function isSavedItem(id: string): Promise<boolean> {
  if (!id) return false
  return Boolean(await db.savedItems.get(id).catch(() => undefined))
}

/** Toggle exactly like the Android bookmark buttons. Returns the new state. */
export async function toggleSavedItem(item: SavedItem): Promise<boolean> {
  const existing = await db.savedItems.get(item.id)
  if (existing) {
    await db.savedItems.delete(item.id)
    return false
  }
  await db.savedItems.put(item)
  return true
}

// ---------------------------------------------------------------------------
// Opening a saved item.
// CLASS items reuse the existing #/lesson/:id hash route, which App/Courses
// already consume (Android: selectLessonById + LESSON_DETAIL_PLAYER).
// NOTE items need a viewer host: the intent is parked in sessionStorage and
// a custom event is fired; LibraryPage consumes it (Android: pdfViewerRoute)
// and opens the library reader or SlideViewerDialog there. This avoids any
// callback plumbing through App/Courses/Settings.
// ---------------------------------------------------------------------------

export type SavedOpenIntent =
  | { kind: 'library-file'; file: LibraryHtmlFile; nonce: number }
  | { kind: 'slide'; url: string; title: string; nonce: number }

const SAVED_OPEN_INTENT_KEY = 'maxbird_saved_open_intent'
export const SAVED_OPEN_EVENT = 'maxbird:saved-open'

export type SavedOpenIntentInput =
  | { kind: 'library-file'; file: LibraryHtmlFile }
  | { kind: 'slide'; url: string; title: string }

export function saveSavedOpenIntent(intent: SavedOpenIntentInput): SavedOpenIntent {
  const full = { ...intent, nonce: Date.now() } as SavedOpenIntent
  try {
    sessionStorage.setItem(SAVED_OPEN_INTENT_KEY, JSON.stringify(full))
  } catch {
    /* the custom event below still carries it for a mounted LibraryPage */
  }
  window.dispatchEvent(new CustomEvent<SavedOpenIntent>(SAVED_OPEN_EVENT, { detail: full }))
  return full
}

export function consumeSavedOpenIntent(): SavedOpenIntent | null {
  try {
    const raw = sessionStorage.getItem(SAVED_OPEN_INTENT_KEY)
    if (!raw) return null
    sessionStorage.removeItem(SAVED_OPEN_INTENT_KEY)
    const parsed = JSON.parse(raw) as SavedOpenIntent
    return parsed && (parsed.kind === 'library-file' || parsed.kind === 'slide')
      ? parsed
      : null
  } catch {
    return null
  }
}

export type SavedItemAction = 'watch-class' | 'open-note' | 'expand-question' | 'none'

/**
 * SavedItemCard rules from SavedItemsScreen.kt: each affordance is
 * independent, so one item can show several at once.
 */
export interface SavedItemActions {
  showQuestionOptions: boolean
  showExplanationToggle: boolean
  showOpenNote: boolean
  showWatchClass: boolean
}

export function savedItemActions(item: SavedItem): SavedItemActions {
  const url = extractSavedUrl(item.contentJson)
  const lessonId = extractSavedLessonId(item.contentJson)
  const question = parseQuestionContent(item.contentJson)
  return {
    showQuestionOptions: item.type === SAVED_TYPE_QUESTION && question.options.length > 0,
    showExplanationToggle: Boolean(question.explanation?.trim()),
    showOpenNote: Boolean(url) && item.type !== SAVED_TYPE_CLASS,
    showWatchClass:
      item.type === SAVED_TYPE_CLASS || (Boolean(lessonId) && item.type !== SAVED_TYPE_QUESTION),
  }
}

/** Single-action convenience kept for existing callers. */
export function savedItemAction(item: SavedItem): SavedItemAction {
  const actions = savedItemActions(item)
  if (actions.showWatchClass) return 'watch-class'
  if (actions.showOpenNote) return 'open-note'
  if (actions.showQuestionOptions || actions.showExplanationToggle) return 'expand-question'
  return 'none'
}

/**
 * Navigate for watch-class / open-note items. Returns false when the item
 * has no navigation target (QUESTION items expand inline, like Android).
 */
export function openSavedItem(
  item: SavedItem,
  requestedAction?: 'watch-class' | 'open-note',
): boolean {
  const action = requestedAction ?? savedItemAction(item)
  if (action === 'watch-class') {
    const lessonId = extractSavedLessonId(item.contentJson) ?? item.id
    // Web animated-lesson saves used id `class_<topicId>` with no lesson_id;
    // that is not a lesson id, so fall back to its stream url instead of
    // navigating to a lesson that does not exist.
    if (lessonId.startsWith('class_')) {
      const url = extractSavedUrl(item.contentJson)
      if (!url) return false
      saveSavedOpenIntent({ kind: 'slide', url, title: item.title })
      navigateHash('#/library')
      return true
    }
    if (!lessonId) return false
    navigateHash(`#/lesson/${encodeURIComponent(lessonId)}`)
    return true
  }
  if (action === 'open-note') {
    const libraryFile = extractSavedLibraryFile(item.contentJson)
    if (libraryFile) {
      saveSavedOpenIntent({ kind: 'library-file', file: libraryFile })
      navigateHash('#/library')
      return true
    }
    const url = extractSavedUrl(item.contentJson)
    if (!url) return false
    saveSavedOpenIntent({ kind: 'slide', url, title: item.title })
    navigateHash('#/library')
    return true
  }
  return false
}
