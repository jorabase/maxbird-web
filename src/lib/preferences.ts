import { create } from 'zustand'

export type AppLanguage = 'bn' | 'en'
export type ThemeMode = 'light' | 'dark'

interface PreferencesState {
  language: AppLanguage
  theme: ThemeMode
  setLanguage: (language: AppLanguage) => void
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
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
}))

export function tr(language: AppLanguage, english: string, bengali: string): string {
  return language === 'bn' ? bengali : english
}
