// Ported from MaxBirdN HeaderWallpaperSettingsScreen.kt + ThemeCodeStudioDialog:
import { ModalPortal } from './ModalPortal'
// live preview, Auto-Daily card, gallery photo + dark overlay, imported custom
// codes (apply/copy/delete), Live Motion switch, category chips, 7 interactive
// themes, and the Import/Create theme-code studio with sample codes.
// All state is web-local (localStorage), isolated from the Android app.
import { useMemo, useRef, useState } from 'react'
import { Check, Code2, Copy, ImagePlus, Infinity as InfinityIcon, Palette, Plus, Sparkles, Touchpad, Trash2, X } from 'lucide-react'
import LiveHeaderBackground from './LiveHeaderBackground'
import { tr, usePreferences, type HeaderWallpaperConfig } from '../lib/preferences'
import {
  SAMPLE_COMMUNITY_CODES,
  THEME_EFFECT_STYLES,
  WALLPAPER_CATEGORY_KEYS,
  WALLPAPER_PRESETS,
  addImportedCustomTheme,
  dayShortLabel,
  deleteImportedCustomTheme,
  effectiveWallpaperPreset,
  getImportedCustomThemes,
  parseThemeCode,
  presetForDayIndex,
  presetMatchesCategory,
  themeToShareableCode,
  todayDayIndex,
  wallpaperCategoryLabel,
  type ImportedWallpaperTheme,
  type WallpaperCategoryKey,
} from '../lib/wallpaper'

function configForTheme(base: HeaderWallpaperConfig, theme: ImportedWallpaperTheme): HeaderWallpaperConfig {
  return {
    ...base,
    type: 'custom_code',
    customTitle: theme.titleBn,
    customThemeCode: themeToShareableCode(theme),
  }
}

function bnDigits(value: number | string, language: 'bn' | 'en'): string {
  return language === 'bn'
    ? String(value).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
    : String(value)
}

export default function WallpaperSettingsPanel() {
  const { language, headerWallpaper, setHeaderWallpaper } = usePreferences()
  const [category, setCategory] = useState<WallpaperCategoryKey>('all')
  const [importedThemes, setImportedThemes] = useState<ImportedWallpaperTheme[]>(() =>
    getImportedCustomThemes(),
  )
  const [showStudio, setShowStudio] = useState(false)
  const [message, setMessage] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const todayPreset = presetForDayIndex(todayDayIndex())
  const filteredPresets = WALLPAPER_PRESETS.filter((preset) => presetMatchesCategory(preset, category))

  const applyImported = (theme: ImportedWallpaperTheme) => {
    setImportedThemes(addImportedCustomTheme(theme))
    setHeaderWallpaper(configForTheme(headerWallpaper, theme))
    setMessage(tr(language, `'${theme.titleBn}' applied`, `'${theme.titleBn}' চালু হয়েছে`))
  }

  const pickGalleryPhoto = async (file: File) => {
    // Android stores the gallery URI locally; on web the photo is downscaled
    // and kept in this browser only (never uploaded, never sent to the app).
    try {
      const bitmap = await createImageBitmap(file)
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      setHeaderWallpaper({
        ...headerWallpaper,
        type: 'custom_image',
        customUri: dataUrl,
        customTitle: tr(language, 'Custom Photo', 'গ্যালারি ছবি'),
      })
      setMessage(tr(language, 'Custom wallpaper applied', 'নিজস্ব ওয়ালপেপার সেট হয়েছে'))
    } catch {
      setMessage(tr(language, 'That image could not be read', 'ছবিটি পড়া যায়নি'))
    }
  }

  const isAutoDailyActive = headerWallpaper.type === 'preset_auto_daily'
  const setAutoDaily = (enabled: boolean) =>
    setHeaderWallpaper({
      ...headerWallpaper,
      type: enabled ? 'preset_auto_daily' : todayPreset.id,
      customThemeCode: null,
    })

  return (
    <div className="space-y-4">
      {/* 1. Live interactive preview (Android: Tap or drag + Live/Static) */}
      <div className="surface rounded-[1.5rem] p-3 shadow-sm">
        <div className="flex items-center justify-between gap-3 px-1 py-1">
          <span className="inline-flex items-center gap-1.5 text-sm font-extrabold">
            <Touchpad className="text-sky-500" size={16} />
            {tr(language, 'Tap or drag to interact', 'টাচ বা ড্র্যাগ করে দেখুন')}
          </span>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3 py-1 text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
            {headerWallpaper.isAnimationEnabled
              ? tr(language, 'Live', 'লাইভ')
              : tr(language, 'Static', 'স্থির')}
          </span>
        </div>
        <div className="relative mt-2 min-h-44 overflow-hidden rounded-[1.25rem] border border-sky-400/40 text-white">
          <LiveHeaderBackground config={headerWallpaper} />
          <div className="relative flex min-h-44 flex-col justify-end p-5">
            <p className="font-display text-xl font-extrabold drop-shadow">
              {headerWallpaper.type === 'custom_code'
                ? headerWallpaper.customTitle || tr(language, 'Custom Live Theme', 'কাস্টম লাইভ থিম')
                : headerWallpaper.type === 'custom_image'
                  ? headerWallpaper.customTitle || tr(language, 'Custom Photo', 'গ্যালারি ছবি')
                  : language === 'bn'
                    ? effectiveWallpaperPreset(headerWallpaper.type).nameBn
                    : effectiveWallpaperPreset(headerWallpaper.type).nameEn}
            </p>
          </div>
        </div>
      </div>
      {message && (
        <p className="rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300" role="status">
          {message}
        </p>
      )}

      {/* 2. Daily Auto Theme: card tap toggles, switch mirrors it, 7-day strip */}
      <div
        className={`surface cursor-pointer rounded-[1.5rem] border-2 p-4 shadow-sm transition sm:p-5 ${
          isAutoDailyActive ? 'border-sky-400' : 'border-transparent'
        }`}
        onClick={() => setAutoDaily(!isAutoDailyActive)}
        role="button"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            setAutoDaily(!isAutoDailyActive)
          }
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#0284C7] via-[#6366F1] to-[#EC4899] text-white">
              <Sparkles size={20} />
            </span>
            <div className="min-w-0">
              <p className="font-display font-extrabold">
                {tr(language, 'Daily Auto Theme', 'প্রতিদিন অটো থিম')}
              </p>
              <p className={`truncate text-sm font-semibold ${isAutoDailyActive ? 'text-[#0284C7]' : 'muted'}`}>
                {tr(
                  language,
                  `Today: ${todayPreset.nameEn} (7-day cycle)`,
                  `আজ: ${todayPreset.nameBn} (৭ দিনের চক্র)`,
                )}
              </p>
            </div>
          </div>
          <input
            aria-label={tr(language, 'Daily Auto Theme', 'প্রতিদিন অটো থিম')}
            checked={isAutoDailyActive}
            className="h-6 w-6 shrink-0 accent-[#0284C7]"
            onChange={(event) => setAutoDaily(event.target.checked)}
            onClick={(event) => event.stopPropagation()}
            type="checkbox"
          />
        </div>
        <div className="mt-4 grid grid-cols-7 gap-1.5">
          {WALLPAPER_PRESETS.map((preset, dayIndex) => {
            const isToday = dayIndex === todayDayIndex()
            return (
              <div
                className="surface-2 rounded-xl border px-1 py-2 text-center"
                key={preset.id}
                style={{
                  borderColor: isToday ? preset.accent : 'transparent',
                  backgroundColor: isToday ? `${preset.accent}33` : undefined,
                }}
              >
                <span
                  className="mx-auto block h-2 w-2 rounded-full"
                  style={{ backgroundColor: preset.accent }}
                />
                <span className={`mt-1 block truncate text-[11px] ${isToday ? 'font-extrabold' : 'muted font-semibold'}`}>
                  {dayShortLabel(dayIndex, language)}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* 3. Action row: Theme Code + Gallery Photo (picker always opens) */}
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          className="flex items-center gap-3 rounded-[1.25rem] bg-gradient-to-r from-[#6D28D9] via-[#4F46E5] to-[#0284C7] p-4 text-left text-white shadow-sm transition hover:-translate-y-0.5"
          onClick={() => setShowStudio(true)}
          type="button"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/20">
            <Code2 size={18} />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-extrabold">{tr(language, 'Theme Code', 'থিম কোড')}</span>
            <span className="block truncate text-xs font-semibold text-white/85">
              {tr(language, 'Import or create', 'ইমপোর্ট ও তৈরি')}
            </span>
          </span>
        </button>
        <button
          className={`surface flex items-center gap-3 rounded-[1.25rem] border-2 p-4 text-left shadow-sm transition hover:-translate-y-0.5 ${
            headerWallpaper.type === 'custom_image' ? 'border-pink-500' : 'border-transparent'
          }`}
          onClick={() => fileRef.current?.click()}
          type="button"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-pink-500/15 text-pink-500">
            <ImagePlus size={18} />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-extrabold">{tr(language, 'Gallery Photo', 'গ্যালারি ছবি')}</span>
            <span className="muted block truncate text-xs font-semibold">
              {tr(language, 'Use own image', 'নিজের ছবি দিন')}
            </span>
          </span>
        </button>
        <input
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void pickGalleryPhoto(file)
            event.target.value = ''
          }}
          ref={fileRef}
          type="file"
        />
      </div>

      {/* Saved photo + dark overlay (visible whenever a photo is saved;
          slider only while it is the active wallpaper, as in Android) */}
      {headerWallpaper.customUri && (
        <div className="surface rounded-[1.25rem] p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <img
              alt={tr(language, 'Saved photo', 'সংরক্ষিত ছবি')}
              className="h-12 w-12 shrink-0 rounded-xl object-cover"
              src={headerWallpaper.customUri}
            />
            <div className="min-w-0 flex-1">
              <p className="font-extrabold">{tr(language, 'Saved Photo', 'সংরক্ষিত ছবি')}</p>
              <p
                className={`text-sm font-semibold ${
                  headerWallpaper.type === 'custom_image'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'muted'
                }`}
              >
                {headerWallpaper.type === 'custom_image'
                  ? tr(language, 'Active', 'চালু আছে')
                  : tr(language, 'Tap to apply', 'ব্যবহার করতে ট্যাপ করুন')}
              </p>
            </div>
            {headerWallpaper.type !== 'custom_image' && (
              <button
                className="ghost-btn"
                onClick={() => setHeaderWallpaper({ ...headerWallpaper, type: 'custom_image' })}
                type="button"
              >
                {tr(language, 'Apply', 'সেট করুন')}
              </button>
            )}
          </div>
          {headerWallpaper.type === 'custom_image' && (
            <label className="mt-3 block font-bold">
              <span className="mb-1 flex justify-between text-sm">
                <span className="muted">{tr(language, 'Dark overlay', 'ডার্ক কন্ট্রাস্ট')}</span>
                <span className="text-pink-500">
                  {bnDigits(Math.trunc(headerWallpaper.dimOpacity * 100), language)}%
                </span>
              </span>
              <input
                className="w-full accent-[#EC4899]"
                max="0.8"
                min="0.1"
                onChange={(event) =>
                  setHeaderWallpaper({ ...headerWallpaper, dimOpacity: Number(event.target.value) })
                }
                step="0.01"
                type="range"
                value={Math.min(0.8, Math.max(0.1, headerWallpaper.dimOpacity))}
              />
            </label>
          )}
        </div>
      )}

      {/* Imported custom codes */}
      {(importedThemes.length > 0 || headerWallpaper.type === 'custom_code') && (
        <div>
          <div className="flex items-center justify-between gap-3">
            <h4 className="font-display text-lg font-extrabold">
              {tr(
                language,
                `Custom Codes (${importedThemes.length})`,
                `কাস্টম কোড (${bnDigits(importedThemes.length, language)})`,
              )}
            </h4>
            <button className="ghost-btn inline-flex items-center gap-1" onClick={() => setShowStudio(true)} type="button">
              <Plus size={16} /> {tr(language, 'Add', 'নতুন')}
            </button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {importedThemes.map((theme) => {
              const selected =
                headerWallpaper.type === 'custom_code' &&
                headerWallpaper.customThemeCode === themeToShareableCode(theme)
              return (
                <article
                  className={`surface flex items-center gap-3 rounded-[1.25rem] border-2 p-3 shadow-sm ${
                    selected ? 'border-violet-500' : 'border-transparent'
                  }`}
                  key={theme.id}
                >
                  <button
                    className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl text-left"
                    onClick={() => setHeaderWallpaper(configForTheme(headerWallpaper, theme))}
                    type="button"
                  >
                    <LiveHeaderBackground
                      config={{ ...configForTheme(headerWallpaper, theme), isAnimationEnabled: true }}
                      interactive={false}
                    />
                  </button>
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setHeaderWallpaper(configForTheme(headerWallpaper, theme))}
                    type="button"
                  >
                    <span className="block truncate font-extrabold">{theme.titleBn}</span>
                    <span className="muted block truncate text-xs font-semibold">
                      {theme.effectStyle} • {theme.primaryHex} → {theme.accentHex}
                    </span>
                    {selected && (
                      <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-extrabold text-violet-600 dark:text-violet-400">
                        <Check size={13} /> {tr(language, 'Active', 'চালু আছে')}
                      </span>
                    )}
                  </button>
                  <span className="flex shrink-0 gap-1">
                    <button
                      aria-label={tr(language, 'Copy Code', 'কোড কপি')}
                      className="ghost-btn !rounded-full !p-2 text-sky-500"
                      onClick={async () => {
                        await navigator.clipboard.writeText(themeToShareableCode(theme)).catch(() => undefined)
                        setMessage(tr(language, 'Theme code copied', 'থিম কোড কপি হয়েছে'))
                      }}
                      type="button"
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      aria-label={tr(language, 'Delete', 'মুছুন')}
                      className="ghost-btn !rounded-full !p-2 text-rose-500"
                      onClick={() => {
                        setImportedThemes(deleteImportedCustomTheme(theme.id))
                        if (selected) {
                          setHeaderWallpaper({ ...headerWallpaper, type: 'preset_cosmic', customThemeCode: null })
                        }
                      }}
                      type="button"
                    >
                      <Trash2 size={16} />
                    </button>
                  </span>
                </article>
              )
            })}
          </div>
        </div>
      )}

      {/* 4. Live Motion */}
      <label className="surface flex cursor-pointer items-center justify-between gap-4 rounded-[1.25rem] p-4 shadow-sm">
        <span className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-500/15 text-sky-500">
            <InfinityIcon size={19} />
          </span>
          <span className="min-w-0">
            <span className="block font-extrabold">{tr(language, 'Live Motion', 'লাইভ অ্যানিমেশন')}</span>
            <span className="muted block text-sm font-semibold">
              {tr(language, 'Smooth seamless motion', 'মসৃণ ও নিরবচ্ছিন্ন গতি')}
            </span>
          </span>
        </span>
        <input
          checked={headerWallpaper.isAnimationEnabled}
          className="h-6 w-6 shrink-0 accent-[#0284C7]"
          onChange={(event) =>
            setHeaderWallpaper({ ...headerWallpaper, isAnimationEnabled: event.target.checked })
          }
          type="checkbox"
        />
      </label>

      {/* 5. Interactive themes */}
      <div>
        <h4 className="font-display inline-flex items-center gap-2 text-lg font-extrabold">
          <Palette className="text-[#0284C7]" size={19} />
          {tr(
            language,
            `Interactive Themes (${WALLPAPER_PRESETS.length})`,
            `ইন্টারঅ্যাক্টিভ থিম (${bnDigits(WALLPAPER_PRESETS.length, language)})`,
          )}
        </h4>
        <div className="mt-3 flex flex-wrap gap-2">
          {WALLPAPER_CATEGORY_KEYS.map((key) => (
            <button
              aria-pressed={category === key}
              className={`rounded-full px-4 py-2 text-sm font-extrabold transition ${
                category === key ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'
              }`}
              key={key}
              onClick={() => setCategory(key)}
              type="button"
            >
              {wallpaperCategoryLabel(key, language)}
            </button>
          ))}
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {filteredPresets.map((preset) => {
            const selected = headerWallpaper.type === preset.id
            return (
              <button
                aria-pressed={selected}
                className="surface flex items-center gap-3 rounded-[1.25rem] border-2 p-3 text-left shadow-sm transition hover:-translate-y-0.5"
                key={preset.id}
                onClick={() =>
                  setHeaderWallpaper({ ...headerWallpaper, type: preset.id, customThemeCode: null })
                }
                style={{
                  borderColor: selected ? preset.accent : 'transparent',
                  backgroundColor: selected ? `${preset.accent}1A` : undefined,
                }}
                type="button"
              >
                <span className="relative block h-16 w-24 shrink-0 overflow-hidden rounded-xl">
                  <LiveHeaderBackground
                    config={{ ...headerWallpaper, type: preset.id, isAnimationEnabled: true }}
                    interactive={false}
                  />
                  <span className="absolute bottom-1 left-1 rounded-md bg-black/50 px-1.5 py-0.5 text-[9px] font-extrabold text-white">
                    {tr(language, 'TOUCH', 'টাচ')}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold">
                      {language === 'bn' ? preset.nameBn : preset.nameEn}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-extrabold"
                      style={{ backgroundColor: `${preset.accent}26`, color: preset.accent }}
                    >
                      {language === 'bn' ? preset.categoryBn : preset.categoryEn}
                    </span>
                  </span>
                  <span className="muted mt-1 line-clamp-2 block text-sm font-semibold">
                    {language === 'bn' ? preset.descriptionBn : preset.descriptionEn}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                  style={{ borderColor: selected ? preset.accent : 'currentColor' }}
                >
                  {selected && (
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.accent }} />
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {showStudio && (
        <ThemeCodeStudioDialog
          onApply={(theme) => {
            applyImported(theme)
            setShowStudio(false)
          }}
          onClose={() => setShowStudio(false)}
        />
      )}
    </div>
  )
}

function ThemeCodeStudioDialog({
  onApply,
  onClose,
}: {
  onApply: (theme: ImportedWallpaperTheme) => void
  onClose: () => void
}) {
  const { language, headerWallpaper } = usePreferences()
  const [tab, setTab] = useState<0 | 1>(0)
  const [codeInput, setCodeInput] = useState('')
  const [error, setError] = useState('')
  const [builderTitle, setBuilderTitle] = useState(tr(language, 'My Live Theme', 'আমার লাইভ থিম'))
  const [builderStyle, setBuilderStyle] = useState('AURORA')
  const [builderColors, setBuilderColors] = useState({
    primaryHex: '#061329',
    secondaryHex: '#1E1B4B',
    accentHex: '#38BDF8',
    particleHex: '#FDE68A',
  })

  const parsedPreview = useMemo(() => {
    if (!codeInput.trim()) return null
    const result = parseThemeCode(codeInput, language)
    return result.ok ? result.theme : null
  }, [codeInput, language])

  const builderTheme: ImportedWallpaperTheme = useMemo(
    () => ({
      id: `custom_${crypto.randomUUID().slice(0, 8)}`,
      // Android builderPreviewTheme: title.ifBlank { "Custom Theme" }.
      titleBn: builderTitle.trim() ? builderTitle : tr(language, 'Custom Theme', 'কাস্টম থিম'),
      effectStyle: builderStyle,
      ...builderColors,
      speedMultiplier: 1,
      rawCode: '',
    }),
    [builderColors, builderStyle, builderTitle, language],
  )

  const previewTheme = tab === 0 ? parsedPreview : builderTheme

  const apply = () => {
    if (tab === 1) {
      // Android applies the builder theme directly with
      // rawCode = toShareableCode(), preserving entered hex values.
      onApply({ ...builderTheme, rawCode: themeToShareableCode(builderTheme) })
      return
    }
    const result = parseThemeCode(codeInput, language)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onApply(result.theme)
  }

  const colorField = (
    key: keyof typeof builderColors,
    en: string,
    bn: string,
  ) => (
    <label className="block">
      <span className="mb-1 block text-xs font-extrabold">{tr(language, en, bn)}</span>
      <span className="flex items-center gap-2">
        <input
          aria-label={tr(language, en, bn)}
          className="h-11 w-12 shrink-0 cursor-pointer rounded-xl border border-transparent bg-transparent"
          onChange={(event) =>
            setBuilderColors((current) => ({ ...current, [key]: event.target.value.toUpperCase() }))
          }
          type="color"
          value={builderColors[key]}
        />
        <input
          className="input !px-3 !py-2 font-mono text-sm uppercase"
          onChange={(event) =>
            setBuilderColors((current) => ({ ...current, [key]: event.target.value }))
          }
          value={builderColors[key]}
        />
      </span>
    </label>
  )

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/60 p-4" role="dialog" aria-modal="true">
      <div className="surface w-full max-w-2xl rounded-[2rem] p-6 shadow-2xl sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h4 className="font-display text-2xl font-extrabold">{tr(language, 'Theme Code Studio', 'থিম কোড স্টুডিও')}</h4>
            <p className="muted mt-1">{tr(language, 'Import or build custom themes', 'কাস্টম থিম ইমপোর্ট বা তৈরি করুন')}</p>
          </div>
          <button aria-label={tr(language, 'Close', 'বন্ধ করুন')} className="ghost-btn !rounded-full !p-2" onClick={onClose} type="button">
            <X size={19} />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2">
          {([
            [0, tr(language, 'Import Code', 'কোড ইমপোর্ট')],
            [1, tr(language, 'Create', 'তৈরি করুন')],
          ] as const).map(([index, label]) => (
            <button
              className={`rounded-2xl px-4 py-3 font-extrabold transition ${
                tab === index ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'
              }`}
              key={index}
              onClick={() => setTab(index)}
              type="button"
            >
              {label}
            </button>
          ))}
        </div>

        {previewTheme && (
          <div className="relative mt-5 h-32 overflow-hidden rounded-[1.25rem]">
            <LiveHeaderBackground config={configForTheme(headerWallpaper, previewTheme)} />
            <span className="relative block p-4 font-display font-extrabold text-white">
              {tab === 0 ? `✓ ${previewTheme.titleBn}` : previewTheme.titleBn}
              <span className="block text-xs font-bold text-white/80">{previewTheme.effectStyle}</span>
            </span>
          </div>
        )}

        {tab === 0 ? (
          <div className="mt-5 space-y-4">
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Paste theme code', 'থিম কোড পেস্ট করুন')}</span>
              <textarea
                className="input min-h-24 font-mono text-sm"
                onChange={(event) => {
                  setCodeInput(event.target.value)
                  setError('')
                }}
                placeholder="MAXTHEME:v1|Name|AURORA|#090D16|#1E1B4B|#38BDF8|#FFF|1"
                value={codeInput}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                className="ghost-btn"
                onClick={async () => {
                  const pasted = await navigator.clipboard.readText().catch(() => '')
                  if (pasted.trim()) { setCodeInput(pasted); setError('') }
                  else setError(tr(language, 'Clipboard is empty', 'ক্লিপবোর্ডে কোনো কোড নেই'))
                }}
                type="button"
              >
                {tr(language, 'Paste', 'পেস্ট')}
              </button>
              {codeInput.trim() && (
                <button
                  className="ghost-btn"
                  onClick={() => {
                    setCodeInput('')
                    setError('')
                  }}
                  type="button"
                >
                  {tr(language, 'Clear', 'মুছুন')}
                </button>
              )}
            </div>
            {error && <p className="font-bold text-rose-500">{error}</p>}
            <div>
              <h5 className="font-display font-extrabold">{tr(language, 'Sample Codes', 'স্যাম্পল কোড')}</h5>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {SAMPLE_COMMUNITY_CODES.map((sample) => (
                  <button
                    className="relative h-20 overflow-hidden rounded-[1rem] text-left"
                    key={sample.id}
                    onClick={() => { setCodeInput(themeToShareableCode(sample)); setError('') }}
                    type="button"
                  >
                    <LiveHeaderBackground config={configForTheme(headerWallpaper, sample)} interactive={false} />
                    <span className="relative flex h-full items-end justify-between p-3 font-bold text-white">
                      <span>{sample.titleBn}<span className="block text-[11px] font-semibold text-white/80">{sample.effectStyle}</span></span>
                      <span className="rounded-full bg-white/20 px-2 py-1 text-xs">{tr(language, 'Use', 'ব্যবহার')}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <label className="block">
              <span className="mb-2 block font-extrabold">{tr(language, 'Theme Name', 'থিমের নাম')}</span>
              <input className="input" onChange={(event) => setBuilderTitle(event.target.value)} value={builderTitle} />
            </label>
            <div>
              <span className="mb-2 block font-extrabold">{tr(language, 'Effect Style', 'ইফেক্ট স্টাইল')}</span>
              <div className="flex flex-wrap gap-2">
                {THEME_EFFECT_STYLES.map((style) => (
                  <button
                    className={`rounded-full px-3 py-2 text-xs font-extrabold transition ${
                      builderStyle === style.key ? 'bg-[#0284C7] text-white' : 'bg-sky-500/10 text-[#0284C7]'
                    }`}
                    key={style.key}
                    onClick={() => setBuilderStyle(style.key)}
                    title={language === 'bn' ? style.bn : style.en}
                    type="button"
                  >
                    {style.key}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {colorField('primaryHex', 'Primary', 'মূল রঙ')}
              {colorField('accentHex', 'Accent', 'অ্যাকসেন্ট')}
              {colorField('secondaryHex', 'Secondary', 'দ্বিতীয়')}
              {colorField('particleHex', 'Particles', 'কণা')}
            </div>
          </div>
        )}

        <div className="mt-6 flex gap-3">
          <button className="ghost-btn flex-1" onClick={onClose} type="button">
            {tr(language, 'Cancel', 'বাতিল')}
          </button>
          <button className="primary-btn flex-1" onClick={apply} type="button">
            {tr(language, 'Apply', 'চালু করুন')}
          </button>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}
