import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { ModalPortal } from '../components/ModalPortal'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  BarChart3,
  BellRing,
  BookOpen,
  Award,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock3,
  FileText,
  Lightbulb,
  PlayCircle,
  CheckCircle2,
  ChevronRight,
  Compass,
  Contrast,
  GraduationCap,
  Image as ImageIcon,
  Info,
  Languages,
  Lock,
  LogOut,
  Moon,
  Palette,
  Pencil,
  Save,
  School,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { db, type SavedItem, getAllSavedItems } from '../lib/db'
import { formatAvatarUrl } from '../lib/avatar'
import {
  filterSavedItems,
  openSavedItem,
  parseQuestionContent,
  savedItemActions,
} from '../lib/savedItems'
import { cleanOptionText, isAnswerCorrect, toBengaliLetter } from '../lib/mcqAnswer'
import LiveHeaderBackground from '../components/LiveHeaderBackground'
import WallpaperSettingsPanel from '../components/WallpaperSettingsPanel'
import NotificationSettingsPanel from '../components/NotificationSettingsPanel'
import { tr, usePreferences } from '../lib/preferences'
import { getLeadTimeMinutes } from '../lib/classReminders'
import { effectiveWallpaperPreset } from '../lib/wallpaper'
import {
  EDUCATION_BOARDS,
  ProfileSaveError,
  fetchDistricts,
  fetchDivisions,
  fetchEditableProfile,
  formatDobDisplay,
  hasUnsavedProfileChanges,
  isNameChanged,
  localizedGroupName,
  normalizeGender,
  saveProfile,
  searchSchools,
  validateProfileForm,
  type EditableProfile,
  type ProfileFormState,
  type SchoolItem,
} from '../lib/profile'

const SyllabusChangePanel = lazy(() => import('../components/SyllabusChangePanel'))
import GamificationCard from '../components/GamificationCard'

const SAVED_FILTERS = [
  { id: 'ALL', en: 'All', bn: 'সবগুলো' },
  { id: 'QUESTION', en: 'Questions', bn: 'প্রশ্ন' },
  { id: 'NOTE', en: 'Notes', bn: 'নোট' },
  { id: 'CLASS', en: 'Classes', bn: 'ক্লাস' },
  { id: 'OTHERS', en: 'Others', bn: 'অন্যান্য' },
] as const

function emptyForm(): ProfileFormState {
  return {
    firstName: '',
    avatarUrl: '',
    gender: 'Male',
    dobIso: '',
    guardianName: '',
    guardianMobile: '',
    sscBoardName: '',
    sscRollNumber: '',
    boardRegNumber: '',
    hscBoardName: '',
    hscRollNumber: '',
    shift: 'NA',
    otherTutoringSources: ['NA'],
    selectedSchoolId: '',
  }
}

// Android EditProfileScreen preset avatars (real URLs saved through the
// updateProfile avatar mutation). There is no avatar upload endpoint in
// Android — gallery picks store a device-local content:// URI — so web does
// not fake an upload/crop; presets + URL + remove use the real mutation.
const PRESET_AVATARS = [
  'https://api.dicebear.com/7.x/adventurer/png?seed=Felix',
  'https://api.dicebear.com/7.x/adventurer/png?seed=Aneka',
  'https://api.dicebear.com/7.x/adventurer/png?seed=Sam',
  'https://api.dicebear.com/7.x/adventurer/png?seed=Milo',
  'https://api.dicebear.com/7.x/bottts/png?seed=Robot1',
  'https://api.dicebear.com/7.x/bottts/png?seed=Robot2',
]

export default function SettingsPage({
  userId,
  canViewProfiles = false,
  onLogout,
}: {
  userId: string
  /** Server-verified can_view_profiles only (access.ts). */
  canViewProfiles?: boolean
  onLogout: () => void
}) {
  const { language, setLanguage, theme, themeMode, setThemeMode, headerWallpaper } = usePreferences()
  const queryClient = useQueryClient()
  // Android EditProfile is its own screen: the edit view replaces the
  // settings view (with back + unsaved-changes guard), never stacked below.
  // ChangeSyllabus is likewise its own screen reached from the Settings
  // "Batch & Syllabus" row, so the syllabus view replaces settings too.
  const [view, setView] = useState<
    'settings' | 'profile' | 'edit' | 'syllabus' | 'saved' | 'wallpaper' | 'notifications'
  >('settings')
  const [editReturn, setEditReturn] = useState<'settings' | 'profile'>('settings')
  const [showLanguageDialog, setShowLanguageDialog] = useState(false)
  const [showThemeDialog, setShowThemeDialog] = useState(false)
  const [showLogoutDialog, setShowLogoutDialog] = useState(false)
  const [form, setForm] = useState<ProfileFormState>(emptyForm)
  const [originalForm, setOriginalForm] = useState<ProfileFormState>(emptyForm)
  const [selectedDivisionCode, setSelectedDivisionCode] = useState('')
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('')
  const [selectedDistrictName, setSelectedDistrictName] = useState('')
  const [selectedSchoolName, setSelectedSchoolName] = useState('')
  const [showSchoolDialog, setShowSchoolDialog] = useState(false)
  const [showAvatarSheet, setShowAvatarSheet] = useState(false)
  const [showDiscardDialog, setShowDiscardDialog] = useState(false)
  const [schoolSearch, setSchoolSearch] = useState('')
  const [schoolResults, setSchoolResults] = useState<SchoolItem[]>([])
  const [schoolSearching, setSchoolSearching] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [errorMessage, setErrorMessage] = useState('')
  const [message, setMessage] = useState('')
  const [warning, setWarning] = useState('')
  const formInitializedRef = useRef(false)
  const schoolSearchSeqRef = useRef(0)
  const backTimerRef = useRef<number | undefined>(undefined)
  const [todayIso] = useState(() => new Date().toISOString().slice(0, 10))
  const [savedFilter, setSavedFilter] = useState<(typeof SAVED_FILTERS)[number]['id']>('ALL')
  const [expandedSavedIds, setExpandedSavedIds] = useState<ReadonlySet<string>>(new Set())
  const [savedMessage, setSavedMessage] = useState<string | null>(null)

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [view])

  // Snackbar auto-dismiss (Android SnackbarHost default duration).
  useEffect(() => {
    if (!savedMessage) return
    const timer = window.setTimeout(() => setSavedMessage(null), 4000)
    return () => window.clearTimeout(timer)
  }, [savedMessage])

  const profileQuery = useQuery({
    queryKey: ['editable-profile', userId],
    queryFn: () => fetchEditableProfile(userId, language),
  })
  const divisionsQuery = useQuery({
    queryKey: ['address-divisions'],
    queryFn: fetchDivisions,
  })
  const districtsQuery = useQuery({
    queryKey: ['address-districts', selectedDivisionCode],
    enabled: Boolean(selectedDivisionCode),
    queryFn: () => fetchDistricts(selectedDivisionCode),
  })
  const savedQuery = useQuery({
    queryKey: ['saved-items'],
    queryFn: getAllSavedItems,
  })

  const initFormFromProfile = (profile: EditableProfile) => {
    const initial: ProfileFormState = {
      firstName: profile.first_name ?? '',
      avatarUrl: profile.avatar ?? '',
      gender: normalizeGender(profile.gender),
      dobIso: profile.dob ?? '',
      guardianName: profile.guardian_name ?? '',
      guardianMobile: profile.guardian_mobile ?? '',
      sscBoardName: profile.ssc_board_name ?? '',
      sscRollNumber: profile.board_roll_number ?? '',
      boardRegNumber: profile.board_reg_number ?? '',
      hscBoardName: profile.hsc_board_name ?? '',
      hscRollNumber: profile.hsc_board_roll_number ?? '',
      shift: profile.shift?.trim() ? profile.shift : 'NA',
      otherTutoringSources: profile.other_tutoring_source?.length
        ? profile.other_tutoring_source
        : ['NA'],
      selectedSchoolId: profile.school?.id ?? '',
    }
    setForm(initial)
    setOriginalForm(initial)
    setSelectedDivisionCode(profile.school?.address?.division?.code ?? '')
    setSelectedDistrictCode(profile.school?.address?.district?.code ?? '')
    setSelectedDistrictName(profile.school?.address?.district?.display ?? '')
    setSelectedSchoolName(profile.school?.name ?? '')
    setFieldErrors({})
    setErrorMessage('')
    setMessage('')
    setWarning('')
    formInitializedRef.current = true
  }

  const openEditProfile = (from: 'settings' | 'profile' = 'settings') => {
    setEditReturn(from)
    formInitializedRef.current = false
    if (profileQuery.data) initFormFromProfile(profileQuery.data)
    setView('edit')
  }

  // Profile may finish loading after the edit view is already open.
  useEffect(() => {
    if (view === 'edit' && profileQuery.data && !formInitializedRef.current) {
      initFormFromProfile(profileQuery.data)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, profileQuery.data])

  useEffect(() => {
    if (!showSchoolDialog) return
    const seq = ++schoolSearchSeqRef.current
    const timer = window.setTimeout(async () => {
      setSchoolSearching(true)
      try {
        const results = await searchSchools({
          districtCode: selectedDistrictCode,
          divisionCode: selectedDivisionCode,
          name: schoolSearch,
        })
        if (schoolSearchSeqRef.current === seq) setSchoolResults(results)
      } catch {
        if (schoolSearchSeqRef.current === seq) setSchoolResults([])
      } finally {
        if (schoolSearchSeqRef.current === seq) setSchoolSearching(false)
      }
    }, 200)
    return () => window.clearTimeout(timer)
  }, [showSchoolDialog, schoolSearch, selectedDistrictCode, selectedDivisionCode])

  useEffect(() => () => window.clearTimeout(backTimerRef.current), [])

  const saveMutation = useMutation({
    mutationFn: () =>
      saveProfile({
        form,
        originalFirstName: originalForm.firstName,
        originalSchoolId: originalForm.selectedSchoolId,
        language,
      }),
    onSuccess: async (result) => {
      setErrorMessage('')
      setMessage(result.message)
      setWarning(result.nameWarning ?? '')
      setOriginalForm(form)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profile', userId] }),
        queryClient.invalidateQueries({ queryKey: ['editable-profile', userId] }),
      ])
      // Android: success banner, then onBack after 600ms (1800ms when the
      // name change failed and its warning is showing).
      backTimerRef.current = window.setTimeout(
        () => setView(editReturn),
        result.nameWarning ? 1800 : 600,
      )
    },
    onError: (error) => {
      setMessage('')
      // Android: other-fields GraphQL error raw; anything else gets the
      // "Save failed: " prefix from the outer catch.
      if (error instanceof ProfileSaveError && error.raw) {
        setErrorMessage(error.message)
      } else {
        const detail =
          error instanceof Error && error.message
            ? error.message
            : tr(language, 'Network error', 'নেটওয়ার্ক সমস্যা')
        setErrorMessage(tr(language, `Save failed: ${detail}`, `সংরক্ষণ ব্যর্থ: ${detail}`))
      }
    },
  })

  const handleSaveProfile = () => {
    const errors = validateProfileForm(form, language)
    setFieldErrors(errors)
    if (Object.keys(errors).length) {
      setMessage('')
      setErrorMessage(
        tr(language, 'Some fields are invalid, please check', 'কিছু তথ্য সঠিক নয়, চেক করুন'),
      )
      return
    }
    setErrorMessage('')
    setMessage('')
    setWarning('')
    saveMutation.mutate()
  }

  const hasUnsavedChanges = hasUnsavedProfileChanges(form, originalForm)
  const handleEditBack = () => {
    if (hasUnsavedChanges && !saveMutation.isPending) setShowDiscardDialog(true)
    else setView(editReturn)
  }

  // SavedViewModel filter logic (items already timestamp DESC from DAO).
  const filteredSaved = useMemo(
    () => filterSavedItems(savedQuery.data ?? [], savedFilter),
    [savedFilter, savedQuery.data],
  )

  const updateForm = <K extends keyof ProfileFormState>(key: K, value: ProfileFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  // SavedViewModel.deleteSavedItem: delete + snackbar message (exact strings).
  const deleteSaved = async (item: SavedItem) => {
    try {
      await db.savedItems.delete(item.id)
      setSavedMessage(
        tr(language, 'Removed from saved items', 'আইটেমটি সংরক্ষণ থেকে মুছে ফেলা হয়েছে'),
      )
    } catch (error) {
      setSavedMessage(
        tr(
          language,
          `Failed to delete: ${error instanceof Error ? error.message : String(error)}`,
          `মুছতে সমস্যা হয়েছে: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
    }
    await queryClient.invalidateQueries({ queryKey: ['saved-items'] })
    await queryClient.invalidateQueries({ queryKey: ['home-local-progress'] })
  }

  const profile = profileQuery.data
  const isHscRelevant = ['C11', 'C12', 'HSC', 'ADMISSION'].includes(
    (profile?.class?.code ?? '').trim().toUpperCase(),
  )
  const dobDateValue = form.dobIso ? form.dobIso.slice(0, 10) : ''

  if (view === 'syllabus') {
    return (
      <Suspense
        fallback={
          <div className="surface mx-auto w-full max-w-3xl rounded-[1.75rem] p-6 text-center font-bold shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-8">
            {tr(language, 'Loading syllabus…', 'সিলেবাস লোড হচ্ছে…')}
          </div>
        }
      >
        <SyllabusChangePanel
          currentClassCode={profile?.class?.code}
          currentGroup={profile?.study_group}
          currentPassingYear={profile?.passing_year}
          currentReady={!profileQuery.isLoading}
          onBack={() => setView('settings')}
        />
      </Suspense>
    )
  }

  if (view === 'edit') {
    const districts = districtsQuery.data ?? []
    const divisions = divisionsQuery.data ?? []
    const boardOptions = (value: string) =>
      value && !EDUCATION_BOARDS.includes(value) ? [...EDUCATION_BOARDS, value] : EDUCATION_BOARDS
    const chipClass = (selected: boolean) =>
      `min-h-11 min-w-0 flex-1 break-words rounded-xl border px-2.5 py-2.5 text-sm font-bold leading-tight shadow-sm transition duration-200 hover:-translate-y-px hover:shadow active:scale-[0.98] sm:px-3 sm:py-3 ${
        selected
          ? 'border-[#0284C7] bg-[#0284C7] text-white'
          : 'surface-2 hover:border-sky-500/50'
      }`
    const sectionClass = 'surface rounded-[1.5rem] p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-6'
    const fieldError = (key: string) =>
      fieldErrors[key] ? (
        <span className="mt-1 block text-sm font-bold text-rose-500">{fieldErrors[key]}</span>
      ) : null
    const digitsOnly = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max)

    return (
      <section className="mx-auto w-full max-w-3xl space-y-4 pb-[calc(11rem+env(safe-area-inset-bottom))] sm:space-y-5 lg:pb-28">
        <div className="flex items-center gap-3">
          <button
            aria-label={tr(language, 'Back', 'পেছনে')}
            className="ghost-btn !rounded-full !p-2.5"
            onClick={handleEditBack}
            type="button"
          >
            <ArrowLeft size={20} />
          </button>
          <h2 className="font-display min-w-0 break-words text-xl font-extrabold leading-tight sm:text-2xl">
            {tr(language, 'Edit Profile', 'প্রোফাইল এডিট')}
          </h2>
        </div>

        {profileQuery.isLoading ? (
          <p className="muted py-16 text-center font-bold">
            {tr(language, 'Loading…', 'লোড হচ্ছে…')}
          </p>
        ) : profileQuery.isError ? (
          <p className="break-words rounded-2xl bg-rose-500/10 p-4 font-bold leading-relaxed text-rose-600 dark:text-rose-300">
            {profileQuery.error instanceof Error
              ? profileQuery.error.message
              : tr(language, 'Could not load profile info', 'প্রোফাইল তথ্য লোড করা যায়নি')}
          </p>
        ) : (
          <>
            {errorMessage && (
              <p className="break-words rounded-2xl bg-rose-500/10 p-4 font-bold leading-relaxed text-rose-600 dark:text-rose-300">
                {errorMessage}
              </p>
            )}
            {message && (
              <p className="flex gap-2 break-words rounded-2xl bg-emerald-500/10 p-4 font-bold leading-relaxed text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="shrink-0" /> {message}
              </p>
            )}
            {warning && (
              <div className="flex items-start gap-3 rounded-2xl border border-amber-500/45 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-200">
                <Info className="mt-0.5 shrink-0" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold">
                    {tr(language, 'Name not changed', 'নাম পরিবর্তন হয়নি')}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold">{warning}</p>
                </div>
                <button
                  aria-label={tr(language, 'Dismiss', 'বন্ধ করুন')}
                  className="shrink-0 rounded-full p-1 hover:bg-amber-500/15"
                  onClick={() => setWarning('')}
                  type="button"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            {/* Avatar */}
            <div className="flex flex-col items-center">
              <button
                aria-label={tr(language, 'Change Photo', 'প্রোফাইল ছবি পরিবর্তন করো')}
                className="relative h-26 w-26 overflow-visible rounded-full"
                onClick={() => setShowAvatarSheet(true)}
                type="button"
              >
                {form.avatarUrl ? (
                  <img
                    alt=""
                    className="h-26 w-26 rounded-full border-2 border-sky-500/40 object-cover"
                    src={formatAvatarUrl(form.avatarUrl, form.firstName)}
                  />
                ) : (
                  <span className="grid h-26 w-26 place-items-center rounded-full bg-gradient-to-br from-[#0284C7] to-[#0EA5E9] text-4xl font-extrabold text-white">
                    {form.firstName.trim().charAt(0).toUpperCase() || 'S'}
                  </span>
                )}
                <span className="absolute right-0 bottom-0 grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-[#0284C7] text-white shadow dark:border-slate-900">
                  <Camera size={16} />
                </span>
              </button>
              <button
                className="mt-2 inline-flex items-center gap-1.5 text-sm font-extrabold text-[#0284C7]"
                onClick={() => setShowAvatarSheet(true)}
                type="button"
              >
                <Camera size={16} />
                {tr(language, 'Change Photo', 'প্রোফাইল ছবি পরিবর্তন করো')}
              </button>
            </div>

            {/* 1. Personal Info */}
            <div className={sectionClass}>
              <h3 className="font-display mb-4 break-words text-base font-extrabold leading-tight sm:text-lg">
                {tr(language, 'Personal Info', 'ব্যক্তিগত তথ্য')}
              </h3>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Full Name', 'পূর্ণ নাম')}
                  </span>
                  <input
                    className="input"
                    onChange={(event) => updateForm('firstName', event.target.value)}
                    placeholder={tr(language, 'Enter your name', 'তোমার নাম লিখো')}
                    value={form.firstName}
                  />
                  {fieldError('firstName')}
                  {isNameChanged(form, originalForm.firstName) && (
                    <span className="mt-1.5 flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                      <Info size={14} />
                      {tr(
                        language,
                        'Name can be changed once every 60 days',
                        'নাম পরিবর্তন ৬০ দিনে একবার করা যায়',
                      )}
                    </span>
                  )}
                </label>
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Phone Number', 'ফোন নম্বর (অ্যাকাউন্ট)')}
                  </span>
                  <span className="relative block">
                    <input className="input pr-11" readOnly value={profile?.user?.phone ?? ''} />
                    <Lock
                      className="muted pointer-events-none absolute top-1/2 right-4 -translate-y-1/2"
                      size={18}
                    />
                  </span>
                </label>
                <div>
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">{tr(language, 'Gender', 'লিঙ্গ')}</span>
                  <div className="flex gap-2.5">
                    {(
                      [
                        ['Male', tr(language, 'Male', 'পুরুষ')],
                        ['Female', tr(language, 'Female', 'মহিলা')],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        className={chipClass(form.gender.toLowerCase() === value.toLowerCase())}
                        key={value}
                        onClick={() => updateForm('gender', value)}
                        type="button"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Date of Birth', 'জন্মতারিখ')}
                  </span>
                  <input
                    className="input"
                    max={todayIso}
                    onChange={(event) =>
                      updateForm('dobIso', event.target.value ? `${event.target.value}T00:00:00Z` : '')
                    }
                    type="date"
                    value={dobDateValue}
                  />
                  <span className="muted mt-1 block text-xs font-bold">
                    {form.dobIso
                      ? formatDobDisplay(form.dobIso)
                      : tr(language, 'Select Date of Birth', 'জন্মতারিখ নির্বাচন করো')}
                  </span>
                </label>
              </div>
            </div>

            {/* 2. Guardian Info */}
            <div className={sectionClass}>
              <h3 className="font-display mb-4 break-words text-base font-extrabold leading-tight sm:text-lg">
                {tr(language, 'Guardian Info', 'অভিভাবকের তথ্য')}
              </h3>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Guardian Name', 'অভিভাবকের নাম')}
                  </span>
                  <input
                    className="input"
                    onChange={(event) => updateForm('guardianName', event.target.value)}
                    placeholder={tr(language, "Father's / Mother's name", 'মাতা / পিতার নাম')}
                    value={form.guardianName}
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Guardian Mobile', 'অভিভাবকের মোবাইল নম্বর')}
                  </span>
                  <input
                    className="input"
                    inputMode="tel"
                    onChange={(event) =>
                      updateForm('guardianMobile', digitsOnly(event.target.value, 11))
                    }
                    placeholder="01XXXXXXXXX"
                    value={form.guardianMobile}
                  />
                  {fieldError('guardianMobile')}
                </label>
              </div>
            </div>

            {/* 3. Institution */}
            <div className={sectionClass}>
              <h3 className="font-display mb-4 break-words text-base font-extrabold leading-tight sm:text-lg">
                {tr(language, 'Institution', 'শিক্ষাপ্রতিষ্ঠান')}
              </h3>
              <p className="flex items-center gap-2 rounded-xl bg-sky-500/10 p-3 text-sm font-bold">
                <Info className="shrink-0 text-[#0284C7]" size={18} />
                {tr(
                  language,
                  `Class: ${profile?.class?.display || profile?.class?.code || ''}  |  Group: ${localizedGroupName(profile?.study_group, language)}`,
                  `শ্রেণি: ${profile?.class?.display || profile?.class?.code || ''}  |  বিভাগ: ${localizedGroupName(profile?.study_group, language)}`,
                )}
              </p>
              <p className="muted mt-1.5 text-xs font-semibold">
                {tr(
                  language,
                  "Use 'Syllabus' in Settings to change class or group.",
                  "শ্রেণি/বিভাগ পরিবর্তন করতে 'সিলেবাস' অপশন ব্যবহার করো।",
                )}
              </p>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">{tr(language, 'Shift', 'শিফট')}</span>
                  <div className="flex gap-2">
                    {(
                      [
                        ['Morning', tr(language, 'Morning', 'মর্নিং')],
                        ['Day', tr(language, 'Day', 'ডে')],
                        ['NA', tr(language, 'N/A', 'প্রযোজ্য নয়')],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        className={chipClass(form.shift.toLowerCase() === value.toLowerCase())}
                        key={value}
                        onClick={() => updateForm('shift', value)}
                        type="button"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Division', 'বিভাগ (Division)')}
                  </span>
                  <select
                    className="input"
                    onChange={(event) => {
                      setSelectedDivisionCode(event.target.value)
                      setSelectedDistrictCode('')
                      setSelectedDistrictName('')
                      updateForm('selectedSchoolId', '')
                      setSelectedSchoolName('')
                    }}
                    value={selectedDivisionCode}
                  >
                    <option disabled value="">
                      {tr(language, 'Select Division', 'বিভাগ নির্বাচন করো')}
                    </option>
                    {selectedDivisionCode &&
                      !divisions.some((item) => item.code === selectedDivisionCode) && (
                        <option value={selectedDivisionCode}>
                          {profile?.school?.address?.division?.display ?? selectedDivisionCode}
                        </option>
                      )}
                    {divisions.map((item) => (
                      <option key={item.code ?? item.display} value={item.code ?? ''}>
                        {item.display ?? item.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'District', 'জেলা (District)')}
                  </span>
                  <select
                    className="input disabled:opacity-50"
                    disabled={!districts.length || districtsQuery.isFetching}
                    onChange={(event) => {
                      setSelectedDistrictCode(event.target.value)
                      setSelectedDistrictName(
                        districts.find((item) => item.code === event.target.value)?.display ?? '',
                      )
                      updateForm('selectedSchoolId', '')
                      setSelectedSchoolName('')
                    }}
                    value={selectedDistrictCode}
                  >
                    <option disabled value="">
                      {districtsQuery.isFetching && selectedDivisionCode
                        ? tr(language, 'Loading...', 'লোড হচ্ছে...')
                        : tr(language, 'Select District', 'জেলা নির্বাচন করো')}
                    </option>
                    {selectedDistrictCode &&
                      !districts.some((item) => item.code === selectedDistrictCode) && (
                        <option value={selectedDistrictCode}>
                          {selectedDistrictName || selectedDistrictCode}
                        </option>
                      )}
                    {districts.map((item) => (
                      <option key={item.code ?? item.display} value={item.code ?? ''}>
                        {item.display ?? item.code}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="md:col-span-2">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'School / College', 'স্কুল / কলেজ')}
                  </span>
                  <button
                    className="surface-2 flex w-full min-w-0 items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left shadow-sm transition duration-200 hover:-translate-y-px hover:border-sky-500/50 hover:shadow active:scale-[0.99]"
                    onClick={() => {
                      setSchoolSearch('')
                      setSchoolResults([])
                      setShowSchoolDialog(true)
                    }}
                    type="button"
                  >
                    <span className={`min-w-0 break-words leading-snug ${selectedSchoolName ? 'font-bold' : 'muted font-semibold'}`}>
                      {selectedSchoolName ||
                        tr(language, 'Search & select institution', 'স্কুল / কলেজ খুঁজে বেছে নাও')}
                    </span>
                    <Search className="shrink-0 text-[#0284C7]" size={20} />
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Board Exam Info */}
            <div className={sectionClass}>
              <h3 className="font-display mb-4 break-words text-base font-extrabold leading-tight sm:text-lg">
                {tr(language, 'Board Exam Info', 'বোর্ড পরীক্ষার তথ্য')}
              </h3>
              <div className="grid gap-4 md:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'SSC Board', 'এসএসসি বোর্ড (SSC Board)')}
                  </span>
                  <select
                    className="input"
                    onChange={(event) => updateForm('sscBoardName', event.target.value)}
                    value={form.sscBoardName}
                  >
                    <option disabled value="">
                      {tr(language, 'Select', 'নির্বাচন করো')}
                    </option>
                    {boardOptions(form.sscBoardName).map((board) => (
                      <option key={board} value={board}>
                        {board}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'SSC Roll Number', 'এসএসসি রোল নম্বর')}
                  </span>
                  <input
                    className="input"
                    inputMode="numeric"
                    onChange={(event) =>
                      updateForm('sscRollNumber', digitsOnly(event.target.value, 10))
                    }
                    placeholder={tr(language, 'e.g. 762180', 'যেমন: 762180')}
                    value={form.sscRollNumber}
                  />
                  {fieldError('sscRoll')}
                </label>
                <label className="block md:col-span-2">
                  <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                    {tr(language, 'Board Registration No.', 'বোর্ড রেজিস্ট্রেশন নম্বর')}
                  </span>
                  <input
                    className="input"
                    inputMode="numeric"
                    onChange={(event) =>
                      updateForm('boardRegNumber', digitsOnly(event.target.value, 12))
                    }
                    placeholder={tr(language, 'e.g. 2213531789', 'যেমন: 2213531789')}
                    value={form.boardRegNumber}
                  />
                  {fieldError('regNo')}
                </label>
                {isHscRelevant && (
                  <>
                    <label className="block">
                      <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                        {tr(language, 'HSC Board', 'এইচএসসি বোর্ড')}
                      </span>
                      <select
                        className="input"
                        onChange={(event) => updateForm('hscBoardName', event.target.value)}
                        value={form.hscBoardName}
                      >
                        <option disabled value="">
                          {tr(language, 'Select', 'নির্বাচন করো')}
                        </option>
                        {boardOptions(form.hscBoardName).map((board) => (
                          <option key={board} value={board}>
                            {board}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                        {tr(language, 'HSC Roll Number (Optional)', 'এইচএসসি রোল নম্বর (যদি থাকে)')}
                      </span>
                      <input
                        className="input"
                        inputMode="numeric"
                        onChange={(event) =>
                          updateForm('hscRollNumber', digitsOnly(event.target.value, 10))
                        }
                        placeholder={tr(language, 'e.g. 880000', 'যেমন: 880000')}
                        value={form.hscRollNumber}
                      />
                      {fieldError('hscRoll')}
                    </label>
                  </>
                )}
              </div>
            </div>
          </>
        )}

        {/* Sticky save bar (Android bottomBar) */}
        <div className="surface fixed inset-x-3 bottom-[calc(5.625rem+env(safe-area-inset-bottom))] z-30 rounded-[1.375rem] border shadow-[0_20px_50px_rgb(2_44_74/0.24)] lg:inset-x-0 lg:bottom-0 lg:rounded-none lg:border-x-0 lg:border-b-0 lg:shadow-[0_-8px_30px_rgba(2,132,199,0.12)]">
          <div className="mx-auto w-full max-w-3xl p-3 sm:p-4 lg:pb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              className="primary-btn flex w-full items-center justify-center gap-2 disabled:opacity-50"
              disabled={saveMutation.isPending || profileQuery.isLoading}
              onClick={handleSaveProfile}
              type="button"
            >
              <Save size={20} />
              {saveMutation.isPending
                ? tr(language, 'Saving...', 'সংরক্ষণ হচ্ছে...')
                : hasUnsavedChanges
                  ? tr(language, 'Save Changes', 'পরিবর্তন সংরক্ষণ করো')
                  : tr(language, 'Save', 'সংরক্ষণ করো')}
            </button>
          </div>
        </div>

        {/* School search dialog */}
        {showSchoolDialog && (
          <ModalPortal>
          <div
            className="fixed inset-0 z-[60] grid place-items-center bg-black/50 p-4"
            onClick={() => setShowSchoolDialog(false)}
          >
            <div
              className="surface flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col rounded-[1.5rem] p-5 shadow-2xl sm:p-6"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-extrabold">
                    {tr(language, 'Search Institution', 'স্কুল / কলেজ খুঁজুন')}
                  </h3>
                  {selectedDistrictName && (
                    <p className="muted text-xs font-bold">{selectedDistrictName}</p>
                  )}
                </div>
                <button
                  aria-label={tr(language, 'Close', 'বন্ধ করুন')}
                  className="ghost-btn !rounded-full !p-2"
                  onClick={() => setShowSchoolDialog(false)}
                  type="button"
                >
                  <X size={18} />
                </button>
              </div>
              <label className="surface-2 mt-4 flex items-center gap-3 rounded-xl px-4 py-1">
                <Search className="muted shrink-0" size={19} />
                <input
                  autoFocus
                  className="min-w-0 flex-1 bg-transparent py-3 font-semibold outline-none"
                  onChange={(event) => setSchoolSearch(event.target.value)}
                  placeholder={tr(language, 'Type institution name...', 'প্রতিষ্ঠানের নাম লিখো...')}
                  value={schoolSearch}
                />
              </label>
              <div className="mt-4 min-h-40 flex-1 overflow-y-auto">
                {schoolSearching ? (
                  <p className="muted py-10 text-center font-bold">
                    {tr(language, 'Loading...', 'লোড হচ্ছে...')}
                  </p>
                ) : schoolResults.length === 0 ? (
                  <p className="muted py-10 text-center font-bold">
                    {schoolSearch.trim()
                      ? tr(language, 'No institutions found', 'কোনো প্রতিষ্ঠান পাওয়া যায়নি')
                      : tr(language, 'Type a name to search', 'স্কুল খুঁজতে নাম লিখো')}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {schoolResults.map((school) => (
                      <button
                        className="surface-2 flex w-full min-w-0 items-center gap-3 break-words rounded-xl p-3.5 text-left font-bold leading-snug shadow-sm transition duration-200 hover:-translate-y-px hover:bg-sky-500/10 hover:shadow active:scale-[0.99]"
                        key={school.id ?? school.name}
                        onClick={() => {
                          updateForm('selectedSchoolId', school.id ?? '')
                          setSelectedSchoolName(school.name ?? '')
                          setShowSchoolDialog(false)
                        }}
                        type="button"
                      >
                        <School className="shrink-0 text-[#0284C7]" size={20} />
                        {school.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
          </ModalPortal>
        )}

        {/* Avatar sheet */}
        {showAvatarSheet && (
          <ModalPortal>
          <div
            className="fixed inset-0 z-[60] grid place-items-end bg-black/50 sm:place-items-center sm:p-4"
            onClick={() => setShowAvatarSheet(false)}
          >
            <div
              className="surface max-h-[calc(100dvh-1rem)] w-full max-w-lg overflow-y-auto rounded-t-[1.5rem] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-[1.5rem] sm:p-6"
              onClick={(event) => event.stopPropagation()}
            >
              <h3 className="font-display text-lg font-extrabold">
                {tr(language, 'Change Photo', 'প্রোফাইল ছবি পরিবর্তন')}
              </h3>
              <p className="muted mt-3 text-sm font-extrabold">
                {tr(language, 'Or choose an avatar', 'অথবা একটি অবতার বেছে নাও')}
              </p>
              <div className="mt-3 grid grid-cols-3 gap-3">
                {PRESET_AVATARS.map((url) => (
                  <button
                    aria-label={tr(language, 'Choose avatar', 'অবতার বেছে নিন')}
                    className={`mx-auto h-16 w-16 overflow-hidden rounded-full border-2 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-95 ${
                      form.avatarUrl === url ? 'border-[#0284C7]' : 'border-transparent'
                    }`}
                    key={url}
                    onClick={() => {
                      updateForm('avatarUrl', url)
                      setShowAvatarSheet(false)
                    }}
                    type="button"
                  >
                    <img decoding="async" alt="" className="h-full w-full object-cover" src={url} />
                  </button>
                ))}
              </div>
              <label className="mt-4 block">
                <span className="mb-2 block break-words text-sm font-extrabold leading-snug sm:text-[15px]">
                  {tr(language, 'Avatar image URL', 'প্রোফাইল ছবির লিংক')}
                </span>
                <input
                  className="input"
                  onChange={(event) => updateForm('avatarUrl', event.target.value)}
                  placeholder="https://…"
                  value={form.avatarUrl}
                />
              </label>
              <p className="muted mt-2 text-xs font-semibold">
                {tr(
                  language,
                  'Photo upload is not available: the server only accepts an avatar image link, so pick a preset or paste a link, then save.',
                  'ছবি আপলোডের সুবিধা নেই: সার্ভার শুধু প্রোফাইল ছবির লিংক নেয়, তাই অবতার বেছে নিন বা লিংক দিন, তারপর সংরক্ষণ করুন।',
                )}
              </p>
              {form.avatarUrl && (
                <button
                  className="ghost-btn mt-4 flex w-full items-center justify-center gap-2 text-rose-500"
                  onClick={() => {
                    updateForm('avatarUrl', '')
                    setShowAvatarSheet(false)
                  }}
                  type="button"
                >
                  <Trash2 size={18} />
                  {tr(language, 'Remove Current Photo', 'বর্তমান ছবি মুছে ফেলো')}
                </button>
              )}
            </div>
          </div>
          </ModalPortal>
        )}

        {/* Discard changes dialog */}
        {showDiscardDialog && (
          <ModalPortal>
          <div className="fixed inset-0 z-[60] grid place-items-center bg-black/50 p-4">
            <div className="surface max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-[1.5rem] p-5 shadow-2xl sm:p-6">
              <AlertTriangle className="text-amber-600" size={28} />
              <h3 className="font-display mt-3 text-lg font-extrabold">
                {tr(language, 'Discard Changes?', 'পরিবর্তন বাতিল করবে?')}
              </h3>
              <p className="muted mt-2 font-semibold">
                {tr(
                  language,
                  'You have unsaved changes. Leaving now will discard them.',
                  'তুমি কিছু তথ্য পরিবর্তন করেছ কিন্তু সংরক্ষণ করনি। বের হলে পরিবর্তন হারিয়ে যাবে।',
                )}
              </p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  className="ghost-btn"
                  onClick={() => setShowDiscardDialog(false)}
                  type="button"
                >
                  {tr(language, 'Stay', 'না, থাক')}
                </button>
                <button
                  className="ghost-btn font-extrabold text-rose-500"
                  onClick={() => {
                    setShowDiscardDialog(false)
                    setView(editReturn)
                  }}
                  type="button"
                >
                  {tr(language, 'Discard', 'হ্যাঁ, বাতিল করো')}
                </button>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </section>
    )
  }


  const bnDigits = (value: number, lang: 'bn' | 'en') =>
    lang === 'bn' ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]) : String(value)

  // SavedItemsScreen: filter chips, cards, empty state (exact strings/rules).
  const formatSavedTimestamp = (millis: number) => {
    // Android: SimpleDateFormat("dd MMM, yyyy \u2022 hh:mm a", locale)
    const locale = language === 'bn' ? 'bn-BD' : 'en-GB'
    const date = new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric',
    }).format(new Date(millis))
    const time = new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hour12: true,
    }).format(new Date(millis))
    return `${date} \u2022 ${time}`
  }
  const savedBlock = (
    <div>
      <div className="-mx-2 flex snap-x gap-2 overflow-x-auto scroll-px-2 px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist">
        {SAVED_FILTERS.map((filter) => {
          const selected = savedFilter === filter.id
          return (
            <button
              aria-selected={selected}
              className={`inline-flex max-w-[14rem] shrink-0 snap-start items-center gap-1.5 truncate whitespace-nowrap rounded-full border px-3.5 py-2 text-[13px] leading-tight shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.98] sm:px-4 ${
                selected
                  ? 'border-transparent bg-sky-600 font-bold text-white shadow-sm dark:bg-sky-500/25 dark:text-sky-200'
                  : 'border-slate-500/25 font-semibold hover:border-sky-500/50'
              }`}
              key={filter.id}
              onClick={() => setSavedFilter(filter.id)}
              role="tab"
              type="button"
            >
              {selected && <Check size={16} />}
              {language === 'bn' ? filter.bn : filter.en}
            </button>
          )
        })}
      </div>
      {savedQuery.isLoading ? (
        <p className="muted mt-6 font-bold">{tr(language, 'Loading saved items\u2026', 'সংরক্ষিত আইটেম লোড হচ্ছে\u2026')}</p>
      ) : filteredSaved.length ? (
        <div className="mt-3 grid items-start gap-3.5 sm:mt-4 sm:gap-4 md:grid-cols-2">
          {filteredSaved.map((item) => {
            const actions = savedItemActions(item)
            const question = parseQuestionContent(item.contentJson)
            const expanded = expandedSavedIds.has(item.id)
            const displaySubtitle = item.subtitle || question.chapterName
            const badge =
              item.type === 'QUESTION'
                ? { label: tr(language, 'Question', 'প্রশ্ন'), cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' }
                : item.type === 'NOTE'
                  ? { label: tr(language, 'Note', 'নোট'), cls: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' }
                  : item.type === 'CLASS'
                    ? { label: tr(language, 'Class', 'ক্লাস'), cls: 'bg-violet-500/15 text-violet-700 dark:text-violet-300' }
                    : { label: item.type, cls: 'bg-violet-500/15 text-violet-700 dark:text-violet-300' }
            return (
              <article
                className="surface min-w-0 rounded-[1.25rem] border border-slate-500/15 p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:border-sky-500/30 hover:shadow-[0_16px_38px_rgb(15_23_42/0.10)] sm:p-5"
                data-testid={`saved_item_card_${item.id}`}
                key={item.id}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className={`max-w-[45%] shrink-0 truncate whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold leading-tight ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {displaySubtitle?.trim() && (
                      <span className="muted truncate text-xs font-medium">{displaySubtitle}</span>
                    )}
                  </div>
                  <button
                    aria-label="Unsave"
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-amber-500 transition hover:bg-amber-500/10"
                    data-testid={`delete_saved_item_${item.id}`}
                    onClick={() => void deleteSaved(item)}
                    type="button"
                  >
                    <Bookmark fill="currentColor" size={20} />
                  </button>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-[15px] font-semibold leading-[22px]">
                  {item.title}
                </p>
                {actions.showQuestionOptions && (
                  <div className="mt-3 space-y-1.5">
                    {question.options.map((option, index) => {
                      const correct = isAnswerCorrect(question.correctOption, option.no)
                      const given = isAnswerCorrect(question.userGivenAns, option.no)
                      return (
                        <div
                          className={`flex min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-[13px] leading-snug ${
                            correct
                              ? 'border-emerald-500 bg-emerald-500/10 font-bold'
                              : given
                                ? 'border-rose-500 bg-rose-500/10'
                                : 'border-transparent bg-slate-500/5'
                          }`}
                          key={`${option.no}-${index}`}
                        >
                          <span
                            className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                              correct
                                ? 'bg-emerald-500 text-white'
                                : given
                                  ? 'bg-rose-500 text-white'
                                  : 'bg-slate-500/15'
                            }`}
                          >
                            {toBengaliLetter(option.no)}
                          </span>
                          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                            {cleanOptionText(option.description)}
                          </span>
                          {correct && <CheckCircle2 className="shrink-0 text-emerald-500" size={18} />}
                        </div>
                      )
                    })}
                  </div>
                )}
                {actions.showExplanationToggle && question.explanation && (
                  <>
                    <button
                      aria-expanded={expanded}
                      className="mt-3 flex w-full min-w-0 items-center justify-between gap-2 rounded-xl bg-slate-500/10 px-3 py-2.5 text-left transition duration-200 hover:bg-slate-500/15 active:scale-[0.99]"
                      onClick={() =>
                        setExpandedSavedIds((current) => {
                          const next = new Set(current)
                          if (next.has(item.id)) next.delete(item.id)
                          else next.add(item.id)
                          return next
                        })
                      }
                      type="button"
                    >
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-amber-600 dark:text-amber-400">
                        <Lightbulb size={16} />
                        {expanded
                          ? tr(language, 'Hide Solution', 'সমাধান লুকান')
                          : tr(language, 'View Explanation', 'ব্যাখ্যা ও সমাধান দেখুন')}
                      </span>
                      {expanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
                    </button>
                    {expanded && (
                      <p className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-amber-500/10 p-3 text-[13px] leading-relaxed">
                        {question.explanation}
                      </p>
                    )}
                  </>
                )}
                {actions.showOpenNote && (
                  <button
                    className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 break-words rounded-xl px-3 py-2.5 leading-tight shadow-md transition duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98] bg-[#2563EB] text-[13px] font-bold text-white transition hover:brightness-110"
                    onClick={() => openSavedItem(item, 'open-note')}
                    type="button"
                  >
                    <FileText size={18} />
                    {tr(language, 'Open Note / PDF', 'নোট / পিডিএফ ওপেন করুন')}
                  </button>
                )}
                {actions.showWatchClass && (
                  <button
                    className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 break-words rounded-xl px-3 py-2.5 leading-tight shadow-md transition duration-200 hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98] bg-[#0072EC] text-[13px] font-bold text-white transition hover:brightness-110"
                    onClick={() => openSavedItem(item, 'watch-class')}
                    type="button"
                  >
                    <PlayCircle size={20} />
                    {tr(language, 'Watch Class', 'ক্লাসটি দেখুন')}
                  </button>
                )}
                <p className="muted mt-2.5 flex items-center justify-end gap-1 text-[11px] opacity-80">
                  <Clock3 size={12} />
                  {formatSavedTimestamp(item.timestamp)}
                </p>
              </article>
            )
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center px-5 py-12 text-center sm:px-8 sm:py-16">
          <span className="grid h-[90px] w-[90px] place-items-center rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400">
            <Bookmark size={44} />
          </span>
          <p className="mt-5 text-[17px] font-bold">
            {tr(language, 'No Saved Items', 'কোনো সংরক্ষিত আইটেম পাওয়া যায়নি')}
          </p>
          <p className="muted mt-2 max-w-md text-[13px] leading-5">
            {savedFilter === 'QUESTION'
              ? tr(
                  language,
                  'Tap the bookmark icon during quizzes or results to save important questions.',
                  'কুইজ দেওয়ার সময় বা ফলাফল দেখার পর বুকমার্ক আইকনে চাপ দিয়ে গুরুত্বপূর্ণ প্রশ্ন সংরক্ষণ করুন।',
                )
              : tr(
                  language,
                  'Bookmark important questions, notes, or classes to access them anytime.',
                  'আপনার প্রয়োজনীয় প্রশ্ন, নোট বা ক্লাস সংরক্ষণ করে পরবর্তীতে দেখতে পারবেন।',
                )}
          </p>
        </div>
      )}
      {savedMessage && (
        <div
          className="fixed inset-x-4 bottom-[calc(5.875rem+env(safe-area-inset-bottom))] z-50 mx-auto w-fit max-w-[min(28rem,calc(100vw-2rem))] break-words rounded-xl bg-slate-900 px-4 py-3 text-center text-sm font-semibold leading-snug text-white shadow-2xl lg:bottom-6 dark:bg-slate-100 dark:text-slate-900"
          role="status"
        >
          {savedMessage}
        </div>
      )}
    </div>
  )

  const logoutDialog = showLogoutDialog ? (
    <ModalPortal>
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/60 p-4" role="dialog" aria-modal="true">
      <div className="surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-[1.5rem] p-5 shadow-2xl sm:p-6">
        <h3 className="font-display text-lg font-extrabold">
          {tr(language, 'Log Out?', 'লগআউট করবেন?')}
        </h3>
        <p className="muted mt-2 font-semibold">
          {tr(language, 'Are you sure you want to sign out of this account?', 'আপনি কি বর্তমান অ্যাকাউন্ট থেকে লগআউট করতে চান?')}
        </p>
        <p className="mt-4 font-extrabold">{tr(language, 'This will clear:', 'যা পরিষ্কার হবে:')}</p>
        <ul className="muted mt-1 list-disc space-y-1 pl-5 font-semibold">
          <li>{tr(language, 'Active login session & profile data', 'বর্তমান লগইন ও প্রোফাইল ডাটা')}</li>
          <li>{tr(language, 'Cached courses, routine & lessons', 'লোকাল রুটিন, কোর্স ও লেসন ক্যাশ')}</li>
          <li>{tr(language, 'Temporary media & PDF cache', 'অস্থায়ী মিডিয়া ও পিডিএফ ক্যাশ')}</li>
        </ul>
        <div className="mt-6 flex gap-3">
          <button className="ghost-btn flex-1" onClick={() => setShowLogoutDialog(false)} type="button">
            {tr(language, 'Cancel', 'বাতিল')}
          </button>
          <button
            className="flex-1 rounded-2xl bg-rose-600 px-4 py-3 font-extrabold text-white transition hover:bg-rose-700"
            onClick={() => {
              setShowLogoutDialog(false)
              onLogout()
            }}
            type="button"
          >
            {tr(language, 'Log Out', 'লগআউট')}
          </button>
        </div>
      </div>
    </div>
    </ModalPortal>
  ) : null

  // Sub-views replace the settings menu (Android screens), never stack below.
  const subHeader = (title: string, subtitle?: string, actions?: React.ReactNode) => (
    <div className="flex items-center gap-3">
      <button
        aria-label={tr(language, 'Back', 'পেছনে')}
        className="ghost-btn !rounded-full !p-2.5"
        onClick={() => setView('settings')}
        type="button"
      >
        <ArrowLeft size={20} />
      </button>
      <div className="min-w-0 flex-1">
        <h2 className="font-display truncate text-xl font-extrabold leading-tight sm:text-2xl">{title}</h2>
        {subtitle && <p className="muted truncate text-[13px] font-semibold leading-snug sm:text-sm">{subtitle}</p>}
      </div>
      {actions}
    </div>
  )

  if (view === 'profile') {
    const fullName =
      [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
      tr(language, 'Student', 'শিক্ষার্থী')
    return (
      <section className="mx-auto w-full max-w-3xl space-y-4 sm:space-y-5">
        {subHeader(
          tr(language, 'Profile', 'প্রোফাইল'),
          undefined,
          <>
            <button
              aria-label={tr(language, 'Edit Profile', 'প্রোফাইল এডিট')}
              className="ghost-btn !rounded-full !p-2.5"
              onClick={() => openEditProfile('profile')}
              type="button"
            >
              <Pencil size={19} />
            </button>
            <button
              aria-label={tr(language, 'Log Out', 'লগআউট')}
              className="ghost-btn !rounded-full !p-2.5 text-rose-500"
              onClick={() => setShowLogoutDialog(true)}
              type="button"
            >
              <LogOut size={19} />
            </button>
          </>,
        )}
        {/* Android ProfileScreen gamified hero; EXP/gamification lives ONLY here. */}
        <div className="overflow-hidden rounded-[1.75rem] border border-violet-500/40 bg-gradient-to-br from-[#0F172A] via-[#1E1B4B] to-[#311068] p-5 text-center text-white shadow-[0_20px_50px_rgb(30_27_75/0.32)] sm:p-6">
          {profile?.avatar ? (
            <img
              alt={tr(language, 'Profile Photo', 'প্রোফাইল ছবি')}
              className="mx-auto h-20 w-20 rounded-full border-[3px] border-amber-400 object-cover shadow-lg sm:h-24 sm:w-24"
              src={formatAvatarUrl(profile.avatar, profile.first_name)}
            />
          ) : (
            <span className="mx-auto grid h-20 w-20 place-items-center rounded-full border-[3px] border-amber-400 bg-white/10 font-display text-2xl font-extrabold shadow-lg sm:h-24 sm:w-24 sm:text-3xl">
              {(profile?.first_name?.trim()?.[0] ?? 'S').toUpperCase()}
            </span>
          )}
          <h3 className="font-display mt-4 break-words text-xl font-extrabold leading-tight sm:text-2xl">{fullName}</h3>
          {profile?.user?.phone && <p className="mt-1 text-sm font-semibold text-slate-300">{profile.user.phone}</p>}
          <span className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/60 bg-emerald-400/20 px-3 py-1 text-xs font-extrabold text-emerald-100">
            <CheckCircle2 size={14} />
            {tr(language, 'Active Student', 'সক্রিয় শিক্ষার্থী')}
          </span>
        </div>

        <GamificationCard />

        <div className="surface rounded-[1.5rem] p-4 shadow-[0_10px_30px_rgb(15_23_42/0.06)] sm:p-6">
          {[
            [tr(language, 'Class', 'শ্রেণি'), profile?.class?.display || profile?.class?.code || tr(language, 'Not Set', 'নির্ধারিত নয়')],
            [tr(language, 'Group', 'বিভাগ'), localizedGroupName(profile?.study_group, language) || tr(language, 'Not Set', 'নির্ধারিত নয়')],
            [tr(language, 'Institution', 'শিক্ষাপ্রতিষ্ঠান'), profile?.school?.name || tr(language, 'Add Institution', 'শিক্ষাপ্রতিষ্ঠান যুক্ত করুন')],
          ].map(([label, value], index) => (
            <div
              className={`flex min-w-0 items-center justify-between gap-4 py-3 ${index ? 'border-t border-slate-500/15' : ''}`}
              key={label}
            >
              <span className="muted font-bold">{label}</span>
              <span className="min-w-0 break-words text-right font-extrabold leading-snug">{value}</span>
            </div>
          ))}
        </div>

        <button
          className="surface flex w-full min-w-0 items-center gap-3.5 rounded-[1.5rem] p-4 text-left shadow-[0_10px_30px_rgb(15_23_42/0.06)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_38px_rgb(15_23_42/0.11)] active:translate-y-0 active:scale-[0.99] hover:border-amber-500/50 sm:gap-4 sm:p-5"
          onClick={() => setView('saved')}
          type="button"
        >
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
            <Bookmark size={21} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-extrabold">
              {tr(
                language,
                `Saved (${savedQuery.data?.length ?? 0})`,
                `সংরক্ষিত (${bnDigits(savedQuery.data?.length ?? 0, language)})`,
              )}
            </span>
            <span className="muted block truncate text-[13px] font-semibold leading-snug sm:text-sm">
              {tr(language, 'Bookmarked questions, notes & classes', 'বুকমার্ক করা প্রশ্ন, নোট ও ক্লাস')}
            </span>
          </span>
          <ChevronRight className="muted shrink-0" size={20} />
        </button>
        {logoutDialog}
      </section>
    )
  }

  if (view === 'wallpaper') {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4 sm:space-y-5">
        {subHeader(
          tr(language, 'Banner Themes', 'ব্যানার থিম'),
          tr(
            language,
            '7 interactive themes • 7-day auto',
            '৭টি ইন্টারঅ্যাক্টিভ থিম • ৭ দিনের অটো',
          ),
        )}
        <WallpaperSettingsPanel />
      </section>
    )
  }

  if (view === 'notifications') {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4 sm:space-y-5">
        {subHeader(
          tr(language, 'Notifications', 'নোটিফিকেশন'),
          tr(language, 'Class reminders & study alarms', 'ক্লাস রিমাইন্ডার ও স্টাডি অ্যালার্ম'),
        )}
        <NotificationSettingsPanel
          canViewProfiles={canViewProfiles}
          classCode={profile?.class?.code}
          passingYear={profile?.passing_year}
          phone={profile?.user?.phone}
          studyGroup={profile?.study_group}
          userId={userId}
        />
      </section>
    )
  }

  if (view === 'saved') {
    return (
      <section className="mx-auto w-full max-w-4xl space-y-4 sm:space-y-5">
        {subHeader(
          tr(language, 'Saved', 'সংরক্ষিত'),
          tr(
            language,
            `${filteredSaved.length} saved items`,
            `${bnDigits(filteredSaved.length, language)}টি আইটেম সংরক্ষিত`,
          ),
        )}
        {savedBlock}
      </section>
    )
  }

  const leadTime = getLeadTimeMinutes()
  const wallpaperBadge =
    headerWallpaper.type === 'preset_auto_daily'
      ? tr(language, 'Auto 7D', '৭ দিন অটো')
      : headerWallpaper.type === 'custom_code'
        ? headerWallpaper.customTitle || tr(language, 'Custom', 'কাস্টম')
        : headerWallpaper.type === 'custom_image'
          ? tr(language, 'Photo', 'ছবি')
          : (language === 'bn'
              ? effectiveWallpaperPreset(headerWallpaper.type).nameBn
              : effectiveWallpaperPreset(headerWallpaper.type).nameEn
            ).split(' ')[0] || tr(language, 'Theme', 'থিম')
  const themeLabel =
    themeMode === 'light'
      ? tr(language, 'Light mode', 'লাইট মোড')
      : themeMode === 'dark'
        ? tr(language, 'Dark mode', 'ডার্ক মোড')
        : tr(language, 'System default', 'সিস্টেম ডিফল্ট')
  const themeBadge =
    themeMode === 'light'
      ? tr(language, 'Light', 'লাইট')
      : themeMode === 'dark'
        ? tr(language, 'Dark', 'ডার্ক')
        : tr(language, 'Auto', 'অটো')
  const fullName =
    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
    tr(language, 'Student', 'শিক্ষার্থী')

  const sectionGroup = (title: string, icon: React.ReactNode, children: React.ReactNode) => (
    <div className="surface overflow-hidden rounded-[1.5rem] shadow-[0_10px_30px_rgb(15_23_42/0.06)]">
      <h3 className="font-display flex items-center gap-2 px-4 pb-1 pt-4 text-[15px] font-extrabold leading-tight sm:px-6 sm:pt-5 sm:text-base">
        {icon} {title}
      </h3>
      <div className="divide-y divide-slate-500/10">{children}</div>
    </div>
  )
  const actionRow = (input: {
    icon: React.ReactNode
    tint: string
    title: string
    subtitle: string
    badge?: string
    destructive?: boolean
    onClick: () => void
  }) => (
    <button
      className="flex w-full min-w-0 items-center gap-3 px-4 py-3.5 text-left transition duration-200 hover:bg-sky-500/5 active:bg-sky-500/10 sm:px-6 sm:py-4"
      onClick={input.onClick}
      type="button"
    >
      <span
        className="grid h-10 w-10 shrink-0 place-items-center rounded-[0.875rem] shadow-sm"
        style={{ backgroundColor: `${input.tint}24`, color: input.tint }}
      >
        {input.icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate font-extrabold leading-snug ${input.destructive ? 'text-rose-500' : ''}`}>
          {input.title}
        </span>
        <span className="muted block truncate text-[13px] font-semibold leading-snug sm:text-sm">{input.subtitle}</span>
      </span>
      {input.badge && (
        <span className="surface-2 max-w-[32%] shrink-0 truncate whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-extrabold leading-tight shadow-sm">
          {input.badge}
        </span>
      )}
      <ChevronRight className="muted shrink-0" size={19} />
    </button>
  )

  return (
    <section className="mx-auto w-full max-w-4xl space-y-4 sm:space-y-5">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-sky-500/15 text-[#0284C7]">
          <Settings size={20} />
        </span>
        <div>
          <h2 className="font-display min-w-0 break-words text-xl font-extrabold leading-tight sm:text-2xl">{tr(language, 'Settings', 'সেটিংস')}</h2>
          <p className="muted text-sm font-semibold">
            {tr(language, 'Account & preferences', 'অ্যাকাউন্ট ও পছন্দ')}
          </p>
        </div>
      </div>

      {/* Student profile hero (Android SettingsScreen): tap = Profile, pencil = Edit */}
      <div
        className="relative cursor-pointer overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#0B1528] via-[#1A367A] to-[#0284C7] p-4 text-white shadow-[0_20px_50px_rgb(8_47_73/0.30)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_24px_56px_rgb(8_47_73/0.36)] active:scale-[0.995] sm:p-6"
        onClick={() => setView('profile')}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setView('profile')
          }
        }}
      >
        <LiveHeaderBackground config={headerWallpaper} />
        <div className="relative">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            {profile?.avatar ? (
              <img
                alt={tr(language, 'Profile Photo', 'প্রোফাইল ছবি')}
                className="h-14 w-14 shrink-0 rounded-full border-2 border-sky-400 object-cover shadow-lg sm:h-16 sm:w-16"
                src={formatAvatarUrl(profile.avatar, profile.first_name)}
              />
            ) : (
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-sky-400 bg-white/15 shadow-lg sm:h-16 sm:w-16">
                <UserRound size={30} />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-display flex min-w-0 items-center gap-1.5 text-base font-extrabold leading-tight sm:text-lg">
                <span className="truncate">{fullName}</span>
                <BadgeCheck aria-label={tr(language, 'Verified', 'যাচাইকৃত')} className="shrink-0 text-sky-400" size={17} />
              </p>
              {profile?.user?.phone && (
                <p className="truncate text-sm font-semibold text-white/85">{profile.user.phone}</p>
              )}
              <p className="mt-2 flex flex-wrap gap-1.5">
                {(profile?.class?.display || profile?.class?.code) && (
                  <span className="max-w-full truncate whitespace-nowrap rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-extrabold leading-tight text-sky-200">
                    {profile?.class?.display || profile?.class?.code}
                  </span>
                )}
                {profile?.study_group && (
                  <span className="max-w-full truncate whitespace-nowrap rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-extrabold leading-tight text-amber-200">
                    {localizedGroupName(profile.study_group, language) || profile.study_group}
                  </span>
                )}
              </p>
            </div>
            <button
              aria-label={tr(language, 'Edit Profile', 'প্রোফাইল এডিট')}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
              onClick={(event) => {
                event.stopPropagation()
                openEditProfile('settings')
              }}
              type="button"
            >
              <Pencil size={18} />
            </button>
          </div>
          <div className="mt-4 flex min-w-0 items-center justify-between gap-3 rounded-2xl border border-white/15 bg-black/25 px-3 py-2.5 text-sm font-bold shadow-inner">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <GraduationCap className="shrink-0 text-sky-400" size={17} />
              <span className="truncate">{tr(language, 'Academic Program', 'একাডেমিক প্রোগ্রাম')}</span>
            </span>
            <span className="max-w-[45%] shrink-0 truncate text-sky-300">
              {profile?.school?.name || tr(language, 'Active', 'সক্রিয়')}
            </span>
          </div>
        </div>
      </div>

      {sectionGroup(
        tr(language, 'Academic', 'একাডেমিক'),
        <BookOpen className="text-[#0284C7]" size={18} />,
        <>
          {actionRow({
            icon: <UserRound size={19} />, tint: '#0284C7',
            title: tr(language, 'Profile', 'প্রোফাইল'),
            subtitle: tr(language, 'Personal & academic info', 'ব্যক্তিগত ও একাডেমিক তথ্য'),
            onClick: () => setView('profile'),
          })}
          {actionRow({
            icon: <Award size={19} />, tint: '#7C3AED',
            title: tr(language, 'Batch & Syllabus', 'ব্যাচ ও সিলেবাস'),
            subtitle: tr(language, 'Switch active program', 'সক্রিয় প্রোগ্রাম পরিবর্তন'),
            onClick: () => setView('syllabus'),
          })}
          {actionRow({
            icon: <Compass size={19} />, tint: '#059669',
            title: tr(language, 'Course Catalog', 'কোর্স ক্যাটালগ'),
            subtitle: tr(language, 'Explore courses & trials', 'নতুন কোর্স ও ফ্রি ট্রায়াল'),
            onClick: () => { window.location.hash = '#/courses' },
          })}
          {actionRow({
            icon: <Bookmark size={19} />, tint: '#D97706',
            title: tr(language, 'Saved Items', 'সংরক্ষিত আইটেম'),
            subtitle: tr(language, 'Bookmarked classes & notes', 'সেভ করা লেকচার ও নোট'),
            onClick: () => setView('saved'),
          })}
          {actionRow({
            icon: <BarChart3 size={19} />, tint: '#EA580C',
            title: tr(language, 'Report Card', 'রিপোর্ট কার্ড'),
            subtitle: tr(language, 'Results & progress', 'ফলাফল ও অগ্রগতি'),
            onClick: () => { window.location.hash = '#/report' },
          })}
          {/* Downloads row excluded on web (offline excluded). */}
        </>,
      )}

      {sectionGroup(
        tr(language, 'Preferences', 'পছন্দ ও থিম'),
        <SlidersHorizontal className="text-[#0284C7]" size={18} />,
        <>
          {actionRow({
            icon: <Languages size={19} />, tint: '#0EA5E9',
            title: tr(language, 'App Language', 'অ্যাপ ভাষা'),
            subtitle: language === 'bn' ? 'বাংলা' : 'English',
            badge: language === 'bn' ? 'বাংলা' : 'EN',
            onClick: () => setShowLanguageDialog(true),
          })}
          {actionRow({
            icon: <ImageIcon size={19} />, tint: '#EC4899',
            title: tr(language, 'Banner Themes', 'ব্যানার থিম'),
            subtitle: tr(language, '7 interactive & daily auto', '৭টি ইন্টারঅ্যাক্টিভ ও অটো থিম'),
            badge: wallpaperBadge,
            onClick: () => setView('wallpaper'),
          })}
          {actionRow({
            icon: <BellRing size={19} />, tint: '#D97706',
            title: tr(language, 'Notifications', 'নোটিফিকেশন'),
            subtitle: tr(
              language,
              `Class alert (${leadTime}m before)`,
              `ক্লাস অ্যালার্ম (${bnDigits(leadTime, language)} মি. আগে)`,
            ),
            badge: `${bnDigits(leadTime, language)}m`,
            onClick: () => setView('notifications'),
          })}
          {actionRow({
            icon: theme === 'dark' ? <Moon size={19} /> : <Sun size={19} />, tint: '#4F46E5',
            title: tr(language, 'Appearance', 'অ্যাপ থিম'),
            subtitle: themeLabel,
            badge: themeBadge,
            onClick: () => setShowThemeDialog(true),
          })}
          {/* Audio Equalizer row excluded on web. */}
        </>,
      )}

      {sectionGroup(
        tr(language, 'Account', 'অ্যাকাউন্ট'),
        <ShieldCheck className="text-[#0284C7]" size={18} />,
        actionRow({
          icon: <LogOut size={19} />, tint: '#DC2626',
          title: tr(language, 'Log Out', 'লগআউট'),
          subtitle: tr(language, 'Sign out & clear local data', 'অ্যাকাউন্ট থেকে প্রস্থান'),
          destructive: true,
          onClick: () => setShowLogoutDialog(true),
        }),
      )}

      {showLanguageDialog && (
        <ModalPortal>
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <div className="surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-[1.5rem] p-5 shadow-2xl sm:p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-sky-500/15 text-sky-500">
                <Languages size={20} />
              </span>
              <div>
                <h3 className="font-display text-lg font-extrabold">{tr(language, 'App Language', 'অ্যাপ ভাষা')}</h3>
                <p className="muted text-sm font-semibold">
                  {tr(language, 'Applies instantly across the app', 'সম্পূর্ণ অ্যাপে সাথে সাথেই পরিবর্তিত হবে')}
                </p>
              </div>
            </div>
            <div className="mt-5 space-y-3">
              {(
                [
                  { code: 'en', title: 'English', desc: 'Default interface language', mark: 'EN', tint: '#0284C7' },
                  { code: 'bn', title: 'বাংলা', desc: 'সম্পূর্ণ বাংলা ইন্টারফেস', mark: 'বাং', tint: '#10B981' },
                ] as const
              ).map((option) => (
                <button
                  aria-pressed={language === option.code}
                  className={`flex w-full min-w-0 items-center gap-3 rounded-2xl border-2 p-4 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.99] ${
                    language === option.code ? '' : 'surface-2 border-transparent'
                  }`}
                  key={option.code}
                  onClick={() => {
                    setLanguage(option.code)
                    setShowLanguageDialog(false)
                  }}
                  style={
                    language === option.code
                      ? { borderColor: option.tint, backgroundColor: `${option.tint}1A` }
                      : undefined
                  }
                  type="button"
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sm font-extrabold"
                    style={{ backgroundColor: `${option.tint}29`, color: option.tint }}
                  >
                    {option.mark}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-extrabold">{option.title}</span>
                    <span className="muted block text-sm font-semibold">{option.desc}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                    style={{ borderColor: language === option.code ? option.tint : 'currentColor' }}
                  >
                    {language === option.code && (
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: option.tint }} />
                    )}
                  </span>
                </button>
              ))}
            </div>
            <button className="ghost-btn mt-5 w-full" onClick={() => setShowLanguageDialog(false)} type="button">
              {tr(language, 'Close', 'বন্ধ করুন')}
            </button>
          </div>
        </div>
        </ModalPortal>
      )}

      {showThemeDialog && (
        <ModalPortal>
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <div className="surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-[1.5rem] p-5 shadow-2xl sm:p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-indigo-500/15 text-indigo-500">
                <Palette size={20} />
              </span>
              <div>
                <h3 className="font-display text-lg font-extrabold">{tr(language, 'Appearance', 'অ্যাপ থিম')}</h3>
                <p className="muted text-sm font-semibold">
                  {tr(language, 'Choose light or dark theme', 'পছন্দের থিম নির্বাচন করুন')}
                </p>
              </div>
            </div>
            <div className="mt-5 space-y-3">
              {(
                [
                  { mode: 'system', label: tr(language, 'System Default', 'সিস্টেম ডিফল্ট'), desc: tr(language, 'Follows device theme', 'ডিভাইস অনুযায়ী'), tint: '#0284C7', icon: <Contrast size={19} /> },
                  { mode: 'light', label: tr(language, 'Light Mode', 'লাইট মোড'), desc: tr(language, 'Bright & crisp display', 'উজ্জ্বল ও পরিষ্কার'), tint: '#F59E0B', icon: <Sun size={19} /> },
                  { mode: 'dark', label: tr(language, 'Dark Mode', 'ডার্ক মোড'), desc: tr(language, 'Easy on the eyes at night', 'রাতের জন্য আরামদায়ক'), tint: '#8B5CF6', icon: <Moon size={19} /> },
                ] as const
              ).map((option) => (
                <button
                  aria-pressed={themeMode === option.mode}
                  className={`flex w-full min-w-0 items-center gap-3 rounded-2xl border-2 p-4 text-left shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.99] ${
                    themeMode === option.mode ? '' : 'surface-2 border-transparent'
                  }`}
                  key={option.mode}
                  onClick={() => {
                    setThemeMode(option.mode)
                    setShowThemeDialog(false)
                  }}
                  style={
                    themeMode === option.mode
                      ? { borderColor: option.tint, backgroundColor: `${option.tint}1A` }
                      : undefined
                  }
                  type="button"
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-[0.875rem] shadow-sm"
                    style={{ backgroundColor: `${option.tint}29`, color: option.tint }}
                  >
                    {option.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-extrabold">{option.label}</span>
                    <span className="muted block text-sm font-semibold">{option.desc}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                    style={{ borderColor: themeMode === option.mode ? option.tint : 'currentColor' }}
                  >
                    {themeMode === option.mode && (
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: option.tint }} />
                    )}
                  </span>
                </button>
              ))}
            </div>
            <button className="ghost-btn mt-5 w-full" onClick={() => setShowThemeDialog(false)} type="button">
              {tr(language, 'Close', 'বন্ধ করুন')}
            </button>
          </div>
        </div>
        </ModalPortal>
      )}

      {logoutDialog}
    </section>
  )
}
