import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bookmark,
  CheckCircle2,
  Image as ImageIcon,
  LogOut,
  Moon,
  Search,
  Settings,
  Sun,
  Trash2,
  UserRound,
} from 'lucide-react'
import { db, type SavedItem } from '../lib/db'
import { tr, usePreferences } from '../lib/preferences'
import {
  EDUCATION_BOARDS,
  fetchDistricts,
  fetchDivisions,
  fetchEditableProfile,
  saveProfile,
  searchSchools,
  validateProfileForm,
  type ProfileFormState,
  type SchoolItem,
} from '../lib/profile'

const SyllabusChangePanel = lazy(() => import('../components/SyllabusChangePanel'))

export const WALLPAPER_PRESETS = [
  {
    id: 'preset_cosmic',
    nameBn: 'নীহারিকা গ্যালাক্সি',
    nameEn: 'Cosmic Nebula',
    descriptionBn: 'টাচে তারাগুলো কাছাকাছি এসে নক্ষত্রজাল তৈরি করে',
    descriptionEn: 'Stars drift toward touch and weave glowing constellations',
    colors: ['#030816', '#0F2547', '#2563EB'],
    accent: '#38BDF8',
  },
  {
    id: 'preset_aurora',
    nameBn: 'নর্দার্ন অরোরা',
    nameEn: 'Arctic Aurora',
    descriptionBn: 'আঙুলের স্পর্শে অরোরার আলোর পর্দা দুলে ওঠে',
    descriptionEn: 'Silky northern light ribbons bend and flare with your touch',
    colors: ['#021419', '#064E3B', '#10B981'],
    accent: '#34D399',
  },
  {
    id: 'preset_deep_ocean',
    nameBn: 'মায়াবী সমুদ্র',
    nameEn: 'Bioluminescent Sea',
    descriptionBn: 'স্পর্শে পানির ঢেউ ও উজ্জ্বল মায়াবী আলো ছড়িয়ে পড়ে',
    descriptionEn: 'Interactive ocean ripples and glowing bioluminescent waves',
    colors: ['#020C1B', '#0A2E4D', '#0EA5E9'],
    accent: '#22D3EE',
  },
  {
    id: 'preset_firefly_forest',
    nameBn: 'জোনাকি অরণ্য',
    nameEn: 'Firefly Forest',
    descriptionBn: 'টাচ করলে সোনালী জোনাকিরা আলোর ঝাঁক হয়ে ছুটে আসে',
    descriptionEn: 'Golden fireflies softly gather and glow around your fingertip',
    colors: ['#03110E', '#063729', '#84CC16'],
    accent: '#FACC15',
  },
  {
    id: 'preset_sakura_breeze',
    nameBn: 'সাকুরা গোধূলি',
    nameEn: 'Sakura Twilight',
    descriptionBn: 'স্পর্শের হাওয়ায় গোলাপি সাকুরা পাপড়ি ভেসে বেড়ায়',
    descriptionEn: 'Touch creates a gentle twilight breeze that swirls cherry petals',
    colors: ['#1A0826', '#701A75', '#F472B6'],
    accent: '#F9A8D4',
  },
  {
    id: 'preset_cyberpunk_matrix',
    nameBn: 'সাইবার নিয়ন',
    nameEn: 'Cyber Neon',
    descriptionBn: 'টাচে নিয়ন পালস রিং ও সিন্থওয়েভ এনার্জি ছড়িয়ে পড়ে',
    descriptionEn: 'Synthwave horizon with reactive neon pulse rings on touch',
    colors: ['#090214', '#4A044E', '#EC4899'],
    accent: '#F472B6',
  },
  {
    id: 'preset_royal_velvet',
    nameBn: 'রয়েল গোল্ড',
    nameEn: 'Royal Gold',
    descriptionBn: 'অবসিডিয়ান ভেলভেটে স্পর্শে ২৪ ক্যারেট স্বর্ণালী দ্যুতি',
    descriptionEn: 'Liquid 24K gold silk with shimmering touch-reactive sparkles',
    colors: ['#0B0804', '#422006', '#D97706'],
    accent: '#FBBF24',
  },
]

export function effectiveWallpaperPreset(type: string) {
  if (type === 'preset_auto_daily') {
    const day = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Dhaka',
      weekday: 'short',
    }).format(new Date())
    const index = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(day)
    return WALLPAPER_PRESETS[Math.max(0, index) % WALLPAPER_PRESETS.length]
  }
  return WALLPAPER_PRESETS.find((preset) => preset.id === type) ?? WALLPAPER_PRESETS[0]
}

const SAVED_FILTERS = [
  { id: 'ALL', en: 'All', bn: 'সব' },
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

export default function SettingsPage({
  userId,
  onLogout,
}: {
  userId: string
  onLogout: () => void
}) {
  const { language, setLanguage, theme, toggleTheme, headerWallpaper, setHeaderWallpaper } =
    usePreferences()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<ProfileFormState>(emptyForm)
  const [originalFirstName, setOriginalFirstName] = useState('')
  const [originalSchoolId, setOriginalSchoolId] = useState('')
  const [selectedDivisionCode, setSelectedDivisionCode] = useState('')
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('')
  const [selectedSchoolName, setSelectedSchoolName] = useState('')
  const [schoolSearch, setSchoolSearch] = useState('')
  const [schoolResults, setSchoolResults] = useState<SchoolItem[]>([])
  const [schoolSearching, setSchoolSearching] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState('')
  const [warning, setWarning] = useState('')
  const [savedFilter, setSavedFilter] = useState<(typeof SAVED_FILTERS)[number]['id']>('ALL')
  const [customWallpaperUrl, setCustomWallpaperUrl] = useState(headerWallpaper.customUri ?? '')

  const profileQuery = useQuery({
    queryKey: ['editable-profile', userId],
    queryFn: () => fetchEditableProfile(userId),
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
    queryFn: () => db.savedItems.orderBy('timestamp').reverse().toArray(),
  })

  useEffect(() => {
    const profile = profileQuery.data
    if (!profile) return
    const gender = ['FEMALE', 'F', 'FEMALE_', '2'].includes(
      (profile.gender ?? '').trim().toUpperCase(),
    )
      ? 'Female'
      : 'Male'
    setForm({
      firstName: profile.first_name ?? '',
      avatarUrl: profile.avatar ?? '',
      gender,
      dobIso: profile.dob ?? '',
      guardianName: profile.guardian_name ?? '',
      guardianMobile: profile.guardian_mobile ?? '',
      sscBoardName: profile.ssc_board_name ?? '',
      sscRollNumber: profile.board_roll_number ?? '',
      boardRegNumber: profile.board_reg_number ?? '',
      hscBoardName: profile.hsc_board_name ?? '',
      hscRollNumber: profile.hsc_board_roll_number ?? '',
      shift: profile.shift?.trim() || 'NA',
      otherTutoringSources: profile.other_tutoring_source?.length
        ? profile.other_tutoring_source
        : ['NA'],
      selectedSchoolId: profile.school?.id ?? '',
    })
    setOriginalFirstName(profile.first_name ?? '')
    setOriginalSchoolId(profile.school?.id ?? '')
    setSelectedDivisionCode(profile.school?.address?.division?.code ?? '')
    setSelectedDistrictCode(profile.school?.address?.district?.code ?? '')
    setSelectedSchoolName(profile.school?.name ?? '')
  }, [profileQuery.data])

  useEffect(() => {
    if (!schoolSearch.trim()) {
      setSchoolResults([])
      return
    }
    const timer = window.setTimeout(async () => {
      setSchoolSearching(true)
      try {
        setSchoolResults(
          await searchSchools({
            districtCode: selectedDistrictCode,
            divisionCode: selectedDivisionCode,
            name: schoolSearch,
          }),
        )
      } catch {
        setSchoolResults([])
      } finally {
        setSchoolSearching(false)
      }
    }, 300)
    return () => window.clearTimeout(timer)
  }, [schoolSearch, selectedDistrictCode, selectedDivisionCode])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const errors = validateProfileForm(form)
      setFieldErrors(errors)
      if (Object.keys(errors).length) {
        throw new Error(tr(language, 'Some fields are invalid, please check', 'কিছু তথ্য সঠিক নয়, চেক করুন'))
      }
      return saveProfile({ form, originalFirstName, originalSchoolId })
    },
    onSuccess: async (result) => {
      setMessage(result.message)
      setWarning(result.nameWarning ?? '')
      setOriginalFirstName(form.firstName)
      setOriginalSchoolId(form.selectedSchoolId)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profile', userId] }),
        queryClient.invalidateQueries({ queryKey: ['editable-profile', userId] }),
      ])
    },
    onError: (error) => {
      setMessage('')
      setWarning(error instanceof Error ? error.message : tr(language, 'Save failed', 'সংরক্ষণ ব্যর্থ'))
    },
  })

  const filteredSaved = useMemo(() => {
    const items = savedQuery.data ?? []
    if (savedFilter === 'ALL') return items
    if (savedFilter === 'OTHERS') {
      return items.filter((item) => !['QUESTION', 'NOTE', 'CLASS'].includes(item.type))
    }
    return items.filter((item) => item.type === savedFilter)
  }, [savedFilter, savedQuery.data])

  const updateForm = <K extends keyof ProfileFormState>(key: K, value: ProfileFormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const deleteSaved = async (item: SavedItem) => {
    await db.savedItems.delete(item.id)
    await queryClient.invalidateQueries({ queryKey: ['saved-items'] })
    await queryClient.invalidateQueries({ queryKey: ['home-local-progress'] })
  }

  const profile = profileQuery.data
  const isHscRelevant = ['C11', 'C12', 'HSC', 'ADMISSION'].includes(
    (profile?.class?.code ?? '').trim().toUpperCase(),
  )
  const dobDateValue = form.dobIso ? form.dobIso.slice(0, 10) : ''

  return (
    <section className="space-y-7">
      <div className="surface overflow-hidden rounded-[2rem] shadow-sm">
        <div
          className="relative min-h-44 p-7 text-white sm:p-9"
          style={{
            background:
              headerWallpaper.type === 'custom_image' && headerWallpaper.customUri
                ? `linear-gradient(rgba(2,6,23,${headerWallpaper.dimOpacity}), rgba(2,6,23,${headerWallpaper.dimOpacity})), url(${headerWallpaper.customUri}) center/cover`
                : `linear-gradient(135deg, ${effectiveWallpaperPreset(headerWallpaper.type).colors.join(', ')})`,
          }}
        >
          <div className="relative flex flex-wrap items-end gap-5">
            {form.avatarUrl ? (
              <img alt="" className="h-24 w-24 rounded-[2rem] border-4 border-white/30 object-cover shadow-2xl" src={form.avatarUrl} />
            ) : (
              <span className="grid h-24 w-24 place-items-center rounded-[2rem] bg-white/15 backdrop-blur">
                <UserRound size={42} />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold uppercase tracking-wide text-white/75">
                {profile?.class?.display || profile?.class?.code || 'MaxBird'}
                {profile?.study_group ? ` • ${profile.study_group}` : ''}
                {profile?.passing_year ? ` • ${profile.passing_year}` : ''}
              </p>
              <h2 className="font-display mt-1 truncate text-4xl font-extrabold">
                {[form.firstName, profile?.last_name].filter(Boolean).join(' ') || 'MaxBird student'}
              </h2>
              <p className="mt-1 text-white/80">
                {[profile?.user?.phone, profile?.user?.email, selectedSchoolName].filter(Boolean).join(' • ')}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
        <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
          <UserRound className="text-[#0284C7]" />
          {tr(language, 'Edit profile', 'প্রোফাইল সম্পাদনা')}
        </h3>
        {profileQuery.isLoading ? (
          <p className="muted mt-6 font-bold">{tr(language, 'Loading profile…', 'প্রোফাইল লোড হচ্ছে…')}</p>
        ) : profileQuery.isError ? (
          <p className="mt-6 font-bold text-rose-500">
            {profileQuery.error instanceof Error ? profileQuery.error.message : 'Profile load failed'}
          </p>
        ) : (
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Name', 'নাম')}</span>
              <input className="input" onChange={(event) => updateForm('firstName', event.target.value)} value={form.firstName} />
              {fieldErrors.firstName && <span className="mt-1 block text-sm font-bold text-rose-500">{fieldErrors.firstName}</span>}
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Avatar image URL', 'প্রোফাইল ছবির লিংক')}</span>
              <input className="input" onChange={(event) => updateForm('avatarUrl', event.target.value)} placeholder="https://…" value={form.avatarUrl} />
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Gender', 'লিঙ্গ')}</span>
              <select className="input" onChange={(event) => updateForm('gender', event.target.value)} value={form.gender}>
                <option value="Male">{tr(language, 'Male', 'ছেলে')}</option>
                <option value="Female">{tr(language, 'Female', 'মেয়ে')}</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Date of birth', 'জন্মতারিখ')}</span>
              <input
                className="input"
                onChange={(event) =>
                  updateForm('dobIso', event.target.value ? `${event.target.value}T00:00:00Z` : '')
                }
                type="date"
                value={dobDateValue}
              />
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Guardian name', 'অভিভাবকের নাম')}</span>
              <input className="input" onChange={(event) => updateForm('guardianName', event.target.value)} value={form.guardianName} />
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Guardian mobile', 'অভিভাবকের মোবাইল')}</span>
              <input className="input" inputMode="tel" onChange={(event) => updateForm('guardianMobile', event.target.value)} placeholder="01XXXXXXXXX" value={form.guardianMobile} />
              {fieldErrors.guardianMobile && <span className="mt-1 block text-sm font-bold text-rose-500">{fieldErrors.guardianMobile}</span>}
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">SSC {tr(language, 'board', 'বোর্ড')}</span>
              <select className="input" onChange={(event) => updateForm('sscBoardName', event.target.value)} value={form.sscBoardName}>
                <option value="">{tr(language, 'Select board', 'বোর্ড বেছে নিন')}</option>
                {EDUCATION_BOARDS.map((board) => <option key={board} value={board}>{board}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">SSC {tr(language, 'roll', 'রোল')}</span>
              <input className="input" inputMode="numeric" onChange={(event) => updateForm('sscRollNumber', event.target.value)} value={form.sscRollNumber} />
              {fieldErrors.sscRoll && <span className="mt-1 block text-sm font-bold text-rose-500">{fieldErrors.sscRoll}</span>}
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Registration number', 'রেজিস্ট্রেশন নম্বর')}</span>
              <input className="input" inputMode="numeric" onChange={(event) => updateForm('boardRegNumber', event.target.value)} value={form.boardRegNumber} />
              {fieldErrors.regNo && <span className="mt-1 block text-sm font-bold text-rose-500">{fieldErrors.regNo}</span>}
            </label>
            {isHscRelevant && (
              <>
                <label className="block">
                  <span className="mb-2 block font-extrabold">HSC {tr(language, 'board', 'বোর্ড')}</span>
                  <select className="input" onChange={(event) => updateForm('hscBoardName', event.target.value)} value={form.hscBoardName}>
                    <option value="">{tr(language, 'Select board', 'বোর্ড বেছে নিন')}</option>
                    {EDUCATION_BOARDS.map((board) => <option key={board} value={board}>{board}</option>)}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-2 block font-extrabold">HSC {tr(language, 'roll', 'রোল')}</span>
                  <input className="input" inputMode="numeric" onChange={(event) => updateForm('hscRollNumber', event.target.value)} value={form.hscRollNumber} />
                  {fieldErrors.hscRoll && <span className="mt-1 block text-sm font-bold text-rose-500">{fieldErrors.hscRoll}</span>}
                </label>
              </>
            )}
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Division', 'বিভাগ')}</span>
              <select
                className="input"
                onChange={(event) => {
                  setSelectedDivisionCode(event.target.value)
                  setSelectedDistrictCode('')
                  updateForm('selectedSchoolId', '')
                  setSelectedSchoolName('')
                }}
                value={selectedDivisionCode}
              >
                <option value="">{tr(language, 'Select division', 'বিভাগ বেছে নিন')}</option>
                {(divisionsQuery.data ?? []).map((item) => (
                  <option key={item.code ?? item.display} value={item.code ?? ''}>{item.display ?? item.code}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'District', 'জেলা')}</span>
              <select
                className="input"
                onChange={(event) => {
                  setSelectedDistrictCode(event.target.value)
                  updateForm('selectedSchoolId', '')
                  setSelectedSchoolName('')
                }}
                value={selectedDistrictCode}
              >
                <option value="">{tr(language, 'Select district', 'জেলা বেছে নিন')}</option>
                {(districtsQuery.data ?? []).map((item) => (
                  <option key={item.code ?? item.display} value={item.code ?? ''}>{item.display ?? item.code}</option>
                ))}
              </select>
            </label>
            <div className="md:col-span-2">
              <span className="mb-2 block font-extrabold">{tr(language, 'School / college', 'স্কুল / কলেজ')}</span>
              {selectedSchoolName && (
                <p className="mb-3 rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300">
                  {selectedSchoolName}
                </p>
              )}
              <label className="surface-2 flex items-center gap-3 rounded-2xl px-4 py-1">
                <Search className="muted shrink-0" size={19} />
                <input
                  className="min-w-0 flex-1 bg-transparent py-3 font-semibold outline-none"
                  onChange={(event) => setSchoolSearch(event.target.value)}
                  placeholder={tr(language, 'Search school or college…', 'স্কুল বা কলেজ খুঁজুন…')}
                  value={schoolSearch}
                />
              </label>
              {schoolSearching && <p className="muted mt-2 font-bold">{tr(language, 'Searching…', 'খোঁজা হচ্ছে…')}</p>}
              {schoolResults.length > 0 && (
                <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                  {schoolResults.map((school) => (
                    <button
                      className="surface-2 w-full rounded-2xl p-4 text-left font-bold transition hover:bg-sky-500/10"
                      key={school.id}
                      onClick={() => {
                        updateForm('selectedSchoolId', school.id ?? '')
                        setSelectedSchoolName(school.name ?? '')
                        setSchoolSearch('')
                        setSchoolResults([])
                      }}
                      type="button"
                    >
                      {school.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {message && (
          <p className="mt-5 flex gap-2 rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="shrink-0" /> {message}
          </p>
        )}
        {warning && <p className="mt-4 rounded-2xl bg-amber-500/10 p-4 font-bold text-amber-700 dark:text-amber-300">{warning}</p>}
        <button
          className="primary-btn mt-6 disabled:opacity-50"
          disabled={saveMutation.isPending || profileQuery.isLoading}
          onClick={() => saveMutation.mutate()}
          type="button"
        >
          {saveMutation.isPending ? tr(language, 'Saving…', 'সংরক্ষণ হচ্ছে…') : tr(language, 'Save profile', 'প্রোফাইল সংরক্ষণ করুন')}
        </button>
      </div>

      <Suspense
        fallback={
          <div className="surface rounded-[2rem] p-8 text-center font-bold">
            {tr(language, 'Loading syllabus…', 'সিলেবাস লোড হচ্ছে…')}
          </div>
        }
      >
        <SyllabusChangePanel
          currentClassCode={profile?.class?.code}
          currentGroup={profile?.study_group}
          currentPassingYear={profile?.passing_year}
        />
      </Suspense>

      <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
        <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
          <ImageIcon className="text-[#0284C7]" />
          {tr(language, 'Header wallpaper', 'হেডার ওয়ালপেপার')}
        </h3>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <button
            className={`overflow-hidden rounded-[1.5rem] border-2 text-left transition hover:-translate-y-1 ${
              headerWallpaper.type === 'preset_auto_daily' ? 'border-[#0284C7]' : 'border-transparent'
            }`}
            onClick={() => setHeaderWallpaper({ ...headerWallpaper, type: 'preset_auto_daily' })}
            type="button"
          >
            <span className="block h-28 bg-gradient-to-br from-[#030816] via-[#064E3B] to-[#D97706] p-4 font-display text-lg font-extrabold text-white">
              {tr(language, 'Auto daily', 'প্রতিদিন অটো')}
            </span>
            <span className="surface block p-4 text-sm font-bold">
              {tr(language, '7 themes, one for each day', '৭টি থিম, প্রতিদিন একটি')}
            </span>
          </button>
          {WALLPAPER_PRESETS.map((preset) => (
            <button
              className={`overflow-hidden rounded-[1.5rem] border-2 text-left transition hover:-translate-y-1 ${
                headerWallpaper.type === preset.id ? 'border-[#0284C7]' : 'border-transparent'
              }`}
              key={preset.id}
              onClick={() => setHeaderWallpaper({ ...headerWallpaper, type: preset.id })}
              type="button"
            >
              <span
                className="block h-28 p-4 font-display text-lg font-extrabold text-white"
                style={{ background: `linear-gradient(135deg, ${preset.colors.join(', ')})` }}
              >
                {language === 'bn' ? preset.nameBn : preset.nameEn}
              </span>
              <span className="surface block p-4 text-sm font-semibold">
                {language === 'bn' ? preset.descriptionBn : preset.descriptionEn}
              </span>
            </button>
          ))}
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
          <label className="block">
            <span className="mb-2 block font-extrabold">{tr(language, 'Custom image URL', 'নিজের ছবির লিংক')}</span>
            <input
              className="input"
              onChange={(event) => setCustomWallpaperUrl(event.target.value)}
              placeholder="https://…"
              value={customWallpaperUrl}
            />
          </label>
          <button
            className="primary-btn !w-auto px-7 disabled:opacity-50"
            disabled={!customWallpaperUrl.trim()}
            onClick={() =>
              setHeaderWallpaper({
                ...headerWallpaper,
                type: 'custom_image',
                customUri: customWallpaperUrl.trim(),
                customTitle: 'Custom image',
              })
            }
            type="button"
          >
            {tr(language, 'Use image', 'ছবি ব্যবহার করুন')}
          </button>
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <label className="surface-2 flex items-center justify-between rounded-2xl p-4 font-bold">
            {tr(language, 'Animation', 'অ্যানিমেশন')}
            <input
              checked={headerWallpaper.isAnimationEnabled}
              className="h-5 w-5 accent-[#0284C7]"
              onChange={(event) =>
                setHeaderWallpaper({ ...headerWallpaper, isAnimationEnabled: event.target.checked })
              }
              type="checkbox"
            />
          </label>
          <label className="surface-2 rounded-2xl p-4 font-bold">
            <span className="mb-2 flex justify-between">
              <span>{tr(language, 'Dim overlay', 'অন্ধকার আবরণ')}</span>
              <span>{Math.round(headerWallpaper.dimOpacity * 100)}%</span>
            </span>
            <input
              className="w-full accent-[#0284C7]"
              max="0.8"
              min="0"
              onChange={(event) =>
                setHeaderWallpaper({ ...headerWallpaper, dimOpacity: Number(event.target.value) })
              }
              step="0.05"
              type="range"
              value={headerWallpaper.dimOpacity}
            />
          </label>
        </div>
      </div>

      <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
        <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
          <Bookmark className="text-[#0284C7]" />
          {tr(language, 'Saved items', 'সংরক্ষিত আইটেম')}
        </h3>
        <div className="mt-5 flex flex-wrap gap-2">
          {SAVED_FILTERS.map((filter) => (
            <button
              className={`rounded-full px-4 py-2 text-sm font-extrabold ${
                savedFilter === filter.id ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'
              }`}
              key={filter.id}
              onClick={() => setSavedFilter(filter.id)}
              type="button"
            >
              {language === 'bn' ? filter.bn : filter.en}
            </button>
          ))}
        </div>
        {savedQuery.isLoading ? (
          <p className="muted mt-6 font-bold">{tr(language, 'Loading saved items…', 'সংরক্ষিত আইটেম লোড হচ্ছে…')}</p>
        ) : filteredSaved.length ? (
          <div className="mt-6 space-y-3">
            {filteredSaved.map((item) => (
              <article className="surface-2 flex items-start gap-4 rounded-[1.5rem] p-5" key={item.id}>
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-sky-500/12 text-[#0284C7]">
                  <Bookmark size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold">{item.title}</p>
                  {item.subtitle && <p className="muted mt-1 text-sm">{item.subtitle}</p>}
                  <p className="muted mt-2 text-xs font-bold">
                    {item.type} • {new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium' }).format(new Date(item.timestamp))}
                  </p>
                </div>
                <button
                  aria-label="Delete saved item"
                  className="ghost-btn !rounded-full !p-2 text-rose-500"
                  onClick={() => void deleteSaved(item)}
                  type="button"
                >
                  <Trash2 size={18} />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="muted mt-6 font-bold">
            {tr(language, 'No saved items in this category yet.', 'এই বিভাগে এখনো কোনো সংরক্ষিত আইটেম নেই।')}
          </p>
        )}
      </div>

      <div className="surface rounded-[2rem] p-6 shadow-sm sm:p-8">
        <h3 className="font-display inline-flex items-center gap-2 text-2xl font-extrabold">
          <Settings className="text-[#0284C7]" />
          {tr(language, 'Settings', 'সেটিংস')}
        </h3>
        <div className="mt-6 space-y-4">
          <div className="surface-2 flex items-center justify-between rounded-2xl p-4">
            <span className="inline-flex items-center gap-2 font-bold">
              {theme === 'dark' ? <Moon size={18} /> : <Sun size={18} />}
              {tr(language, 'Theme', 'থিম')}
            </span>
            <button className="ghost-btn" onClick={toggleTheme} type="button">
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
          <div className="surface-2 flex items-center justify-between rounded-2xl p-4">
            <span className="font-bold">{tr(language, 'Language', 'ভাষা')}</span>
            <div className="flex gap-2">
              <button className={language === 'bn' ? 'primary-btn !w-auto !px-4 !py-2' : 'ghost-btn'} onClick={() => setLanguage('bn')} type="button">
                বাংলা
              </button>
              <button className={language === 'en' ? 'primary-btn !w-auto !px-4 !py-2' : 'ghost-btn'} onClick={() => setLanguage('en')} type="button">
                English
              </button>
            </div>
          </div>
          <button className="ghost-btn flex w-full items-center justify-center gap-2" onClick={onLogout} type="button">
            <LogOut size={18} />
            {tr(language, 'Logout', 'লগআউট')}
          </button>
        </div>
      </div>
    </section>
  )
}
