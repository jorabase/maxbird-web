import { create } from 'zustand'

export type AppLanguage = 'bn' | 'en'
export type ThemeMode = 'light' | 'dark'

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
  headerWallpaper: HeaderWallpaperConfig
  setLanguage: (language: AppLanguage) => void
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
  setHeaderWallpaper: (config: HeaderWallpaperConfig) => void
}

function initialLanguage(): AppLanguage {
  return localStorage.getItem('app_language') === 'en' ? 'en' : 'bn'
}

function initialTheme(): ThemeMode {
  const saved = localStorage.getItem('app_theme_mode')
  if (saved === 'light' || saved === 'dark') return saved
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyTheme(theme: ThemeMode) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
}

function initialHeaderWallpaper(): HeaderWallpaperConfig {
  return {
    type: localStorage.getItem('header_wallpaper_type') || 'preset_cosmic',
    customUri: localStorage.getItem('header_wallpaper_custom_uri'),
    customTitle: localStorage.getItem('header_wallpaper_custom_title'),
    isAnimationEnabled: localStorage.getItem('header_wallpaper_anim_enabled') !== 'false',
    dimOpacity: Number(localStorage.getItem('header_wallpaper_dim') ?? 0.25) || 0.25,
    customThemeCode: localStorage.getItem('header_wallpaper_custom_code'),
  }
}

const startingTheme = initialTheme()
applyTheme(startingTheme)

export const usePreferences = create<PreferencesState>((set, get) => ({
  language: initialLanguage(),
  theme: startingTheme,
  setLanguage: (language) => {
    localStorage.setItem('app_language', language)
    set({ language })
  },
  setTheme: (theme) => {
    localStorage.setItem('app_theme_mode', theme)
    applyTheme(theme)
    set({ theme })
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
    localStorage.setItem('header_wallpaper_dim', String(config.dimOpacity))
    if (config.customThemeCode) localStorage.setItem('header_wallpaper_custom_code', config.customThemeCode)
    else localStorage.removeItem('header_wallpaper_custom_code')
    set({ headerWallpaper: config })
  },
}))

export function tr(language: AppLanguage, english: string, bengali: string): string {
  return language === 'bn' ? bengali : english
}
