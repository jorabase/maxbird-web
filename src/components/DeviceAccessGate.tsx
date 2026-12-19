import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  Clock as AccessTimeIcon,
  BadgeCheck,
  GraduationCap,
  Headset,
  LoaderCircle,
  Lock,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  BadgeAlert as TriangleAlert,
} from 'lucide-react'
import { shikhoApi } from '../lib/api'
import {
  type DeviceAccessResult,
  type DeviceAccessStatus,
  checkDeviceAccess,
  getWebDisplayDeviceId,
  heartbeatDeviceAccess,
  requestDeviceAccess,
} from '../lib/access'
import { tr, usePreferences } from '../lib/preferences'

interface SupportLink {
  id?: string
  title?: string
  subtitle?: string | null
  icon_type?: string | null
  url?: string
  is_active?: boolean
}

const SAVED_STUDENT_NAME_KEY = 'maxbird_saved_student_name'
const PENDING_LOCAL_KEY = 'key_pending_requested_local'
const SUPPORT_LINKS_CACHE_KEY = 'activation_support_links_cache'

// ActivationSupportRepository.getDefaultFallbackLinks()
function fallbackSupportLinks(language: 'en' | 'bn'): SupportLink[] {
  return [
    {
      id: 'fallback-telegram',
      title: tr(language, 'Telegram Support', 'Telegram সাপোর্ট'),
      subtitle: tr(language, 'Message @fahim017740', '@fahim017740 এ মেসেজ দিন'),
      url: 'https://t.me/fahim017740',
      is_active: true,
    },
    {
      id: 'fallback-whatsapp',
      title: tr(language, 'WhatsApp Helpline', 'WhatsApp হেল্পলাইন'),
      subtitle: tr(
        language,
        'Contact us directly on WhatsApp',
        'সরাসরি WhatsApp এ যোগাযোগ করুন',
      ),
      url: 'https://wa.me/8801774092040',
      is_active: true,
    },
  ]
}

function cachedSupportLinks(language: 'en' | 'bn'): SupportLink[] {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(SUPPORT_LINKS_CACHE_KEY) ?? '[]',
    ) as SupportLink[]
    const valid = (Array.isArray(parsed) ? parsed : []).filter(
      (link) => link.is_active !== false && link.title && safeSupportUrl(link.url),
    )
    return valid.length > 0 ? valid : fallbackSupportLinks(language)
  } catch {
    return fallbackSupportLinks(language)
  }
}

function safeSupportUrl(value?: string): string {
  if (!value?.trim()) return ''
  // Android ActivationSupportRepository.openUrl prefixes bare domains.
  const candidate = /^(https?:\/\/|tel:|mailto:)/i.test(value.trim())
    ? value.trim()
    : `https://${value.trim()}`
  try {
    const url = new URL(candidate)
    return ['https:', 'http:', 'tel:', 'mailto:'].includes(url.protocol)
      ? url.toString()
      : ''
  } catch {
    return ''
  }
}

export default function DeviceAccessGate({
  children,
}: {
  children: (canViewProfiles: boolean) => ReactNode
}) {
  const { language, theme, toggleTheme } = usePreferences()
  const [status, setStatus] = useState<DeviceAccessStatus>(() =>
    localStorage.getItem(PENDING_LOCAL_KEY) === 'true' ? 'pending' : 'loading',
  )
  const [canViewProfiles, setCanViewProfiles] = useState(false)
  const [entered, setEntered] = useState(false)
  const [busy, setBusy] = useState(false)
  const [banner, setBanner] = useState('')
  const [reason, setReason] = useState('')
  const [studentName, setStudentName] = useState(
    () => localStorage.getItem(SAVED_STUDENT_NAME_KEY) ?? '',
  )
  const [displayDeviceId, setDisplayDeviceId] = useState('')
  const [supportLinks, setSupportLinks] = useState<SupportLink[]>(() =>
    cachedSupportLinks(language),
  )
  const busyRef = useRef(false)
  const statusRef = useRef<DeviceAccessStatus>(
    localStorage.getItem(PENDING_LOCAL_KEY) === 'true' ? 'pending' : 'loading',
  )
  const enteredRef = useRef(false)

  const applyResult = useCallback(
    (rawResult: DeviceAccessResult, options: { manual?: boolean; initial?: boolean } = {}) => {
      // DeviceActivationRepository key_pending_requested_local: a failed or
      // unrecognized check stays Pending when a request was already sent.
      const result: DeviceAccessResult =
        rawResult.status === 'error' && localStorage.getItem(PENDING_LOCAL_KEY) === 'true'
          ? { ...rawResult, status: 'pending', reason: '' }
          : rawResult
      if (result.status === 'pending') localStorage.setItem(PENDING_LOCAL_KEY, 'true')
      else if (result.status !== 'error') localStorage.removeItem(PENDING_LOCAL_KEY)
      statusRef.current = result.status
      setStatus(result.status)
      setReason(result.reason)
      if (result.student_name) {
        // Pending student_note can contain phone/class after the name; only
        // prefill the first segment, matching Android's saved-name behaviour.
        const nameOnly = result.student_name.split('|')[0].trim()
        if (nameOnly) setStudentName(nameOnly)
      }
      if (result.status === 'approved' && result.is_approved) {
        if (typeof result.can_view_profiles === 'boolean') {
          setCanViewProfiles(result.can_view_profiles)
        }
        if (options.initial) {
          enteredRef.current = true
          setEntered(true)
        } else if (options.manual) {
          setBanner(
            tr(
              language,
              'Congratulations! Your student verification is complete.',
              'অভিনন্দন! আপনার স্টুডেন্ট ভেরিফিকেশন সম্পন্ন হয়েছে।',
            ),
          )
        }
      } else {
        setCanViewProfiles(false)
        enteredRef.current = false
        setEntered(false)
        if (options.manual && result.status === 'pending') {
          setBanner(
            tr(
              language,
              'Your verification is still in progress. Please wait.',
              'আপনার ভেরিফিকেশন এখনো প্রক্রিয়াধীন রয়েছে। অনুগ্রহ করে অপেক্ষা করুন।',
            ),
          )
        } else if (result.status === 'error') {
          setBanner(
            result.reason ||
              tr(
                language,
                'Please check your internet connection and try again.',
                'ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
              ),
          )
        }
      }
    },
    [language],
  )

  const performCheck = useCallback(
    async (options: { manual?: boolean; initial?: boolean } = {}) => {
      if (busyRef.current) return
      busyRef.current = true
      if (!options.initial) setBusy(true)
      if (options.manual) setBanner('')
      try {
        const result = await checkDeviceAccess()
        applyResult(result, options)
      } catch {
        applyResult(
          {
            status: 'error',
            is_approved: false,
            can_view_profiles: false,
            reason: tr(
              language,
              'Please check your internet connection and try again.',
              'ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
            ),
            student_name: '',
          },
          options,
        )
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    },
    [applyResult, language],
  )

  const performHeartbeat = useCallback(async () => {
    if (busyRef.current || statusRef.current !== 'approved') return
    busyRef.current = true
    try {
      const result = await heartbeatDeviceAccess()
      if (result.status === 'approved' && result.is_approved) {
        if (typeof result.can_view_profiles === 'boolean') {
          setCanViewProfiles(result.can_view_profiles)
        } else {
          // Heartbeat may omit permission; refresh it from the check RPC
          // without kicking the student out on a transient network error.
          const checked = await checkDeviceAccess().catch(() => null)
          if (checked && checked.status !== 'error') applyResult(checked)
        }
        return
      }
      if (result.status === 'error' && result.reason !== 'NO_TOKEN') {
        // Android HeartbeatResult.NetworkError does not revoke an already
        // approved device. It also never approves a new one.
        return
      }
      // Revoked/blocked: ask the check endpoint for the exact current state.
      const checked = await checkDeviceAccess().catch(() => result)
      applyResult(checked, { manual: true })
    } catch {
      // Network error: keep the already-approved session, do not approve anew.
    } finally {
      busyRef.current = false
    }
  }, [applyResult])

  useEffect(() => {
    void getWebDisplayDeviceId().then(setDisplayDeviceId).catch(() => undefined)
    void performCheck({ initial: true })
    void shikhoApi
      .supabaseTable<SupportLink[]>(
        'activation_support_links',
        '?is_active=eq.true&order=priority.desc,created_at.desc',
      )
      .then((links) => {
        const fresh = (Array.isArray(links) ? links : []).filter(
          (link) => link.is_active !== false && link.title && safeSupportUrl(link.url),
        )
        if (fresh.length > 0) {
          localStorage.setItem(SUPPORT_LINKS_CACHE_KEY, JSON.stringify(fresh))
          setSupportLinks(fresh)
        } else {
          setSupportLinks(cachedSupportLinks(language))
        }
      })
      .catch(() => setSupportLinks(cachedSupportLinks(language)))
    // Initial gate check only; later checks are manual, focus, or heartbeat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (status !== 'approved') return
    const interval = window.setInterval(() => void performHeartbeat(), 5 * 60 * 1000)
    const onFocus = () => void performHeartbeat()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void performHeartbeat()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [performHeartbeat, status])

  useEffect(() => {
    if (status !== 'pending') return
    const onFocus = () => void performCheck()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [performCheck, status])

  const handleRequest = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setBanner('')
    const cleanName = studentName.trim()
    if (cleanName) localStorage.setItem(SAVED_STUDENT_NAME_KEY, cleanName)
    try {
      const result = await requestDeviceAccess(cleanName)
      applyResult(result)
      if (result.status === 'pending') {
        setBanner(
          tr(
            language,
            'Welcome! Your verification request has been received.',
            'স্বাগতম! আপনার ভেরিফিকেশন আবেদন সফলভাবে গৃহীত হয়েছে।',
          ),
        )
      } else if (result.status === 'approved') {
        setBanner(
          tr(
            language,
            'Congratulations! Your student verification is complete.',
            'অভিনন্দন! আপনার স্টুডেন্ট ভেরিফিকেশন সম্পন্ন হয়েছে।',
          ),
        )
      }
    } catch {
      applyResult({
        status: 'error',
        is_approved: false,
        can_view_profiles: false,
        reason: tr(
          language,
          'Connection issue. Please try again.',
          'সংযোগ সমস্যা হয়েছে, অনুগ্রহ করে আবার চেষ্টা করুন।',
        ),
        student_name: cleanName,
      })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  if (status === 'approved' && entered) {
    return <>{children(canViewProfiles)}</>
  }

  const blocked = status === 'blocked'
  const approved = status === 'approved'
  const pending = status === 'pending'
  const eyebrow = blocked
    ? tr(language, 'Access Suspended', 'প্রবেশাধিকার স্থগিত')
    : approved
      ? tr(language, 'Verified Student Portal', 'ভেরিফাইড স্টুডেন্ট পোর্টাল')
      : pending
        ? tr(language, 'Verification Pending', 'ভেরিফিকেশন প্রক্রিয়াধীন')
        : tr(language, 'Smart Learning World', 'শান্ত ও আনন্দময় শিক্ষার ভুবন')
  const heading = blocked
    ? tr(language, 'Access Restricted', 'প্রবেশাধিকার বন্ধ')
    : approved
      ? tr(language, 'Verified & Ready', 'ভেরিফিকেশন সম্পন্ন')
      : pending
        ? tr(language, 'Request Pending', 'একটু অপেক্ষা করুন')
        : tr(language, 'Welcome to MaxBird', 'MaxBird-এ স্বাগতম')
  const description = blocked
    ? tr(
        language,
        'App access from this device is currently suspended.',
        'এই ডিভাইস থেকে বর্তমানে অ্যাপে প্রবেশের অনুমতি স্থগিত রয়েছে।',
      )
    : approved
      ? tr(
          language,
          'Your device is verified. Tap below to enter your learning dashboard.',
          'আপনার ডিভাইসটি ভেরিফাইড রয়েছে। নিচের বাটনে ট্যাপ করে প্রবেশ করুন।',
        )
      : pending
        ? tr(
            language,
            'Your verification request has been received. You can enter once approved.',
            'আপনার ভেরিফিকেশন আবেদন গ্রহণ করা হয়েছে। অনুমোদন হলেই প্রবেশ করতে পারবেন।',
          )
        : tr(
            language,
            'Complete one-tap student verification below to access the learning platform.',
            'লার্নিং প্ল্যাটফর্মে যুক্ত হতে নিচে এক ক্লিকে স্টুডেন্ট ভেরিফিকেশন সম্পন্ন করুন।',
          )

  return (
    <main className="relative min-h-screen overflow-hidden px-4 py-6 sm:px-8">
      <div
        className={`pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full blur-3xl ${
          blocked ? 'bg-rose-500/20' : 'bg-emerald-400/20'
        }`}
      />
      <div className="pointer-events-none absolute -bottom-40 -right-24 h-[28rem] w-[28rem] rounded-full bg-[#38BDF8]/20 blur-3xl" />
      <div className="relative mx-auto flex min-h-[calc(100vh-3rem)] max-w-6xl flex-col">
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] via-[#00B4D8] to-[#8B5CF6] text-white shadow-lg shadow-sky-500/25">
              <GraduationCap size={24} />
            </div>
            <div>
              <div className="font-display text-xl font-extrabold tracking-tight">MaxBird</div>
              <div className="muted text-xs">Learn • Practice • Grow</div>
            </div>
          </div>
          <button className="ghost-btn flex items-center gap-2" onClick={toggleTheme} type="button">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
        </header>

        <section className="grid flex-1 items-center gap-10 py-12 lg:grid-cols-[1.05fr_.95fr]">
          <div>
            <div
              className={`mb-5 inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold ${
                blocked
                  ? 'border-rose-400/30 bg-rose-400/10 text-rose-600 dark:text-rose-300'
                  : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {blocked ? <Lock size={16} /> : <ShieldCheck size={16} />}
              {eyebrow}
            </div>
            <h1 className="font-display max-w-2xl text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
              {heading}
            </h1>
            <p className="muted mt-5 max-w-xl text-lg leading-8">{description}</p>
            {displayDeviceId && (
              <div className="surface mt-8 inline-flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold shadow-sm">
                <ShieldCheck className="text-emerald-500" size={18} />
                {tr(language, 'Browser device', 'ব্রাউজার ডিভাইস')}: {displayDeviceId}
              </div>
            )}
          </div>

          <div className="surface rounded-[2rem] p-6 shadow-2xl shadow-sky-950/10 sm:p-8">
            {banner && (
              <div
                className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-semibold ${
                  status === 'error'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {banner}
              </div>
            )}

            {status === 'loading' && (
              <div className="py-12 text-center">
                <LoaderCircle className="mx-auto animate-spin text-[#0284C7]" size={42} />
                <p className="mt-5 font-bold">
                  {tr(
                    language,
                    'Checking verification...',
                    'স্টুডেন্ট ভেরিফিকেশন যাচাই করা হচ্ছে...',
                  )}
                </p>
              </div>
            )}

            {approved && (
              <div className="text-center">
                <BadgeCheck className="mx-auto text-emerald-500" size={56} />
                <h2 className="font-display mt-5 text-2xl font-extrabold">
                  {tr(language, 'Verification Active!', 'ভেরিফিকেশন সক্রিয় আছে!')}
                </h2>
                <p className="muted mt-3 leading-7">
                  {tr(
                    language,
                    'This device is verified. Tap below to open your dashboard.',
                    'আপনার ডিভাইসটি ভেরিফাইড রয়েছে। নিচের বাটনে ট্যাপ করে ড্যাশবোর্ডে প্রবেশ করুন।',
                  )}
                </p>
                <button
                  className="primary-btn mt-7"
                  onClick={() => {
                    enteredRef.current = true
                    setEntered(true)
                  }}
                  type="button"
                >
                  {tr(language, 'Enter', 'প্রবেশ করুন')}
                </button>
              </div>
            )}

            {pending && (
              <div>
                <div className="text-center">
                  <AccessTimeIcon className="mx-auto text-amber-500" size={56} />
                  <h2 className="font-display mt-5 text-2xl font-extrabold">
                    {tr(language, 'Request Received', 'আবেদন গৃহীত হয়েছে')}
                  </h2>
                </div>
                <div className="surface-2 mt-6 rounded-2xl p-5">
                  <div className="font-extrabold text-amber-600 dark:text-amber-300">
                    {tr(language, 'Wait 1–5 minutes', '১–৫ মিনিট অপেক্ষা করুন')}
                  </div>
                  <p className="muted mt-2 leading-7">
                    {tr(
                      language,
                      'Verification usually completes within 1 to 5 minutes, though occasionally it may take up to 24 hours.',
                      'সাধারণত ১ থেকে ৫ মিনিটের মধ্যেই ভেরিফিকেশন সম্পন্ন হয়। তবে কখনো সর্বোচ্চ ২৪ ঘণ্টা সময় লাগতে পারে।',
                    )}
                  </p>
                  <p className="muted mt-2 leading-7">
                    {tr(
                      language,
                      'Tap below to refresh status or reopen the app once verified.',
                      'ভেরিফিকেশন সম্পন্ন হলে নিচের বাটনে ট্যাপ করুন বা অ্যাপটি পুনরায় খুলুন।',
                    )}
                  </p>
                </div>
                <button
                  className="primary-btn mt-6 flex items-center justify-center gap-2"
                  disabled={busy}
                  onClick={() => void performCheck({ manual: true })}
                  type="button"
                >
                  <RefreshCw className={busy ? 'animate-spin' : ''} size={18} />
                  {busy
                    ? tr(language, 'Checking...', 'যাচাই করা হচ্ছে...')
                    : tr(language, 'Refresh Status', 'স্ট্যাটাস রিফ্রেশ')}
                </button>
              </div>
            )}

            {blocked && (
              <div className="text-center">
                <Lock className="mx-auto text-rose-500" size={56} />
                <h2 className="font-display mt-5 text-2xl font-extrabold">
                  {tr(language, 'Device Access Blocked', 'ডিভাইসের প্রবেশাধিকার বন্ধ')}
                </h2>
                <p className="muted mt-3 leading-7">
                  {reason ||
                    tr(
                      language,
                      'App access on this device has been suspended due to policy or security reasons.',
                      'নিরাপত্তা বা শর্তাবলী ভঙ্গের কারণে এই ডিভাইসে অ্যাপ ব্যবহারের অনুমতি স্থগিত করা হয়েছে।',
                    )}
                </p>
                <button
                  className="primary-btn mt-7 flex items-center justify-center gap-2"
                  disabled={busy}
                  onClick={() => void performCheck({ manual: true })}
                  type="button"
                >
                  <RefreshCw className={busy ? 'animate-spin' : ''} size={18} />
                  {busy
                    ? tr(language, 'Checking...', 'যাচাই করা হচ্ছে...')
                    : tr(language, 'Recheck', 'পুনরায় যাচাই')}
                </button>
              </div>
            )}

            {(status === 'not_requested' || status === 'error') && (
              <div>
                <div className="flex items-start gap-4">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                    {status === 'error' ? <TriangleAlert size={24} /> : <ShieldCheck size={24} />}
                  </span>
                  <div>
                    <h2 className="font-display text-2xl font-extrabold">
                      {tr(language, 'One-Tap Verification', 'এক ক্লিকে ভেরিফিকেশন')}
                    </h2>
                    <p className="muted mt-2 leading-7">
                      {tr(
                        language,
                        'No activation code needed! Enter your name (optional) and tap below to verify.',
                        'কোনো কোডের প্রয়োজন নেই! নাম লিখে বা সরাসরি বাটনে ক্লিক করে ভেরিফিকেশন সম্পন্ন করুন।',
                      )}
                    </p>
                  </div>
                </div>

                {status === 'error' && reason && !banner && (
                  <div className="mt-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-300">
                    {reason}
                  </div>
                )}

                <label className="mt-6 block">
                  <span className="muted text-sm font-bold">
                    {tr(language, 'Your name (optional)', 'আপনার নাম (ঐচ্ছিক)')}
                  </span>
                  <input
                    autoComplete="name"
                    className="input mt-2 text-lg"
                        onChange={(event) => setStudentName(event.target.value)}
                    onKeyDown={(event) => event.key === 'Enter' && void handleRequest()}
                    placeholder={tr(language, 'Your name (optional)', 'আপনার নাম (ঐচ্ছিক)')}
                    value={studentName}
                  />
                </label>

                <button
                  className="primary-btn mt-5 flex items-center justify-center gap-2"
                  disabled={busy}
                  onClick={() => void handleRequest()}
                  type="button"
                >
                  {busy ? (
                    <LoaderCircle className="animate-spin" size={20} />
                  ) : (
                    <ShieldCheck size={20} />
                  )}
                  {busy
                    ? tr(language, 'Submitting...', 'ভেরিফিকেশন পাঠানো হচ্ছে...')
                    : tr(language, 'Verify Student', 'স্টুডেন্ট ভেরিফিকেশন')}
                </button>
                {status === 'error' && (
                  <button
                    className="ghost-btn mt-3 flex w-full items-center justify-center gap-2"
                    disabled={busy}
                    onClick={() => void performCheck({ manual: true })}
                    type="button"
                  >
                    <RefreshCw size={17} />
                    {tr(language, 'Recheck', 'পুনরায় যাচাই')}
                  </button>
                )}
              </div>
            )}

            {supportLinks.length > 0 && !approved && (
              <div className="surface-2 mt-7 rounded-3xl p-5">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                    <Headset size={20} />
                  </span>
                  <div>
                    <div className="font-extrabold">
                      {tr(language, 'Student Support', 'স্টুডেন্ট সাপোর্ট')}
                    </div>
                    <div className="muted text-sm">
                      {tr(
                        language,
                        'Need help? Reach out to our helpdesk',
                        'যেকোনো প্রয়োজনে হেল্পডেস্কে যোগাযোগ করুন',
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-4 space-y-2">
                  {supportLinks.map((link) => (
                    <a
                      className="surface flex items-center justify-between rounded-2xl px-4 py-3 font-bold transition hover:-translate-y-0.5"
                      href={safeSupportUrl(link.url)}
                      key={`${link.id ?? link.title}-${link.url}`}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <span>
                        {link.title}
                        {link.subtitle && (
                          <span className="muted block text-sm font-semibold">{link.subtitle}</span>
                        )}
                      </span>
                      <span aria-hidden="true">↗</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
