import { Suspense, lazy, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  GraduationCap,
  Home,
  Library,
  LogOut,
  Moon,
  PlayCircle,
  Settings,
  Sparkles,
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
import CoursesPage from './pages/CoursesPage'
const LibraryPage = lazy(() => import('./pages/LibraryPage'))
const ReportPage = lazy(() => import('./pages/ReportPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
import HomePage from './pages/HomePage'
import DeviceAccessGate from './components/DeviceAccessGate'
import AppUpdateBanner from './components/AppUpdateBanner'
import {
  GridLoadingSkeleton,
  ListLoadingSkeleton,
  NetworkStatusBanner,
  ProfileLoadingSkeleton,
  ReportLoadingSkeleton,
  SplashOverlay,
} from './components/ShellFoundation'
import {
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

function BrandMark() {
  return (
    <div className="flex items-center gap-3">
      <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] via-[#00B4D8] to-[#8B5CF6] text-white shadow-lg shadow-sky-500/25">
        <GraduationCap size={24} />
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
    onError: (error) => setMessage(errorMessage(error, language)),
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

      setStep('set-pin')
      return authenticated
    },
    onError: (error) => setMessage(errorMessage(error, language)),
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

      const response = await shikhoApi.graphql<{ setUserPin?: { message?: string } }>(
        'SetPin',
        SET_PIN_MUTATION,
        { pin: cleanPin },
      )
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
    onSuccess: () => setStep('reset-success'),
    onError: (error) => setMessage(errorMessage(error, language)),
  })

  const busy =
    sendingOtp ||
    checkUser.isPending ||
    submitPin.isPending ||
    submitOtp.isPending ||
    setPinMutation.isPending

  return (
    <main className="relative min-h-screen overflow-hidden px-4 py-6 sm:px-8">
      <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-[#38BDF8]/25 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -right-24 h-[28rem] w-[28rem] rounded-full bg-[#8B5CF6]/20 blur-3xl" />

      <div className="relative mx-auto flex min-h-[calc(100vh-3rem)] max-w-6xl flex-col">
        <header className="flex items-center justify-between">
          <BrandMark />
          <button className="ghost-btn flex items-center gap-2" onClick={toggleTheme} type="button">
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
        </header>

        <section className="grid flex-1 items-center gap-10 py-12 lg:grid-cols-[1.1fr_.9fr]">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-sky-400/30 bg-sky-400/10 px-4 py-2 text-sm font-semibold text-sky-600 dark:text-sky-300">
              <Sparkles size={16} />
              {tr(language, 'Your classroom, now on the web', 'আপনার ক্লাসরুম, এখন ওয়েবে')}
            </div>
            <h1 className="font-display max-w-2xl text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
              {tr(language, 'Learn smarter with MaxBird', 'MaxBird-এর সঙ্গে আরও স্মার্টভাবে শিখুন')}
            </h1>
            <p className="muted mt-5 max-w-xl text-lg leading-8">
              {tr(
                language,
                'Courses, lessons, practice and your library — the same MaxBird logic, with a richer interactive web experience.',
                'কোর্স, লেসন, প্র্যাকটিস আর লাইব্রেরি — একই MaxBird logic, আরও উন্নত ও interactive web অভিজ্ঞতায়।',
              )}
            </p>
            <div className="mt-8 grid max-w-xl grid-cols-3 gap-3">
              {[
                [BookOpen, tr(language, 'Courses', 'কোর্স')],
                [PlayCircle, tr(language, 'Lessons', 'লেসন')],
                [Trophy, tr(language, 'Practice', 'প্র্যাকটিস')],
              ].map(([Icon, label]) => {
                const ItemIcon = Icon as typeof BookOpen
                return (
                  <div className="surface rounded-3xl p-4 shadow-sm transition hover:-translate-y-1 hover:shadow-xl" key={label as string}>
                    <ItemIcon className="text-[#0284C7]" />
                    <div className="mt-3 font-bold">{label as string}</div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="surface rounded-[2rem] p-6 shadow-2xl shadow-sky-950/10 sm:p-8">
            <h2 className="font-display text-2xl font-extrabold">
              {step === 'phone' && tr(language, 'Welcome back', 'আবার স্বাগতম')}
              {step === 'pin' && tr(language, 'Enter your PIN', 'আপনার PIN দিন')}
              {step === 'otp' && tr(language, 'Enter OTP', 'OTP দিন')}
              {step === 'set-pin' && tr(language, 'Set your PIN', 'আপনার PIN সেট করুন')}
              {step === 'reset-success' && tr(language, 'All Set!', 'অভিনন্দন!')}
            </h2>
            <p className="muted mt-2">
              {step === 'phone'
                ? tr(language, 'Continue with your mobile number.', 'আপনার মোবাইল নম্বর দিয়ে এগিয়ে যান।')
                : phone}
            </p>

            {message && (
              <div className="mt-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-semibold text-rose-600 dark:text-rose-300">
                {message}
              </div>
            )}

            <div className="mt-6 space-y-4">
              {step === 'phone' && (
                <>
                  <input
                    className="input text-lg"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="01XXXXXXXXX"
                    value={phoneInput}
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
                    onKeyDown={(event) => event.key === 'Enter' && checkUser.mutate()}
                  />
                  <button className="primary-btn" disabled={busy} onClick={() => checkUser.mutate()} type="button">
                    {busy ? tr(language, 'Please wait…', 'অপেক্ষা করুন…') : tr(language, 'Continue', 'এগিয়ে যান')}
                  </button>
                  {hasRateLimitPendingOtp && phoneInput.length >= 10 && (
                    <button
                      className="ghost-btn w-full"
                      disabled={busy}
                      onClick={proceedToOtpDuringCooldown}
                      type="button"
                    >
                      {tr(language, 'Already have an OTP? Enter OTP →', 'ইতিমধ্যে OTP পেয়েছেন? ওটিপি দিন →')}
                    </button>
                  )}
                </>
              )}

              {(step === 'pin' || step === 'set-pin') && (
                <>
                  <input
                    className="input text-center text-2xl tracking-[.5em]"
                    inputMode="numeric"
                    autoComplete={step === 'pin' ? 'current-password' : 'new-password'}
                    maxLength={6}
                    placeholder="••••••"
                    type="password"
                    value={pin}
                    onChange={(event) => {
                      const next = normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, 6)
                      setPin(next)
                      setMessage('')
                      if (step === 'pin' && next.length === 6 && !busy) submitPin.mutate(next)
                    }}
                    onKeyDown={(event) =>
                      event.key === 'Enter' &&
                      (step === 'pin' ? submitPin.mutate(undefined) : setPinMutation.mutate())
                    }
                  />
                  {step === 'set-pin' && (
                    <input
                      className="input text-center text-2xl tracking-[.5em]"
                      inputMode="numeric"
                      autoComplete="new-password"
                      maxLength={6}
                      placeholder={tr(language, 'Confirm PIN', 'পিন নিশ্চিত করুন')}
                      type="password"
                      value={confirmPin}
                      onChange={(event) => {
                        setConfirmPin(normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, 6))
                        setMessage('')
                      }}
                      onKeyDown={(event) => event.key === 'Enter' && setPinMutation.mutate()}
                    />
                  )}
                  <button
                    className="primary-btn"
                    disabled={busy}
                    onClick={() => (step === 'pin' ? submitPin.mutate(undefined) : setPinMutation.mutate())}
                    type="button"
                  >
                    {busy
                      ? tr(language, 'Please wait…', 'অপেক্ষা করুন…')
                      : step === 'pin'
                        ? tr(language, 'Login', 'লগইন')
                        : tr(language, 'Set PIN', 'PIN সেট করুন')}
                  </button>
                  {step === 'pin' && (
                    <button
                      className="ghost-btn w-full"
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
                      {tr(language, 'Forgot PIN?', 'PIN ভুলে গেছেন?')}
                    </button>
                  )}
                </>
              )}

              {step === 'otp' && (
                <>
                  <input
                    className="input text-center text-2xl tracking-[.5em]"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={4}
                    placeholder="••••"
                    value={otp}
                    onChange={(event) => {
                      const next = normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, 4)
                      setOtp(next)
                      setMessage('')
                      if (next.length === 4 && !busy) submitOtp.mutate(next)
                    }}
                    onKeyDown={(event) => event.key === 'Enter' && submitOtp.mutate(undefined)}
                  />
                  <button className="primary-btn" disabled={busy} onClick={() => submitOtp.mutate(undefined)} type="button">
                    {busy ? tr(language, 'Please wait…', 'অপেক্ষা করুন…') : tr(language, 'Verify OTP', 'OTP যাচাই করুন')}
                  </button>
                  {otpRemainingSeconds > 0 ? (
                    <p className="muted text-center text-sm font-semibold">
                      {tr(language, 'You can request a new OTP in:', 'নতুন OTP পাঠাতে অপেক্ষা করুন:')}{' '}
                      <span className="font-extrabold text-rose-500">
                        {String(Math.floor(otpRemainingSeconds / 60)).padStart(2, '0')} :{' '}
                        {String(otpRemainingSeconds % 60).padStart(2, '0')}{' '}
                        {otpRemainingSeconds < 60
                          ? tr(language, 'sec', 'সেকেন্ড')
                          : tr(language, 'min', 'মিনিট')}
                      </span>
                    </p>
                  ) : (
                    <button
                      className="ghost-btn w-full"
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
                </>
              )}

              {step === 'reset-success' && (
                <>
                  <p className="muted text-center font-semibold">
                    {tr(
                      language,
                      'Your account is ready. Log in with your PIN to continue.',
                      'আপনার অ্যাকাউন্ট প্রস্তুত। পিন দিয়ে লগইন করে এগিয়ে যান।',
                    )}
                  </p>
                  <button
                    className="primary-btn"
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
                  </button>
                </>
              )}

              {step !== 'phone' && step !== 'reset-success' && (
                <button
                  className="muted w-full text-sm font-semibold"
                  onClick={() => {
                    setStep('phone')
                    setMessage('')
                    setOtp('')
                    setPin('')
                    setConfirmPin('')
                  }}
                  type="button"
                >
                  {tr(language, 'Use another number', 'অন্য নম্বর ব্যবহার করুন')}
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
      }
    }
    window.addEventListener('hashchange', applyRoute)
    return () => window.removeEventListener('hashchange', applyRoute)
  }, [])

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
            {theme === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          <button className="ghost-btn flex w-full items-center gap-3" onClick={onLogout} type="button">
            <LogOut size={18} />
            {tr(language, 'Logout', 'লগআউট')}
          </button>
        </div>
      </aside>

      <main className="mx-auto w-full max-w-7xl px-4 pb-[calc(7.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-8 lg:pb-10">
        <AppUpdateBanner />
        <header className="glass sticky top-3 z-10 mb-8 flex items-center justify-between gap-4 rounded-[1.75rem] px-4 py-3 shadow-sm sm:px-5">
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
              <img alt="" className="h-10 w-10 rounded-full object-cover" src={profile.avatar} />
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
          <HomePage
            canViewProfiles={canViewProfiles}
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
        )}

        {tab === 'courses' && (
          <CoursesPage
            canViewProfiles={canViewProfiles}
            onRouteChange={navigateHash}
            profile={profile}
            routeContext={routeContext}
            userId={userId}
          />
        )}

        {tab === 'library' && (
          <Suspense fallback={<GridLoadingSkeleton />}>
            <LibraryPage />
          </Suspense>
        )}

        {tab === 'report' && (
          <Suspense fallback={<ReportLoadingSkeleton />}>
            <ReportPage canViewProfiles={canViewProfiles} profile={profile} userId={userId} />
          </Suspense>
        )}

        {tab === 'settings' && (
          <Suspense fallback={<ProfileLoadingSkeleton />}>
            <SettingsPage canViewProfiles={canViewProfiles} onLogout={onLogout} userId={userId} />
          </Suspense>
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

function AuthenticatedApp({ canViewProfiles }: { canViewProfiles: boolean }) {
  const queryClient = useQueryClient()
  const sessionQuery = useQuery({
    queryKey: ['session'],
    queryFn: shikhoApi.session,
    retry: false,
  })

  useEffect(() => {
    document.title = 'MaxBird'
  }, [])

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
    <MainApp
      canViewProfiles={canViewProfiles}
      onLogout={async () => {
        try {
          await logoutOneSignal()
          await shikhoApi.logout()
        } finally {
          queryClient.clear()
          await queryClient.invalidateQueries({ queryKey: ['session'] })
        }
      }}
      userId={sessionQuery.data.user_id}
    />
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
      <DeviceAccessGate>
        {(canViewProfiles) => <AuthenticatedApp canViewProfiles={canViewProfiles} />}
      </DeviceAccessGate>
      {!splashDone && <SplashOverlay onDone={() => setSplashDone(true)} />}
    </>
  )
}
