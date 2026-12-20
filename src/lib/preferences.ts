import { create } from 'zustand'

export type AppLanguage = 'bn' | 'en'
export type ThemeMode = 'light' | 'dark'
// Android app_theme_mode: "system" (default) | "light" | "dark".
export type ThemeModeSetting = 'system' | 'light' | 'dark'

export interface HeaderWallpaperConfig {
  type: string
  customUri: string | null
  customTitle: string | null
  isAnimationEnabled: boolean
  dimOpacity: number
  customThemeCode: string | null
}

interface PreferencesState {
  language: AppLanguage
  theme: ThemeMode
  themeMode: ThemeModeSetting
  headerWallpaper: HeaderWallpaperConfig
  setLanguage: (language: AppLanguage) => void
  setTheme: (theme: ThemeMode) => void
  setThemeMode: (mode: ThemeModeSetting) => void
  toggleTheme: () => void
  setHeaderWallpaper: (config: HeaderWallpaperConfig) => void
}

function initialLanguage(): AppLanguage {
  // Website first-run default is Bengali (user preference); an explicitly
  // saved English choice is still honored.
  const code = localStorage.getItem('app_language')?.trim().toLowerCase()
  return code === 'en' || code === 'en-us' || code === 'english' ? 'en' : 'bn'
}

function initialThemeMode(): ThemeModeSetting {
  const saved = localStorage.getItem('app_theme_mode')
  return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system'
}

function resolveTheme(mode: ThemeModeSetting): ThemeMode {
  if (mode === 'light' || mode === 'dark') return mode
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyTheme(theme: ThemeMode) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  // Theme.kt edge-to-edge chrome: browser theme-color follows the canvas.
  const color = theme === 'dark' ? '#070D19' : '#F6F9FC'
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((meta) => meta.setAttribute('content', color))
}

function applyLanguage(language: AppLanguage) {
  document.documentElement.lang = language
}

function initialHeaderWallpaper(): HeaderWallpaperConfig {
  return {
    type: localStorage.getItem('header_wallpaper_type') || 'preset_cosmic',
    customUri: localStorage.getItem('header_wallpaper_custom_uri'),
    customTitle: localStorage.getItem('header_wallpaper_custom_title'),
    isAnimationEnabled: localStorage.getItem('header_wallpaper_anim_enabled') !== 'false',
    dimOpacity: (() => {
      const raw = localStorage.getItem('header_wallpaper_dim')
      const parsed = raw === null ? NaN : Number(raw)
      return Number.isFinite(parsed) ? Math.min(0.8, Math.max(0.1, parsed)) : 0.25
    })(),
    customThemeCode: localStorage.getItem('header_wallpaper_custom_code'),
  }
}

const startingThemeMode = initialThemeMode()
const startingTheme = resolveTheme(startingThemeMode)
applyTheme(startingTheme)
applyLanguage(initialLanguage())

export const usePreferences = create<PreferencesState>((set, get) => ({
  language: initialLanguage(),
  theme: startingTheme,
  themeMode: startingThemeMode,
  setLanguage: (language) => {
    localStorage.setItem('app_language', language)
    applyLanguage(language)
    set({ language })
  },
  setTheme: (theme) => {
    localStorage.setItem('app_theme_mode', theme)
    applyTheme(theme)
    set({ theme, themeMode: theme })
  },
  setThemeMode: (mode) => {
    const valid: ThemeModeSetting =
      mode === 'light' || mode === 'dark' || mode === 'system' ? mode : 'system'
    localStorage.setItem('app_theme_mode', valid)
    const resolved = resolveTheme(valid)
    applyTheme(resolved)
    set({ theme: resolved, themeMode: valid })
  },
  toggleTheme: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
  headerWallpaper: initialHeaderWallpaper(),
  setHeaderWallpaper: (config) => {
    localStorage.setItem('header_wallpaper_type', config.type)
    if (config.customUri) localStorage.setItem('header_wallpaper_custom_uri', config.customUri)
    else localStorage.removeItem('header_wallpaper_custom_uri')
    if (config.customTitle) localStorage.setItem('header_wallpaper_custom_title', config.customTitle)
    else localStorage.removeItem('header_wallpaper_custom_title')
    localStorage.setItem('header_wallpaper_anim_enabled', String(config.isAnimationEnabled))
    localStorage.setItem('header_wallpaper_dim', String(Math.min(0.8, Math.max(0.1, config.dimOpacity))))
    if (config.customThemeCode) localStorage.setItem('header_wallpaper_custom_code', config.customThemeCode)
    else localStorage.removeItem('header_wallpaper_custom_code')
    set({ headerWallpaper: config })
  },
}))

export function tr(language: AppLanguage, english: string, bengali: string): string {
  return language === 'bn' ? bengali : english
}

// System mode follows OS changes live (Android isSystemInDarkTheme()).
window
  .matchMedia('(prefers-color-scheme: dark)')
  .addEventListener('change', () => {
    const state = usePreferences.getState()
    if (state.themeMode !== 'system') return
    const resolved = resolveTheme('system')
    applyTheme(resolved)
    usePreferences.setState({ theme: resolved })
  })
