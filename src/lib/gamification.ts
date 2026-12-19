// Ported from gamification/StudentGamificationManager.kt.
// Android gamification is device-local (SharedPreferences maxbird_gamification_prefs)
// plus Room completed/saved counts. Web keeps the same keys/formulas in
// browser-local storage, so website activity never changes Android app settings.
import { db, getCompletedLessonIds } from './db'

export interface DailyQuestItem {
  id: string
  title: { en: string; bn: string }
  subtitle: { en: string; bn: string }
  xpReward: number
  isCompleted: boolean
  progressText: { en: string; bn: string }
}

export interface GamificationStats {
  totalXp: number
  level: number
  rankTitle: { en: string; bn: string }
  currentLevelXp: number
  nextLevelXpThreshold: number
  levelProgressFraction: number
  streakDays: number
  completedLessonsCount: number
  watchedAnimatedCount: number
  savedItemsCount: number
  dailyQuests: DailyQuestItem[]
}

const PREFS_PREFIX = 'maxbird_gamification_prefs:'
const KEY_STREAK_DAYS = 'streak_days'
const KEY_LAST_ACTIVE_DATE = 'last_active_date'
const KEY_WATCHED_ANIMATED_URLS = 'watched_animated_urls'
const KEY_TODAY_ANIMATED_DATE = 'today_animated_date'
const KEY_TODAY_LESSON_DATE = 'today_lesson_date'
const KEY_TODAY_SAVED_DATE = 'today_saved_date'
const KEY_BONUS_XP = 'bonus_xp'

function get(key: string): string | null {
  try { return localStorage.getItem(PREFS_PREFIX + key) } catch { return null }
}
function set(key: string, value: string): void {
  try { localStorage.setItem(PREFS_PREFIX + key, value) } catch { /* browser-local only */ }
}
function getInt(key: string, fallback: number): number {
  const parsed = Number.parseInt(get(key) ?? '', 10)
  return Number.isFinite(parsed) ? parsed : fallback
}
function dhakaDateString(offsetMs = 0): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(Date.now() + offsetMs))
}
export function getTodayDateString(): string { return dhakaDateString() }
function getYesterdayDateString(): string { return dhakaDateString(-86_400_000) }

export function checkAndUpdateDailyStreak(): number {
  const today = getTodayDateString()
  const lastDate = get(KEY_LAST_ACTIVE_DATE)
  let streak = Math.max(1, getInt(KEY_STREAK_DAYS, 1))
  if (lastDate !== today) {
    streak = lastDate === getYesterdayDateString() ? streak + 1 : 1
    set(KEY_LAST_ACTIVE_DATE, today)
    set(KEY_STREAK_DAYS, String(streak))
    set(KEY_BONUS_XP, String(getInt(KEY_BONUS_XP, 50) + 20))
  }
  return streak
}

export function getWatchedAnimatedUrls(): Set<string> {
  try {
    const parsed = JSON.parse(get(KEY_WATCHED_ANIMATED_URLS) ?? '[]') as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
  } catch { return new Set() }
}
export function isAnimatedVideoWatched(videoUrl: string): boolean {
  return Boolean(videoUrl.trim()) && getWatchedAnimatedUrls().has(videoUrl)
}
export function recordAnimatedVideoWatched(videoUrl: string): void {
  if (!videoUrl.trim()) return
  const existing = getWatchedAnimatedUrls()
  const isNew = !existing.has(videoUrl)
  existing.add(videoUrl)
  set(KEY_WATCHED_ANIMATED_URLS, JSON.stringify([...existing]))
  set(KEY_TODAY_ANIMATED_DATE, getTodayDateString())
  if (isNew) set(KEY_BONUS_XP, String(getInt(KEY_BONUS_XP, 50) + 15))
}
export function recordLessonActivity(): void { set(KEY_TODAY_LESSON_DATE, getTodayDateString()) }
export function recordSavedOrQuizActivity(): void { set(KEY_TODAY_SAVED_DATE, getTodayDateString()) }

export function getRankTitleForLevel(level: number): { en: string; bn: string } {
  if (level <= 1) return { en: 'New Explorer', bn: 'নবীন অভিযাত্রী' }
  if (level === 2) return { en: 'Knowledge Seeker', bn: 'জ্ঞান সন্ধানী' }
  if (level === 3) return { en: 'Bright Warrior', bn: 'মেধাবী যোদ্ধা' }
  if (level === 4) return { en: 'Chapter Conqueror', bn: 'অধ্যায় বিজেতা' }
  if (level === 5) return { en: 'Quiz Champion', bn: 'কুইজ চ্যাম্পিয়ন' }
  if (level >= 6 && level <= 8) return { en: 'Elite Scholar', bn: 'এলিট স্কলার' }
  return { en: 'Grandmaster Legend', bn: 'গ্র্যান্ডমাস্টার লিজেন্ড' }
}

export function computeGamificationStats(input: {
  completedLessonsCount: number
  savedItemsCount: number
}): GamificationStats {
  const streak = checkAndUpdateDailyStreak()
  const watchedAnimatedCount = getWatchedAnimatedUrls().size
  const bonusXp = getInt(KEY_BONUS_XP, 50)
  const today = getTodayDateString()
  const lessonQuestDone = input.completedLessonsCount > 0 || get(KEY_TODAY_LESSON_DATE) === today
  const animatedQuestDone = watchedAnimatedCount > 0 || get(KEY_TODAY_ANIMATED_DATE) === today
  const savedQuestDone = input.savedItemsCount > 0 || get(KEY_TODAY_SAVED_DATE) === today
  const questBonusXp = (lessonQuestDone ? 40 : 0) + (animatedQuestDone ? 30 : 0) + (savedQuestDone ? 30 : 0)
  const totalXp =
    input.completedLessonsCount * 100 +
    watchedAnimatedCount * 50 +
    input.savedItemsCount * 25 +
    streak * 20 +
    bonusXp +
    questBonusXp
  const xpPerLevel = 250
  const level = Math.floor(totalXp / xpPerLevel) + 1
  const currentLevelXp = totalXp % xpPerLevel
  const progress = Math.min(1, Math.max(0.05, currentLevelXp / xpPerLevel))
  const done = { en: 'Done ✓', bn: 'সম্পন্ন ✓' }
  const zero = { en: '0/1', bn: '০/১' }
  return {
    totalXp,
    level,
    rankTitle: getRankTitleForLevel(level),
    currentLevelXp,
    nextLevelXpThreshold: xpPerLevel,
    levelProgressFraction: progress,
    streakDays: streak,
    completedLessonsCount: input.completedLessonsCount,
    watchedAnimatedCount,
    savedItemsCount: input.savedItemsCount,
    dailyQuests: [
      {
        id: 'quest_class',
        title: { en: 'Class Mission: Complete a Lecture', bn: 'ক্লাস মিশন: লেকচার সম্পন্ন করো' },
        subtitle: { en: 'Attend any 1 recorded or live class', bn: 'যেকোনো ১টি রেকর্ডেড বা লাইভ ক্লাসে অংশ নাও' },
        xpReward: 100, isCompleted: lessonQuestDone, progressText: lessonQuestDone ? done : zero,
      },
      {
        id: 'quest_anim',
        title: { en: 'Animation Mission: Watch 3D Lesson', bn: 'অ্যানিমেশন মিশন: থ্রিডি লেসন দেখো' },
        subtitle: { en: 'Watch any 1 animated chapter video', bn: 'অধ্যায়ের যেকোনো ১টি অ্যানিমেটেড ভিডিও দেখো' },
        xpReward: 50, isCompleted: animatedQuestDone, progressText: animatedQuestDone ? done : zero,
      },
      {
        id: 'quest_quiz_save',
        title: { en: 'Scholar Mission: Save a Quiz or Note', bn: 'স্কলার মিশন: কুইজ বা নোট সেভ করো' },
        subtitle: { en: 'Bookmark an important question or note', bn: 'গুরুত্বপূর্ণ প্রশ্ন বা ক্লাস নোট বুকমার্ক করো' },
        xpReward: 30, isCompleted: savedQuestDone, progressText: savedQuestDone ? done : zero,
      },
    ],
  }
}

export async function loadGamificationStats(): Promise<GamificationStats> {
  const [completedIds, savedItemsCount] = await Promise.all([
    getCompletedLessonIds(),
    db.savedItems.count(),
  ])
  const completedLessonsCount = completedIds.size
  return computeGamificationStats({ completedLessonsCount, savedItemsCount })
}
