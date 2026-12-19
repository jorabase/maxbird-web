// Ported from MaxBirdN OneSignalPushManager.kt.
// Android identity/tags are preserved exactly:
// external id = normalized 11-digit phone, otherwise device hash/id;
// Account tags match Android. Device tags are web-scoped
// (platform/web_device_hash) so website login cannot overwrite the Android
// app's device_hash/display_device_id tags or settings. Supabase push-identity
// sync is intentionally not called from web until its live function is
// inspected: with a web device id and blank FCM token it could overwrite the
// Android enrollment push identity. The web subscription still joins the same
// OneSignal external ID (student phone), so targeted pushes reach both.
import { getWebDeviceId, normalizeDigits, shikhoApi } from './api'

export interface OneSignalIdentity {
  phone?: string | null
  userId?: string | null
  studentName?: string | null
}

export interface OneSignalStatus {
  supported: boolean
  configured: boolean
  permission: NotificationPermission | 'unsupported'
  optedIn: boolean
  subscriptionId: string
  externalId: string
  error?: string
}

interface OneSignalSdk {
  init(options: Record<string, unknown>): Promise<void>
  login(externalId: string): Promise<void>
  logout(): Promise<void>
  Notifications: {
    permission: boolean
    requestPermission(): Promise<boolean>
  }
  User: {
    addTags(tags: Record<string, string>): void
    PushSubscription: {
      id?: string | null
      optedIn?: boolean
      optIn(): Promise<void>
      optOut(): Promise<void>
      addEventListener(event: 'change', listener: () => void): void
    }
  }
}

declare global {
  interface Window {
    OneSignalDeferred?: Array<(oneSignal: OneSignalSdk) => void | Promise<void>>
  }
}

const APP_ID_CACHE_KEY = 'cached_onesignal_app_id'
const APP_ID_FETCHED_AT_KEY = 'cached_onesignal_app_id_fetched_at'
const PLAYER_ID_KEY = 'onesignal_player_id'
const APP_ID_CACHE_TTL_MS = 12 * 60 * 60 * 1000
const SDK_URL = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js'

let sdkPromise: Promise<OneSignalSdk> | null = null
let loadedSdk: OneSignalSdk | null = null
let initializedAppId = ''
interface NormalizedIdentity {
  phone: string
  userId: string
  studentName: string
}

let currentIdentity: NormalizedIdentity = { phone: '', userId: '', studentName: '' }
let changeListenerAttached = false
let autoPermissionListenerAttached = false

export function normalizeStudentPhone(phone?: string | null): string {
  // SessionManager.normalizePhone, branch for branch.
  const raw = phone ?? ''
  if (!raw.trim()) return ''
  if (/[A-Za-z]/.test(raw)) return ''
  const digits = normalizeDigits(raw).replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('8801')) return digits.slice(2)
  if (digits.length === 14 && digits.startsWith('008801')) return digits.slice(4)
  if (digits.length === 11 && digits.startsWith('01')) return digits
  if (digits.length === 10 && digits.startsWith('1')) return `0${digits}`
  if (digits.length > 11) {
    const last11 = digits.slice(-11)
    if (last11.startsWith('01')) return last11
  }
  return ''
}

function externalIdFor(identity: NormalizedIdentity): string {
  return normalizeStudentPhone(identity.phone) || getWebDeviceId()
}

let remoteConfigFetchedThisSession = false

async function fetchOneSignalAppId(): Promise<string> {
  const cached = localStorage.getItem(APP_ID_CACHE_KEY)?.trim() ?? ''
  const fetchedAt = Number(localStorage.getItem(APP_ID_FETCHED_AT_KEY) ?? 0)
  if (cached && fetchedAt > 0 && Date.now() - fetchedAt < APP_ID_CACHE_TTL_MS) {
    remoteConfigFetchedThisSession = true
    return cached
  }
  // Android fetches remote config at most once per session and swallows
  // failures, falling back to the cached App ID.
  if (remoteConfigFetchedThisSession) return cached

  let response: unknown
  try {
    response = await shikhoApi.supabaseRpc<unknown>('get_onesignal_public_app_id', {})
  } catch {
    return cached
  }
  remoteConfigFetchedThisSession = true
  const appId =
    typeof response === 'string'
      ? response.trim()
      : response && typeof response === 'object'
        ? String((response as { onesignal_app_id?: unknown }).onesignal_app_id ?? '').trim()
        : ''
  localStorage.setItem(APP_ID_FETCHED_AT_KEY, String(Date.now()))
  if (appId) localStorage.setItem(APP_ID_CACHE_KEY, appId)
  return appId || cached
}

function loadSdk(): Promise<OneSignalSdk> {
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise((resolve, reject) => {
    window.OneSignalDeferred = window.OneSignalDeferred ?? []
    window.OneSignalDeferred.push((oneSignal) => { loadedSdk = oneSignal; resolve(oneSignal) })
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SDK_URL}"]`)
    if (existing) return
    const script = document.createElement('script')
    script.src = SDK_URL
    script.defer = true
    script.onerror = () => reject(new Error('OneSignal SDK could not be loaded'))
    document.head.appendChild(script)
  })
  return sdkPromise
}

async function applyIdentity(oneSignal: OneSignalSdk): Promise<void> {
  const deviceHash = getWebDeviceId()
  const studentPhone = normalizeStudentPhone(currentIdentity.phone)
  const externalId = studentPhone || deviceHash
  await oneSignal.login(externalId)
  const tags: Record<string, string> = {
    role: 'student',
    is_admin: 'false',
    platform: 'web',
    web_device_hash: deviceHash,
    student_name:
      currentIdentity.studentName.trim() ||
      localStorage.getItem('maxbird_saved_student_name')?.trim() ||
      (['bn', 'bn-bd', 'bangla', 'bengali'].includes(
        localStorage.getItem('app_language')?.trim().toLowerCase() ?? '',
      )
        ? 'শিক্ষার্থী'
        : 'Student'),
    student_key: studentPhone || deviceHash,
  }
  if (studentPhone) tags.student_phone = studentPhone
  if (currentIdentity.userId.trim()) tags.shikho_user_id = currentIdentity.userId.trim()
  oneSignal.User.addTags(tags)

  const subscriptionId = oneSignal.User.PushSubscription.id?.trim() ?? ''
  if (subscriptionId) {
    localStorage.setItem(PLAYER_ID_KEY, subscriptionId)
  }
}

export async function initOneSignal(identity: OneSignalIdentity): Promise<OneSignalStatus> {
  currentIdentity = {
    phone: identity.phone ?? '',
    userId: identity.userId ?? '',
    studentName: identity.studentName ?? '',
  }
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return getOneSignalStatus()
  try {
    const appId = await fetchOneSignalAppId()
    if (!appId) return { ...getOneSignalStatus(), configured: false, error: 'OneSignal App ID is not configured' }
    const oneSignal = await loadSdk()
    if (initializedAppId !== appId) {
      await oneSignal.init({
        appId,
        allowLocalhostAsSecureOrigin: true,
        autoResubscribe: true,
        serviceWorkerPath: 'OneSignalSDKWorker.js',
        serviceWorkerParam: { scope: '/' },
      })
      initializedAppId = appId
    }
    if (!changeListenerAttached) {
      changeListenerAttached = true
      oneSignal.User.PushSubscription.addEventListener('change', () => {
        void applyIdentity(oneSignal).catch(() => undefined)
      })
    }
    await applyIdentity(oneSignal)
    // No on/off toggle on the website: subscribe automatically like the app.
    // Browsers require a user gesture for the first permission prompt, so ask
    // on the student's first tap/click/key press instead of showing a toggle.
    if (Notification.permission === 'granted') {
      await oneSignal.User.PushSubscription.optIn().catch(() => undefined)
      await applyIdentity(oneSignal).catch(() => undefined)
    } else if (Notification.permission === 'default' && !autoPermissionListenerAttached) {
      autoPermissionListenerAttached = true
      const requestOnGesture = () => {
        window.removeEventListener('pointerdown', requestOnGesture)
        window.removeEventListener('keydown', requestOnGesture)
        void oneSignal.Notifications.requestPermission()
          .then(async (granted) => {
            if (granted) await oneSignal.User.PushSubscription.optIn()
            await applyIdentity(oneSignal)
          })
          .catch(() => undefined)
      }
      window.addEventListener('pointerdown', requestOnGesture, { once: true })
      window.addEventListener('keydown', requestOnGesture, { once: true })
    }
    return getOneSignalStatus(oneSignal)
  } catch (error) {
    return {
      ...getOneSignalStatus(),
      configured: Boolean(localStorage.getItem(APP_ID_CACHE_KEY)),
      error: error instanceof Error ? error.message : 'OneSignal initialization failed',
    }
  }
}

export function getOneSignalStatus(oneSignal?: OneSignalSdk): OneSignalStatus {
  const sdk = oneSignal ?? loadedSdk ?? undefined
  const supported = 'Notification' in window && 'serviceWorker' in navigator
  return {
    supported,
    configured: Boolean(initializedAppId || localStorage.getItem(APP_ID_CACHE_KEY)),
    permission: supported ? Notification.permission : 'unsupported',
    optedIn: sdk?.User.PushSubscription.optedIn === true,
    subscriptionId:
      sdk?.User.PushSubscription.id?.trim() || localStorage.getItem(PLAYER_ID_KEY) || '',
    externalId: externalIdFor(currentIdentity),
  }
}

/**
 * Browser-permission request for the notification settings panel. This is
 * not an on/off toggle: granting permission auto-subscribes exactly like
 * initOneSignal() does, and there is no opt-out control on the website.
 */
export async function requestNotificationPermissionAndSubscribe(): Promise<OneSignalStatus> {
  if (!('Notification' in window)) return getOneSignalStatus()
  try {
    if (loadedSdk && initializedAppId) {
      const granted = await loadedSdk.Notifications.requestPermission()
      if (granted) {
        await loadedSdk.User.PushSubscription.optIn().catch(() => undefined)
        await applyIdentity(loadedSdk).catch(() => undefined)
      }
    } else {
      await Notification.requestPermission()
      if (Notification.permission === 'granted') {
        return initOneSignal({
          phone: currentIdentity.phone,
          userId: currentIdentity.userId,
          studentName: currentIdentity.studentName,
        })
      }
    }
  } catch (error) {
    return {
      ...getOneSignalStatus(),
      error: error instanceof Error ? error.message : 'Permission request failed',
    }
  }
  return getOneSignalStatus()
}

export async function logoutOneSignal(): Promise<void> {
  if (!initializedAppId) return
  const oneSignal = await loadSdk().catch(() => null)
  await oneSignal?.logout().catch(() => undefined)
}
