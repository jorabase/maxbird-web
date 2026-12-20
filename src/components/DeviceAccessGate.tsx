import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  Clock as AccessTimeIcon,
  ArrowRight,
  BadgeCheck,
  Check,
  Copy,
  ExternalLink,
  Globe,
  GraduationCap,
  Headset,
  LoaderCircle,
  Lock,
  LogIn,
  Mail,
  Moon,
  Phone,
  RefreshCw,
  Send,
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
  id: string
  title: string
  subtitle: string | null
  icon_type: string
  url: string
  color_hex: string | null
  is_active: boolean
  priority: number
}

const SAVED_STUDENT_NAME_KEY = 'maxbird_saved_student_name'
const PENDING_LOCAL_KEY = 'key_pending_requested_local'
const SUPPORT_LINKS_CACHE_KEY = 'activation_support_links_cache'

// ActivationSupportRepository.getDefaultFallbackLinks()
function fallbackSupportLinks(language: 'en' | 'bn'): SupportLink[] {
  return [
    {
      id: 'default_telegram',
      title: tr(language, 'Telegram Support', 'Telegram সাপোর্ট'),
      subtitle: tr(language, 'Message @fahim017740', '@fahim017740 এ মেসেজ দিন'),
      icon_type: 'telegram',
      url: 'https://t.me/fahim017740',
      color_hex: '#229ED9',
      is_active: true,
      priority: 10,
    },
    {
      id: 'default_whatsapp',
      title: tr(language, 'WhatsApp Helpline', 'WhatsApp হেল্পলাইন'),
      subtitle: tr(
        language,
        'Contact us directly on WhatsApp',
        'সরাসরি WhatsApp এ যোগাযোগ করুন',
      ),
      icon_type: 'whatsapp',
      url: 'https://wa.me/8801774092040',
      color_hex: '#25D366',
      is_active: true,
      priority: 9,
    },
  ]
}

function cleanSupportString(value: unknown): string {
  if (typeof value !== 'string') return ''
  const cleaned = value.trim()
  return cleaned && cleaned.toLowerCase() !== 'null' ? cleaned : ''
}

function safeSupportUrl(value?: string): string {
  if (!value?.trim()) return ''
  // Android handleOpenLink prefixes bare domains with https://.
  const candidate = /^(https?:\/\/|tel:|mailto:)/i.test(value.trim())
    ? value.trim()
    : `https://${value.trim()}`
  try {
    const url = new URL(candidate)
    // Web hardening Android does not need: never render script/data URLs.
    return ['https:', 'http:', 'tel:', 'mailto:'].includes(url.protocol)
      ? url.toString()
      : ''
  } catch {
    return ''
  }
}

// ActivationSupportRepository.parseJsonArray: cleanStr fields, skip rows with
// blank title/url, icon_type lowercased (default "other"), is_active default
// true, priority default 0. Server query orders priority desc, created_at desc.
function normalizeSupportLinks(raw: unknown): SupportLink[] {
  if (!Array.isArray(raw)) return []
  const links: SupportLink[] = []
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const row = item as Record<string, unknown>
    const title = cleanSupportString(row.title)
    const url = cleanSupportString(row.url)
    if (!title || !url || !safeSupportUrl(url)) return
    links.push({
      id: cleanSupportString(row.id) || `link_${index}`,
      title,
      subtitle: cleanSupportString(row.subtitle) || null,
      icon_type: (cleanSupportString(row.icon_type) || 'other').toLowerCase(),
      url,
      color_hex: cleanSupportString(row.color_hex) || null,
      is_active:
        typeof row.is_active === 'boolean'
          ? row.is_active
          : typeof row.is_active === 'string'
            ? row.is_active.toLowerCase() !== 'false'
            : true,
      priority:
        typeof row.priority === 'number' && Number.isFinite(row.priority)
          ? Math.trunc(row.priority)
          : 0,
    })
  })
  return links.filter((link) => link.is_active)
}

function cachedSupportLinks(language: 'en' | 'bn'): SupportLink[] {
  try {
    const raw = localStorage.getItem(SUPPORT_LINKS_CACHE_KEY)
    // Android getCachedLinks: fallback only when no cache exists; a cache
    // that parses to an empty list stays empty (no dummy links invented).
    if (!raw?.trim()) return fallbackSupportLinks(language)
    return normalizeSupportLinks(JSON.parse(raw) as unknown)
  } catch {
    return fallbackSupportLinks(language)
  }
}

// DeviceActivationScreen getForestBrandColorForType / getForestBrandIconForType
function supportBrandColor(link: SupportLink): string {
  const hex = link.color_hex?.trim()
  if (hex && /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) {
    return hex.length === 9 ? `#${hex.slice(3)}` : hex
  }
  switch (link.icon_type.trim().toLowerCase()) {
    case 'telegram':
      return '#38BDF8'
    case 'whatsapp':
      return '#4ADE80'
    case 'facebook':
      return '#60A5FA'
    case 'phone':
    case 'call':
      return '#FBBF24'
    default:
      return '#34D399'
  }
}

function SupportLinkIcon({ iconType }: { iconType: string }) {
  switch (iconType.trim().toLowerCase()) {
    case 'telegram':
      return <Send size={20} />
    case 'phone':
    case 'call':
      return <Phone size={20} />
    case 'website':
    case 'web':
      return <Globe size={20} />
    case 'email':
      return <Mail size={20} />
    default:
      return <ExternalLink size={20} />
  }
}

export default function DeviceAccessGate({
  children,
}: {
  children: (canViewProfiles: boolean) => ReactNode
}) {
  const { language, setLanguage, theme, toggleTheme } = usePreferences()
  const [status, setStatus] = useState<DeviceAccessStatus>(() =>
    localStorage.getItem(PENDING_LOCAL_KEY) === 'true' ? 'pending' : 'not_requested',
  )
  const [initialChecking, setInitialChecking] = useState(true)
  const [copiedDeviceId, setCopiedDeviceId] = useState(false)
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
    localStorage.getItem(PENDING_LOCAL_KEY) === 'true' ? 'pending' : 'not_requested',
  )
  const enteredRef = useRef(false)

  const localizeReason = useCallback(
    (value: string): string => {
      // Server defaults are English; Android localizes these exact strings.
      // Custom admin ban reasons pass through unchanged.
      const known: Record<string, string> = {
        'Access on this device has been suspended.': tr(
          language,
          'Access on this device has been suspended.',
          'এই ডিভাইসে প্রবেশাধিকার স্থগিত করা হয়েছে।',
        ),
        'Please check your internet connection and try again.': tr(
          language,
          'Please check your internet connection and try again.',
          'ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
        ),
        'Server configuration not found.': tr(
          language,
          'Server configuration not found.',
          'সার্ভার কনফিগারেশন পাওয়া যায়নি।',
        ),
        'Server connection is not configured.': tr(
          language,
          'Server connection is not configured.',
          'সার্ভার সংযোগ কনফিগার করা হয়নি।',
        ),
        'Could not submit request. Please try again.': tr(
          language,
          'Could not submit request. Please try again.',
          'আবেদন পাঠানো যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
        ),
        'Connection issue. Please try again.': tr(
          language,
          'Connection issue. Please try again.',
          'সংযোগ সমস্যা হয়েছে, অনুগ্রহ করে আবার চেষ্টা করুন।',
        ),
      }
      return known[value] ?? value
    },
    [language],
  )

  const applyResult = useCallback(
    (
      rawResult: DeviceAccessResult,
      options: {
        manual?: boolean
        initial?: boolean
        source?: 'check' | 'request' | 'heartbeat'
      } = {},
    ) => {
      // Android checkStudentVerificationStatus precedence: blocked >
      // approved > pending > unverified; a failed/unrecognized CHECK falls
      // back to Pending (local request sent) or NotRequested, never Error --
      // except missing server configuration, which is Error. Request and
      // heartbeat errors keep their own Error handling.
      const configError =
        rawResult.reason === 'Server connection is not configured.' ||
        rawResult.reason === 'Server configuration not found.'
      let result = rawResult
      if (rawResult.status === 'error' && options.source === 'check' && !configError) {
        result =
          localStorage.getItem(PENDING_LOCAL_KEY) === 'true'
            ? { ...rawResult, status: 'pending', reason: '' }
            : { ...rawResult, status: 'not_requested', reason: '' }
      }
      if (result.status === 'pending') localStorage.setItem(PENDING_LOCAL_KEY, 'true')
      else if (result.status !== 'error') localStorage.removeItem(PENDING_LOCAL_KEY)
      statusRef.current = result.status
      setStatus(result.status)
      setReason(localizeReason(result.reason))
      // Android prefills the name input only from the locally saved name;
      // the server student_note never overwrites what the student typed.
      if (result.status === 'approved' && result.is_approved) {
        // can_view_profiles is server-only, default false; a missing value
        // (null) keeps the previous server answer instead of granting it.
        if (typeof result.can_view_profiles === 'boolean') {
          setCanViewProfiles(result.can_view_profiles)
        }
        if (options.initial) {
          // Returning approved browser device: Android locally-activated
          // devices skip the gate entirely, so enter without an extra tap.
          enteredRef.current = true
          setEntered(true)
        } else if (options.manual) {
          // Manual check banner (DeviceActivationScreen performStatusCheck).
          setBanner(
            tr(
              language,
              'Congratulations! Your student verification is complete.',
              'অভিনন্দন! আপনার স্টুডেন্ট ভেরিফিকেশন সম্পন্ন হয়েছে।',
            ),
          )
        }
        // Approved via explicit request: Android shows no banner, only the
        // Verified card with the Enter button.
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
        } else if (options.manual && result.status === 'error') {
          setBanner(
            localizeReason(result.reason) ||
              tr(
                language,
                'Please check your internet connection and try again.',
                'ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
              ),
          )
        }
        // Blocked / NotRequested / non-manual Error: Android banner is null;
        // the state card itself carries the message.
      }
    },
    [language, localizeReason],
  )

  const performCheck = useCallback(
    async (options: { manual?: boolean; initial?: boolean } = {}) => {
      if (busyRef.current) return
      busyRef.current = true
      if (!options.initial) setBusy(true)
      if (options.manual) setBanner('')
      try {
        const result = await checkDeviceAccess()
        applyResult(result, { ...options, source: 'check' })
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
          { ...options, source: 'check' },
        )
      } finally {
        if (options.initial) setInitialChecking(false)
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
        // Android heartbeat never changes can_view_profiles; only a boolean
        // server value updates it, a missing value keeps the last answer.
        if (typeof result.can_view_profiles === 'boolean') {
          setCanViewProfiles(result.can_view_profiles)
        }
        return
      }
      if (result.status === 'error' && result.reason !== 'NO_TOKEN') {
        // Android HeartbeatResult.NetworkError does not revoke an already
        // approved device. It also never approves a new one.
        return
      }
      // Revoked/blocked (incl. NO_TOKEN): ask check for the exact current
      // state. Android recreates to the gate silently -- no banner.
      const checked = await checkDeviceAccess().catch(() => result)
      applyResult(checked, { source: 'heartbeat' })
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
      .supabaseTable<unknown>(
        'activation_support_links',
        '?is_active=eq.true&order=priority.desc,created_at.desc',
      )
      .then((links) => {
        const fresh = normalizeSupportLinks(links)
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
    // Android MainActivity.onResume heartbeat: foreground return only,
    // no periodic timer and no push-identity sync from web.
    const onFocus = () => void performHeartbeat()
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void performHeartbeat()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [performHeartbeat, status])

  // Fallback support titles follow the selected language (Android
  // fallbackLinks are rebuilt with AppLang on each read).
  useEffect(() => {
    setSupportLinks((current) =>
      current.length > 0 &&
      current.every((link) => link.id.startsWith('default_'))
        ? fallbackSupportLinks(language)
        : current,
    )
  }, [language])

  const handleRequest = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setBanner('')
    const cleanName = studentName.trim()
    if (cleanName) localStorage.setItem(SAVED_STUDENT_NAME_KEY, cleanName)
    try {
      const result = await requestDeviceAccess(cleanName)
      applyResult(result, { source: 'request' })
      // Android handleRequestVerification: banner only for Pending.
      if (result.status === 'pending') {
        setBanner(
          tr(
            language,
            'Welcome! Your verification request has been received.',
            'স্বাগতম! আপনার ভেরিফিকেশন আবেদন সফলভাবে গৃহীত হয়েছে।',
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
      }, { source: 'request' })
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
        <header className="flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] via-[#00B4D8] to-[#8B5CF6] text-white shadow-lg shadow-sky-500/25">
              <GraduationCap size={24} />
            </div>
            <div>
              <div className="font-display text-xl font-extrabold tracking-tight">MaxBird</div>
              <div className="muted hidden text-xs sm:block">Learn • Practice • Grow</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              aria-label={language === 'bn' ? 'Switch to English' : 'বাংলায় দেখুন'}
              className="ghost-btn gateb-lang-btn"
              onClick={() => setLanguage(language === 'bn' ? 'en' : 'bn')}
              type="button"
            >
              {language === 'bn' ? 'EN' : 'বাংলা'}
            </button>
            <button className="ghost-btn flex items-center gap-2" onClick={toggleTheme} type="button">
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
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
              <button
                className="surface gateb-device-chip mt-8 inline-flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-bold shadow-sm"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(displayDeviceId)
                    .then(() => {
                      setCopiedDeviceId(true)
                      window.setTimeout(() => setCopiedDeviceId(false), 2000)
                    })
                    .catch(() => undefined)
                }}
                title={tr(language, 'Copy for support', 'সাপোর্টের জন্য কপি করুন')}
                type="button"
              >
                <ShieldCheck className="text-emerald-500" size={18} />
                {tr(language, 'Browser device', 'ব্রাউজার ডিভাইস')}: {displayDeviceId}
                {copiedDeviceId ? (
                  <Check className="text-emerald-500" size={16} />
                ) : (
                  <Copy className="muted" size={16} />
                )}
                <span aria-live="polite" className="sr-only">
                  {copiedDeviceId ? tr(language, 'Copied', 'কপি হয়েছে') : ''}
                </span>
              </button>
            )}
            {!blocked && (
              <ol aria-label={tr(language, 'Verification progress', 'ভেরিফিকেশনের ধাপ')} className="gateb-steps mt-8">
                {[
                  tr(language, 'Request', 'আবেদন'),
                  tr(language, 'Review', 'যাচাই'),
                  tr(language, 'Enter', 'প্রবেশ করুন'),
                ].map((label, index) => {
                  const current = approved ? 2 : pending ? 1 : 0
                  return (
                    <li
                      aria-current={index === current ? 'step' : undefined}
                      className={`gateb-step${index < current ? ' is-done' : ''}${index === current ? ' is-current' : ''}`}
                      key={label}
                    >
                      <span className="gateb-step-dot">
                        {index < current ? <Check size={14} /> : index + 1}
                      </span>
                      {label}
                    </li>
                  )
                })}
              </ol>
            )}
          </div>

          <div className="surface gateb-card rounded-[2rem] p-6 shadow-2xl shadow-sky-950/10 sm:p-8" key={initialChecking ? 'checking' : status}>
            {banner && (
              <div
                aria-live="polite"
                className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-semibold ${
                  status === 'error'
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {banner}
              </div>
            )}

            {initialChecking && (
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

            {!initialChecking && approved && (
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
                  className="primary-btn gateb-enter-btn mt-7 flex items-center justify-center gap-2"
                  onClick={() => {
                    enteredRef.current = true
                    setEntered(true)
                  }}
                  type="button"
                >
                  <LogIn size={20} />
                  {tr(language, 'Enter', 'প্রবেশ করুন')}
                </button>
              </div>
            )}

            {!initialChecking && pending && (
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

            {!initialChecking && blocked && (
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

            {!initialChecking && (status === 'not_requested' || status === 'error') && (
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

                {status === 'error' && reason && (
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
              </div>
            )}

            {supportLinks.length > 0 && (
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
                  {supportLinks.map((link) => {
                    const brand = supportBrandColor(link)
                    const href = safeSupportUrl(link.url)
                    const external = /^https?:/i.test(href)
                    return (
                      <a
                        className="surface gateb-support-link flex items-center gap-3 rounded-2xl px-4 py-3 font-bold"
                        href={href}
                        key={`${link.id}-${link.url}`}
                        rel="noreferrer"
                        style={{ ['--gateb-brand' as string]: brand }}
                        target={external ? '_blank' : undefined}
                      >
                        <span className="gateb-support-icon">
                          <SupportLinkIcon iconType={link.icon_type} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">{link.title}</span>
                          {link.subtitle && (
                            <span className="muted block truncate text-sm font-semibold">
                              {link.subtitle}
                            </span>
                          )}
                        </span>
                        <span className="gateb-support-arrow" aria-hidden="true">
                          <ArrowRight size={15} />
                        </span>
                      </a>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
