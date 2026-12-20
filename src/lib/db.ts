import Dexie, { type Table } from 'dexie'

// Web replacement for Room entities in com.example.database.
// Table and field names mirror the Android entities.
export interface SavedItem {
  id: string
  type: string
  title: string
  subtitle?: string | null
  contentJson?: string | null
  timestamp: number
}

export interface CompletedItem {
  itemId: string
  itemType: string
  title: string
  subjectId: string
  programId: string
  chapterId: string
  completedAt: number
}

export interface VideoPlaybackProgress {
  videoKey: string
  lessonId?: string | null
  title: string
  subjectName?: string | null
  courseId?: string | null
  phaseId?: string | null
  subjectCode?: string | null
  chapterId?: string | null
  chapterName?: string | null
  lessonJson?: string | null
  lastPositionMs: number
  totalDurationMs: number
  percentage: number
  isCompleted: boolean
  lastWatchedTimestamp: number
}

export interface LeaderboardStudent {
  id: string
  programId: string
  phaseId: string
  subjectId: string
  rank: number
  score: number
  userId: string
  name: string
  phone?: string | null
  avatar?: string | null
  college?: string | null
  district?: string | null
  division?: string | null
  studyGroup?: string | null
  passingYear?: string | null
  roll?: string | null
  updatedAt: number
}

class MaxBirdDatabase extends Dexie {
  savedItems!: Table<SavedItem, string>
  completedItems!: Table<CompletedItem, string>
  videoPlaybackProgress!: Table<VideoPlaybackProgress, string>
  leaderboardStudents!: Table<LeaderboardStudent, string>

  constructor() {
    super('maxbird_web_db')
    this.version(1).stores({
      savedItems: 'id, type, timestamp',
      completedItems: 'itemId, itemType, subjectId, programId, chapterId, completedAt',
      videoPlaybackProgress: 'videoKey, lessonId, courseId, lastWatchedTimestamp',
      leaderboardStudents: 'id, programId, phaseId, subjectId, rank, userId, updatedAt',
    })
    // Android LeaderboardStudentEntity indices: (programId, phaseId, rank),
    // name, phone, college. subjectId/userId kept for web cache lookups.
    this.version(2).stores({
      leaderboardStudents:
        'id, [programId+phaseId+rank], programId, phaseId, subjectId, rank, userId, name, phone, college, updatedAt',
    })
  }
}

export const db = new MaxBirdDatabase()

const COMPLETED_LESSONS_KEY = 'completed_lessons'

export function getSessionCompletedLessonIds(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(COMPLETED_LESSONS_KEY) ?? '[]') as unknown
    return new Set(
      (Array.isArray(parsed) ? parsed : []).filter(
        (value): value is string => typeof value === 'string' && value.trim().length > 0,
      ),
    )
  } catch {
    return new Set()
  }
}

/** Android completed set = Room completed_items IDs ∪ SessionManager set. */
export async function getCompletedLessonIds(): Promise<Set<string>> {
  const rows = await db.completedItems.toArray().catch(() => [] as CompletedItem[])
  const ids = getSessionCompletedLessonIds()
  for (const row of rows) if (row.itemId?.trim()) ids.add(row.itemId)
  // Repository syncs DB IDs back into the session set.
  try {
    localStorage.setItem(COMPLETED_LESSONS_KEY, JSON.stringify([...ids]))
  } catch { /* browser-local only */ }
  return ids
}

export async function markLessonCompleted(item: Partial<CompletedItem> & { itemId: string }): Promise<void> {
  if (!item.itemId?.trim()) return
  await db.completedItems.put({
    itemType: 'LESSON',
    title: '',
    subjectId: '',
    programId: '',
    chapterId: '',
    completedAt: Date.now(),
    ...item,
  })
  const ids = getSessionCompletedLessonIds()
  ids.add(item.itemId)
  try {
    localStorage.setItem(COMPLETED_LESSONS_KEY, JSON.stringify([...ids]))
  } catch { /* browser-local only */ }
}

/** SavedItemDao.getAllSavedItems: ORDER BY timestamp DESC. */
export async function getAllSavedItems(): Promise<SavedItem[]> {
  return db.savedItems.orderBy('timestamp').reverse().toArray().catch(() => [])
}

/** SavedItemDao.getSavedItemsByType: WHERE type = :type ORDER BY timestamp DESC. */
export async function getSavedItemsByType(type: string): Promise<SavedItem[]> {
  const rows = await getAllSavedItems()
  return rows.filter((item) => item.type === type)
}

/** SavedItemDao.getAllSavedItemIds. */
export async function getAllSavedItemIds(): Promise<string[]> {
  return db.savedItems.toCollection().primaryKeys().catch(() => []) as Promise<string[]>
}

/** CompletedItemDao.getAllCompletedItems: ORDER BY completedAt DESC. */
export async function getAllCompletedItems(): Promise<CompletedItem[]> {
  return db.completedItems.orderBy('completedAt').reverse().toArray().catch(() => [])
}

/** CompletedItemRepository.isItemCompleted (DB ∪ session set). */
export async function isItemCompleted(itemId: string): Promise<boolean> {
  if (!itemId?.trim()) return false
  if (getSessionCompletedLessonIds().has(itemId)) return true
  return Boolean(await db.completedItems.get(itemId).catch(() => undefined))
}

/** CompletedItemDao.removeCompleted + session set removal. */
export async function removeCompleted(itemId: string): Promise<void> {
  if (!itemId?.trim()) return
  await db.completedItems.delete(itemId).catch(() => undefined)
  const ids = getSessionCompletedLessonIds()
  ids.delete(itemId)
  try {
    localStorage.setItem(COMPLETED_LESSONS_KEY, JSON.stringify([...ids]))
  } catch { /* browser-local only */ }
}

/**
 * Account isolation on logout/session-expiry: clear every account-scoped
 * Dexie table (saved/completed/video progress/leaderboard cache) so the
 * next account on this browser never sees the previous account's data.
 * Device approval, language, theme and wallpaper are not in Dexie and
 * survive, matching the product rule. Downloads/offline tables do not
 * exist on web (excluded).
 */
export async function clearAccountDatabase(): Promise<void> {
  await Promise.all([
    db.savedItems.clear().catch(() => undefined),
    db.completedItems.clear().catch(() => undefined),
    db.videoPlaybackProgress.clear().catch(() => undefined),
    db.leaderboardStudents.clear().catch(() => undefined),
  ])
}
