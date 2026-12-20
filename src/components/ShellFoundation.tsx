// Round 1 foundation port: SplashScreen.kt, NetworkStatusBanner.kt and
// AppDesignComponents.kt (shimmer skeletons), upgraded for the web shell.
import { useEffect, useRef, useState } from 'react'
import { CloudOff, GraduationCap, Wifi, WifiOff, X } from 'lucide-react'
import { tr, usePreferences } from '../lib/preferences'

/**
 * SplashScreen.kt: minimum 450ms, skip-on-seen, then online -> "Welcome back"/স্বাগতম
 * (+150ms) or offline -> "Offline mode"/অফলাইন মোড (+300ms).
 * Android then routes offline users to Downloads; Downloads is excluded on
 * web, so the splash simply lifts and the network banner takes over.
 */
export function SplashOverlay({ onDone }: { onDone: () => void }) {
  const { language } = usePreferences()
  const [status, setStatus] = useState<0 | 1 | 2>(0)
  const [logoFailed, setLogoFailed] = useState(false)
  const doneRef = useRef(onDone)
  useEffect(() => {
    doneRef.current = onDone
  }, [onDone])

  useEffect(() => {
    let second: number | undefined
    let seen = false
    try {
      seen = sessionStorage.getItem('maxbird_splash_seen') === '1'
      sessionStorage.setItem('maxbird_splash_seen', '1')
    } catch { /* storage unavailable */ }
    if (seen) {
      const fast = window.setTimeout(() => doneRef.current(), 0)
      return () => window.clearTimeout(fast)
    }
    const reachable = navigator.onLine
    const first = window.setTimeout(() => {
      setStatus(reachable ? 1 : 2)
      second = window.setTimeout(() => doneRef.current(), reachable ? 120 : 260)
    }, 450)
    return () => {
      window.clearTimeout(first)
      if (second !== undefined) window.clearTimeout(second)
    }
  }, [])

  const statusText =
    status === 1
      ? tr(language, 'Welcome back', 'স্বাগতম')
      : status === 2
        ? tr(language, 'Offline mode', 'অফলাইন মোড')
        : tr(language, 'Connecting...', 'সংযোগ হচ্ছে...')

  return (
    <div
      aria-label="MaxBird"
      className="splash-screen fixed inset-0 z-[90] grid place-items-center overflow-hidden"
      role="status"
    >
      <div className="splash-aura" aria-hidden="true" />
      <div className="splash-ring" aria-hidden="true" />
      <div className="relative -mt-12 flex flex-col items-center px-8 text-center">
        <div className="splash-logo grid h-[92px] w-[92px] overflow-hidden place-items-center rounded-full border border-white/85 bg-white text-[#0284C7] shadow-[0_20px_50px_rgb(56_189_248/.45)]">
          {logoFailed ? <GraduationCap size={52} strokeWidth={1.8} /> : <img alt="MaxBird" className="h-full w-full object-cover" decoding="async" onError={() => setLogoFailed(true)} src="https://maxbird.pages.dev/logo.png" />}
        </div>
        <div className="splash-title mt-7 font-display text-[34px] font-bold leading-none tracking-[1.2px]">
          <span className="text-[#F8FAFC]">Max</span>
          <span className="text-[#F6C86E]">Bird</span>
        </div>
        <p className="splash-title mt-2 text-[13px] tracking-[0.6px] text-[#CBD5E1]/85">
          {tr(language, 'Smart Digital Classroom', 'স্মার্ট ডিজিটাল ক্লাসরুম')}
        </p>
      </div>
      <div className="splash-footer absolute bottom-11 flex flex-col items-center gap-2.5">
        {status === 0 ? (
          <div className="splash-bar" aria-hidden="true"><span /></div>
        ) : status === 1 ? (
          <Wifi className="text-[#4ADE80]" size={16} />
        ) : (
          <CloudOff className="text-[#FBBF24]" size={16} />
        )}
        <p className="text-xs font-medium tracking-[0.4px] text-[#94A3B8]">{statusText}</p>
      </div>
    </div>
  )
}

/**
 * NetworkStatusBanner.kt: offline pill (dismissible, re-arms on next drop),
 * back-online confirmation for exactly 2600ms, exact strings and colors.
 */
export function NetworkStatusBanner() {
  const { language, theme } = usePreferences()
  const [connected, setConnected] = useState(() => navigator.onLine)
  const [dismissed, setDismissed] = useState(false)
  const [showBackOnline, setShowBackOnline] = useState(false)
  const wasOffline = useRef(!navigator.onLine)

  useEffect(() => {
    let timer: number | undefined
    const onOffline = () => {
      wasOffline.current = true
      setDismissed(false)
      setShowBackOnline(false)
      setConnected(false)
    }
    const onOnline = () => {
      setConnected(true)
      if (wasOffline.current) {
        wasOffline.current = false
        setDismissed(false)
        setShowBackOnline(true)
        timer = window.setTimeout(() => setShowBackOnline(false), 2600)
      }
    }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
      if (timer) window.clearTimeout(timer)
    }
  }, [])

  const offline = !connected
  const visible = (offline && !dismissed) || showBackOnline
  if (!visible) return null

  const dark = theme === 'dark'
  const accent = offline ? (dark ? '#F87171' : '#DC2626') : dark ? '#34D399' : '#059669'
  const container = dark
    ? offline ? 'rgb(37 18 24 / .94)' : 'rgb(15 36 29 / .94)'
    : offline ? 'rgb(254 242 242 / .97)' : 'rgb(236 253 245 / .97)'
  const content = dark ? '#F8FAFC' : offline ? '#7F1D1D' : '#064E3B'

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[80] flex justify-center px-4 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <div
        className="network-pill pointer-events-auto flex max-w-[380px] items-center gap-2.5 rounded-full py-1.5 pl-3 pr-2 shadow-lg backdrop-blur"
        role="status"
        style={{ background: container, border: `1px solid ${accent}${dark ? '73' : '59'}`, color: content }}
      >
        <span
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full"
          style={{ background: `${accent}29`, color: accent }}
        >
          {offline ? <WifiOff size={16} /> : <Wifi size={16} />}
        </span>
        <span className="truncate text-[12.5px] font-semibold">
          {offline
            ? tr(language, 'No internet connection', 'ইন্টারনেট সংযোগ বিচ্ছিন্ন')
            : tr(language, 'Back online', 'ইন্টারনেট সংযোগ ফিরে এসেছে')}
        </span>
        {offline && (
          <button
            aria-label={tr(language, 'Dismiss', 'বন্ধ করুন')}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full opacity-70 transition hover:opacity-100"
            onClick={() => setDismissed(true)}
            type="button"
          >
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  )
}

/** AppDesignComponents.kt AppShimmerBox: 1250ms sweep, exact base/highlight. */
export function ShimmerBox({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`shimmer-box ${className}`} />
}

export function ListLoadingSkeleton({ itemCount = 5, showHeaderBanner = false }: { itemCount?: number; showHeaderBanner?: boolean }) {
  return (
    <div className="space-y-3 px-1 py-3" role="status" aria-label="Loading">
      {showHeaderBanner && <ShimmerBox className="h-[108px] rounded-[20px]" />}
      {Array.from({ length: itemCount }, (_, index) => (
        <div className="surface flex items-center gap-3 rounded-[18px] p-3.5" key={index}>
          <ShimmerBox className="h-12 w-12 shrink-0 rounded-[14px]" />
          <div className="flex-1 space-y-2">
            <ShimmerBox className="h-[15px] w-[72%] rounded-md" />
            <ShimmerBox className="h-[11px] w-[46%] rounded-md" />
          </div>
          <ShimmerBox className="h-7 w-7 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  )
}

export function GridLoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 px-1 py-3" role="status" aria-label="Loading">
      <ShimmerBox className="h-[84px] rounded-[20px]" />
      {Array.from({ length: rows }, (_, row) => (
        <div className="grid grid-cols-2 gap-3" key={row}>
          {[0, 1].map((col) => (
            <div className="surface space-y-2.5 rounded-[18px] p-3.5" key={col}>
              <ShimmerBox className="h-11 w-11 rounded-xl" />
              <ShimmerBox className="h-[15px] w-4/5 rounded-md" />
              <ShimmerBox className="h-[11px] w-1/2 rounded-md" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export function ReportLoadingSkeleton() {
  return (
    <div className="space-y-3.5 px-1 py-4" role="status" aria-label="Loading">
      <ShimmerBox className="h-[168px] rounded-[24px]" />
      <div className="grid grid-cols-2 gap-3">
        <ShimmerBox className="h-[92px] rounded-[18px]" />
        <ShimmerBox className="h-[92px] rounded-[18px]" />
      </div>
      <ShimmerBox className="h-[180px] rounded-[20px]" />
      <ShimmerBox className="h-[78px] rounded-[18px]" />
      <ShimmerBox className="h-[78px] rounded-[18px]" />
    </div>
  )
}

export function ProfileLoadingSkeleton() {
  return (
    <div className="mx-auto max-w-xl space-y-4 px-1 py-4" role="status" aria-label="Loading">
      <div className="surface flex flex-col items-center gap-3 rounded-[26px] p-5">
        <ShimmerBox className="h-[92px] w-[92px] rounded-full" />
        <ShimmerBox className="h-5 w-[55%] rounded-lg" />
        <ShimmerBox className="h-3.5 w-[35%] rounded-lg" />
        <div className="grid w-full grid-cols-3 gap-2.5 pt-1">
          <ShimmerBox className="h-[58px] rounded-[14px]" />
          <ShimmerBox className="h-[58px] rounded-[14px]" />
          <ShimmerBox className="h-[58px] rounded-[14px]" />
        </div>
      </div>
      <ShimmerBox className="h-[152px] rounded-[18px]" />
      <ShimmerBox className="h-[74px] rounded-2xl" />
      <ShimmerBox className="h-[74px] rounded-2xl" />
      <ShimmerBox className="h-[74px] rounded-2xl" />
    </div>
  )
}

/** Page-matched skeletons: layout-shaped shimmer so tab switches never flash blank. */
export function HomeLoadingSkeleton() {
  return (
    <div className="skeleton-fade space-y-4 px-1 py-3" role="status" aria-label="Loading">
      <ShimmerBox className="h-[150px] rounded-[24px] sm:h-[170px]" />
      <ShimmerBox className="h-[120px] rounded-[24px]" />
      <div className="grid grid-cols-2 gap-3"><ShimmerBox className="h-[104px] rounded-[20px]" /><ShimmerBox className="h-[104px] rounded-[20px]" /></div>
      <ShimmerBox className="h-[180px] rounded-[24px]" />
    </div>
  )
}
export function CoursesLoadingSkeleton() {
  return (
    <div className="skeleton-fade space-y-4 px-1 py-3" role="status" aria-label="Loading">
      <ShimmerBox className="h-[140px] rounded-[24px]" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0,1,2,3].map(i=><div className="surface space-y-2.5 rounded-[20px] p-4" key={i}><ShimmerBox className="h-12 w-12 rounded-2xl" /><ShimmerBox className="h-4 w-4/5 rounded-md" /><ShimmerBox className="h-3 w-1/2 rounded-md" /></div>)}</div>
      <ShimmerBox className="h-[92px] rounded-[20px]" /><ShimmerBox className="h-[92px] rounded-[20px]" />
    </div>
  )
}
export function LibraryLoadingSkeleton() {
  return (
    <div className="skeleton-fade space-y-4 px-1 py-3" role="status" aria-label="Loading">
      <ShimmerBox className="h-[110px] rounded-[24px]" />
      <ShimmerBox className="h-12 rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{[0,1,2,3,4,5].map(i=><div className="surface space-y-2.5 rounded-[20px] p-3.5" key={i}><ShimmerBox className="h-[110px] rounded-2xl" /><ShimmerBox className="h-4 w-4/5 rounded-md" /><ShimmerBox className="h-3 w-1/2 rounded-md" /></div>)}</div>
    </div>
  )
}
export function PanelLoadingSkeleton({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="skeleton-fade space-y-4 px-1 py-3" role="status" aria-label={label}>
      <ShimmerBox className="h-[120px] rounded-[24px]" />
      <ShimmerBox className="h-6 w-2/3 rounded-lg" />
      {[0,1,2].map(i=><div className="surface flex items-center gap-3 rounded-[20px] p-4" key={i}><ShimmerBox className="h-12 w-12 shrink-0 rounded-2xl" /><div className="flex-1 space-y-2"><ShimmerBox className="h-4 w-[72%] rounded-md" /><ShimmerBox className="h-3 w-[46%] rounded-md" /></div></div>)}
    </div>
  )
}
export function ChartLoadingSkeleton() {
  return (
    <div className="skeleton-fade mt-6" role="status" aria-label="Loading">
      <ShimmerBox className="h-44 w-full rounded-[20px]" />
      <div className="mt-3 flex justify-between gap-3">{[0,1,2,3,4].map(i=><ShimmerBox className="h-3 flex-1 rounded-md" key={i} />)}</div>
    </div>
  )
}
