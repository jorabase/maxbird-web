import { useEffect, useState } from 'react'
import { Bell, BellOff, CheckCircle2 } from 'lucide-react'
import { tr, usePreferences } from '../lib/preferences'
import {
  disableOneSignal,
  enableOneSignal,
  getOneSignalStatus,
  initOneSignal,
  type OneSignalIdentity,
  type OneSignalStatus,
} from '../lib/onesignal'

export default function NotificationSettingsPanel({ identity }: { identity: OneSignalIdentity }) {
  const { language } = usePreferences()
  const [status, setStatus] = useState<OneSignalStatus>(() => getOneSignalStatus())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    void initOneSignal(identity).then((next) => {
      if (!cancelled) setStatus(next)
    })
    return () => {
      cancelled = true
    }
    // Identity object is recreated by SettingsPage; primitive fields are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity.phone, identity.userId, identity.studentName])

  const toggle = async () => {
    setBusy(true)
    setMessage('')
    try {
      const next = status.optedIn ? await disableOneSignal() : await enableOneSignal(identity)
      setStatus(next)
      setMessage(
        next.error
          ? next.error
          : next.optedIn
            ? tr(language, 'Notifications are on for this browser.', 'এই ব্রাউজারে নোটিফিকেশন চালু হয়েছে।')
            : tr(language, 'Notifications are off for this browser.', 'এই ব্রাউজারে নোটিফিকেশন বন্ধ আছে।'),
      )
    } catch (error) {
      setMessage(error instanceof Error ? error.message : tr(language, 'Could not update notifications.', 'নোটিফিকেশন আপডেট করা যায়নি।'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
      <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
        <Bell className="text-[#0284C7]" />
        {tr(language, 'Notifications', 'নোটিফিকেশন')}
      </h3>
      <p className="muted mt-3 font-semibold">
        {tr(
          language,
          'Class, exam, course access and payment updates will come to this browser through OneSignal.',
          'ক্লাস, পরীক্ষা, কোর্স অ্যাক্সেস ও পেমেন্টের আপডেট OneSignal দিয়ে এই ব্রাউজারে আসবে।',
        )}
      </p>
      <div className="surface-2 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4">
        <span className="inline-flex items-center gap-2 font-extrabold">
          {status.optedIn ? <CheckCircle2 className="text-emerald-500" /> : <BellOff className="muted" />}
          {!status.supported
            ? tr(language, 'This browser does not support web push.', 'এই ব্রাউজারে ওয়েব পুশ সাপোর্ট নেই।')
            : status.permission === 'denied'
              ? tr(language, 'Notification permission is blocked in browser settings.', 'ব্রাউজার সেটিংসে নোটিফিকেশন অনুমতি বন্ধ আছে।')
              : status.optedIn
                ? tr(language, 'OneSignal connected', 'OneSignal সংযুক্ত')
                : tr(language, 'OneSignal not connected yet', 'OneSignal এখনো সংযুক্ত নয়')}
        </span>
        <button
          className={status.optedIn ? 'ghost-btn' : 'primary-btn !w-auto px-6'}
          disabled={busy || !status.supported || status.permission === 'denied'}
          onClick={() => void toggle()}
          type="button"
        >
          {busy
            ? tr(language, 'Working…', 'কাজ হচ্ছে…')
            : status.optedIn
              ? tr(language, 'Turn off', 'বন্ধ করুন')
              : tr(language, 'Turn on notifications', 'নোটিফিকেশন চালু করুন')}
        </button>
      </div>
      {(message || status.error) && (
        <p className="mt-4 rounded-2xl bg-sky-500/10 p-4 font-bold text-sky-700 dark:text-sky-300">
          {message || status.error}
        </p>
      )}
    </div>
  )
}
