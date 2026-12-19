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
