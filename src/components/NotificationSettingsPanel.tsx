// Notification settings completion panel, adapted from MaxBirdN
// NotificationSettingsScreen.kt + ShikhoNotificationTerminalCard.kt.
// Product rules kept exactly: NO notification on/off toggle (push stays
// auto-subscribed), and the diagnostics terminal renders only when the
// server-verified can_view_profiles permission (lib/access.ts via
// DeviceAccessGate) is true — never from localStorage. The terminal shows
// real web OneSignal status only; no FCM fields are impersonated.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlarmClock, Bell, BellRing, CalendarClock, Copy, Plus, RefreshCw, Terminal, Trash2 } from 'lucide-react'
import {
  fetchAcademicPrograms,
  fetchCourseCommerceStatus,
  fetchProgramPhases,
  formatSyllabusBatchId,
  isCourseActivelyUnlocked,
  type EnrolledProgram,
} from '../lib/courses'
import { fetchWeeklyRoutine } from '../lib/routine'
import {
  LEAD_TIME_OPTIONS,
  cleanupLegacyCustomAlarms,
  extractClassReminders,
  fireDueClassReminders,
  fireDueCustomAlarms,
  getLeadTimeMinutes,
  saveCustomAlarms,
  setLeadTimeMinutes,
  type CustomAlarm,
} from '../lib/classReminders'
import {
  getOneSignalStatus,
  requestNotificationPermissionAndSubscribe,
  type OneSignalStatus,
} from '../lib/onesignal'
import { tr, usePreferences } from '../lib/preferences'

function maskMiddle(value: string): string {
  if (value.length <= 8) return value || '—'
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}

export default function NotificationSettingsPanel({
  userId,
  canViewProfiles = false,
  classCode,
  passingYear,
  studyGroup,
  phone,
}: {
  userId: string
  /** Server-verified can_view_profiles only (access.ts). Defaults false. */
  canViewProfiles?: boolean
  classCode?: string | null
  passingYear?: string | null
  studyGroup?: string | null
  phone?: string | null
}) {
  const { language } = usePreferences()
  const [status, setStatus] = useState<OneSignalStatus>(() => getOneSignalStatus())
  const [leadTime, setLeadTime] = useState<number>(() => getLeadTimeMinutes())
  const [logs, setLogs] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const log = (line: string) =>
    setLogs((current) =>
      [
        `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date())} ${line}`,
        ...current,
      ].slice(0, 30),
    )

  const refreshStatus = () => {
    const next = getOneSignalStatus()
    setStatus(next)
    log(
      `status permission=${next.permission} optedIn=${next.optedIn} configured=${next.configured}`,
    )
  }

  useEffect(() => {
    const timer = window.setInterval(() => setStatus(getOneSignalStatus()), 5000)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Upcoming class reminders from the same routine data Home uses.
  const className = classCode?.trim() ?? ''
  const batchId = formatSyllabusBatchId(className, passingYear, null)
  const programsQuery = useQuery({
    queryKey: ['academic-programs', batchId, className, studyGroup],
    enabled: Boolean(className),
    queryFn: () => fetchAcademicPrograms({ batchId, className, group: studyGroup, vendor: 'BD' }),
  })
  const commerceQuery = useQuery({
    queryKey: ['course-commerce', phone, userId],
    queryFn: () => fetchCourseCommerceStatus({ phone, userId }),
  })
  const activeProgram = useMemo(() => {
    const enrolled = programsQuery.data?.enrolled ?? []
    const other = programsQuery.data?.other ?? []
    const combined = [
      ...enrolled,
      ...other.filter((program) => !enrolled.some((item) => item.id === program.id)),
    ] as EnrolledProgram[]
    return combined.find((program) =>
      isCourseActivelyUnlocked(commerceQuery.data, program.id, program.title_bn),
    )
  }, [commerceQuery.data, programsQuery.data])
  const phasesQuery = useQuery({
    queryKey: ['program-phases', activeProgram?.id],
    enabled: Boolean(activeProgram?.id),
    queryFn: () => fetchProgramPhases(activeProgram!.id),
  })
  const effectivePhaseId =
    phasesQuery.data?.find((phase) => phase.is_current === true)?.id ??
    phasesQuery.data?.find((phase) => phase.status?.toUpperCase() === 'ACTIVE')?.id ??
    phasesQuery.data?.[0]?.id ??
    ''
  const routineQuery = useQuery({
    queryKey: ['home-weekly-routine', activeProgram?.id, effectivePhaseId],
    enabled: Boolean(activeProgram?.id),
    queryFn: () => fetchWeeklyRoutine(activeProgram!.id, effectivePhaseId || null),
  })
  const reminders = useMemo(
    () => extractClassReminders(routineQuery.data ?? [], leadTime, language),
    [language, leadTime, routineQuery.data],
  )
  const firingReminders = useMemo(
    () =>
      extractClassReminders(routineQuery.data ?? [], leadTime, language, Date.now(), true),
    [language, leadTime, routineQuery.data],
  )
  const remindersRef = useRef(firingReminders)
  useEffect(() => {
    remindersRef.current = firingReminders
  })

  // In-page reminder ticker: reliable while this tab is open.
  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      const fired = [
        ...(await fireDueClassReminders(remindersRef.current, leadTime, language)),
        ...(await fireDueCustomAlarms()),
      ]
      if (!cancelled) fired.forEach(log)
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 30_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, leadTime])

  // Custom alarms (Android CustomAlarmScheduler); legacy test_* cleaned on open.
  const [customAlarms, setCustomAlarms] = useState<CustomAlarm[]>(() =>
    cleanupLegacyCustomAlarms(),
  )
  const [alarmTitle, setAlarmTitle] = useState('')
  const [alarmMessage, setAlarmMessage] = useState('')
  const [alarmTime, setAlarmTime] = useState('')
  const [alarmError, setAlarmError] = useState('')
  const [showAlarmForm, setShowAlarmForm] = useState(false)

  const openAlarmForm = () => {
    const trigger = new Date(Date.now() + 30 * 60_000)
    trigger.setSeconds(0, 0)
    const dhaka = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(trigger)
    const part = (type: string) => dhaka.find((item) => item.type === type)?.value ?? ''
    setAlarmTime(
      `${part('year')}-${part('month')}-${part('day')}T${part('hour') === '24' ? '00' : part('hour')}:${part('minute')}`,
    )
    setAlarmTitle(tr(language, 'Study & Revision Reminder', 'পড়ার ও রিভিশন রিমাইন্ডার'))
    setAlarmMessage(
      tr(
        language,
        'Time to review chapter notes and solve practice quizzes!',
        'নির্ধারিত অধ্যায়ের নোট ও প্র্যাকটিস কুইজ সমাধান করার সময় হয়েছে!',
      ),
    )
    setAlarmError('')
    setShowAlarmForm(true)
  }

  const addCustomAlarm = () => {
    // datetime-local value is Asia/Dhaka wall time.
    const triggerTimeMs = Date.parse(`${alarmTime}:00+06:00`)
    if (!Number.isFinite(triggerTimeMs) || triggerTimeMs <= Date.now()) {
      setAlarmError(
        tr(language, 'Please select a future time', 'ভবিষ্যতের কোনো সময় নির্বাচন করুন'),
      )
      return
    }
    const alarm: CustomAlarm = {
      id: `custom_${Date.now()}`,
      title: alarmTitle.trim() || tr(language, 'Study Reminder', 'স্টাডি রিমাইন্ডার'),
      message: alarmMessage.trim() || tr(language, 'Time to study!', 'পড়ার সময় হয়েছে!'),
      triggerTimeMs,
      isEnabled: true,
    }
    const next = [...customAlarms, alarm]
    saveCustomAlarms(next)
    setCustomAlarms(next)
    setShowAlarmForm(false)
  }

  const updateCustomAlarms = (next: CustomAlarm[]) => {
    saveCustomAlarms(next)
    setCustomAlarms(next)
  }

  const permissionLabel =
    status.permission === 'granted'
      ? tr(language, 'Allowed', 'অনুমতি দেওয়া আছে')
      : status.permission === 'denied'
        ? tr(language, 'Blocked in browser', 'ব্রাউজারে বন্ধ করা আছে')
        : status.permission === 'unsupported'
          ? tr(language, 'Not supported in this browser', 'এই ব্রাউজারে সমর্থিত নয়')
          : tr(language, 'Not asked yet', 'এখনো অনুমতি চাওয়া হয়নি')

  const formatTime = (millis: number) =>
    new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
      timeZone: 'Asia/Dhaka',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(millis))

  return (
    <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
      <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
        <Bell className="text-[#0284C7]" />
        {tr(language, 'Notifications', 'নোটিফিকেশন')}
      </h3>
      <p className="muted mt-1 font-semibold">
        {tr(language, 'Class reminders & study alarms', 'ক্লাস রিমাইন্ডার ও স্টাডি অ্যালার্ম')}
      </p>

      {/* OneSignal status / permission (auto-subscribe, no on/off toggle) */}
      <div className="surface-2 mt-6 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-extrabold">
            <BellRing className="text-[#0284C7]" size={19} />
            {tr(language, 'Push notifications', 'পুশ নোটিফিকেশন')}
          </span>
          <span
            className={`rounded-full px-3 py-1 text-xs font-extrabold ${
              status.optedIn
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            }`}
          >
            {status.optedIn
              ? tr(language, 'Subscribed', 'সাবস্ক্রাইব করা আছে')
              : tr(language, 'Auto-subscribing…', 'অটো-সাবস্ক্রাইব হচ্ছে…')}
          </span>
        </div>
        <dl className="mt-4 grid gap-2 text-sm font-semibold sm:grid-cols-2">
          <div className="flex justify-between gap-3">
            <dt className="muted">{tr(language, 'Browser permission', 'ব্রাউজারের অনুমতি')}</dt>
            <dd>{permissionLabel}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="muted">{tr(language, 'Service configured', 'সার্ভিস সেটআপ')}</dt>
            <dd>{status.configured ? tr(language, 'Yes', 'হ্যাঁ') : tr(language, 'No', 'না')}</dd>
          </div>
        </dl>
        {status.error && <p className="mt-3 font-bold text-rose-500">{status.error}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {status.permission === 'default' && (
            <button
              className="primary-btn !w-auto px-5 disabled:opacity-50"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                const next = await requestNotificationPermissionAndSubscribe()
                setStatus(next)
                log(`permission request result=${next.permission} optedIn=${next.optedIn}`)
                setBusy(false)
              }}
              type="button"
            >
              {tr(language, 'Allow notifications', 'নোটিফিকেশনের অনুমতি দিন')}
            </button>
          )}
          {status.permission === 'denied' && (
            <p className="font-semibold text-amber-700 dark:text-amber-300">
              {tr(
                language,
                'Notifications are blocked for this site in your browser settings. Allow them there to receive class alerts.',
                'ব্রাউজার সেটিংসে এই সাইটের নোটিফিকেশন বন্ধ করা আছে। ক্লাসের অ্যালার্ট পেতে সেখান থেকে অনুমতি দিন।',
              )}
            </p>
          )}
          <button className="ghost-btn inline-flex items-center gap-2" onClick={refreshStatus} type="button">
            <RefreshCw size={16} /> {tr(language, 'Refresh status', 'স্ট্যাটাস রিফ্রেশ করুন')}
          </button>
        </div>
      </div>

      {/* Class reminders */}
      <div className="surface-2 mt-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-extrabold">
            <CalendarClock className="text-[#0284C7]" size={19} />
            {tr(language, 'Class reminders', 'ক্লাস রিমাইন্ডার')}
          </span>
          <label className="inline-flex items-center gap-2 text-sm font-bold">
            {tr(language, 'Remind me', 'মনে করিয়ে দিন')}
            <select
              className="input !w-auto !px-3 !py-2"
              onChange={(event) => setLeadTime(setLeadTimeMinutes(Number(event.target.value)))}
              value={leadTime}
            >
              {LEAD_TIME_OPTIONS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} {tr(language, 'min before', 'মিনিট আগে')}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="muted mt-2 text-sm font-semibold">
          {tr(
            language,
            'Web reminders fire while MaxBird Web is open in a tab. Push notifications above work even when it is closed.',
            'ওয়েব রিমাইন্ডার MaxBird Web ট্যাব খোলা থাকলে আসবে। উপরের পুশ নোটিফিকেশন বন্ধ থাকলেও আসবে।',
          )}
        </p>
        {routineQuery.isLoading || programsQuery.isLoading ? (
          <p className="muted mt-4 font-bold">{tr(language, 'Loading routine…', 'রুটিন লোড হচ্ছে…')}</p>
        ) : reminders.length ? (
          <ul className="mt-4 space-y-2">
            {reminders.slice(0, 8).map((reminder) => (
              <li className="surface flex flex-wrap items-center justify-between gap-2 rounded-2xl p-4" key={reminder.lessonId}>
                <span className="min-w-0">
                  <span className="block truncate font-extrabold">
                    {reminder.subjectName}
                    {reminder.isExam && (
                      <span className="ml-2 rounded-full bg-rose-500/15 px-2 py-0.5 text-xs font-extrabold text-rose-600 dark:text-rose-300">
                        {tr(language, 'Exam', 'পরীক্ষা')}
                      </span>
                    )}
                  </span>
                  <span className="muted block truncate text-sm">{reminder.title}</span>
                </span>
                <span className="text-right text-sm font-bold">
                  {formatTime(reminder.startTimeMs)}
                  <span className="muted block text-xs">
                    {tr(language, 'Reminder', 'রিমাইন্ডার')}: {formatTime(reminder.triggerMs)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted mt-4 font-bold">
            {activeProgram
              ? tr(language, 'No upcoming class was returned for this course.', 'এই কোর্সের জন্য কোনো আসন্ন ক্লাস পাওয়া যায়নি।')
              : tr(language, 'No active course is unlocked yet, so class reminders cannot be loaded.', 'এখনো কোনো চালু কোর্স আনলক হয়নি, তাই ক্লাস রিমাইন্ডার লোড করা যাচ্ছে না।')}
          </p>
        )}
      </div>

      {/* Custom study alarms */}
      <div className="surface-2 mt-4 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-extrabold">
            <AlarmClock className="text-[#0284C7]" size={19} />
            {tr(language, 'Custom alarms', 'কাস্টম অ্যালার্ম')}
          </span>
          <button className="ghost-btn inline-flex items-center gap-2" onClick={openAlarmForm} type="button">
            <Plus size={16} /> {tr(language, 'Add alarm', 'অ্যালার্ম যোগ করুন')}
          </button>
        </div>
        <p className="muted mt-2 text-sm font-semibold">
          {tr(
            language,
            'Custom alarms fire while MaxBird Web is open in a tab.',
            'কাস্টম অ্যালার্ম MaxBird Web ট্যাব খোলা থাকলে বাজবে।',
          )}
        </p>
        {showAlarmForm && (
          <div className="surface mt-4 space-y-3 rounded-2xl p-4">
            <input
              className="input"
              onChange={(event) => setAlarmTitle(event.target.value)}
              placeholder={tr(language, 'Title', 'শিরোনাম')}
              value={alarmTitle}
            />
            <input
              className="input"
              onChange={(event) => setAlarmMessage(event.target.value)}
              placeholder={tr(language, 'Message', 'বার্তা')}
              value={alarmMessage}
            />
            <input
              className="input"
              onChange={(event) => setAlarmTime(event.target.value)}
              type="datetime-local"
              value={alarmTime}
            />
            {alarmError && <p className="font-bold text-rose-500">{alarmError}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="primary-btn !w-auto px-5" onClick={addCustomAlarm} type="button">
                {tr(language, 'Save alarm', 'অ্যালার্ম সংরক্ষণ করুন')}
              </button>
              <button className="ghost-btn" onClick={() => setShowAlarmForm(false)} type="button">
                {tr(language, 'Cancel', 'বাতিল')}
              </button>
            </div>
          </div>
        )}
        {customAlarms.length ? (
          <ul className="mt-4 space-y-2">
            {customAlarms.map((alarm) => {
              const expired = alarm.triggerTimeMs <= Date.now()
              return (
                <li className="surface flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4" key={alarm.id}>
                  <span className="min-w-0">
                    <span className="block truncate font-extrabold">{alarm.title}</span>
                    <span className="muted block truncate text-sm">{alarm.message}</span>
                    <span className="muted block text-xs font-bold">
                      {formatTime(alarm.triggerTimeMs)}
                      {expired && ` • ${tr(language, 'Expired', 'মেয়াদ শেষ')}`}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <input
                      aria-label={tr(language, 'Enable alarm', 'অ্যালার্ম চালু করুন')}
                      checked={alarm.isEnabled && !expired}
                      className="h-5 w-5 accent-[#0284C7]"
                      disabled={expired}
                      onChange={(event) =>
                        updateCustomAlarms(
                          customAlarms.map((item) =>
                            item.id === alarm.id
                              ? { ...item, isEnabled: event.target.checked }
                              : item,
                          ),
                        )
                      }
                      type="checkbox"
                    />
                    <button
                      aria-label={tr(language, 'Delete alarm', 'অ্যালার্ম মুছুন')}
                      className="ghost-btn !rounded-full !p-2 text-rose-500"
                      onClick={() =>
                        updateCustomAlarms(customAlarms.filter((item) => item.id !== alarm.id))
                      }
                      type="button"
                    >
                      <Trash2 size={17} />
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="muted mt-4 font-bold">
            {tr(language, 'No custom alarm yet.', 'এখনো কোনো কাস্টম অ্যালার্ম নেই।')}
          </p>
        )}
      </div>

      {/* Diagnostics terminal: server can_view_profiles only */}
      {canViewProfiles && (
        <div className="mt-4 overflow-hidden rounded-2xl border border-emerald-500/40 bg-[#070E1A] text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
            <span className="inline-flex items-center gap-2 font-mono text-sm font-extrabold tracking-wide">
              <Terminal className="text-emerald-400" size={18} />
              {tr(language, 'WEB PUSH TERMINAL', 'ওয়েব পুশ টার্মিনাল')}
            </span>
            <span
              className={`rounded-lg px-2 py-1 font-mono text-xs font-extrabold ${
                status.optedIn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {status.optedIn ? 'LIVE' : 'OFFLINE'}
            </span>
          </div>
          <dl className="grid gap-2 px-5 py-4 font-mono text-xs sm:grid-cols-2">
            {[
              ['PERMISSION', status.permission],
              ['CONFIGURED', String(status.configured)],
              ['OPTED_IN', String(status.optedIn)],
              ['SUPPORTED', String(status.supported)],
              ['SUBSCRIPTION', maskMiddle(status.subscriptionId)],
              ['EXTERNAL_ID', maskMiddle(status.externalId)],
            ].map(([label, value]) => (
              <div className="flex justify-between gap-3" key={label}>
                <dt className="text-slate-400">{label}</dt>
                <dd className="break-all text-right text-sky-300">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2 px-5 pb-4">
            <button
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold hover:bg-slate-800"
              onClick={refreshStatus}
              type="button"
            >
              <RefreshCw size={14} /> {tr(language, 'Refresh', 'রিফ্রেশ')}
            </button>
            {status.subscriptionId && (
              <button
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3 py-2 text-xs font-bold hover:bg-slate-800"
                onClick={async () => {
                  await navigator.clipboard.writeText(status.subscriptionId).catch(() => undefined)
                  log('subscription id copied')
                }}
                type="button"
              >
                <Copy size={14} /> {tr(language, 'Copy subscription ID', 'সাবস্ক্রিপশন আইডি কপি')}
              </button>
            )}
          </div>
          {logs.length > 0 && (
            <ul className="max-h-44 space-y-1 overflow-y-auto border-t border-slate-800 px-5 py-4 font-mono text-xs text-emerald-200">
              {logs.map((line, index) => (
                <li key={`${line}-${index}`}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
