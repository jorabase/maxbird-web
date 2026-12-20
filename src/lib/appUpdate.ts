// Ported from MaxBirdN update/AppUpdateRepository.kt.
// Web adaptation (per product rule): the Android version in app_updates never
// blocks the website. It is shown as a dismissible "download the Android app"
// notice, and the kill switch / maintenance flag is shown as a persistent
// maintenance banner instead of Android's full-screen lock.
import { shikhoApi } from './api'

export interface AppUpdateInfo {
  versionCode: number
  versionName: string
  minSupportedVersionCode: number
  title: string
  changelog: string
  downloadUrl: string
  buttonText: string
  isKillSwitchActive: boolean
  killSwitchTitle: string
  killSwitchMessage: string
  estimatedBackTime: string | null
  fileSizeMb: number | null
}

interface AppUpdateRow {
  latest_version_code?: number | string | null
  latest_version_name?: string | null
  min_supported_version_code?: number | string | null
  title?: string | null
  changelog?: string | null
  download_url?: string | null
  button_text?: string | null
  is_kill_switch?: boolean | string | null
  is_maintenance?: boolean | string | null
  kill_switch_title?: string | null
  kill_switch_message?: string | null
  estimated_back_time?: string | null
  file_size_mb?: number | string | null
}

/** Supabase numeric columns can arrive as strings; coerce, else null. */
function toNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function cleanStr(value: string | null | undefined, fallback = ''): string {
  const trimmed = value?.trim() ?? ''
  return !trimmed || trimmed.toLowerCase() === 'null' ? fallback : trimmed
}

function killSwitchDefaults(language: 'bn' | 'en') {
  return {
    title: language === 'bn' ? 'অ্যাপ আপডেটের কাজ চলছে' : 'App Update in Progress',
    message:
      language === 'bn'
        ? 'অ্যাপটিকে আরও উন্নত, দ্রুত ও নিরাপদ করতে বর্তমানে সার্ভার ও সিস্টেম আপডেটের কাজ চলছে। সাময়িক অসুবিধার জন্য আমরা আন্তরিকভাবে দুঃখিত। কাজ শেষ হওয়া মাত্রই অ্যাপটি পুনরায় চালু হবে।'
        : 'We are currently updating our servers and systems to make the app faster, better, and more secure. Sorry for the temporary inconvenience. The app will resume shortly.',
  }
}

/**
 * AppUpdateRepository.fetchLatestUpdate(): newest active app_updates row,
 * with the is_global_kill_switch_active RPC fallback when no row is visible.
 */
export async function fetchLatestAppUpdate(
  language: 'bn' | 'en' = 'bn',
): Promise<AppUpdateInfo | null> {
  const defaults = killSwitchDefaults(language)
  let rows: AppUpdateRow[] = []
  try {
    rows = await shikhoApi.supabaseTable<AppUpdateRow[]>(
      'app_updates',
      '?select=*&is_active=eq.true&order=updated_at.desc,created_at.desc&limit=1',
    )
  } catch (error) {
    // Android keeps cached state on error; still honour the kill-switch RPC,
    // otherwise throw so React Query retains the previous banner data.
    try {
      const active = await shikhoApi.supabaseRpc<unknown>('is_global_kill_switch_active', {})
      if (active === true || String(active).trim().toLowerCase() === 'true') {
        return {
          versionCode: 0, versionName: '', minSupportedVersionCode: 0,
          title: defaults.title, changelog: '', downloadUrl: '',
          buttonText: language === 'bn' ? 'এখনই ডাউনলোড ও আপডেট করুন' : 'Download & Update Now',
          isKillSwitchActive: true, killSwitchTitle: defaults.title,
          killSwitchMessage: defaults.message, estimatedBackTime: null, fileSizeMb: null,
        }
      }
    } catch { /* fall through to rethrow */ }
    throw error
  }
  const row = Array.isArray(rows) ? rows[0] : undefined
  if (!row) {
    try {
      const active = await shikhoApi.supabaseRpc<unknown>('is_global_kill_switch_active', {})
      if (active === true || String(active).trim().toLowerCase() === 'true') {
        return {
          versionCode: 0,
          versionName: '',
          minSupportedVersionCode: 0,
          title: defaults.title,
          changelog: '',
          downloadUrl: '',
          buttonText: language === 'bn' ? 'এখনই ডাউনলোড ও আপডেট করুন' : 'Download & Update Now',
          isKillSwitchActive: true,
          killSwitchTitle: defaults.title,
          killSwitchMessage: defaults.message,
          estimatedBackTime: null,
          fileSizeMb: null,
        }
      }
    } catch {
      // No active row and no kill switch: nothing to show.
    }
    return null
  }
  const versionCode = Math.trunc(toNumber(row.latest_version_code) ?? 0)
  return {
    versionCode,
    versionName: cleanStr(row.latest_version_name, '1.0.0'),
    minSupportedVersionCode: Math.trunc(toNumber(row.min_supported_version_code) ?? versionCode),
    title: cleanStr(
      row.title,
      language === 'bn' ? 'নির্ধারিত সংস্করণ ইনস্টল করুন' : 'Install Required Version',
    ),
    changelog: cleanStr(
      row.changelog,
      language === 'bn'
        ? 'অ্যাপে নতুন ফিচার এবং সিকিউরিটি আপডেট যুক্ত করা হয়েছে।'
        : 'New features and security updates have been added.',
    ),
    downloadUrl: cleanStr(row.download_url),
    buttonText: cleanStr(
      row.button_text,
      language === 'bn' ? 'এখনই ডাউনলোড ও আপডেট করুন' : 'Download & Update Now',
    ),
    isKillSwitchActive: [row.is_kill_switch, row.is_maintenance].some((v) => v === true || String(v).trim().toLowerCase() === 'true'),
    killSwitchTitle: cleanStr(row.kill_switch_title, defaults.title),
    killSwitchMessage: cleanStr(row.kill_switch_message, defaults.message),
    estimatedBackTime: cleanStr(row.estimated_back_time) || null,
    fileSizeMb: (() => {
      const size = toNumber(row.file_size_mb)
      return size !== null && size > 0 ? size : null
    })(),
  }
}

/** Android openDownloadUrl(): HTTPS only. */
export function safeDownloadUrl(url: string): string {
  const clean = url.trim()
  // InAppApkUpdater also blocks the https://t.me/ placeholder.
  if (/^https:\/\/t\.me\/?$/i.test(clean)) return ''
  return /^https:\/\//i.test(clean) ? clean : ''
}
