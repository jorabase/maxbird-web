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
