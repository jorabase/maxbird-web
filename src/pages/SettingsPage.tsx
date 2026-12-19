import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bookmark,
  CheckCircle2,
  LogOut,
  Moon,
  Search,
  Settings,
  Sun,
  Trash2,
  UserRound,
} from 'lucide-react'
import { db, type SavedItem } from '../lib/db'
import { openSavedItem, parseQuestionContent, savedItemActions } from '../lib/savedItems'
import { normalizeToOptionIndex } from '../lib/mcqAnswer'
import LiveHeaderBackground from '../components/LiveHeaderBackground'
import WallpaperSettingsPanel from '../components/WallpaperSettingsPanel'
import NotificationSettingsPanel from '../components/NotificationSettingsPanel'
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
import GamificationCard from '../components/GamificationCard'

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
  const [expandedSavedId, setExpandedSavedId] = useState<string | null>(null)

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
    if (!profileQuery.data) return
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
    }, 200)
    return () => window.clearTimeout(timer)
  }, [schoolSearch, selectedDistrictCode, selectedDivisionCode, profileQuery.data])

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
        <div className="relative min-h-44 overflow-hidden p-7 text-white sm:p-9">
          <LiveHeaderBackground config={headerWallpaper} />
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

      <GamificationCard />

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
            <div className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Avatar image URL', 'প্রোফাইল ছবির লিংক')}</span>
              <input className="input" onChange={(event) => updateForm('avatarUrl', event.target.value)} placeholder="https://…" value={form.avatarUrl} />
              <span className="muted mt-3 block text-sm font-bold">
                {tr(language, 'Or choose an avatar', 'অথবা একটি অবতার বেছে নাও')}
              </span>
              <span className="mt-2 flex flex-wrap items-center gap-3">
                {PRESET_AVATARS.map((url) => (
                  <button
                    aria-label={tr(language, 'Choose avatar', 'অবতার বেছে নিন')}
                    className={`h-14 w-14 overflow-hidden rounded-full border-2 transition hover:-translate-y-0.5 ${
                      form.avatarUrl === url ? 'border-[#0284C7]' : 'border-transparent'
                    }`}
                    key={url}
                    onClick={() => updateForm('avatarUrl', url)}
                    type="button"
                  >
                    <img alt="" className="h-full w-full object-cover" src={url} />
                  </button>
                ))}
                {form.avatarUrl && (
                  <button className="ghost-btn text-rose-500" onClick={() => updateForm('avatarUrl', '')} type="button">
                    {tr(language, 'Remove Current Photo', 'বর্তমান ছবি মুছে ফেলো')}
                  </button>
                )}
              </span>
              <span className="muted mt-2 block text-xs font-semibold">
                {tr(
                  language,
                  'Photo upload is not available: the server only accepts an avatar image link, so pick a preset or paste a link, then save.',
                  'ছবি আপলোডের সুবিধা নেই: সার্ভার শুধু প্রোফাইল ছবির লিংক নেয়, তাই অবতার বেছে নিন বা লিংক দিন, তারপর সংরক্ষণ করুন।',
                )}
              </span>
            </div>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Gender', 'লিঙ্গ')}</span>
              <select className="input" onChange={(event) => updateForm('gender', event.target.value)} value={form.gender}>
                <option value="Male">{tr(language, 'Male', 'ছেলে')}</option>
                <option value="Female">{tr(language, 'Female', 'মেয়ে')}</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Shift', 'শিফট')}</span>
              <select className="input" onChange={(event) => updateForm('shift', event.target.value)} value={form.shift}>
                <option value="Morning">{tr(language, 'Morning', 'প্রভাতী')}</option>
                <option value="Day">{tr(language, 'Day', 'দিবা')}</option>
                <option value="NA">NA</option>
                {!['Morning', 'Day', 'NA'].includes(form.shift) && (
                  <option value={form.shift}>{form.shift}</option>
                )}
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

      <WallpaperSettingsPanel />

      <NotificationSettingsPanel
        canViewProfiles={canViewProfiles}
        classCode={profile?.class?.code}
        passingYear={profile?.passing_year}
        phone={profile?.user?.phone}
        studyGroup={profile?.study_group}
        userId={userId}
      />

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
                  {(() => {
                    const actions = savedItemActions(item)
                    const expanded = expandedSavedId === item.id
                    const question = parseQuestionContent(item.contentJson)
                    const showToggle = actions.showQuestionOptions || actions.showExplanationToggle
                    if (!showToggle && !actions.showOpenNote && !actions.showWatchClass) return null
                    return (
                      <>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {actions.showWatchClass && (
                            <button
                              className="rounded-full bg-[#0284C7] px-4 py-2 text-sm font-extrabold text-white transition hover:bg-[#0369A1]"
                              onClick={() => openSavedItem(item, 'watch-class')}
                              type="button"
                            >
                              {tr(language, 'Watch Class', 'ক্লাসটি দেখুন')}
                            </button>
                          )}
                          {actions.showOpenNote && (
                            <button
                              className="rounded-full bg-[#0284C7] px-4 py-2 text-sm font-extrabold text-white transition hover:bg-[#0369A1]"
                              onClick={() => openSavedItem(item, 'open-note')}
                              type="button"
                            >
                              {tr(language, 'Open Note / PDF', 'নোট / পিডিএফ ওপেন করুন')}
                            </button>
                          )}
                          {showToggle && (
                            <button
                              className="rounded-full bg-[#0284C7] px-4 py-2 text-sm font-extrabold text-white transition hover:bg-[#0369A1]"
                              onClick={() => setExpandedSavedId(expanded ? null : item.id)}
                              type="button"
                            >
                              {expanded
                                ? tr(language, 'Hide Solution', 'সমাধান লুকান')
                                : tr(language, 'View Explanation', 'ব্যাখ্যা ও সমাধান দেখুন')}
                            </button>
                          )}
                        </div>
                        {expanded && showToggle && (
                          <div className="mt-3 space-y-2">
                            {actions.showQuestionOptions &&
                              question.options.map((option) => {
                                const optionIndex = normalizeToOptionIndex(option.no)
                                const correct = optionIndex !== null && optionIndex === normalizeToOptionIndex(question.correctOption)
                                const given = optionIndex !== null && optionIndex === normalizeToOptionIndex(question.userGivenAns)
                                return (
                                  <p
                                    className={`rounded-xl px-3 py-2 text-sm font-bold ${correct ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : given ? 'bg-rose-500/10 text-rose-500' : 'bg-sky-500/5'}`}
                                    key={option.no}
                                  >
                                    {option.no}. {option.description}
                                    {correct ? ' ✓' : ''}
                                  </p>
                                )
                              })}
                            {actions.showExplanationToggle && question.explanation && (
                              <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm font-semibold">
                                {question.explanation}
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    )
                  })()}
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
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['system', tr(language, 'System Default', 'সিস্টেম ডিফল্ট')],
                  ['light', tr(language, 'Light Mode', 'লাইট মোড')],
                  ['dark', tr(language, 'Dark Mode', 'ডার্ক মোড')],
                ] as const
              ).map(([mode, label]) => (
                <button
                  className={themeMode === mode ? 'primary-btn !w-auto !px-4 !py-2' : 'ghost-btn'}
                  key={mode}
                  onClick={() => setThemeMode(mode)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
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
