// Ported from MaxBirdN HeaderWallpaperModels.kt: HeaderWallpaperPresets
// (7 signature themes + Auto-Daily) and HeaderWallpaperCodeManager
// (MAXTHEME / JSON / hex / base64 theme codes, sample codes, imported list).
// Storage keys match SessionManager.kt; on web they live in this browser's
// localStorage only, so website wallpaper choices never change the Android app.

export interface WallpaperPreset {
  id: string
  nameBn: string
  nameEn: string
  categoryBn: string
  categoryEn: string
  descriptionBn: string
  descriptionEn: string
  colors: [string, string, string]
  accent: string
}

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  { id: 'preset_cosmic', nameBn: 'নীহারিকা গ্যালাক্সি', nameEn: 'Cosmic Nebula', categoryBn: 'মহাকাশ', categoryEn: 'Cosmic', descriptionBn: 'টাচে তারাগুলো কাছাকাছি এসে নক্ষত্রজাল তৈরি করে', descriptionEn: 'Stars drift toward touch and weave glowing constellations', colors: ['#030816', '#0F2547', '#2563EB'], accent: '#38BDF8' },
  { id: 'preset_aurora', nameBn: 'নর্দার্ন অরোরা', nameEn: 'Arctic Aurora', categoryBn: 'প্রকৃতি', categoryEn: 'Nature', descriptionBn: 'আঙুলের স্পর্শে অরোরার আলোর পর্দা দুলে ওঠে', descriptionEn: 'Silky northern light ribbons bend and flare with your touch', colors: ['#021419', '#064E3B', '#10B981'], accent: '#34D399' },
  { id: 'preset_deep_ocean', nameBn: 'মায়াবী সমুদ্র', nameEn: 'Bioluminescent Sea', categoryBn: 'প্রকৃতি', categoryEn: 'Nature', descriptionBn: 'স্পর্শে পানির ঢেউ ও উজ্জ্বল মায়াবী আলো ছড়িয়ে পড়ে', descriptionEn: 'Interactive ocean ripples and glowing bioluminescent waves', colors: ['#020C1B', '#0A2E4D', '#0EA5E9'], accent: '#22D3EE' },
  { id: 'preset_firefly_forest', nameBn: 'জোনাকি অরণ্য', nameEn: 'Firefly Forest', categoryBn: 'প্রকৃতি', categoryEn: 'Nature', descriptionBn: 'টাচ করলে সোনালী জোনাকিরা আলোর ঝাঁক হয়ে ছুটে আসে', descriptionEn: 'Golden fireflies softly gather and glow around your fingertip', colors: ['#03110E', '#063729', '#84CC16'], accent: '#FACC15' },
  { id: 'preset_sakura_breeze', nameBn: 'সাকুরা গোধূলি', nameEn: 'Sakura Twilight', categoryBn: 'প্রকৃতি', categoryEn: 'Nature', descriptionBn: 'স্পর্শের হাওয়ায় গোলাপি সাকুরা পাপড়ি ভেসে বেড়ায়', descriptionEn: 'Touch creates a gentle twilight breeze that swirls cherry petals', colors: ['#1A0826', '#701A75', '#F472B6'], accent: '#F9A8D4' },
  { id: 'preset_cyberpunk_matrix', nameBn: 'সাইবার নিয়ন', nameEn: 'Cyber Neon', categoryBn: 'নিয়ন ও রয়েল', categoryEn: 'Neon & Royal', descriptionBn: 'টাচে নিয়ন পালস রিং ও সিন্থওয়েভ এনার্জি ছড়িয়ে পড়ে', descriptionEn: 'Synthwave horizon with reactive neon pulse rings on touch', colors: ['#090214', '#4A044E', '#EC4899'], accent: '#F472B6' },
  { id: 'preset_royal_velvet', nameBn: 'রয়েল গোল্ড', nameEn: 'Royal Gold', categoryBn: 'নিয়ন ও রয়েল', categoryEn: 'Neon & Royal', descriptionBn: 'অবসিডিয়ান ভেলভেটে স্পর্শে ২৪ ক্যারেট স্বর্ণালী দ্যুতি', descriptionEn: 'Liquid 24K gold silk with shimmering touch-reactive sparkles', colors: ['#0B0804', '#422006', '#D97706'], accent: '#FBBF24' },
]

export const WALLPAPER_CATEGORY_KEYS = ['all', 'cosmic', 'nature', 'luxury'] as const
export type WallpaperCategoryKey = (typeof WALLPAPER_CATEGORY_KEYS)[number]

export function wallpaperCategoryLabel(key: WallpaperCategoryKey, language: 'bn' | 'en'): string {
  switch (key) {
    case 'cosmic': return language === 'bn' ? 'মহাকাশ' : 'Cosmic'
    case 'nature': return language === 'bn' ? 'প্রকৃতি' : 'Nature'
    case 'luxury': return language === 'bn' ? 'নিয়ন ও রয়েল' : 'Neon & Royal'
    default: return language === 'bn' ? 'সব থিম' : 'All'
  }
}

export function presetMatchesCategory(preset: WallpaperPreset, key: WallpaperCategoryKey): boolean {
  switch (key) {
    case 'cosmic': return preset.categoryEn === 'Cosmic'
    case 'nature': return preset.categoryEn === 'Nature'
    case 'luxury': return preset.categoryEn === 'Neon & Royal'
    default: return true
  }
}

/** 0..6 Sunday..Saturday in Asia/Dhaka (getTodayDayIndex). */
export function todayDayIndex(now = new Date()): number {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Dhaka', weekday: 'short' }).format(now)
  return Math.max(0, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(day))
}

export function presetForDayIndex(dayIndex: number): WallpaperPreset {
  return WALLPAPER_PRESETS[((dayIndex % 7) + 7) % 7]
}

export function dayShortLabel(dayIndex: number, language: 'bn' | 'en'): string {
  const labels = language === 'bn'
    ? ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি']
    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  return labels[((dayIndex % 7) + 7) % 7]
}

/** HeaderWallpaperPresets.resolveEffectiveType(). */
export function resolveEffectiveWallpaperType(type: string): string {
  return type === 'preset_auto_daily' ? presetForDayIndex(todayDayIndex()).id : type
}

export function effectiveWallpaperPreset(type: string): WallpaperPreset {
  if (type === 'preset_auto_daily') return presetForDayIndex(todayDayIndex())
  return WALLPAPER_PRESETS.find((preset) => preset.id === type) ?? WALLPAPER_PRESETS[0]
}

// ImportedWallpaperTheme + HeaderWallpaperCodeManager

export interface ImportedWallpaperTheme {
  id: string
  titleBn: string
  /** GALAXY | AURORA | MATRIX | PLASMA | SAKURA | FIREFLY | OCEAN | PRISM */
  effectStyle: string
  primaryHex: string
  secondaryHex: string
  accentHex: string
  particleHex: string
  speedMultiplier: number
  rawCode: string
}

export function themeToShareableCode(theme: ImportedWallpaperTheme): string {
  if (/^MAXTHEME:/i.test(theme.rawCode)) return theme.rawCode
  return `MAXTHEME:v1|${theme.titleBn.replace(/\|/g, ' ')}|${theme.effectStyle}|${theme.primaryHex}|${theme.secondaryHex}|${theme.accentHex}|${theme.particleHex}|${theme.speedMultiplier}`
}

export const THEME_EFFECT_STYLES: Array<{ key: string; en: string; bn: string }> = [
  { key: 'AURORA', en: 'Aurora Ribbon', bn: 'অরোরা ওয়েভ (Aurora)' },
  { key: 'GALAXY', en: 'Cosmic Galaxy', bn: 'কসমিক নেবুলা (Galaxy)' },
  { key: 'MATRIX', en: 'Cyber Grid', bn: 'সাইবার গ্রিড (Matrix)' },
  { key: 'PLASMA', en: 'Plasma Portal', bn: 'প্লাজমা পোর্টাল (Plasma)' },
  { key: 'SAKURA', en: 'Sakura Petals', bn: 'সাকুরা পাপড়ি (Sakura)' },
  { key: 'FIREFLY', en: 'Firefly Swarm', bn: 'জোনাকি আলো (Firefly)' },
  { key: 'OCEAN', en: 'Bioluminescent Ocean', bn: 'মায়াবী সমুদ্র (Ocean)' },
  { key: 'PRISM', en: 'Crystal Prism', bn: 'ক্রিস্টাল প্রিজম (Prism)' },
]

export const SAMPLE_COMMUNITY_CODES: ImportedWallpaperTheme[] = [
  { id: 'sample_andro_galaxy', titleBn: 'Andromeda Hyperspace', effectStyle: 'GALAXY', primaryHex: '#050816', secondaryHex: '#1E1B4B', accentHex: '#A855F7', particleHex: '#38BDF8', speedMultiplier: 1, rawCode: '' },
  { id: 'sample_neon_tokyo', titleBn: 'Neon Tokyo Nights', effectStyle: 'MATRIX', primaryHex: '#090418', secondaryHex: '#3B0764', accentHex: '#EC4899', particleHex: '#22D3EE', speedMultiplier: 1, rawCode: '' },
  { id: 'sample_golden_emerald', titleBn: 'Emerald Royal Gold', effectStyle: 'AURORA', primaryHex: '#022C22', secondaryHex: '#064E3B', accentHex: '#F59E0B', particleHex: '#FDE68A', speedMultiplier: 1, rawCode: '' },
  { id: 'sample_crimson_moon', titleBn: 'Crimson Eclipse', effectStyle: 'PLASMA', primaryHex: '#180409', secondaryHex: '#4C0519', accentHex: '#F43F5E', particleHex: '#FDA4AF', speedMultiplier: 1, rawCode: '' },
]

function ensureHex(candidate: string | null | undefined, fallback: string): string {
  if (!candidate?.trim()) return fallback
  const clean = candidate.trim().replace(/^#/, '').slice(-6)
  return clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean) ? `#${clean.toUpperCase()}` : fallback
}

function validStyle(style: string): string {
  const valid = new Set(THEME_EFFECT_STYLES.map((item) => item.key))
  return valid.has(style.toUpperCase()) ? style.toUpperCase() : 'AURORA'
}

/** Java String.hashCode(), so imported theme ids match Android's. */
function javaHashCode(value: string): number {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (Math.imul(31, hash) + value.charCodeAt(index)) | 0
  }
  return hash
}

export type ThemeCodeParseResult =
  | { ok: true; theme: ImportedWallpaperTheme }
  | { ok: false; error: string }

/** HeaderWallpaperCodeManager.parseThemeCode(), branch for branch. */
export function parseThemeCode(rawInput: string, language: 'bn' | 'en' = 'bn'): ThemeCodeParseResult {
  const tr = (en: string, bn: string) => (language === 'bn' ? bn : en)
  const trimmed = rawInput.trim()
  if (!trimmed) return { ok: false, error: tr('Theme code cannot be empty', 'থিম কোড খালি রাখা যাবে না') }
  try {
    let decodedCandidate = trimmed
    if (!/^MAXTHEME:/i.test(trimmed) && !trimmed.startsWith('{') && !trimmed.includes('#')) {
      try {
        // Android decodes base64 bytes as UTF-8 (Bengali titles survive).
        const normalized = trimmed
          .replace(/\s/g, '')
          .replace(/-/g, '+')
          .replace(/_/g, '/')
        const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
        const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0))
        decodedCandidate = new TextDecoder('utf-8').decode(bytes).trim()
      } catch {
        decodedCandidate = trimmed
      }
    }
    if (/^MAXTHEME:/i.test(decodedCandidate)) {
      const payload = decodedCandidate.slice(decodedCandidate.indexOf(':') + 1)
      const parts = payload.split('|').map((part) => part.trim())
      if (parts.length >= 6) {
        const offset = /^v/i.test(parts[0]) ? 1 : 0
        const speedRaw = Number.parseInt(parts[offset + 6] ?? '', 10)
        return {
          ok: true,
          theme: {
            id: `custom_${Math.abs(javaHashCode(decodedCandidate))}`,
            titleBn: parts[offset]?.trim() || tr('Custom Live Theme', 'কাস্টম লাইভ থিম'),
            effectStyle: validStyle(parts[offset + 1]?.toUpperCase() ?? 'AURORA'),
            primaryHex: ensureHex(parts[offset + 2], '#090D16'),
            secondaryHex: ensureHex(parts[offset + 3], '#1E1B4B'),
            accentHex: ensureHex(parts[offset + 4], '#38BDF8'),
            particleHex: ensureHex(parts[offset + 5], '#FFFFFF'),
            speedMultiplier: Number.isNaN(speedRaw) ? 1 : Math.min(3, Math.max(1, speedRaw)),
            rawCode: decodedCandidate,
          },
        }
      }
    }
    if (decodedCandidate.startsWith('{') && decodedCandidate.endsWith('}')) {
      const obj = JSON.parse(decodedCandidate) as Record<string, unknown>
      const text = (key: string) => (typeof obj[key] === 'string' ? (obj[key] as string) : '')
      const hasColorsArray = Array.isArray(obj.colors)
      const colors = hasColorsArray ? (obj.colors as unknown[]) : []
      const colorAt = (index: number) => (typeof colors[index] === 'string' ? (colors[index] as string) : '')
      // JSONObject.optInt coerces numeric strings and truncates.
      const speedParsed =
        typeof obj.speed === 'number'
          ? obj.speed
          : typeof obj.speed === 'string'
            ? Number.parseInt(obj.speed, 10)
            : NaN
      const speedRaw = Number.isFinite(speedParsed) ? speedParsed : 1
      const theme: ImportedWallpaperTheme = {
        id: `custom_${Math.abs(javaHashCode(decodedCandidate))}`,
        // optString("title", optString("name", default)): a present blank
        // title is preserved, not replaced.
        titleBn:
          typeof obj.title === 'string'
            ? obj.title
            : typeof obj.name === 'string'
              ? obj.name
              : tr('Custom JSON Theme', 'কাস্টম JSON থিম'),
        effectStyle: validStyle((text('style') || text('effect') || 'AURORA').toUpperCase()),
        // When a colors array exists, missing entries do not fall back to
        // the object primary/secondary/accent fields (Android optString).
        primaryHex: ensureHex(hasColorsArray ? colorAt(0) : text('primary'), '#090D16'),
        secondaryHex: ensureHex(hasColorsArray ? colorAt(1) : text('secondary'), '#1E1B4B'),
        accentHex: ensureHex(hasColorsArray ? colorAt(2) : text('accent'), '#38BDF8'),
        particleHex: ensureHex(text('particle') || '#FFFFFF', '#FFFFFF'),
        speedMultiplier: Math.min(3, Math.max(1, Math.trunc(speedRaw) || 1)),
        rawCode: '',
      }
      return { ok: true, theme: { ...theme, rawCode: themeToShareableCode(theme) } }
    }
    const foundHexes = [...decodedCandidate.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})/g)].map(
      (match) => `#${match[1].slice(-6).toUpperCase()}`,
    )
    if (foundHexes.length > 0) {
      const c1 = foundHexes[0] ?? '#090D16'
      const detectedStyle =
        THEME_EFFECT_STYLES.map((item) => item.key).find((key) =>
          decodedCandidate.toLowerCase().includes(key.toLowerCase()),
        ) ?? 'AURORA'
      const customName = decodedCandidate
        .replace(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})/g, '')
        .replace(/[,|;:\-_]+/g, ' ')
        .trim()
      const theme: ImportedWallpaperTheme = {
        id: `custom_${Math.abs(javaHashCode(decodedCandidate))}`,
        titleBn: customName.length >= 2 && customName.length <= 32
          ? customName
          : tr('Custom Color Theme', 'কাস্টম কালার থিম'),
        effectStyle: detectedStyle,
        primaryHex: c1,
        secondaryHex: foundHexes[1] ?? c1,
        accentHex: foundHexes[2] ?? '#38BDF8',
        particleHex: foundHexes[3] ?? '#FFFFFF',
        speedMultiplier: 1,
        rawCode: '',
      }
      return { ok: true, theme: { ...theme, rawCode: themeToShareableCode(theme) } }
    }
    return {
      ok: false,
      error: tr(
        'Enter a valid code (e.g. MAXTHEME:... or #Hex colors)',
        'সঠিক থিম কোড দিন (যেমন: MAXTHEME:... অথবা #Hex কালার)',
      ),
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'parse error'
    return { ok: false, error: tr(`Invalid theme code: ${detail}`, `থিম কোডটি পড়া যায়নি: ${detail}`) }
  }
}

// Imported-theme list storage (SessionManager), same key/JSON shape as
// Android; web localStorage keeps it isolated from the app.
const IMPORTED_THEMES_KEY = 'imported_custom_header_themes'

export function getImportedCustomThemes(): ImportedWallpaperTheme[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(IMPORTED_THEMES_KEY) ?? '[]') as Array<Record<string, unknown>>
    if (!Array.isArray(parsed)) return []
    return parsed.map((obj, index) => {
      const theme: ImportedWallpaperTheme = {
        id: typeof obj.id === 'string' ? obj.id : `custom_${index}`,
        titleBn: typeof obj.titleBn === 'string' ? obj.titleBn : 'Custom Theme',
        effectStyle: typeof obj.effectStyle === 'string' ? obj.effectStyle : 'AURORA',
        primaryHex: typeof obj.primaryHex === 'string' ? obj.primaryHex : '#090D16',
        secondaryHex: typeof obj.secondaryHex === 'string' ? obj.secondaryHex : '#1E1B4B',
        accentHex: typeof obj.accentHex === 'string' ? obj.accentHex : '#38BDF8',
        particleHex: typeof obj.particleHex === 'string' ? obj.particleHex : '#FFFFFF',
        speedMultiplier: Math.min(3, Math.max(1, typeof obj.speedMultiplier === 'number' ? obj.speedMultiplier : 1)),
        rawCode: typeof obj.rawCode === 'string' ? obj.rawCode : '',
      }
      return { ...theme, rawCode: themeToShareableCode(theme) }
    })
  } catch {
    return []
  }
}

export function saveImportedCustomThemes(themes: ImportedWallpaperTheme[]): void {
  localStorage.setItem(
    IMPORTED_THEMES_KEY,
    JSON.stringify(themes.map((theme) => ({ ...theme, rawCode: themeToShareableCode(theme) }))),
  )
}

export function addImportedCustomTheme(theme: ImportedWallpaperTheme): ImportedWallpaperTheme[] {
  const next = [
    theme,
    ...getImportedCustomThemes().filter(
      (item) => item.id !== theme.id && item.titleBn.toLowerCase() !== theme.titleBn.toLowerCase(),
    ),
  ]
  saveImportedCustomThemes(next)
  return next
}

export function deleteImportedCustomTheme(themeId: string): ImportedWallpaperTheme[] {
  const next = getImportedCustomThemes().filter((item) => item.id !== themeId)
  saveImportedCustomThemes(next)
  return next
}
