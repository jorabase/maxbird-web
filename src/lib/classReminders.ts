// Ported from MaxBirdN notification/ClassAlarmScheduler.kt
// (extractScheduledAlarms + lead-time preference) and SessionManager lead
// time. Web reliability limit, stated plainly in the UI: browsers have no
// exact-alarm API, so reminders fire through the Notification API / service
// worker registration only while MaxBird Web is open in a tab. Push
// notifications (OneSignal) are separate and auto-subscribed; there is no
// notification on/off toggle here.
import { isLessonExam, type StudentLessonItem } from './lessons'
import { parseIsoToDhakaMillis } from './liveClass'

export const LEAD_TIME_OPTIONS = [5, 10, 15, 20, 25, 30, 45, 60] as const
const LEAD_TIME_KEY = 'class_notification_lead_time_minutes'
const NOTIFIED_PRE_KEY = 'notified_pre_class_ids'
const NOTIFIED_START_KEY = 'notified_start_class_ids'

export function getLeadTimeMinutes(): number {
  const saved = Number(localStorage.getItem(LEAD_TIME_KEY) ?? 30)
  return (LEAD_TIME_OPTIONS as readonly number[]).includes(saved) ? saved : 30
}

export function setLeadTimeMinutes(minutes: number): number {
  const valid = (LEAD_TIME_OPTIONS as readonly number[]).includes(minutes) ? minutes : 30
  localStorage.setItem(LEAD_TIME_KEY, String(valid))
  return valid
}

export interface ScheduledClassReminder {
  lessonId: string
  title: string
  subjectName: string
  startTimeMs: number
  /** Effective display trigger: pre-class time, or start if already inside the lead window. */
  triggerMs: number
  isExam: boolean
}

/** ClassAlarmScheduler.resolveLessonStartMillis(). */
function resolveLessonStartMillis(lesson: StudentLessonItem): number | null {
  const liveStart = lesson.live_class?.start_time?.trim() || null
  const lessonStart = lesson.start_time?.trim() || null
  const primary =
    liveStart && (!lessonStart || lessonStart.length <= 10 || lessonStart.includes('T00:00:00'))
      ? liveStart
      : (lessonStart ?? liveStart)
  if (!primary) return null
  const parsed = parseIsoToDhakaMillis(primary)
  if (parsed !== null && parsed > 0) return parsed
  if (liveStart && liveStart !== primary) {
    const fallback = parseIsoToDhakaMillis(liveStart)
    if (fallback !== null && fallback > 0) return fallback
  }
  return null
}

/** ClassAlarmScheduler.extractScheduledAlarms(), minus the Android on/off prefs. */
export function extractClassReminders(
  lessons: StudentLessonItem[],
  leadTimeMinutes: number,
  language: 'bn' | 'en' = 'bn',
  now = Date.now(),
  includeRecentStarts = false,
): ScheduledClassReminder[] {
  const leadMs = leadTimeMinutes * 60_000
  const result: ScheduledClassReminder[] = []
  lessons.forEach((lesson, index) => {
    const startMs = resolveLessonStartMillis(lesson)
    // Display list is future-only; firing candidates also include classes
    // live now / started within the last 15 minutes (Android scheduler).
    const earliest = includeRecentStarts ? now - 15 * 60_000 : now
    if (startMs === null || startMs <= earliest) return
    const preTriggerMs = startMs - leadMs
    result.push({
      lessonId:
        lesson.id?.trim() ? lesson.id : lesson.live_class?.id || `lesson_${index}`,
      title:
        lesson.title ??
        lesson.live_class?.chapter_name ??
        (language === 'bn' ? 'লাইভ ক্লাস' : 'Live Class'),
      subjectName:
        lesson.subject_name ??
        lesson.live_class?.subject_name ??
        (language === 'bn' ? 'কোর্স' : 'Course'),
      startTimeMs: startMs,
      triggerMs: preTriggerMs > now ? preTriggerMs : startMs,
      isExam: isLessonExam(lesson) || /exam/i.test(lesson.content_type ?? ''),
    })
  })
  const seen = new Set<string>()
  return result
    .filter((item) => (seen.has(item.lessonId) ? false : (seen.add(item.lessonId), true)))
    .sort((a, b) => a.startTimeMs - b.startTimeMs)
}

function readNotified(key: string): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

function markNotified(key: string, id: string) {
  const current = readNotified(key)
  current.add(id)
  localStorage.setItem(key, JSON.stringify([...current].slice(-200)))
}

async function showReminderNotification(title: string, body: string, tag: string): Promise<boolean> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false
  const options: NotificationOptions = { body, tag, icon: '/favicon.svg' }
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    if (registration) {
      await registration.showNotification(title, options)
      return true
    }
  } catch {
    // Fall through to the page Notification constructor.
  }
  try {
    new Notification(title, options)
    return true
  } catch {
    return false
  }
}

/**
 * Fires any due pre-class / class-start reminders. Called on an interval by
 * the settings panel while the tab is open; each reminder fires once
 * (Android notified_pre_class_ids / notified_start_class_ids).
 * Returns human-readable log lines for the diagnostics terminal.
 */
export async function fireDueClassReminders(
  reminders: ScheduledClassReminder[],
  leadTimeMinutes: number,
  language: 'bn' | 'en' = 'bn',
  now = Date.now(),
): Promise<string[]> {
  const logs: string[] = []
  const notifiedPre = readNotified(NOTIFIED_PRE_KEY)
  const notifiedStart = readNotified(NOTIFIED_START_KEY)
  for (const reminder of reminders) {
    const preTriggerMs = reminder.startTimeMs - leadTimeMinutes * 60_000
    if (
      preTriggerMs <= now &&
      now < reminder.startTimeMs &&
      !notifiedPre.has(`${reminder.lessonId}_pre_${leadTimeMinutes}`)
    ) {
      const shown = await showReminderNotification(
        language === 'bn'
          ? `${reminder.subjectName} ক্লাস শীঘ্রই শুরু হচ্ছে`
          : `${reminder.subjectName} class starts soon`,
        reminder.title,
        `maxbird-pre-${reminder.lessonId}`,
      )
      if (shown) {
        markNotified(NOTIFIED_PRE_KEY, `${reminder.lessonId}_pre_${leadTimeMinutes}`)
        logs.push(`pre-class reminder fired: ${reminder.lessonId}`)
      }
    }
    // Android fires the start notification for classes live now / started
    // within the last 15 minutes, once.
    if (
      reminder.startTimeMs <= now &&
      now <= reminder.startTimeMs + 15 * 60_000 &&
      !notifiedStart.has(`${reminder.lessonId}_start`)
    ) {
      const shown = await showReminderNotification(
        language === 'bn'
          ? `${reminder.subjectName} ক্লাস শুরু হয়েছে`
          : `${reminder.subjectName} class has started`,
        reminder.title,
        `maxbird-start-${reminder.lessonId}`,
      )
      if (shown) {
        markNotified(NOTIFIED_START_KEY, `${reminder.lessonId}_start`)
        logs.push(`class-start reminder fired: ${reminder.lessonId}`)
      }
    }
  }
  return logs
}

// ---------------------------------------------------------------------------
// Custom alarms (CustomAlarmScheduler.kt): storage key custom_alarms_list,
// item {id,title,message,triggerTimeMs,isEnabled}. Legacy test_* alarms are
// cleaned when Notification Settings opens. Web limit: fires only while a
// MaxBird tab is open (no exact-alarm API in browsers).
// ---------------------------------------------------------------------------
export interface CustomAlarm {
  id: string
  title: string
  message: string
  triggerTimeMs: number
  isEnabled: boolean
}

const CUSTOM_ALARMS_KEY = 'custom_alarms_list'
const NOTIFIED_CUSTOM_KEY = 'notified_custom_alarm_ids'

export function getCustomAlarms(): CustomAlarm[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_ALARMS_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is CustomAlarm =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as CustomAlarm).id === 'string' &&
        typeof (item as CustomAlarm).triggerTimeMs === 'number',
    )
  } catch {
    return []
  }
}

export function saveCustomAlarms(alarms: CustomAlarm[]): void {
  localStorage.setItem(CUSTOM_ALARMS_KEY, JSON.stringify(alarms))
}

export function cleanupLegacyCustomAlarms(): CustomAlarm[] {
  const alarms = getCustomAlarms()
  const cleaned = alarms.filter((alarm) => !alarm.id.startsWith('test_'))
  if (cleaned.length !== alarms.length) saveCustomAlarms(cleaned)
  return cleaned
}

export async function fireDueCustomAlarms(now = Date.now()): Promise<string[]> {
  const logs: string[] = []
  const notified = readNotified(NOTIFIED_CUSTOM_KEY)
  for (const alarm of getCustomAlarms()) {
    if (!alarm.isEnabled || alarm.triggerTimeMs > now || notified.has(alarm.id)) continue
    const shown = await showReminderNotification(
      alarm.title,
      alarm.message,
      `maxbird-custom-${alarm.id}`,
    )
    if (shown) {
      markNotified(NOTIFIED_CUSTOM_KEY, alarm.id)
      logs.push(`custom alarm fired: ${alarm.id}`)
    }
  }
  return logs
}
