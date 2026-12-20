// Ported from MaxBirdN NotificationSettingsScreen.kt, section order kept:
// permission banner → Master Alarms hero + metrics → diagnostics terminal
// (server can_view_profiles only) → Reminder Lead Time chips → Study
// Reminders (custom alarms) → Upcoming Routine alarms.
// Deliberate web rule (overrides Android here): NO notification on/off
// toggle — no master/category/sound/vibration switches. OneSignal
// auto-connects after login; this panel shows status and an Allow/Enable
// permission action only. Per-alarm switches (custom + individual routine
// alarms, Android disabled_alarm_ids) are kept, as in Android.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AlarmClock,
  AlarmClockOff,
  BellOff,
  BellRing,
  CalendarCheck2,
  CalendarClock,
  Clock3,
  Copy,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react'
import {
  fetchAcademicPrograms,
  fetchCourseCommerceStatus,
  fetchProgramPhases,
  formatSyllabusBatchId,
  isCourseActivelyUnlocked,
  type EnrolledProgram,
  resolveCurrentPhase,
} from '../lib/courses'
import { fetchWeeklyRoutine } from '../lib/routine'
import { getActiveProgramId, getActiveProgramTitleBn, getSavedPhaseIdForProgram } from '../lib/activeProgram'
import {
  LEAD_TIME_OPTIONS,
  cleanupLegacyCustomAlarms,
  extractClassReminders,
  getLeadTimeMinutes,
  saveCustomAlarms,
  saveRoutineSnapshot,
  setAlarmDisabled,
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

function bnDigits(value: number | string, language: 'bn' | 'en'): string {
  return language === 'bn'
    ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
    : String(value)
}

const LEAD_LABELS: Record<number, { en: string; bn: string }> = {
  5: { en: '5 min', bn: '৫ মিনিট' },
  10: { en: '10 min', bn: '১০ মিনিট' },
  15: { en: '15 min', bn: '১৫ মিনিট' },
  20: { en: '20 min', bn: '২০ মিনিট' },
  25: { en: '25 min', bn: '২৫ মিনিট' },
  30: { en: '30 min', bn: '৩০ মিনিট' },
  45: { en: '45 min', bn: '৪৫ মিনিট' },
  60: { en: '1 hr', bn: '১ ঘণ্টা' },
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
  const [notice, setNotice] = useState('')
  // Bumped when an individual routine alarm is toggled so the extracted
  // list (which reads disabled_alarm_ids) recomputes.
  const [disabledTick, setDisabledTick] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())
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
    log(`status permission=${next.permission} optedIn=${next.optedIn} configured=${next.configured}`)
  }

  useEffect(() => {
    const timer = window.setInterval(() => { setStatus(getOneSignalStatus()); setNowMs(Date.now()) }, 5000)
    return () => window.clearInterval(timer)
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
    const unlocked = combined.filter((program) =>
      isCourseActivelyUnlocked(commerceQuery.data, program.id, program.title_bn),
    )
    // Reminders follow the Home-saved active program, not the first one.
    return (
      unlocked.find((program) => program.id === getActiveProgramId()) ??
      unlocked.find(
        (program) => getActiveProgramTitleBn()?.trim() && program.title_bn === getActiveProgramTitleBn(),
      ) ??
      unlocked[0]
    )
  }, [commerceQuery.data, programsQuery.data])
  const phasesQuery = useQuery({
    queryKey: ['program-phases', activeProgram?.id],
    enabled: Boolean(activeProgram?.id),
    queryFn: () => fetchProgramPhases(activeProgram!.id),
  })
  const effectivePhaseId = phasesQuery.data?.length
    ? (resolveCurrentPhase(
        phasesQuery.data,
        activeProgram ? getSavedPhaseIdForProgram(activeProgram.id) : null,
      )?.id ?? '')
    : ''
  const routineQuery = useQuery({
    queryKey: ['home-weekly-routine', activeProgram?.id, effectivePhaseId],
    enabled: Boolean(activeProgram?.id && (phasesQuery.isSuccess || phasesQuery.isError)),
    queryFn: () => fetchWeeklyRoutine(activeProgram!.id, effectivePhaseId || null),
  })
  const reminders = useMemo(
    () => extractClassReminders(routineQuery.data ?? [], leadTime, language),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [language, leadTime, routineQuery.data, disabledTick],
  )
  // Persist the Android routine snapshot so the App-level tab-open ticker
  // can fire reminders after a reload, before the routine refetches.
  // Firing itself lives in App (any tab), not only while this panel is open.
  useEffect(() => {
    if (activeProgram?.id && routineQuery.data?.length) {
      saveRoutineSnapshot(activeProgram.id, routineQuery.data)
    }
  }, [activeProgram?.id, routineQuery.data])

  // Custom alarms (SessionManager custom_alarms_list); legacy test_* cleaned on open.
  const [customAlarms, setCustomAlarms] = useState<CustomAlarm[]>(() =>
    cleanupLegacyCustomAlarms(),
  )
  const [alarmTitle, setAlarmTitle] = useState('')
  const [alarmMessage, setAlarmMessage] = useState('')
  const [alarmTime, setAlarmTime] = useState('')
  const [alarmError, setAlarmError] = useState('')
  const [showAlarmForm, setShowAlarmForm] = useState(false)

  const openAlarmForm = () => {
    // Android AddCustomAlarmDialog defaults: now + 30 minutes (Asia/Dhaka),
    // seconds zeroed, preset title/message.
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
      // Android CustomAlarmData id defaults to a UUID.
      id: crypto.randomUUID(),
      title: alarmTitle.trim() ? alarmTitle : tr(language, 'Study Reminder', 'স্টাডি রিমাইন্ডার'),
      message: alarmMessage.trim() ? alarmMessage : tr(language, 'Time to study!', 'পড়ার সময় হয়েছে!'),
      triggerTimeMs,
      isEnabled: true,
    }
    const next = [...customAlarms, alarm]
    saveCustomAlarms(next)
    setCustomAlarms(next)
    setShowAlarmForm(false)
    setNotice(tr(language, 'Study alarm saved!', 'নতুন স্টাডি অ্যালার্ম সেট করা হয়েছে!'))
  }

  const updateCustomAlarms = (next: CustomAlarm[]) => {
    saveCustomAlarms(next)
    setCustomAlarms(next)
  }

  const allowNotifications = async () => {
    setBusy(true)
    const next = await requestNotificationPermissionAndSubscribe()
    setStatus(next)
    log(`permission request result=${next.permission} optedIn=${next.optedIn}`)
    setBusy(false)
  }

  // Android formats: "dd MMM yyyy, hh:mm a" / "hh:mm a" / "dd MMM yyyy • hh:mm a", Asia/Dhaka.
  const formatDateTime = (millis: number) =>
    bnDigits(
      new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
        timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: true,
      }).format(new Date(millis)),
      language,
    )
  const formatClock = (millis: number) =>
    bnDigits(
      new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
        timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true,
      }).format(new Date(millis)),
      language,
    )

  const activeRoutineAlarmCount = reminders.filter((item) => item.isEnabled).length
  const customSetCount = customAlarms.filter((item) => item.isEnabled).length
  const permissionMissing = status.permission === 'default' || status.permission === 'denied'

  return (
    <div className="space-y-4">
      {/* 0. Permission banner (Android: shown when permission is not granted).
          Status/allow only — there is no on/off toggle. */}
      {permissionMissing && (
        <div className="flex flex-wrap items-center gap-3 rounded-[1.25rem] border border-rose-300/60 bg-rose-50 p-4 dark:bg-rose-950/40">
          <BellOff className="shrink-0 text-rose-500" size={28} />
          <div className="min-w-0 flex-1">
            <p className="font-extrabold text-rose-800 dark:text-rose-200">
              {tr(language, 'Notifications Disabled', 'নোটিফিকেশন পারমিশন বন্ধ আছে')}
            </p>
            <p className="text-sm font-semibold text-rose-700/90 dark:text-rose-200/80">
              {status.permission === 'denied'
                ? tr(
                    language,
                    'Notifications are blocked for this site in your browser settings. Allow them there to receive class alerts.',
                    'ব্রাউজার সেটিংসে এই সাইটের নোটিফিকেশন বন্ধ করা আছে। ক্লাসের অ্যালার্ট পেতে সেখান থেকে অনুমতি দিন।',
                  )
                : tr(
                    language,
                    'Enable permission to receive timely class alarms',
                    'ক্লাসের সঠিক সময়ে অ্যালার্ম পেতে পারমিশন চালু করুন',
                  )}
            </p>
          </div>
          {status.permission === 'default' && (
            <button
              className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-rose-700 disabled:opacity-50"
              disabled={busy}
              onClick={() => void allowNotifications()}
              type="button"
            >
              {tr(language, 'Enable', 'চালু করুন')}
            </button>
          )}
        </div>
      )}

      {/* 1. Master Alarms hero + metrics. Android has a master Switch here;
          web shows OneSignal status instead (auto-connect, no toggle). */}
      <div className="overflow-hidden rounded-[1.5rem] bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#0284C7] p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/15">
              <BellRing size={24} />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-lg font-extrabold">
                {tr(language, 'Master Alarms', 'মাস্টার অ্যালার্ম')}
              </h3>
              <p className="text-sm font-semibold text-white/85">
                {tr(
                  language,
                  'Auto reminders active for classes & exams',
                  'সকল ক্লাস ও পরীক্ষার স্বয়ংক্রিয় রিমাইন্ডার সক্রিয়',
                )}
              </p>
            </div>
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs font-extrabold ${
              status.optedIn ? 'bg-emerald-400/25 text-emerald-100' : 'bg-amber-400/25 text-amber-100'
            }`}
          >
            {status.optedIn
              ? tr(language, 'Subscribed', 'সাবস্ক্রাইব করা আছে')
              : tr(language, 'Auto-subscribing…', 'অটো-সাবস্ক্রাইব হচ্ছে…')}
          </span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-black/25 px-3 py-3 text-center sm:gap-3">
          {[
            {
              icon: Clock3,
              label: tr(language, 'Lead Time', 'অগ্রিম সময়'),
              value: tr(
                language,
                `${leadTime} min before`,
                `${bnDigits(leadTime, language)} মি. আগে`,
              ),
            },
            {
              icon: CalendarCheck2,
              label: tr(language, 'Routine', 'রুটিন অ্যালার্ম'),
              value: tr(
                language,
                `${activeRoutineAlarmCount} active`,
                `${bnDigits(activeRoutineAlarmCount, language)}টি সক্রিয়`,
              ),
            },
            {
              icon: AlarmClock,
              label: tr(language, 'Custom', 'রিমাইন্ডার'),
              value: tr(
                language,
                `${customSetCount} set`,
                `${bnDigits(customSetCount, language)}টি সেট`,
              ),
            },
          ].map((pill) => (
            <div className="min-w-0" key={pill.label}>
              <p className="flex items-center justify-center gap-1 truncate text-[11px] font-bold text-white/70">
                <pill.icon className="shrink-0 text-sky-300" size={13} /> {pill.label}
              </p>
              <p className="mt-0.5 truncate text-sm font-extrabold">{pill.value}</p>
            </div>
          ))}
        </div>
        {status.error && <p className="mt-3 font-bold text-rose-200">{status.error}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {status.permission === 'default' && (
            <button
              className="rounded-xl bg-white px-4 py-2 text-sm font-extrabold text-[#0284C7] transition hover:bg-sky-50 disabled:opacity-50"
              disabled={busy}
              onClick={() => void allowNotifications()}
              type="button"
            >
              {tr(language, 'Allow notifications', 'নোটিফিকেশনের অনুমতি দিন')}
            </button>
          )}
          <button
            className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-sm font-extrabold text-white transition hover:bg-white/25"
            onClick={refreshStatus}
            type="button"
          >
            <RefreshCw size={15} /> {tr(language, 'Refresh status', 'স্ট্যাটাস রিফ্রেশ করুন')}
          </button>
        </div>
        <p className="mt-3 text-xs font-semibold text-white/70">
          {tr(
            language,
            'Web reminders fire while MaxBird Web is open in a tab. Push notifications work even when it is closed.',
            'ওয়েব রিমাইন্ডার MaxBird Web ট্যাব খোলা থাকলে আসবে। পুশ নোটিফিকেশন বন্ধ থাকলেও আসবে।',
          )}
        </p>
      </div>

      {/* 1.5. Diagnostics terminal: server can_view_profiles only */}
      {canViewProfiles && (
        <div className="overflow-hidden rounded-2xl border border-emerald-500/40 bg-[#070E1A] text-slate-100">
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

      {/* 2. Reminder Lead Time chips (Android order/options/labels) */}
      <div className="surface rounded-[1.5rem] p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Clock3 size={20} />
          </span>
          <div className="min-w-0">
            <h4 className="font-display font-extrabold">
              {tr(language, 'Reminder Lead Time', 'ক্লাসের কতক্ষণ আগে অ্যালার্ম বাজবে?')}
            </h4>
            <p className="muted text-sm font-semibold">
              {tr(
                language,
                'Get notified this many minutes before class starts',
                'নির্ধারিত সময়ের ঠিক এত মিনিট আগে আপনাকে জানানো হবে',
              )}
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-4 gap-2">
          {LEAD_TIME_OPTIONS.map((minutes) => {
            const label = LEAD_LABELS[minutes]
            const selected = leadTime === minutes
            return (
              <button
                aria-pressed={selected}
                className={`rounded-xl border px-2 py-2.5 text-sm font-extrabold transition ${
                  selected
                    ? 'border-[#0284C7] bg-[#0284C7] text-white'
                    : 'surface-2 border-transparent hover:bg-sky-500/10'
                }`}
                key={minutes}
                onClick={() => {
                  setLeadTime(setLeadTimeMinutes(minutes))
                  const labelText = tr(language, label.en, label.bn)
                  setNotice(
                    tr(
                      language,
                      `Reminder set ${labelText} before class`,
                      `ক্লাসের ${labelText} আগে রিমাইন্ডার সেট করা হয়েছে`,
                    ),
                  )
                }}
                type="button"
              >
                {tr(language, label.en, label.bn)}
              </button>
            )
          })}
        </div>
      </div>

      {notice && (
        <p className="rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300" role="status">
          {notice}
        </p>
      )}

      {/* 3. Android category/sound/vibration toggles intentionally absent:
          no notification on/off toggle on web (status/allow only). */}

      {/* 4. Study Reminders (custom alarms) */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h4 className="font-display inline-flex items-center gap-2 text-lg font-extrabold">
            <AlarmClock className="text-violet-600 dark:text-violet-400" size={20} />
            {tr(
              language,
              `Study Reminders (${customAlarms.length})`,
              `নিজস্ব রিমাইন্ডার (${bnDigits(customAlarms.length, language)})`,
            )}
          </h4>
          <span className="flex gap-2">
            <button
              className="inline-flex items-center gap-1 rounded-full bg-[#0284C7] px-4 py-2 text-sm font-extrabold text-white transition hover:bg-[#0369A1]"
              onClick={openAlarmForm}
              type="button"
            >
              <Plus size={16} /> {tr(language, 'New Alarm', 'নতুন অ্যালার্ম')}
            </button>
            <button className="ghost-btn inline-flex items-center gap-1" onClick={openAlarmForm} type="button">
              <Plus size={16} /> {tr(language, 'Add New', 'নতুন যোগ করুন')}
            </button>
          </span>
        </div>
        <p className="muted mt-1 text-xs font-semibold">
          {tr(
            language,
            'Custom alarms fire while MaxBird Web is open in a tab; they cannot ring with the tab closed.',
            'নিজস্ব অ্যালার্ম MaxBird Web ট্যাব খোলা থাকলেই বাজবে; ট্যাব বন্ধ থাকলে বাজবে না।',
          )}
        </p>

        {showAlarmForm && (
          <div className="surface mt-4 space-y-3 rounded-[1.5rem] p-5 shadow-sm" role="dialog" aria-label={tr(language, 'New Reminder', 'নতুন স্টাডি রিমাইন্ডার')}>
            <h5 className="font-display inline-flex items-center gap-2 font-extrabold">
              <AlarmClock className="text-[#0284C7]" size={19} />
              {tr(language, 'New Reminder', 'নতুন স্টাডি রিমাইন্ডার')}
            </h5>
            <label className="block">
              <span className="mb-1 block text-sm font-extrabold">{tr(language, 'Title', 'রিমাইন্ডার শিরোনাম')}</span>
              <input className="input" onChange={(event) => setAlarmTitle(event.target.value)} value={alarmTitle} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-extrabold">{tr(language, 'Message', 'বিস্তারিত বার্তা')}</span>
              <textarea className="input min-h-16" onChange={(event) => setAlarmMessage(event.target.value)} rows={2} value={alarmMessage} />
            </label>
            <input
              aria-label={tr(language, 'Date and time', 'তারিখ ও সময়')}
              className="input"
              onChange={(event) => setAlarmTime(event.target.value)}
              type="datetime-local"
              value={alarmTime}
            />
            {alarmError && <p className="font-bold text-rose-500">{alarmError}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="primary-btn !w-auto px-5" onClick={addCustomAlarm} type="button">
                {tr(language, 'Save Alarm', 'অ্যালার্ম সেভ করুন')}
              </button>
              <button className="ghost-btn" onClick={() => setShowAlarmForm(false)} type="button">
                {tr(language, 'Cancel', 'বাতিল')}
              </button>
            </div>
          </div>
        )}

        {customAlarms.length ? (
          <ul className="mt-4 space-y-3">
            {customAlarms.map((alarm) => {
              const expired = alarm.triggerTimeMs <= nowMs
              return (
                <li
                  className="surface flex flex-wrap items-center gap-3 rounded-[1.25rem] border border-violet-500/30 p-4 shadow-sm"
                  key={alarm.id}
                >
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-400">
                    <AlarmClock size={21} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-extrabold">{alarm.title}</span>
                    {alarm.message.trim() && (
                      <span className="muted block truncate text-sm">{alarm.message}</span>
                    )}
                    <span className={`block text-xs font-bold ${expired ? 'text-rose-500' : 'text-violet-600 dark:text-violet-400'}`}>
                      {expired
                        ? tr(
                            language,
                            `${formatDateTime(alarm.triggerTimeMs)} (Expired)`,
                            `${formatDateTime(alarm.triggerTimeMs)} (সময় পার হয়েছে)`,
                          )
                        : formatDateTime(alarm.triggerTimeMs)}
                    </span>
                  </span>
                  <input
                    aria-label={tr(language, 'Enable alarm', 'অ্যালার্ম চালু করুন')}
                    checked={alarm.isEnabled && !expired}
                    className="h-5 w-5 shrink-0 accent-violet-600"
                    disabled={expired}
                    onChange={(event) =>
                      updateCustomAlarms(
                        customAlarms.map((item) =>
                          item.id === alarm.id ? { ...item, isEnabled: event.target.checked } : item,
                        ),
                      )
                    }
                    type="checkbox"
                  />
                  <button
                    aria-label="Delete Alarm"
                    className="ghost-btn !rounded-full !p-2 text-rose-500"
                    onClick={() => {
                      updateCustomAlarms(customAlarms.filter((item) => item.id !== alarm.id))
                      setNotice(tr(language, 'Reminder deleted', 'রিমাইন্ডার মুছে ফেলা হয়েছে'))
                    }}
                    type="button"
                  >
                    <Trash2 size={17} />
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="surface mt-4 flex items-center gap-3 rounded-[1.25rem] p-5 shadow-sm">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
              <AlarmClock size={21} />
            </span>
            <div className="min-w-0">
              <p className="font-extrabold">
                {tr(language, 'No custom reminders set', 'কোনো নিজস্ব রিমাইন্ডার সেট করা নেই')}
              </p>
              <p className="muted text-sm font-semibold">
                {tr(
                  language,
                  'Set alarms for your own study or revision schedule',
                  'নিজের পড়ার রুটিন বা রিভিশনের জন্য নির্দিষ্ট তারিখ ও সময়ে অ্যালার্ম সেট করুন',
                )}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 5. Upcoming Routine alarms */}
      <div>
        <h4 className="font-display inline-flex items-center gap-2 text-lg font-extrabold">
          <CalendarClock className="text-[#0284C7]" size={20} />
          {tr(
            language,
            `Upcoming Routine (${reminders.length})`,
            `আসন্ন ক্লাস ও পরীক্ষা (${bnDigits(reminders.length, language)})`,
          )}
        </h4>
        {routineQuery.isLoading || programsQuery.isLoading ? (
          <p className="muted mt-4 font-bold">{tr(language, 'Loading routine…', 'রুটিন লোড হচ্ছে…')}</p>
        ) : reminders.length ? (
          <ul className="mt-4 space-y-3">
            {reminders.map((reminder) => {
              const accent = reminder.isExam ? '#9333EA' : '#0284C7'
              return (
                <li
                  className={`surface rounded-[1.25rem] border p-4 shadow-sm ${reminder.isEnabled ? '' : 'opacity-70'}`}
                  key={reminder.lessonId}
                  style={{ borderColor: reminder.isEnabled ? `${accent}59` : undefined }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className="rounded-lg px-2 py-1 text-xs font-extrabold"
                      style={{ backgroundColor: `${accent}24`, color: accent }}
                    >
                      {reminder.subjectName}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-extrabold ${
                        reminder.isEnabled
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'surface-2 muted'
                      }`}
                    >
                      {reminder.isEnabled ? <AlarmClock size={13} /> : <AlarmClockOff size={13} />}
                      {reminder.isEnabled
                        ? tr(
                            language,
                            `Alarm: ${formatClock(reminder.triggerMs)}`,
                            `অ্যালার্ম: ${formatClock(reminder.triggerMs)}`,
                          )
                        : tr(language, 'Alarm Off', 'অ্যালার্ম অফ')}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 font-extrabold">{reminder.title}</p>
                      <p className="muted mt-1 flex min-w-0 items-start gap-1 text-sm font-semibold">
                        <Clock3 className="mt-0.5 shrink-0" size={14} />
                        <span className="min-w-0 break-words">
                        {tr(
                          language,
                          `Time: ${formatDateTime(reminder.startTimeMs)} (${leadTime}m before)`,
                          `ক্লাসের সময়: ${formatDateTime(reminder.startTimeMs)} (${bnDigits(leadTime, language)} মি. আগে রিমাইন্ডার)`,
                        )}
                        </span>
                      </p>
                    </div>
                    <input
                      aria-label={tr(language, 'Enable alarm', 'অ্যালার্ম চালু করুন')}
                      checked={reminder.isEnabled}
                      className="h-5 w-5 shrink-0"
                      onChange={(event) => {
                        setAlarmDisabled(reminder.lessonId, !event.target.checked)
                        setDisabledTick((tick) => tick + 1)
                      }}
                      style={{ accentColor: accent }}
                      type="checkbox"
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <div className="surface mt-4 rounded-[1.25rem] p-6 text-center shadow-sm">
            <CalendarCheck2 className="muted mx-auto" size={34} />
            <p className="mt-2 font-extrabold">
              {tr(language, 'No upcoming live classes or exams', 'বর্তমানে রুটিনে কোনো আসন্ন ক্লাস বা পরীক্ষা নেই')}
            </p>
            <p className="muted mt-1 text-sm font-semibold">
              {activeProgram
                ? tr(
                    language,
                    'Alarms will be scheduled automatically when new classes arrive',
                    'নতুন ক্লাস যুক্ত হলে স্বয়ংক্রিয়ভাবে অ্যালার্ম সেট হয়ে যাবে',
                  )
                : tr(
                    language,
                    'No active course is unlocked yet, so class reminders cannot be loaded.',
                    'এখনো কোনো চালু কোর্স আনলক হয়নি, তাই ক্লাস রিমাইন্ডার লোড করা যাচ্ছে না।',
                  )}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
