// Ported from MaxBirdN notification/ClassAlarmScheduler.kt
// (extractScheduledAlarms + lead-time preference) and SessionManager lead
// time. Web reliability limit, stated plainly in the UI: browsers have no
// exact-alarm API, so reminders fire through the Notification API / service
// worker registration only while MaxBird Web is open in a tab. Push
// notifications (OneSignal) are separate and auto-subscribed; there is no
// notification on/off toggle here.
import { formatAvatarUrl } from './avatar'
import { isLessonExam, type StudentLessonItem, type TeacherItem } from './lessons'
import { isLessonLiveNow, parseIsoToDhakaMillis } from './liveClass'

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
  /** Android: !disabled_alarm_ids.contains(lessonId). The Android master /
   * category on-off prefs are deliberately NOT ported (no notification
   * on/off toggle on web; OneSignal auto-connects after login). */
  isEnabled: boolean
  /** ClassAlarmScheduler mentor chain: teacher?.displayName ?:
   * instructor?.displayName ?: "" (blank when neither teacher object). */
  mentorName: string
  /** teacher?.displayAvatar ?: instructor?.displayAvatar ?: "". */
  mentorAvatar: string
  /** StudentLessonItem.isLiveNow at extraction time. Android fires the
   * class-start notification immediately when this is true, even before
   * the scheduled start (5-minute pre-join window) or >15 min after it. */
  isLiveNow: boolean
}

const DISABLED_ALARM_IDS_KEY = 'disabled_alarm_ids'

export function getDisabledAlarmIds(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(DISABLED_ALARM_IDS_KEY) ?? '[]') as unknown
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

/** SessionManager.setAlarmDisabled(lessonId, disabled). */
export function setAlarmDisabled(lessonId: string, disabled: boolean): Set<string> {
  const next = getDisabledAlarmIds()
  if (disabled) next.add(lessonId)
  else next.delete(lessonId)
  localStorage.setItem(DISABLED_ALARM_IDS_KEY, JSON.stringify([...next]))
  return next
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

/** TeacherItem.displayName: name ?: "first last".ifBlank { Teacher/শিক্ষক }. */
function teacherDisplayNameExact(
  teacher: TeacherItem | null | undefined,
  language: 'bn' | 'en',
): string | null {
  if (!teacher) return null
  if (teacher.name != null) return teacher.name
  const joined = [teacher.first_name, teacher.last_name]
    .filter((part): part is string => part != null)
    .join(' ')
  return joined.trim() ? joined : language === 'bn' ? 'শিক্ষক' : 'Teacher'
}

/** TeacherItem.displayAvatar: marketing_avatar ?: avatar ?: image. */
function teacherDisplayAvatarExact(
  teacher: TeacherItem | null | undefined,
): string | null {
  if (!teacher) return null
  return teacher.marketing_avatar ?? teacher.avatar ?? teacher.image ?? null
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
  const disabledIds = getDisabledAlarmIds()
  const result: ScheduledClassReminder[] = []
  lessons.forEach((lesson, index) => {
    const startMs = resolveLessonStartMillis(lesson)
    if (startMs === null) return
    const liveNow = isLessonLiveNow(lesson, now)
    // Display list is future-only (Android extract: startMs <= now skipped).
    // Firing candidates also include classes live now, or started within
    // the last 15 minutes inclusive (Android: start in [now-15m, now]).
    if (!includeRecentStarts) {
      if (startMs <= now) return
    } else if (startMs < now - 15 * 60_000 && !liveNow) {
      return
    }
    const preTriggerMs = startMs - leadMs
    const lessonId = lesson.id?.trim() ? lesson.id : lesson.live_class?.id || `lesson_${index}`
    result.push({
      lessonId,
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
      isEnabled: !disabledIds.has(lessonId),
      mentorName:
        teacherDisplayNameExact(lesson.live_class?.teacher, language) ??
        teacherDisplayNameExact(lesson.live_class?.instructor, language) ??
        '',
      mentorAvatar:
        teacherDisplayAvatarExact(lesson.live_class?.teacher) ??
        teacherDisplayAvatarExact(lesson.live_class?.instructor) ??
        '',
      isLiveNow: liveNow,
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

/**
 * ClassAlarmReceiver notification. Android large icon is the mentor avatar,
 * falling back to the circular app logo (NotificationLogoHelper: 192px,
 * white circular badge, artwork at 70% diameter). Web has no MaxBird logo
 * asset yet, so the fallback icon is the site favicon. Vibration pattern
 * [0, 300, 200, 300] is Android's default (vibrate pref on); the Android
 * sound/vibrate on-off prefs are not ported (no notification toggle).
 * Click target mirrors Android's lesson_player?lesson_id= intent extra.
 * Note: when shown through the OneSignal service worker, click handling is
 * the worker's; the page-Notification fallback focuses this tab and routes
 * to the lesson hash directly.
 */
async function showReminderNotification(
  title: string,
  body: string,
  tag: string,
  icon?: string,
  lessonId?: string,
): Promise<boolean> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false
  const lessonUrl = lessonId
    ? `${window.location.origin}${window.location.pathname}#/lesson/${encodeURIComponent(lessonId)}`
    : undefined
  // vibrate is in the Notifications spec options but not this TS lib type.
  const options = {
    body,
    tag,
    icon: icon?.trim() ? icon : 'https://maxbird.pages.dev/logo.png',
    vibrate: [0, 300, 200, 300],
    data: lessonUrl ? { url: lessonUrl } : undefined,
  } as NotificationOptions & { vibrate: number[] }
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
    const notification = new Notification(title, options)
    if (lessonId) {
      notification.onclick = () => {
        window.focus()
        window.location.hash = `#/lesson/${encodeURIComponent(lessonId)}`
        notification.close()
      }
    }
    return true
  } catch {
    return false
  }
}

/** Android SimpleDateFormat("hh:mm a", Locale.US) in Asia/Dhaka. */
export function formatClassStartTimeStr(startTimeMs: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(startTimeMs))
}

/** ClassAlarmReceiver title/body strings, exact in both languages. */
export function classReminderNotificationText(
  reminder: ScheduledClassReminder,
  isStartNow: boolean,
  language: 'bn' | 'en' = 'bn',
): { title: string; body: string } {
  const subjectName = reminder.subjectName
  const lessonTitle = reminder.title
  const classStartTimeStr = formatClassStartTimeStr(reminder.startTimeMs)
  const mentorName = reminder.mentorName
  if (isStartNow) {
    return language === 'bn'
      ? {
          title: `🔴 লাইভ ক্লাস শুরু হয়েছে: ${subjectName}`,
          body: `আপনার ${subjectName} (${lessonTitle}) ক্লাস এখন শুরু হয়ে গেছে, এখনই ক্লাসে জয়েন করো! 🚀`,
        }
      : {
          title: `🔴 Live Class Started: ${subjectName}`,
          body: `Your ${subjectName} (${lessonTitle}) class has started! Join now! 🚀`,
        }
  }
  const title =
    language === 'bn'
      ? `⏰ ${classStartTimeStr} -এ ${subjectName}`
      : `⏰ ${subjectName} at ${classStartTimeStr}`
  const body =
    language === 'bn'
      ? mentorName.trim()
        ? `হ্যালো! আজকে ${subjectName} মেন্টর ${mentorName}-এর ক্লাস ঠিক ${classStartTimeStr} -এ! 🔥`
        : `হ্যালো! আজকে ${subjectName} এর ক্লাস ঠিক ${classStartTimeStr} -এ! 🔥`
      : mentorName.trim()
        ? `Hey! Today's ${subjectName} class with mentor ${mentorName} starts at ${classStartTimeStr}! 🔥`
        : `Hey! Today's ${subjectName} class starts at ${classStartTimeStr}! 🔥`
  return { title, body }
}

/**
 * Fires any due pre-class / class-start reminders. Called on an interval by
 * App on an interval while the tab is open; each reminder fires once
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
  if (!('Notification' in window) || Notification.permission !== 'granted') return logs
  const notifiedPre = readNotified(NOTIFIED_PRE_KEY)
  const notifiedStart = readNotified(NOTIFIED_START_KEY)
  for (const reminder of reminders) {
    if (!reminder.isEnabled) continue
    const icon = reminder.mentorAvatar.trim()
      ? formatAvatarUrl(reminder.mentorAvatar, reminder.mentorName)
      : undefined
    // Android order in schedule7DayClassAlarms: (0) immediate class-start
    // when live now / started within the last 15 minutes, once; then
    // (1) pre-class reminder at start-lead, or immediately once when
    // already inside the lead window; (2) exact-start alarm, which the
    // same notified_start key dedupes against (0).
    const startDue =
      reminder.isLiveNow ||
      (reminder.startTimeMs <= now && now <= reminder.startTimeMs + 15 * 60_000)
    if (startDue && !notifiedStart.has(`${reminder.lessonId}_start`)) {
      const text = classReminderNotificationText(reminder, true, language)
      // Mark before showing: Android fires once; also narrows the
      // duplicate window when several MaxBird tabs are open.
      markNotified(NOTIFIED_START_KEY, `${reminder.lessonId}_start`)
      const shown = await showReminderNotification(
        text.title,
        text.body,
        `maxbird-start-${reminder.lessonId}`,
        icon,
        reminder.lessonId,
      )
      if (shown) logs.push(`class-start reminder fired: ${reminder.lessonId}`)
    }
    const preTriggerMs = reminder.startTimeMs - leadTimeMinutes * 60_000
    if (
      preTriggerMs <= now &&
      now < reminder.startTimeMs &&
      !notifiedPre.has(`${reminder.lessonId}_pre_${leadTimeMinutes}`)
    ) {
      const text = classReminderNotificationText(reminder, false, language)
      markNotified(NOTIFIED_PRE_KEY, `${reminder.lessonId}_pre_${leadTimeMinutes}`)
      const shown = await showReminderNotification(
        text.title,
        text.body,
        `maxbird-pre-${reminder.lessonId}`,
        icon,
        reminder.lessonId,
      )
      if (shown) logs.push(`pre-class reminder fired: ${reminder.lessonId}`)
    }
  }
  return logs
}

// ---------------------------------------------------------------------------
// Custom alarms. The store the Android UI actually uses is SessionManager
// custom_alarms_list, item {id,title,message,triggerTimeMs,isEnabled}
// (CustomAlarmData, UUID id). CustomAlarmScheduler.kt has a separate
// custom_alarms_prefs/saved_custom_alarms store ({id,title,note,
// triggerTimeMillis,isEnabled,createdAtMillis}, sorted by trigger) that
// nothing in the app writes; only its boot reschedule reads it, so it is
// not ported. Legacy test_* alarms are cleaned when Notification Settings
// opens. Web limit: fires only while a MaxBird tab is open (no exact-alarm
// API in browsers), so an alarm whose time passed while no tab was open is
// only caught up within 15 minutes, never blasted days later (Android
// exact alarms fire at the trigger time; boot reschedule is future-only).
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
export const CUSTOM_ALARM_CATCH_UP_MS = 15 * 60_000

export function getCustomAlarms(): CustomAlarm[] {
  // SessionManager.getCustomAlarms(): optString/optLong/optBoolean defaults
  // ("" / 0 / true), stored order kept, malformed JSON -> empty list.
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_ALARMS_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.map((item) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
      return {
        id: typeof obj.id === 'string' ? obj.id : '',
        title: typeof obj.title === 'string' ? obj.title : '',
        message: typeof obj.message === 'string' ? obj.message : '',
        triggerTimeMs:
          typeof obj.triggerTimeMs === 'number' && Number.isFinite(obj.triggerTimeMs)
            ? obj.triggerTimeMs
            : 0,
        isEnabled: typeof obj.isEnabled === 'boolean' ? obj.isEnabled : true,
      }
    })
  } catch {
    return []
  }
}

export function saveCustomAlarms(alarms: CustomAlarm[]): void {
  localStorage.setItem(
    CUSTOM_ALARMS_KEY,
    JSON.stringify(
      alarms.map((alarm) => ({
        id: alarm.id,
        title: alarm.title,
        message: alarm.message,
        triggerTimeMs: alarm.triggerTimeMs,
        isEnabled: alarm.isEnabled,
      })),
    ),
  )
}

export function cleanupLegacyCustomAlarms(): CustomAlarm[] {
  const alarms = getCustomAlarms()
  const cleaned = alarms.filter((alarm) => !alarm.id.startsWith('test_'))
  if (cleaned.length !== alarms.length) saveCustomAlarms(cleaned)
  return cleaned
}

export async function fireDueCustomAlarms(now = Date.now()): Promise<string[]> {
  const logs: string[] = []
  if (!('Notification' in window) || Notification.permission !== 'granted') return logs
  const notified = readNotified(NOTIFIED_CUSTOM_KEY)
  for (const alarm of getCustomAlarms()) {
    if (
      !alarm.isEnabled ||
      alarm.triggerTimeMs > now ||
      now - alarm.triggerTimeMs > CUSTOM_ALARM_CATCH_UP_MS ||
      notified.has(alarm.id)
    ) {
      continue
    }
    // ClassAlarmReceiver: custom_title / custom_body verbatim.
    markNotified(NOTIFIED_CUSTOM_KEY, alarm.id)
    const shown = await showReminderNotification(
      alarm.title,
      alarm.message,
      `maxbird-custom-${alarm.id}`,
    )
    if (shown) logs.push(`custom alarm fired: ${alarm.id}`)
  }
  return logs
}

// ---------------------------------------------------------------------------
// Routine snapshot (ClassAlarmScheduler.saveRoutineSnapshotForReboot /
// rescheduleSavedRoutineAlarms): first 60 lessons, Android keys/fields.
// On web this lets the tab-open ticker keep firing after a reload that
// lands outside Home, before the routine query refetches. Mentor/live
// fields are not in the Android snapshot, so snapshot reminders have no
// mentor name/avatar, exactly like Android after reboot.
// ---------------------------------------------------------------------------
const SAVED_ROUTINE_KEY = 'saved_routine_lessons_json'
const SAVED_ROUTINE_PROGRAM_KEY = 'saved_routine_program_id'

export function saveRoutineSnapshot(programId: string, lessons: StudentLessonItem[]): void {
  if (!lessons.length) return
  try {
    const snapshot = lessons.slice(0, 60).flatMap((item) => {
      const startStr =
        item.live_class?.start_time?.trim() ? item.live_class.start_time : item.start_time
      if (!startStr) return []
      return [
        {
          id: item.id,
          title: item.title ?? item.live_class?.chapter_name ?? '',
          subject_name: item.subject_name ?? item.live_class?.subject_name ?? '',
          start_time: startStr,
          content_type: item.content_type ?? '',
        },
      ]
    })
    localStorage.setItem(SAVED_ROUTINE_PROGRAM_KEY, programId)
    localStorage.setItem(SAVED_ROUTINE_KEY, JSON.stringify(snapshot))
  } catch {
    // Storage unavailable; in-memory routine data still drives reminders.
  }
}

export function loadSavedRoutineLessons(): StudentLessonItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(SAVED_ROUTINE_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry, index) => {
      const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
      const startStr = typeof obj.start_time === 'string' ? obj.start_time : ''
      if (!startStr.trim()) return []
      const id = typeof obj.id === 'string' && obj.id ? obj.id : `restored_${index}`
      const title = typeof obj.title === 'string' ? obj.title : 'Live Class'
      const subjectName = typeof obj.subject_name === 'string' ? obj.subject_name : 'Course'
      return [
        {
          id,
          title,
          subject_name: subjectName,
          start_time: startStr,
          content_type: typeof obj.content_type === 'string' ? obj.content_type : 'LiveClass',
          live_class: { id, chapter_name: title, subject_name: subjectName, start_time: startStr },
        } satisfies StudentLessonItem,
      ]
    })
  } catch {
    return []
  }
}

/**
 * One tab-open reminder tick: due class reminders (pre + start) and due
 * custom alarms. Called on an interval from App while any MaxBird tab is
 * open and logged in; browsers cannot fire these with the tab closed.
 */
export async function fireDueBrowserReminders(
  lessons: StudentLessonItem[],
  language: 'bn' | 'en' = 'bn',
  now = Date.now(),
): Promise<string[]> {
  const leadTimeMinutes = getLeadTimeMinutes()
  const reminders = extractClassReminders(lessons, leadTimeMinutes, language, now, true)
  return [
    ...(await fireDueClassReminders(reminders, leadTimeMinutes, language, now)),
    ...(await fireDueCustomAlarms(now)),
  ]
}
