import { Suspense, lazy, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Info,
  KeyRound,
  Lock,
  MailCheck,
  Pencil,
  ShieldCheck,
  X,
  GraduationCap,
  Home,
  Library,
  LogOut,
  Moon,
  PlayCircle,
  Settings,
  Sun,
  Trophy,
  UserRound,
} from 'lucide-react'
import {
  ApiError,
  GET_PROFILE_QUERY,
  SET_PIN_MUTATION,
  formatPhone,
  normalizeDigits,
  shikhoApi,
} from './lib/api'
import { tr, usePreferences } from './lib/preferences'
import { initOneSignal, logoutOneSignal } from './lib/onesignal'
import { formatAvatarUrl } from './lib/avatar'
import { clearAccountDatabase } from './lib/db'
const HomePage = lazy(() => import('./pages/HomePage'))
const CoursesPage = lazy(() => import('./pages/CoursesPage'))
const LibraryPage = lazy(() => import('./pages/LibraryPage'))
const ReportPage = lazy(() => import('./pages/ReportPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
import ErrorBoundary from './components/ErrorBoundary'
import DeviceAccessGate from './components/DeviceAccessGate'
import { AuthSuccessBadge, DigitBoxes, SessionExpiredDialog, toBengaliDigits } from './components/AuthFoundation'
import AppUpdateBanner from './components/AppUpdateBanner'
import {
  CoursesLoadingSkeleton,
  HomeLoadingSkeleton,
  LibraryLoadingSkeleton,
  ListLoadingSkeleton,
  NetworkStatusBanner,
  ProfileLoadingSkeleton,
  ReportLoadingSkeleton,
  SplashOverlay,
} from './components/ShellFoundation'
import {
  consumeDeepLinkSearchParams,
  lessonHash,
  liveHash,
  loadLessonOpenContext,
  modelTestHash,
  navigateHash,
  parseHashRoute,
  routineHash,
  saveLessonOpenContext,
  tabHash,
  type AppTab,
  type LessonOpenContext,
} from './lib/deepLinks'
import { isLessonExamExact, isLessonLiveNow } from './lib/liveClass'
import { isModelTestLesson } from './lib/modelTest'
import { clearCourseCommerceCache } from './lib/courses'
import { fireDueBrowserReminders, loadSavedRoutineLessons } from './lib/classReminders'
import type { StudentLessonItem } from './lib/lessons'
import { clearLessonCaches } from './lib/lessons'

type AuthStep = 'phone' | 'pin' | 'otp' | 'set-pin' | 'reset-success'
type Tab = AppTab

interface ProfileData {
  profile?: {
    id?: string
    first_name?: string
    last_name?: string
    avatar?: string
    study_group?: string
    passing_year?: string
    class?: { code?: string; display?: string }
    school?: { id?: string; name?: string }
    user?: { phone?: string; email?: string }
  }
}

function errorMessage(error: unknown, language: 'bn' | 'en'): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return tr(language, 'Network error. Please try again.', 'নেটওয়ার্ক সমস্যা হয়েছে, আবার চেষ্টা করুন।')
}

const MAXBIRD_LOGO_URL = 'https://maxbird.pages.dev/logo.png'

function BrandLogo({ sizeClass, iconSize }: { sizeClass: string; iconSize: number }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <GraduationCap size={iconSize} />
  return (
    <img
      alt="MaxBird"
      className={`${sizeClass} h-full w-full object-cover`}
      decoding="async"
      onError={() => setFailed(true)}
      src={MAXBIRD_LOGO_URL}
    />
  )
}

function BrandMark() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-11 w-11 shrink-0 overflow-hidden place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] via-[#00B4D8] to-[#8B5CF6] text-white shadow-lg shadow-sky-500/25">
        <BrandLogo iconSize={24} sizeClass="rounded-2xl" />
      </div>
      <div>
        <div className="font-display text-xl font-extrabold tracking-tight">
          Max<span className="text-[#D97706] dark:text-[#F6C86E]">Bird</span>
        </div>
        <div className="muted text-xs">Smart Digital Classroom</div>
      </div>
    </div>
  )
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: () => void }) {
  const { language, theme, toggleTheme } = usePreferences()
  const [step, setStep] = useState<AuthStep>('phone')
  const [phoneInput, setPhoneInput] = useState('')
  const [phone, setPhone] = useState('')
  const [authType, setAuthType] = useState('signup')
  const [otp, setOtp] = useState('')
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [, setIsSignup] = useState(false)
  const [lastVerifiedOtp, setLastVerifiedOtp] = useState('')
  const [message, setMessage] = useState('')
  // AuthViewModel OTP cooldown state (default 120s, server next_otp_in_seconds).
  const [otpRemainingSeconds, setOtpRemainingSeconds] = useState(120)
  const [hasRateLimitPendingOtp, setHasRateLimitPendingOtp] = useState(false)
  const [lastOtpPhone, setLastOtpPhone] = useState('')
  const [lastOtpAuthType, setLastOtpAuthType] = useState('signup')
  const [sendingOtp, setSendingOtp] = useState(false)
  const [shakeKey, setShakeKey] = useState(0)

  useEffect(() => {
    if (step !== 'otp' || otpRemainingSeconds <= 0) return
    const timer = window.setInterval(
      () => setOtpRemainingSeconds((current) => Math.max(0, current - 1)),
      1000,
    )
    return () => window.clearInterval(timer)
  }, [step, otpRemainingSeconds > 0])

  const serverErrorParts = (error: unknown): { message?: string; nextOtp?: number } => {
    if (!(error instanceof ApiError)) return {}
    const payload = error.payload as
      | { error?: string; message?: string; next_otp_in_seconds?: number }
      | null
    const nextOtp =
      typeof payload?.next_otp_in_seconds === 'number' && payload.next_otp_in_seconds >= 0
        ? payload.next_otp_in_seconds
        : undefined
    return { message: payload?.error || payload?.message || undefined, nextOtp }
  }

  const sendSms = async (targetPhone: string, targetAuthType: string) => {
    setLastOtpPhone(targetPhone)
    setLastOtpAuthType(targetAuthType)
    setSendingOtp(true)
    try {
      const response = await shikhoApi.sendSms(targetPhone, targetAuthType)
      if (response.code === 200 || response.code === 201) {
        setOtpRemainingSeconds(response.next_otp_in_seconds ?? 120)
        setHasRateLimitPendingOtp(false)
        setPhone(targetPhone)
        setAuthType(targetAuthType)
        setMessage('')
        setStep('otp')
        return
      }
      if (typeof response.next_otp_in_seconds === 'number' && response.next_otp_in_seconds >= 0) {
        setOtpRemainingSeconds(response.next_otp_in_seconds)
      }
      if (response.code === 429 || (response.next_otp_in_seconds ?? 0) > 0) {
        setHasRateLimitPendingOtp(true)
      }
      throw new Error(
        response.error ||
          response.message ||
          tr(language, 'Could not send OTP. Please try again shortly.', 'ওটিপি পাঠানো যায়নি। একটু পর আবার চেষ্টা করুন।'),
      )
    } catch (error) {
      if (error instanceof ApiError) {
        const { message: serverMessage, nextOtp } = serverErrorParts(error)
        if (nextOtp !== undefined) setOtpRemainingSeconds(nextOtp)
        if (error.status === 429 || (nextOtp ?? 0) > 0) setHasRateLimitPendingOtp(true)
        throw new Error(
          serverMessage ||
            tr(
              language,
              `Could not send OTP (HTTP ${error.status})`,
              `ওটিপি পাঠানো যায়নি (HTTP ${error.status})`,
            ),
        )
      }
      throw error
    } finally {
      setSendingOtp(false)
    }
  }

  // AuthViewModel.proceedToOtpDuringCooldown()
  const proceedToOtpDuringCooldown = () => {
    const target = formatPhone(phoneInput) || lastOtpPhone
    if (target.length === 13 && target.startsWith('8801')) {
      setPhone(target)
      setAuthType(lastOtpPhone === target ? lastOtpAuthType : 'signup')
      setHasRateLimitPendingOtp(false)
      setMessage('')
      setStep('otp')
    }
  }

  const checkUser = useMutation({
    mutationFn: async () => {
      const formattedPhone = formatPhone(phoneInput)
      if (formattedPhone.length !== 13 || !formattedPhone.startsWith('8801')) {
        throw new Error(
          tr(
            language,
            'Enter a valid 11-digit mobile number (e.g. 017...)',
            'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017...)',
          ),
        )
      }
      setHasRateLimitPendingOtp(false)

      try {
        const response = await shikhoApi.checkUser(formattedPhone)
        if (response.code === 200 && response.pin_exist === true) {
          setPhone(formattedPhone)
          setMessage('')
          setStep('pin')
        } else if (response.code === 200 && response.pin_exist !== true) {
          await sendSms(formattedPhone, 'login')
        } else {
          await sendSms(formattedPhone, 'signup')
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          await sendSms(formattedPhone, 'signup')
          return
        }
        if (error instanceof ApiError) {
          throw new Error(serverErrorParts(error).message || `API Error: ${error.status}`)
        }
        throw error
      }
    },
    onError: (error) => setMessage(errorMessage(error, language)),
  })

  const submitPin = useMutation({
    mutationFn: async (pinValue?: string) => {
      const cleanPin = normalizeDigits(pinValue ?? pin).replace(/\D/g, '')
      if (cleanPin.length !== 6) {
        throw new Error(tr(language, 'Enter your 6-digit PIN.', 'আপনার ৬ ডিজিটের পিন দিন।'))
      }
      let response
      try {
        response = await shikhoApi.login(phone, cleanPin)
      } catch (error) {
        if (error instanceof ApiError) {
          throw new Error(
            serverErrorParts(error).message ||
              tr(language, 'Incorrect PIN. Please try again.', 'ভুল পিন দিয়েছেন, আবার চেষ্টা করুন।'),
          )
        }
        throw new Error(
          tr(language, 'Login failed. Please try again.', 'লগইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।'),
        )
      }
      if (!response.authenticated) {
        throw new Error(
          response.error ||
            response.message ||
            tr(language, 'Incorrect PIN. Please try again.', 'ভুল পিন দিয়েছেন, আবার চেষ্টা করুন।'),
        )
      }
    },
    onSuccess: onAuthenticated,
    onError: (error) => { setMessage(errorMessage(error, language)); setShakeKey((k) => k + 1) },
  })

  const submitOtp = useMutation({
    mutationFn: async (otpValue?: string) => {
      const cleanOtp = normalizeDigits(otpValue ?? otp).replace(/\D/g, '')
      if (cleanOtp.length !== 4) {
        throw new Error(tr(language, 'Enter a valid 4-digit OTP', '৪ সংখ্যার সঠিক OTP দিন'))
      }

      let verifyResponse
      try {
        verifyResponse = await shikhoApi.verifyOtp(phone, cleanOtp)
      } catch (error) {
        if (error instanceof ApiError) {
          throw new Error(
            serverErrorParts(error).message ||
              tr(
                language,
                'OTP verification failed. Please enter a valid OTP.',
                'OTP ভেরিফিকেশন ব্যর্থ হয়েছে। সঠিক OTP দিন।',
              ),
          )
        }
        throw new Error(
          tr(
            language,
            'OTP verification failed. Please try again.',
            'OTP ভেরিফিকেশন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।',
          ),
        )
      }
      if (verifyResponse.code !== 200 && verifyResponse.code !== 201) {
        throw new Error(
          verifyResponse.error ||
            verifyResponse.message ||
            tr(language, 'Please enter a valid OTP', 'সঠিক OTP প্রদান করুন'),
        )
      }

      setLastVerifiedOtp(cleanOtp)
      const signupFlow = authType.toLowerCase() === 'signup'
      setIsSignup(signupFlow)

      // Android AuthViewModel.submitOtp() order:
      // signup flow: signup first, login fallback.
      // login flow: login first, signup fallback.
      let authenticated = false
      if (signupFlow) {
        try {
          authenticated = (await shikhoApi.signup(phone, cleanOtp)).authenticated === true
        } catch {
          authenticated = false
        }
        if (!authenticated) {
          try {
            authenticated = (await shikhoApi.login(phone, cleanOtp)).authenticated === true
          } catch {
            authenticated = false
          }
        }
      } else {
        try {
          authenticated = (await shikhoApi.login(phone, cleanOtp)).authenticated === true
        } catch {
          authenticated = false
        }
        if (!authenticated) {
          try {
            authenticated = (await shikhoApi.signup(phone, cleanOtp)).authenticated === true
          } catch {
            authenticated = false
          }
        }
      }

      setMessage('')
      setStep('set-pin')
      return authenticated
    },
    onError: (error) => { setMessage(errorMessage(error, language)); setShakeKey((k) => k + 1) },
  })

  const setPinMutation = useMutation({
    mutationFn: async () => {
      const cleanPin = normalizeDigits(pin).replace(/\D/g, '')
      if (cleanPin.length !== 6) {
        throw new Error(tr(language, 'PIN must be 6 digits', 'পিন অবশ্যই ৬ ডিজিটের হতে হবে'))
      }
      if (cleanPin !== normalizeDigits(confirmPin).replace(/\D/g, '')) {
        throw new Error(tr(language, 'PINs do not match', 'উভয় পিন একই হতে হবে'))
      }

      const session = await shikhoApi.session()
      if (!session.authenticated && lastVerifiedOtp) {
        // Android deferred signup: first_name Student/শিক্ষার্থী, gender M.
        await shikhoApi.signup(phone, lastVerifiedOtp, cleanPin, {
          first_name: tr(language, 'Student', 'শিক্ষার্থী'),
          gender: 'M',
        }).catch(() => undefined)
      }

      let response
      try {
        response = await shikhoApi.graphql<{ setUserPin?: { message?: string } }>(
          'SetPin',
          SET_PIN_MUTATION,
          { pin: cleanPin },
        )
      } catch (error) {
        // Android AuthViewModel.setPin() HttpException branch.
        if (error instanceof ApiError) {
          throw new Error(
            serverErrorParts(error).message ||
              tr(language, `Could not set PIN (HTTP ${error.status})`, `পিন সেট করা যায়নি (HTTP ${error.status})`),
          )
        }
        throw new Error(
          error instanceof Error && error.message
            ? error.message
            : tr(language, 'Could not set PIN', 'পিন সেট করা যায়নি'),
        )
      }
      const responseMessage = response.data?.setUserPin?.message
      const nextSession = await shikhoApi.session()
      if (
        !(responseMessage && responseMessage.toLowerCase().includes('successfully')) &&
        !nextSession.authenticated
      ) {
        throw new Error(
          responseMessage ||
            tr(language, 'Could not set PIN. Please try again.', 'পিন সেট করা যায়নি। আবার চেষ্টা করুন।'),
        )
      }
      // Android setPin() auto-logs-out and clears the session on success;
      // ResetSuccess then routes to PIN login, not straight home.
      await shikhoApi.logout().catch(() => undefined)
    },
    onSuccess: () => {
      // Session already logged out/cleared above (Android clearSession,
      // justSignedUp preserved server/device-side); drop the PIN/OTP from
      // memory too, then ResetSuccess -> PIN login. No straight-to-home.
      setPin('')
      setConfirmPin('')
      setOtp('')
      setLastVerifiedOtp('')
      setMessage('')
      setStep('reset-success')
    },
    onError: (error) => { setMessage(errorMessage(error, language)); setShakeKey((k) => k + 1) },
  })

  const busy =
    sendingOtp ||
    checkUser.isPending ||
    submitPin.isPending ||
    submitOtp.isPending ||
    setPinMutation.isPending

  const phoneDigits = phoneInput.length
  const phoneComplete = phoneDigits === 11
  const phoneBorder = message && step === 'phone'
    ? 'var(--error)'
    : phoneComplete
      ? '#059669'
      : phoneDigits > 0
        ? 'var(--primary)'
        : 'var(--border)'
  const backToPhone = () => {
    setStep('phone')
    setMessage('')
    setOtp('')
    setPin('')
    setConfirmPin('')
  }
  const stepTitle =
    step === 'phone'
      ? tr(language, 'Phone Number', 'মোবাইল নম্বর')
      : step === 'pin'
        ? tr(language, 'Enter PIN', 'পিন লিখুন')
        : step === 'otp'
          ? authType.toLowerCase() === 'login'
            ? tr(language, 'Reset PIN', 'পিন রিসেট')
            : tr(language, 'Verify Phone', 'নম্বর ভেরিফাই')
          : step === 'set-pin'
            ? tr(language, 'Set New PIN', 'নতুন পিন সেট করুন')
            : tr(language, 'All Set!', 'অভিনন্দন!')
  const stepSubtitle =
    step === 'phone'
      ? tr(language, 'Enter your 11-digit number to log in or sign up', 'লগইন বা নতুন অ্যাকাউন্টে ১১ ডিজিটের নম্বর দিন')
      : step === 'pin'
        ? tr(language, 'Enter your 6-digit account PIN', 'আপনার ৬ ডিজিটের পিন দিন')
        : step === 'otp'
          ? tr(language, `An OTP has been sent to ${phone}`, `আপনার ${phone} নম্বরে OTP পাঠানো হয়েছে`)
          : step === 'set-pin'
            ? tr(language, 'Create a 6-digit PIN to secure your account', 'অ্যাকাউন্টের নিরাপত্তায় ৬ ডিজিটের নতুন পিন দিন')
            : tr(language, 'Your account is ready. Log in with your PIN to continue.', 'আপনার অ্যাকাউন্ট প্রস্তুত। পিন দিয়ে লগইন করে এগিয়ে যান।')

  return (
    <main className="relative min-h-screen overflow-hidden px-4 py-6 sm:px-8">
      <div aria-hidden="true" className="auth-aurora auth-blob-a" />
      <div aria-hidden="true" className="auth-aurora auth-blob-b" />
      <div aria-hidden="true" className="auth-aurora auth-blob-c" />

      <div className="relative mx-auto flex min-h-[calc(100vh-3rem)] max-w-6xl flex-col">
        <header className="auth-enter-down flex items-center justify-between">
          <BrandMark />
          <button className="ghost-btn flex items-center gap-2" onClick={toggleTheme} type="button">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            {theme === 'dark' ? tr(language, 'Light', 'লাইট') : tr(language, 'Dark', 'ডার্ক')}
          </button>
        </header>

        <section className="grid flex-1 items-center gap-8 py-6 sm:py-10 lg:gap-12 lg:py-12 lg:grid-cols-[1.1fr_.9fr]">
          <div className="auth-enter-down">
            <div className="auth-logo-float mb-6 grid h-[82px] w-[82px] overflow-hidden place-items-center rounded-3xl bg-gradient-to-br from-[#1E293B] to-[#0F172A] text-white shadow-2xl ring-1 ring-white/15 dark:from-[#1E293B] dark:to-[#0F172A]">
              <BrandLogo iconSize={48} sizeClass="rounded-3xl" />
            </div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-400/10 px-4 py-2 text-[11px] font-semibold text-sky-600 dark:text-sky-300">
              <ShieldCheck size={13} />
              {tr(language, 'Smart Learning Platform', 'স্মার্ট লার্নিং প্ল্যাটফর্ম')}
            </div>
            <h1 className="type-display-lg bg-gradient-to-r from-[#0284C7] to-[#0EA5E9] bg-clip-text text-transparent dark:from-[#38BDF8] dark:to-[#22D3EE]">
              MaxBird
            </h1>
            <p className="muted type-title-sm mt-2">
              {tr(language, 'Your Digital Learning Academy', 'সহজ ও আনন্দদায়ক ডিজিটাল একাডেমি')}
            </p>
            <div className="mt-6 grid max-w-xl grid-cols-3 gap-2.5 sm:mt-8 sm:gap-3">
              {[
                [BookOpen, tr(language, 'Courses', 'কোর্স')],
                [PlayCircle, tr(language, 'Lessons', 'লেসন')],
                [Trophy, tr(language, 'Practice', 'প্র্যাকটিস')],
              ].map(([Icon, label]) => {
                const ItemIcon = Icon as typeof BookOpen
                return (
                  <div className="surface rounded-2xl p-3 text-center sm:rounded-3xl sm:p-4 sm:text-left shadow-sm transition hover:-translate-y-1 hover:shadow-xl" key={label as string}>
                    <ItemIcon className="text-[#0284C7] dark:text-[#38BDF8]" />
                    <div className="mt-3 font-bold">{label as string}</div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="surface auth-enter-up relative rounded-[30px] p-6 shadow-2xl shadow-sky-950/10 sm:p-8">
            {(step === 'pin' || step === 'otp' || step === 'set-pin') && (
              <button
                aria-label={tr(language, 'Back', 'পেছনে')}
                className="ghost-btn absolute left-4 top-4 grid h-10 w-10 place-items-center !rounded-full !p-0"
                onClick={backToPhone}
                type="button"
              >
                <ArrowLeft size={19} />
              </button>
            )}
            <div className="text-center">
              {step === 'otp' && (
                <div className="mx-auto mb-4 grid h-[72px] w-[72px] place-items-center rounded-full border border-[#C084FC]/40 bg-[#A855F7]/15 text-[#C084FC]">
                  <MailCheck size={32} />
                </div>
              )}
              {step === 'pin' && (
                <div className="mx-auto mb-4 grid h-[72px] w-[72px] place-items-center rounded-full border border-[#38BDF8]/40 bg-[#0284C7]/15 text-[#38BDF8]">
                  <Lock size={32} />
                </div>
              )}
              {step === 'set-pin' && (
                <div
                  aria-hidden="true"
                  className="mx-auto mb-4 grid h-[72px] w-[72px] place-items-center rounded-full border border-[#34D399]/40 bg-[#10B981]/15 text-[#059669] dark:text-[#34D399]"
                >
                  <KeyRound size={32} />
                </div>
              )}
              {step === 'reset-success' && (
                <div className="mb-5">
                  <AuthSuccessBadge label={tr(language, 'Success', 'সফল')} />
                </div>
              )}
              <h2
                className={
                  step === 'reset-success'
                    ? 'text-[26px] font-extrabold leading-8'
                    : step === 'set-pin'
                      ? 'text-2xl font-bold leading-8'
                      : 'type-headline-md'
                }
              >
                {stepTitle}
              </h2>
              {stepSubtitle && <p className="muted type-body-md mt-2">{stepSubtitle}</p>}
            </div>

            {message && step !== 'set-pin' && (
              <div
                className="mt-5 rounded-xl border px-4 py-3 text-sm font-semibold"
                id="auth-error"
                role="alert"
                style={{
                  background: 'color-mix(in srgb, var(--error-container) 55%, transparent)',
                  borderColor: 'color-mix(in srgb, var(--error) 50%, transparent)',
                  color: 'var(--error)',
                }}
              >
                {message}
                {step === 'phone' && hasRateLimitPendingOtp && phoneInput.length >= 10 && (
                  <button
                    className="mt-2 block font-bold text-[#0284C7] dark:text-[#38BDF8]"
                    disabled={busy}
                    onClick={proceedToOtpDuringCooldown}
                    type="button"
                  >
                    {tr(language, 'Already have an OTP? Enter OTP →', 'ইতিমধ্যে OTP পেয়েছেন? ওটিপি দিন →')}
                  </button>
                )}
              </div>
            )}

            <div className="mt-6 space-y-4">
              {step === 'phone' && (
                <>
                  <div>
                    <label className="sr-only" htmlFor="auth-phone">
                      {tr(language, 'Phone Number', 'মোবাইল নম্বর')}
                    </label>
                    <div
                      className="flex h-[58px] items-stretch overflow-hidden rounded-[18px] border bg-[var(--surface-2)] transition"
                      style={{ borderColor: phoneBorder, borderWidth: phoneDigits > 0 || message ? 1.8 : 1 }}
                    >
                      <div className="flex items-center gap-1.5 bg-[var(--surface-3)] px-3 font-mono text-sm font-extrabold">
                        <span aria-hidden="true">🇧🇩</span>+880
                      </div>
                      <input
                        aria-describedby={message ? 'auth-error' : undefined}
                        aria-invalid={Boolean(message) || undefined}
                        autoComplete="tel"
                        className="min-w-0 flex-1 bg-transparent px-3 font-mono text-[17px] font-bold tracking-[1.2px] outline-none"
                        enterKeyHint="done"
                        id="auth-phone"
                        inputMode="tel"
                        name="tel"
                        onChange={(event) => {
                          let sanitized = normalizeDigits(event.target.value).replace(/\D/g, '')
                          if (sanitized.startsWith('8801') && sanitized.length > 11) {
                            sanitized = sanitized.slice(2)
                          }
                          if (sanitized.length <= 11) {
                            setPhoneInput(sanitized)
                            setMessage('')
                          }
                        }}
                        onKeyDown={(event) => event.key === 'Enter' && !busy && phoneDigits >= 10 && checkUser.mutate()}
                        placeholder={tr(language, '01XXXXXXXXX', '০১XXXXXXXXX')}
                        value={phoneInput}
                      />
                      {phoneComplete ? (
                        <span aria-label={tr(language, 'Complete', 'সম্পূর্ণ')} className="grid w-11 place-items-center text-emerald-600 dark:text-emerald-400">
                          <Check size={18} />
                        </span>
                      ) : phoneDigits > 0 ? (
                        <button
                          aria-label={tr(language, 'Clear', 'মুছুন')}
                          className="muted grid w-11 place-items-center"
                          onClick={() => setPhoneInput('')}
                          type="button"
                        >
                          <X size={18} />
                        </button>
                      ) : (
                        <span className="w-2" />
                      )}
                    </div>
                    <div aria-hidden="true" className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--surface-3)]">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${(phoneDigits / 11) * 100}%`, background: phoneBorder }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] font-semibold">
                      <span style={{ color: phoneBorder }}>
                        {phoneComplete
                          ? tr(language, '✓ Number complete', '✓ নম্বরটি সম্পূর্ণ হয়েছে')
                          : phoneDigits > 0
                            ? tr(language, `${11 - phoneDigits} digits remaining`, `আরও ${toBengaliDigits(11 - phoneDigits)} ডিজিট বাকি`)
                            : tr(language, 'Bangladesh mobile number', 'বাংলাদেশি মোবাইল নম্বর')}
                      </span>
                      <span style={{ color: phoneBorder }}>{toBengaliDigits(phoneDigits)}/১১</span>
                    </div>
                  </div>
                  <button
                    className="primary-btn flex items-center justify-center gap-2"
                    disabled={busy || phoneDigits < 10}
                    onClick={() => checkUser.mutate()}
                    type="button"
                  >
                    {busy ? (
                      <>
                        <span className="auth-spinner" />
                        {tr(language, 'Verifying...', 'যাচাই করা হচ্ছে...')}
                      </>
                    ) : (
                      <>
                        {tr(language, 'Continue', 'এগিয়ে যান')}
                        <ArrowRight size={19} />
                      </>
                    )}
                  </button>
                  <div className="flex gap-3 rounded-2xl border border-sky-400/25 bg-sky-400/10 p-3 text-[11.5px] leading-5">
                    <Info className="mt-0.5 shrink-0 text-[#0284C7] dark:text-[#38BDF8]" size={15} />
                    <span>
                      {tr(
                        language,
                        'For new accounts, you can set up your name and institution after OTP verification.',
                        'নতুন অ্যাকাউন্ট হলে OTP ভেরিফিকেশনের পর নাম ও প্রতিষ্ঠানের তথ্য দিয়ে অ্যাকাউন্ট সম্পন্ন করতে পারবেন।',
                      )}
                    </span>
                  </div>
                  <p className="muted flex items-center justify-center gap-2 rounded-[14px] bg-[var(--surface-2)] p-3 text-center text-[11px] leading-4">
                    <ShieldCheck className="shrink-0 text-[#0284C7] dark:text-[#38BDF8]" size={15} />
                    {tr(language, "By continuing, you agree to MaxBird's Terms & Privacy Policy.", 'এগিয়ে যাওয়ার মাধ্যমে আপনি MaxBird-এর শর্তাবলী ও গোপনীয়তা নীতি মেনে নিচ্ছেন।')}
                  </p>
                </>
              )}

              {step === 'pin' && (
                <>
                  <DigitBoxes
                    autoComplete="current-password"
                    describedBy={message ? 'auth-error' : undefined}
                    invalid={Boolean(message)}
                    label={tr(language, 'Enter your 6-digit account PIN', 'আপনার ৬ ডিজিটের পিন দিন')}
                    length={6}
                    name="current-password"
                    onChange={(next) => {
                      setPin(next)
                      setMessage('')
                    }}
                    onComplete={(next) => !busy && submitPin.mutate(next)}
                    onEnter={() => !busy && submitPin.mutate(undefined)}
                    password
                    shakeKey={shakeKey}
                    value={pin}
                  />
                  <button
                    className="w-full text-sm font-bold text-[#0284C7] dark:text-[#38BDF8]"
                    disabled={busy}
                    onClick={async () => {
                      setMessage('')
                      try {
                        await sendSms(phone, 'login')
                      } catch (error) {
                        setMessage(errorMessage(error, language))
                      }
                    }}
                    type="button"
                  >
                    {tr(language, 'Forgot PIN?', 'পিন ভুলে গেছেন?')}
                  </button>
                  {busy && (
                    <div className="flex justify-center" role="status">
                      <span className="auth-spinner !border-sky-400/30 !border-t-[#38BDF8]" />
                    </div>
                  )}
                </>
              )}

              {step === 'set-pin' && (
                <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface-2)] p-5 shadow-sm">
                  <div className="mb-2 flex items-center justify-between">
                    <label className="text-[13px] font-bold" htmlFor="new-pin">
                      {tr(language, 'New PIN', 'নতুন পিন')}
                    </label>
                    <span aria-hidden="true" className="muted text-[11px] font-semibold">
                      {language === 'bn' ? `${toBengaliDigits(pin.length)}/৬` : `${pin.length}/6`}
                    </span>
                  </div>
                  <DigitBoxes
                    accent="emerald"
                    autoComplete="new-password"
                    describedBy={message ? 'auth-error' : undefined}
                    id="new-pin"
                    invalid={Boolean(message)}
                    label={tr(language, 'New PIN', 'নতুন পিন')}
                    length={6}
                    name="new-password"
                    onChange={(next) => {
                      setPin(next)
                      setMessage('')
                    }}
                    onComplete={() => document.getElementById('confirm-pin')?.focus()}
                    onEnter={() => document.getElementById('confirm-pin')?.focus()}
                    password
                    value={pin}
                  />
                  <div className="mb-2 mt-5 flex items-center justify-between">
                    <label className="text-[13px] font-bold" htmlFor="confirm-pin">
                      {tr(language, 'Confirm PIN', 'পিন নিশ্চিত করুন')}
                    </label>
                    <span aria-hidden="true" className="muted text-[11px] font-semibold">
                      {language === 'bn' ? `${toBengaliDigits(confirmPin.length)}/৬` : `${confirmPin.length}/6`}
                    </span>
                  </div>
                  <DigitBoxes
                    accent="emerald"
                    autoComplete="new-password"
                    autoFocus={false}
                    describedBy={message ? 'auth-error' : undefined}
                    id="confirm-pin"
                    invalid={Boolean(message)}
                    label={tr(language, 'Confirm PIN', 'পিন নিশ্চিত করুন')}
                    length={6}
                    name="confirm-password"
                    onChange={(next) => {
                      setConfirmPin(next)
                      setMessage('')
                    }}
                    onEnter={() =>
                      !busy && pin.length === 6 && confirmPin.length === 6 && setPinMutation.mutate()
                    }
                    password
                    shakeKey={shakeKey}
                    value={confirmPin}
                  />
                  {message && (
                    <p
                      className="mt-3 text-center text-[13px] font-semibold"
                      id="auth-error"
                      role="alert"
                      style={{ color: 'var(--error)' }}
                    >
                      {message}
                    </p>
                  )}
                  <button
                    aria-busy={setPinMutation.isPending || undefined}
                    className="auth-save-pin-btn mt-6"
                    disabled={busy || pin.length !== 6 || confirmPin.length !== 6}
                    onClick={() => setPinMutation.mutate()}
                    type="button"
                  >
                    {setPinMutation.isPending ? (
                      <span className="auth-spinner" />
                    ) : (
                      tr(language, 'Save PIN', 'পিন সেভ করুন')
                    )}
                  </button>
                </div>
              )}

              {step === 'otp' && (
                <>
                  <p className="type-label-lg">{tr(language, 'Enter the 4-digit OTP', '৪ সংখ্যার OTP লিখুন')}</p>
                  <DigitBoxes
                    autoComplete="one-time-code"
                    describedBy={message ? 'auth-error' : undefined}
                    invalid={Boolean(message)}
                    label={tr(language, 'Enter the 4-digit OTP', '৪ সংখ্যার OTP লিখুন')}
                    length={4}
                    name="one-time-code"
                    onChange={(next) => {
                      setOtp(next)
                      setMessage('')
                    }}
                    onComplete={(next) => !busy && submitOtp.mutate(next)}
                    onEnter={() => !busy && submitOtp.mutate(undefined)}
                    shakeKey={shakeKey}
                    value={otp}
                  />
                  <button
                    className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#8B5CF6] px-4 py-3.5 font-bold text-white shadow-lg shadow-purple-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-[#334155] disabled:text-[#94A3B8]"
                    disabled={busy || otp.length !== 4}
                    onClick={() => submitOtp.mutate(undefined)}
                    type="button"
                  >
                    {busy && <span className="auth-spinner" />}
                    {tr(language, 'Verify', 'ভেরিফাই করুন')}
                  </button>
                  <p className="muted text-center text-[13px]">{tr(language, "Didn't receive OTP?", 'OTP পাননি?')}</p>
                  {otpRemainingSeconds > 0 ? (
                    <p aria-live="polite" className="muted text-center text-[13px]">
                      {tr(language, 'You can request a new OTP in:', 'নতুন OTP পাঠাতে অপেক্ষা করুন:')}{' '}
                      <span className="text-[15px] font-bold text-[#EC4899]">
                        {language === 'bn'
                          ? toBengaliDigits(String(Math.floor(otpRemainingSeconds / 60)).padStart(2, '0'))
                          : String(Math.floor(otpRemainingSeconds / 60)).padStart(2, '0')}{' '}
                        :{' '}
                        {language === 'bn'
                          ? toBengaliDigits(String(otpRemainingSeconds % 60).padStart(2, '0'))
                          : String(otpRemainingSeconds % 60).padStart(2, '0')}{' '}
                        {otpRemainingSeconds < 60 ? tr(language, 'sec', 'সেকেন্ড') : tr(language, 'min', 'মিনিট')}
                      </span>
                    </p>
                  ) : (
                    <button
                      className="w-full text-sm font-bold text-[#C084FC]"
                      disabled={busy}
                      onClick={async () => {
                        setMessage('')
                        try {
                          await sendSms(phone, authType)
                        } catch (error) {
                          setMessage(errorMessage(error, language))
                        }
                      }}
                      type="button"
                    >
                      {tr(language, 'Resend OTP', 'পুনরায় OTP পাঠান')}
                    </button>
                  )}
                  <div className="flex items-center justify-between rounded-[18px] border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3">
                    <div>
                      <div className="muted text-xs">{tr(language, 'Wrong phone number?', 'নম্বরটি ভুল?')}</div>
                      <div className="font-bold">{phone.replace(/^88/, '')}</div>
                    </div>
                    <button className="flex items-center gap-1 text-[13px] font-semibold text-[#60A5FA]" onClick={backToPhone} type="button">
                      <Pencil size={16} />
                      {tr(language, 'Change', 'পরিবর্তন')}
                    </button>
                  </div>
                </>
              )}

              {step === 'reset-success' && (
                <button
                  autoFocus
                  className="primary-btn flex h-[52px] items-center justify-center gap-2 text-base"
                  onClick={() => {
                    setPin('')
                    setConfirmPin('')
                    setOtp('')
                    setMessage('')
                    setStep('pin')
                  }}
                  type="button"
                >
                  {tr(language, 'Log In', 'লগইন করুন')}
                  <ArrowRight aria-hidden="true" size={19} />
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </main>
  )
}

function MainApp({
  userId,
  canViewProfiles,
  onLogout,
}: {
  userId: string
  canViewProfiles: boolean
  onLogout: () => void
}) {
  const { language, theme, toggleTheme } = usePreferences()
  const [tab, setTab] = useState<Tab>(() => parseHashRoute(window.location.hash, window.location.search).tab)
  const [showRoutine, setShowRoutine] = useState(
    () => parseHashRoute(window.location.hash, window.location.search).showRoutine,
  )
  const [routeContext, setRouteContext] = useState<LessonOpenContext | null>(() => {
    const route = parseHashRoute(window.location.hash, window.location.search)
    const saved = loadLessonOpenContext()
    if (saved?.lesson?.id && [route.lessonId, route.liveLessonId].includes(saved.lesson.id)) return saved
    if (route.programId || route.subjectCode || route.chapterId || route.lessonId || route.liveClassId || route.modelTestId) {
      return {
        lesson: route.liveClassId
          ? {
              id: route.liveLessonId || route.liveClassId,
              title: route.title,
              subject_name: route.subject,
              content_id: route.liveClassId,
              user_activity_state: 'LIVE',
              live_class: { id: route.liveClassId, is_on_going: true, subject_name: route.subject },
            }
          : route.modelTestId
            ? {
                id: route.lessonId || route.modelTestId,
                content_id: route.modelTestId,
                content_type: 'ModelTest',
                title: route.title,
                user_activity_state: route.userActivityState,
                start_time: route.startTime,
                end_time: route.endTime,
              }
            : route.lessonId
              ? { id: route.lessonId }
              : null,
        programId: route.programId,
        subjectCode: route.subjectCode,
        chapterId: route.chapterId,
        nonce: Date.now(),
      }
    }
    return null
  })

  useEffect(() => {
    const applyRoute = () => {
      const route = parseHashRoute(window.location.hash, window.location.search)
      setTab(route.tab)
      setShowRoutine(route.showRoutine)
      if (route.programId || route.subjectCode || route.chapterId || route.lessonId || route.liveClassId || route.modelTestId) {
        const saved = loadLessonOpenContext()
        if (saved?.lesson?.id && [route.lessonId, route.liveLessonId].includes(saved.lesson.id)) {
          setRouteContext({ ...saved, nonce: Date.now() })
        } else {
          setRouteContext({
            lesson: route.liveClassId
              ? {
                  id: route.liveLessonId || route.liveClassId,
                  title: route.title,
                  subject_name: route.subject,
                  content_id: route.liveClassId,
                  user_activity_state: 'LIVE',
                  live_class: { id: route.liveClassId, is_on_going: true, subject_name: route.subject },
                }
              : route.modelTestId
                ? {
                    id: route.lessonId || route.modelTestId,
                    content_id: route.modelTestId,
                    content_type: 'ModelTest',
                    title: route.title,
                    user_activity_state: route.userActivityState,
                    start_time: route.startTime,
                    end_time: route.endTime,
                  }
                : route.lessonId
                  ? { id: route.lessonId }
                  : null,
            programId: route.programId,
            subjectCode: route.subjectCode,
            chapterId: route.chapterId,
            nonce: Date.now(),
          })
        }
      } else {
        // Plain tab route (e.g. #/courses, #/home): no explicit context,
        // so a stale deep-link context must not re-apply on remount.
        setRouteContext(null)
      }
    }
    window.addEventListener('hashchange', applyRoute)
    return () => window.removeEventListener('hashchange', applyRoute)
  }, [])

  // Notification deep link is consumed once (Android
  // NotificationDeepLinkDispatcher.consumePendingDeepLink): the initial
  // route state above already parsed it, so strip the search params
  // before any later hash navigation re-reads them.
  useEffect(() => {
    consumeDeepLinkSearchParams()
  }, [])

  // Browser class/custom reminders: browsers have no exact-alarm API, so
  // these fire only while a MaxBird tab is open (stated in Notification
  // Settings). Runs app-wide, not only in the settings panel, using the
  // routine Home already fetched, with the Android routine snapshot as
  // the after-reload fallback. Push (OneSignal) is separate.
  const reminderQueryClient = useQueryClient()
  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      const cached = reminderQueryClient
        .getQueryCache()
        .findAll({ queryKey: ['home-weekly-routine'] })
        .filter((query) => Array.isArray(query.state.data) && query.state.data.length)
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]
      const lessons =
        (cached?.state.data as StudentLessonItem[] | undefined) ?? loadSavedRoutineLessons()
      if (!cancelled) await fireDueBrowserReminders(lessons, language)
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 30_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [language, reminderQueryClient])

  const tabOrder: Tab[] = ['home', 'courses', 'library', 'report', 'settings']
  const [tabDirection, setTabDirection] = useState<'forward' | 'back'>('forward')

  const goTab = (next: Tab) => {
    // MainContainerScreen: haptic on tab change; re-tapping the current tab
    // scrolls home/settings to top (web: same for every tab).
    try { navigator.vibrate?.(10) } catch { /* unsupported */ }
    if (next === tab) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    setTabDirection(tabOrder.indexOf(next) >= tabOrder.indexOf(tab) ? 'forward' : 'back')
    // Tab navigation carries no explicit course context: clear any stale
    // deep-link routeContext so Courses does not re-apply an old course.
    if (next === 'courses' || next === 'home') setRouteContext(null)
    setTab(next)
    if (next !== 'home') setShowRoutine(false)
    navigateHash(tabHash(next))
    window.scrollTo({ top: 0 })
  }
  const openLesson = (context: Omit<LessonOpenContext, 'nonce'>) => {
    const saved = saveLessonOpenContext(context)
    setRouteContext(saved)
    setTab('courses')
    const lesson = context.lesson
    navigateHash(
      lesson && isModelTestLesson(lesson)
        ? modelTestHash({
            modelTestId: lesson.content_id?.trim() || lesson.id,
            lessonId: lesson.id,
            title: lesson.title || undefined,
            userActivityState: lesson.user_activity_state || undefined,
            startTime: lesson.start_time || undefined,
            endTime: lesson.end_time || undefined,
          })
        : lesson && isLessonLiveNow(lesson) && !isLessonExamExact(lesson)
          ? liveHash(
              lesson.live_class?.id?.trim() || lesson.content_id?.trim() || lesson.id,
              lesson.id,
              lesson.title || '',
              lesson.subject_name || lesson.live_class?.subject_name || '',
            )
          : lessonHash(saved),
    )
  }

  const profileQuery = useQuery({
    queryKey: ['profile', userId],
    queryFn: async () => {
      const response = await shikhoApi.graphql<ProfileData>('GetProfile', GET_PROFILE_QUERY, {
        user_id: userId,
        type: 'student',
      })
      if (response.errors?.length) throw new Error(response.errors[0].message)
      return response.data?.profile
    },
  })

  const profile = profileQuery.data
  const displayName = useMemo(
    () => [profile?.first_name, profile?.last_name].filter(Boolean).join(' '),
    [profile],
  )

  useEffect(() => {
    if (!profile) return
    void initOneSignal({
      phone: profile.user?.phone,
      userId,
      studentName: displayName,
    })
  }, [displayName, profile, userId])

  // NavigationItem.kt titles/descriptions + MainContainerScreen TabTheme
  // pill colors (Downloads tab is excluded on web; Report takes its slot
  // with the sky theme).
  const dark = theme === 'dark'
  const tabs = [
    { id: 'home' as const, icon: Home, label: tr(language, 'Home', 'হোম'), desc: tr(language, 'Home dashboard & classroom', 'হোম ড্যাশবোর্ড ও ক্লাসরুম'), pillBg: dark ? '#281A07' : '#FEF3C7', pillBorder: '#F59E0B', pillIcon: dark ? '#FBBF24' : '#B45309' },
    { id: 'courses' as const, icon: BookOpen, label: tr(language, 'Courses', 'পাঠক্রম'), desc: tr(language, 'Enrolled courses & subjects', 'সকল এনরোল্ড ও অফার করা পাঠক্রম'), pillBg: dark ? '#072541' : '#E0F2FE', pillBorder: '#0284C7', pillIcon: dark ? '#38BDF8' : '#0369A1' },
    { id: 'library' as const, icon: Library, label: tr(language, 'Library', 'লাইব্রেরি'), desc: tr(language, 'Digital books & audio reader', 'ডিজিটাল বই, অধ্যায় ও অডিও রিডার'), pillBg: dark ? '#06291E' : '#D1FAE5', pillBorder: '#10B981', pillIcon: dark ? '#34D399' : '#047857' },
    { id: 'report' as const, icon: Trophy, label: tr(language, 'Report', 'রিপোর্ট'), desc: tr(language, 'Results, trend & leaderboard', 'রেজাল্ট, ট্রেন্ড ও লিডারবোর্ড'), pillBg: dark ? '#0B243E' : '#E0F2FE', pillBorder: '#0EA5E9', pillIcon: dark ? '#7DD3FC' : '#0284C7' },
    { id: 'settings' as const, icon: Settings, label: tr(language, 'Settings', 'সেটিংস'), desc: tr(language, 'Profile, preferences & app settings', 'প্রোফাইল, নোটিফিকেশন ও অ্যাপ সেটিংস'), pillBg: dark ? '#21123A' : '#F3E8FF', pillBorder: '#A855F7', pillIcon: dark ? '#C084FC' : '#7E22CE' },
  ]
  const pillStyle = (t: (typeof tabs)[number]): CSSProperties =>
    ({
      '--pill-bg': t.pillBg,
      '--pill-border': t.pillBorder,
      '--pill-icon': t.pillIcon,
      '--pill-text': dark ? '#FFFFFF' : '#0F172A',
    }) as CSSProperties

  return (
    <div className="app-ambient min-h-screen lg:grid lg:grid-cols-[300px_1fr]">
      <aside className="glass sticky top-0 z-20 hidden h-screen flex-col border-y-0 border-l-0 p-6 lg:flex">
        <BrandMark />
        <nav aria-label={tr(language, 'Main', 'প্রধান')} className="mt-10 space-y-2">
          {tabs.map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                aria-current={active ? 'page' : undefined}
                className={`nav-pill flex w-full items-center gap-3 rounded-2xl border border-transparent px-4 py-3 text-left ${active ? 'shadow-lg' : 'hover:bg-sky-500/10'}`}
                key={t.id}
                onClick={() => goTab(t.id)}
                style={pillStyle(t)}
                title={t.desc}
                type="button"
              >
                <span className="nav-icon grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-500/10">
                  <Icon size={20} />
                </span>
                <span className="min-w-0">
                  <span className="block font-extrabold leading-tight">{t.label}</span>
                  <span className="muted block truncate text-xs font-medium">{t.desc}</span>
                </span>
                {active && <span className="ml-auto h-2 w-2 shrink-0 rounded-full" style={{ background: t.pillBorder }} />}
              </button>
            )
          })}
        </nav>
        <div className="mt-auto space-y-2">
          <button className="ghost-btn flex w-full items-center gap-3" onClick={toggleTheme} type="button">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            {theme === 'dark' ? tr(language, 'Light mode', 'লাইট মোড') : tr(language, 'Dark mode', 'ডার্ক মোড')}
          </button>
          <button className="ghost-btn flex w-full items-center gap-3" onClick={onLogout} type="button">
            <LogOut size={18} />
            {tr(language, 'Logout', 'লগআউট')}
          </button>
        </div>
      </aside>

      <main className="mx-auto w-full max-w-7xl px-4 pb-[calc(7.5rem+env(safe-area-inset-bottom))] pt-3 sm:px-8 sm:pt-5 lg:pb-10 lg:pt-6">
        <header className="glass sticky top-3 z-10 mb-8 hidden items-center justify-between gap-4 rounded-[1.75rem] px-5 py-3 shadow-sm lg:flex">
          <div className="lg:hidden">
            <BrandMark />
          </div>
          <div className="hidden lg:block">
            <p className="muted text-sm font-semibold">
              {tr(language, 'Welcome back', 'আবার স্বাগতম')}
            </p>
            <h1 className="font-display text-3xl font-extrabold">
              {displayName || tr(language, 'MaxBird student', 'MaxBird শিক্ষার্থী')}
            </h1>
          </div>
          <button aria-label={tr(language, 'Settings', 'সেটিংস')} className="surface flex items-center gap-3 rounded-full py-2 pl-2 pr-4 text-left transition hover:-translate-y-0.5 hover:shadow-lg" onClick={() => goTab('settings')} type="button">
            {profile?.avatar ? (
              <img decoding="async" alt="" className="h-10 w-10 rounded-full object-cover" src={formatAvatarUrl(profile.avatar, profile.first_name)} />
            ) : (
              <span className="grid h-10 w-10 place-items-center rounded-full bg-sky-500/15 text-[#0284C7]">
                <UserRound size={20} />
              </span>
            )}
            <div className="hidden sm:block">
              <div className="text-sm font-extrabold">{displayName || 'MaxBird'}</div>
              <div className="muted text-xs">{profile?.class?.display || profile?.study_group || ''}</div>
            </div>
          </button>
        </header>

        <div className={tabDirection === 'forward' ? 'page-enter-forward' : 'page-enter-back'} key={tab}>
        {tab === 'home' && (
          <ErrorBoundary compact onGoHome={() => goTab('home')} scopeLabel={tr(language, 'Home', 'হোম')}>
            <Suspense fallback={<HomeLoadingSkeleton />}>
              <HomePage
            canViewProfiles={canViewProfiles}
            onActiveProgramSwitch={() => setRouteContext(null)}
            onOpenCourses={() => goTab('courses')}
            onOpenLesson={openLesson}
            onOpenLibrary={() => goTab('library')}
            onShowRoutineChange={(show) => {
              setShowRoutine(show)
              navigateHash(show ? routineHash() : tabHash('home'))
            }}
            profile={profile}
                showRoutine={showRoutine}
                userId={userId}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {tab === 'courses' && (
          <ErrorBoundary compact onGoHome={() => goTab('home')} scopeLabel={tr(language, 'Courses', 'পাঠক্রম')}>
            <Suspense fallback={<CoursesLoadingSkeleton />}>
              <CoursesPage
            canViewProfiles={canViewProfiles}
            onRouteChange={navigateHash}
            profile={profile}
                routeContext={routeContext}
                userId={userId}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {tab === 'library' && (
          <ErrorBoundary compact onGoHome={() => goTab('home')} scopeLabel={tr(language, 'Library', 'লাইব্রেরি')}>
            <Suspense fallback={<LibraryLoadingSkeleton />}>
              <LibraryPage />
            </Suspense>
          </ErrorBoundary>
        )}

        {tab === 'report' && (
          <ErrorBoundary compact onGoHome={() => goTab('home')} scopeLabel={tr(language, 'Report', 'রিপোর্ট')}>
            <Suspense fallback={<ReportLoadingSkeleton />}>
              <ReportPage canViewProfiles={canViewProfiles} profile={profile} userId={userId} />
            </Suspense>
          </ErrorBoundary>
        )}

        {tab === 'settings' && (
          <ErrorBoundary compact onGoHome={() => goTab('home')} scopeLabel={tr(language, 'Settings', 'সেটিংস')}>
            <Suspense fallback={<ProfileLoadingSkeleton />}>
              <SettingsPage canViewProfiles={canViewProfiles} onLogout={onLogout} userId={userId} />
            </Suspense>
          </ErrorBoundary>
        )}
        </div>
      </main>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 bg-gradient-to-t from-[var(--canvas)] via-[var(--canvas)]/80 to-transparent px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-6 lg:hidden">
        <nav aria-label={tr(language, 'Main', 'প্রধান')} className="nav-dock pointer-events-auto mx-auto grid max-w-[520px] grid-cols-5 rounded-[33px] p-1.5">
          {tabs.map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                aria-current={active ? 'page' : undefined}
                aria-label={t.label}
                className={`nav-pill flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-[27px] border border-transparent px-1 py-1.5 text-[11px] font-extrabold ${active ? '' : 'muted'}`}
                key={t.id}
                onClick={() => goTab(t.id)}
                style={pillStyle(t)}
                type="button"
              >
                <span className="nav-icon"><Icon size={21} strokeWidth={active ? 2.6 : 2} /></span>
                <span className="max-w-full truncate">{t.label}</span>
              </button>
            )
          })}
        </nav>
      </div>
    </div>
  )
}

// Logout wipe: in-memory lesson/commerce caches plus every account-scoped
// localStorage/sessionStorage key. Device identity/approval, language,
// theme and wallpaper survive (account logout must not clear the approved
// browser device, and device-local settings stay isolated per product rule).
const LOGOUT_KEEP_KEYS = new Set([
  'maxbird_web_device_id',
  'google_ads_id',
  'key_pending_requested_local',
  'activation_support_links_cache',
  'cached_onesignal_app_id',
  'cached_onesignal_app_id_fetched_at',
  'app_language',
  'class_notification_lead_time_minutes',
  'app_theme_mode',
  'pref_reading_theme',
  'pref_view_mode',
  'imported_custom_header_themes',
  'maxbird_web_dismissed_app_update',
])
function wipeAccountLocalState() {
  void clearAccountDatabase()
  clearLessonCaches()
  clearCourseCommerceCache()
  try {
    for (const key of Object.keys(localStorage)) {
      if (LOGOUT_KEEP_KEYS.has(key) || key.startsWith('header_wallpaper_')) continue
      localStorage.removeItem(key)
    }
  } catch { /* storage unavailable */ }
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('maxbird_')) sessionStorage.removeItem(key)
    }
  } catch { /* storage unavailable */ }
}

function AuthenticatedApp({ canViewProfiles }: { canViewProfiles: boolean }) {
  const queryClient = useQueryClient()
  const { language } = usePreferences()
  const [sessionExpired, setSessionExpired] = useState(false)
  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: shikhoApi.session,
    retry: false,
  })

  useEffect(() => {
    document.title = 'MaxBird'
  }, [])

  // SessionExpiredDialog: shown on core 401, suppressed on the auth screen.
  useEffect(() => {
    const onUnauthorized = () => {
      if (sessionQuery.data?.authenticated) setSessionExpired(true)
    }
    window.addEventListener('maxbird:unauthorized', onUnauthorized)
    return () => window.removeEventListener('maxbird:unauthorized', onUnauthorized)
  }, [sessionQuery.data?.authenticated])

  if (sessionQuery.isLoading) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 pt-10">
        <BrandMark />
        <ListLoadingSkeleton itemCount={5} showHeaderBanner />
      </main>
    )
  }

  if (!sessionQuery.data?.authenticated || !sessionQuery.data.user_id) {
    return (
      <AuthScreen
        onAuthenticated={async () => {
          await queryClient.invalidateQueries({ queryKey: ['session'] })
        }}
      />
    )
  }

  return (
    <>
      {sessionExpired && (
        <SessionExpiredDialog
          language={language}
          onLoginAgain={async () => {
            setSessionExpired(false)
            try {
              await logoutOneSignal()
              await shikhoApi.logout()
            } finally {
              wipeAccountLocalState()
              queryClient.clear()
              await queryClient.invalidateQueries({ queryKey: ['session'] })
            }
          }}
        />
      )}
      <MainApp
        canViewProfiles={canViewProfiles}
      onLogout={async () => {
        try {
          await logoutOneSignal()
          await shikhoApi.logout()
        } finally {
          wipeAccountLocalState()
          queryClient.clear()
          await queryClient.invalidateQueries({ queryKey: ['session'] })
        }
      }}
        userId={sessionQuery.data.user_id}
      />
    </>
  )
}

export default function App() {
  // Android gate order: approved device first, then account login/app.
  // Account logout therefore does not clear browser-device approval.
  // Splash (SplashScreen.kt) overlays while the gate/session load beneath;
  // NetworkStatusBanner (MainActivity overlay) sits above everything.
  const [splashDone, setSplashDone] = useState(false)
  return (
    <>
      <NetworkStatusBanner />
      <div className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-8">
        <AppUpdateBanner />
      </div>
      <ErrorBoundary scopeLabel="MaxBird">
        <DeviceAccessGate>
          {(canViewProfiles) => <AuthenticatedApp canViewProfiles={canViewProfiles} />}
        </DeviceAccessGate>
      </ErrorBoundary>
      {!splashDone && <SplashOverlay onDone={() => setSplashDone(true)} />}
    </>
  )
}
