import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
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
        <div className="font-display text-xl font-extrabold tracking-tight">MaxBird</div>
        <div className="muted text-xs">Learn • Practice • Grow</div>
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
  const [isSignup, setIsSignup] = useState(false)
  const [lastVerifiedOtp, setLastVerifiedOtp] = useState('')
  const [message, setMessage] = useState('')

  const sendSms = async (targetPhone: string, targetAuthType: string) => {
    const response = await shikhoApi.sendSms(targetPhone, targetAuthType)
    if (response.code === 200 || response.code === 201) {
      setPhone(targetPhone)
      setAuthType(targetAuthType)
      setStep('otp')
      return
    }
    throw new Error(
      response.error ||
        response.message ||
        tr(language, 'Could not send OTP. Please try again shortly.', 'ওটিপি পাঠানো যায়নি। একটু পর আবার চেষ্টা করুন।'),
    )
  }

  const checkUser = useMutation({
    mutationFn: async () => {
      const formattedPhone = formatPhone(phoneInput)
      if (formattedPhone.length !== 13 || !formattedPhone.startsWith('8801')) {
        throw new Error(
          tr(language, 'Enter a valid 11-digit mobile number.', 'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন।'),
        )
      }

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
        throw error
      }
    },
    onError: (error) => setMessage(errorMessage(error, language)),
  })

  const submitPin = useMutation({
    mutationFn: async () => {
      const cleanPin = normalizeDigits(pin).replace(/\D/g, '')
      if (cleanPin.length !== 6) {
        throw new Error(tr(language, 'Enter your 6-digit PIN.', 'আপনার ৬ ডিজিটের পিন দিন।'))
      }
      const response = await shikhoApi.login(phone, cleanPin)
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
    mutationFn: async () => {
      const cleanOtp = normalizeDigits(otp).replace(/\D/g, '')
      if (cleanOtp.length !== 4) {
        throw new Error(tr(language, 'Please enter a valid OTP', 'সঠিক OTP প্রদান করুন'))
      }

      const verifyResponse = await shikhoApi.verifyOtp(phone, cleanOtp)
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
        await shikhoApi.signup(phone, lastVerifiedOtp, cleanPin)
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
          response.errors?.[0]?.message ||
            tr(language, 'Could not set PIN. Please try again.', 'PIN সেট করা যায়নি। আবার চেষ্টা করুন।'),
        )
      }
    },
    onSuccess: () => setStep('reset-success'),
    onError: (error) => setMessage(errorMessage(error, language)),
  })

  const busy =
    checkUser.isPending || submitPin.isPending || submitOtp.isPending || setPinMutation.isPending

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
              {step === 'reset-success' && tr(language, 'PIN set successfully', 'PIN সফলভাবে সেট হয়েছে')}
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
                    onChange={(event) => setPhoneInput(event.target.value)}
                    onKeyDown={(event) => event.key === 'Enter' && checkUser.mutate()}
                  />
                  <button className="primary-btn" disabled={busy} onClick={() => checkUser.mutate()} type="button">
                    {busy ? tr(language, 'Please wait…', 'অপেক্ষা করুন…') : tr(language, 'Continue', 'এগিয়ে যান')}
                  </button>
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
                    }}
                    onKeyDown={(event) =>
                      event.key === 'Enter' &&
                      (step === 'pin' ? submitPin.mutate() : setPinMutation.mutate())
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
                      onChange={(event) =>
                        setConfirmPin(normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, 6))
                      }
                      onKeyDown={(event) => event.key === 'Enter' && setPinMutation.mutate()}
                    />
                  )}
                  <button
                    className="primary-btn"
                    disabled={busy}
                    onClick={() => (step === 'pin' ? submitPin.mutate() : setPinMutation.mutate())}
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
                    onChange={(event) => setOtp(event.target.value)}
                    onKeyDown={(event) => event.key === 'Enter' && submitOtp.mutate()}
                  />
                  <button className="primary-btn" disabled={busy} onClick={() => submitOtp.mutate()} type="button">
                    {busy ? tr(language, 'Please wait…', 'অপেক্ষা করুন…') : tr(language, 'Verify OTP', 'OTP যাচাই করুন')}
                  </button>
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
                    {tr(language, 'Resend OTP', 'আবার OTP পাঠান')}
                  </button>
                </>
              )}

              {step === 'reset-success' && (
                <button className="primary-btn" onClick={onAuthenticated} type="button">
                  {isSignup
                    ? tr(language, 'Start learning', 'শেখা শুরু করুন')
                    : tr(language, 'Go to home', 'হোমে যান')}
                </button>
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

  const goTab = (next: Tab) => {
    setTab(next)
    if (next !== 'home') setShowRoutine(false)
    navigateHash(tabHash(next))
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

  const tabs = [
    { id: 'home' as const, icon: Home, label: tr(language, 'Home', 'হোম') },
    { id: 'courses' as const, icon: BookOpen, label: tr(language, 'Courses', 'পাঠক্রম') },
    { id: 'library' as const, icon: Library, label: tr(language, 'Library', 'লাইব্রেরি') },
    { id: 'report' as const, icon: Trophy, label: tr(language, 'Report', 'রিপোর্ট') },
    { id: 'settings' as const, icon: Settings, label: tr(language, 'Settings', 'সেটিংস') },
  ]

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[280px_1fr]">
      <aside className="surface sticky top-0 z-20 hidden h-screen flex-col p-6 lg:flex">
        <BrandMark />
        <nav className="mt-10 space-y-2">
          {tabs.map(({ id, icon: Icon, label }) => (
            <button
              className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left font-bold transition ${
                tab === id
                  ? 'bg-gradient-to-r from-[#0284C7] to-[#00B4D8] text-white shadow-lg shadow-sky-500/20'
                  : 'hover:bg-sky-500/10'
              }`}
              key={id}
              onClick={() => goTab(id)}
              type="button"
            >
              <Icon size={20} />
              {label}
            </button>
          ))}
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

      <main className="mx-auto w-full max-w-7xl px-4 pb-28 pt-6 sm:px-8 lg:pb-10">
        <AppUpdateBanner />
        <header className="mb-8 flex items-center justify-between gap-4">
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
          <div className="surface flex items-center gap-3 rounded-full py-2 pl-2 pr-4">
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
          </div>
        </header>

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
          <Suspense
            fallback={
              <div className="surface rounded-[2rem] p-10 text-center font-bold">
                {tr(language, 'Loading library…', 'লাইব্রেরি লোড হচ্ছে…')}
              </div>
            }
          >
            <LibraryPage />
          </Suspense>
        )}

        {tab === 'report' && (
          <Suspense
            fallback={
              <div className="surface rounded-[2rem] p-10 text-center font-bold">
                {tr(language, 'Loading report…', 'রিপোর্ট লোড হচ্ছে…')}
              </div>
            }
          >
            <ReportPage canViewProfiles={canViewProfiles} profile={profile} userId={userId} />
          </Suspense>
        )}

        {tab === 'settings' && (
          <Suspense
            fallback={
              <div className="surface rounded-[2rem] p-10 text-center font-bold">
                {tr(language, 'Loading settings…', 'সেটিংস লোড হচ্ছে…')}
              </div>
            }
          >
            <SettingsPage canViewProfiles={canViewProfiles} onLogout={onLogout} userId={userId} />
          </Suspense>
        )}
      </main>

      <nav className="surface fixed inset-x-3 bottom-3 z-30 grid grid-cols-5 rounded-[1.75rem] p-2 shadow-2xl lg:hidden">
        {tabs.map(({ id, icon: Icon, label }) => (
          <button
            className={`flex flex-col items-center gap-1 rounded-2xl px-2 py-2 text-xs font-extrabold transition ${
              tab === id ? 'bg-gradient-to-br from-[#0284C7] to-[#00B4D8] text-white' : 'muted'
            }`}
            key={id}
            onClick={() => goTab(id)}
            type="button"
          >
            <Icon size={20} />
            {label}
          </button>
        ))}
      </nav>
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
      <main className="grid min-h-screen place-items-center px-4">
        <div className="text-center">
          <BrandMark />
          <p className="muted mt-5 font-semibold">Loading…</p>
        </div>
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
  return (
    <DeviceAccessGate>
      {(canViewProfiles) => <AuthenticatedApp canViewProfiles={canViewProfiles} />}
    </DeviceAccessGate>
  )
}
