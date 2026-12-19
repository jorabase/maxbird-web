import { tr, type AppLanguage } from './preferences'

/**
 * notice/AppNotice.kt + AppNoticeRepository.kt: admin-managed notices from
 * Supabase `app_notices` (query lives in HomePage, exact Android endpoint:
 * ?is_active=eq.true&order=priority.desc,created_at.desc).
 */
export interface AppNotice {
  id: string
  title: string
  description: string | null
  imageUrl: string
  actionUrl: string | null
  actionButtonText: string
  priority: number
  isActive: boolean
  showAsPopup: boolean
  createdAt: string | null
}

// AppNoticeRepository prefs (maxbird_notice_prefs): same key names on web.
const KEY_DONT_SHOW_DATE = 'dont_show_date'
const KEY_SEEN_IDS = 'seen_notice_ids'

/** Repository cleanStr: missing/null/blank/"null" (any case) -> fallback. */
function cleanStr(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  const text = String(value).trim()
  return text === '' || text.toLowerCase() === 'null' ? fallback : text
}

/** org.json optBoolean(key, true): booleans pass through, "true" strings count. */
function optBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (value.trim().toLowerCase() === 'true') return true
    if (value.trim().toLowerCase() === 'false') return false
  }
  return fallback
}

/** org.json optInt(key, 0). */
function optInt(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(cleanStr(value))
  return Number.isFinite(num) ? Math.trunc(num) : fallback
}

/**
 * AppNoticeRepository.getActiveNotices parsing: defaults (is_active /
 * show_as_popup true, priority 0, button "View Details"/"বিস্তারিত দেখুন"),
 * and rows without an id or image_url are dropped. Server order is kept.
 */
export function parseNotices(raw: unknown, language: AppLanguage = 'bn'): AppNotice[] {
  if (!Array.isArray(raw)) return []
  const notices: AppNotice[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const id = cleanStr(obj.id)
    const imageUrl = cleanStr(obj.image_url)
    if (!id || !imageUrl) continue
    notices.push({
      id,
      title: cleanStr(obj.title),
      description: cleanStr(obj.description) || null,
      imageUrl,
      actionUrl: cleanStr(obj.action_url) || null,
      actionButtonText: cleanStr(
        obj.action_button_text,
        tr(language, 'View Details', 'বিস্তারিত দেখুন'),
      ),
      priority: optInt(obj.priority, 0),
      isActive: optBoolean(obj.is_active, true),
      showAsPopup: optBoolean(obj.show_as_popup, true),
      createdAt: cleanStr(obj.created_at) || null,
    })
  }
  return notices
}

/**
 * HomeScreen.handleNoticeAction URL rules, hardened for the web: only
 * https/http/tel/mailto pass through; a bare domain gets https:// prepended
 * (Android behaviour). Anything else (javascript:, data:, relative paths,
 * protocol-relative, whitespace) returns null and must not be opened.
 */
export function safeNoticeUrl(raw: string | null | undefined): string | null {
  const value = cleanStr(raw)
  if (!value || /\s/.test(value)) return null
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(value)?.[1]?.toLowerCase()
  if (scheme) {
    if (scheme === 'tel' || scheme === 'mailto') {
      return value.length > scheme.length + 1 ? value : null
    }
    if (scheme !== 'https' && scheme !== 'http') return null
    try {
      const url = new URL(value)
      return url.hostname ? url.href : null
    } catch {
      return null
    }
  }
  // Bare domain (e.g. example.com/page): Android prepends https://. Require a
  // dotted host (or localhost) so plain text / relative paths never open.
  if (value.startsWith('/') || value.startsWith('#') || value.startsWith('?')) return null
  try {
    const url = new URL(`https://${value}`)
    if (url.hostname !== 'localhost' && !url.hostname.includes('.')) return null
    return url.href
  } catch {
    return null
  }
}

/** handleNoticeAction PDF check: ends with .pdf or contains .pdf? (also .pdf#). */
export function isNoticePdfUrl(raw: string | null | undefined): boolean {
  const value = cleanStr(raw)
  if (!value) return false
  return /\.pdf($|[?#])/i.test(value)
}

export function popupNotices(notices: AppNotice[]): AppNotice[] {
  return notices.filter((notice) => notice.showAsPopup)
}

/** Local calendar date as yyyy-MM-dd (SimpleDateFormat in device timezone). */
function todayLocal(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function readSeenIds(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY_SEEN_IDS) ?? '[]')
    return new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [],
    )
  } catch {
    return new Set()
  }
}

/**
 * AppNoticeRepository.shouldShowPopup: show when popup notices exist, unless
 * "don't show again today" was chosen today AND every current popup id was
 * already seen — a brand-new notice id overrides the suppression.
 */
export function shouldShowNoticePopup(notices: AppNotice[]): boolean {
  const popups = popupNotices(notices)
  if (popups.length === 0) return false
  let suppressedDate: string | null = null
  try {
    suppressedDate = localStorage.getItem(KEY_DONT_SHOW_DATE)
  } catch {
    suppressedDate = null
  }
  const seenIds = readSeenIds()
  const hasBrandNewNotice = popups.some((notice) => !seenIds.has(notice.id))
  if (suppressedDate === todayLocal() && !hasBrandNewNotice) return false
  return true
}

/**
 * AppNoticeRepository.markPopupDismissed: union the current popup ids into
 * the seen set; only the checkbox writes dont_show_date (never cleared here).
 */
export function markNoticePopupDismissed(
  notices: AppNotice[],
  dontShowAgainToday: boolean,
): void {
  try {
    const seenIds = readSeenIds()
    for (const notice of popupNotices(notices)) seenIds.add(notice.id)
    localStorage.setItem(KEY_SEEN_IDS, JSON.stringify([...seenIds]))
    if (dontShowAgainToday) localStorage.setItem(KEY_DONT_SHOW_DATE, todayLocal())
  } catch {
    // Storage unavailable (private mode etc.): dismissal still closes the UI.
  }
}
