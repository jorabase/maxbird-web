// Ported from MaxBirdN OneSignalPushManager.kt.
// Android identity/tags are preserved exactly where the web can do so:
// external id = normalized 11-digit phone, otherwise the device hash/id;
// account tags match Android. Device tags are web-scoped
// (platform=web / web_device_hash) so website login cannot overwrite the
// Android app's device_hash/display_device_id tags or settings. Tags are
// user-level in the OneSignal user model and this web subscription joins the
// same external ID (student phone) as Android, so targeted pushes reach
// both — and for the same reason web must never removeTags() (that would
// delete tags from the shared user, Android included) and must never set
// Android's device tags. Supabase push-identity sync
// (sync_student_push_identity) is intentionally never called from web: with
// a web device id and blank FCM token it could overwrite the Android
// enrollment push identity. No FCM impersonation, no OneSignal REST key:
// the browser only uses the public App ID from get_onesignal_public_app_id
// plus the official Web SDK. There is no on/off toggle: after login the
// subscription auto-connects (optIn), and logout only unlinks this web
// subscription (OneSignal logout), never optOut.
import { getWebDeviceId, normalizeDigits, shikhoApi } from './api'
import { liveHash, modelTestHash, navigateHash, parseHashRoute, routineHash, tabHash } from './deepLinks'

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
    addEventListener(
      event: 'click' | 'foregroundWillDisplay',
      listener: (event: PushEventLike) => void,
    ): void
  }
  User: {
    addTags(tags: Record<string, string>): void
    PushSubscription: {
      id?: string | null
      optedIn?: boolean
      optIn(): Promise<void>
      addEventListener(event: 'change', listener: () => void): void
    }
  }
}

interface PushEventLike {
  notification?: {
    title?: string
    body?: string
    launchURL?: string
    additionalData?: Record<string, unknown>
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
// OneSignalPushManager.APP_ID_CACHE_TTL_MS: 12 hours.
const APP_ID_CACHE_TTL_MS = 12 * 60 * 60 * 1000
// OneSignalPushManager.ONESIGNAL_PLAYER_SYNC_TTL_MS: an unchanged identity
// signature is not re-synced for 10 minutes.
const IDENTITY_SYNC_TTL_MS = 10 * 60_000
const SDK_URL = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js'
const SDK_LOAD_TIMEOUT_MS = 15_000

let sdkPromise: Promise<OneSignalSdk> | null = null
let loadedSdk: OneSignalSdk | null = null
let initializedAppId = ''
let sdkInitPromise: Promise<boolean> | null = null
let sdkInitAppId = ''
interface NormalizedIdentity {
  phone: string
  userId: string
  studentName: string
}

let currentIdentity: NormalizedIdentity = { phone: '', userId: '', studentName: '' }
let hasIdentity = false
// Bumped on identity change and on logout so queued/stale work for a
// previous account can never re-login that account after a switch/logout.
let identityGeneration = 0
let changeListenerAttached = false
let pushListenersAttached = false
let autoPermissionListenerAttached = false
let autoPermissionHandler: (() => void) | null = null
let remoteConfigFetchedThisSession = false
let appIdFetchPromise: Promise<string> | null = null
let lastAppliedSignature = ''
let lastAppliedAtMs = 0
let resolvedWebDeviceHash = ''
let webDeviceHashPromise: Promise<string> | null = null
// Android syncMutex: login/tags/logout run serially, in call order, so a
// logout queued after an in-flight login always wins as the final state.
let identityQueue: Promise<void> = Promise.resolve()

function enqueueIdentityOperation<T>(operation: () => Promise<T>): Promise<T> {
  const run = identityQueue.then(operation, operation)
  identityQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function storageGet(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage unavailable (private mode); identity still applies in-session.
  }
}

export function normalizeStudentPhone(phone?: string | null): string {
  // SessionManager.normalizePhone, branch for branch.
  const raw = phone ?? ''
  if (!raw.trim()) return ''
  // Never treat a hex device hash or alphanumeric ID as a phone number
  // (Android: any letter, not only A-Z).
  if (/\p{L}/u.test(raw)) return ''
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

/**
 * The web device hash: SHA-256 of `maxbird-web:<browser device UUID>`, the
 * same hash the device-access gate sends as this browser's device_hash.
 * It is web-scoped and can never collide with the Android hardware hash.
 * Falls back to the raw UUID only where WebCrypto is unavailable.
 */
function webDeviceHash(): Promise<string> {
  if (resolvedWebDeviceHash) return Promise.resolve(resolvedWebDeviceHash)
  if (!webDeviceHashPromise) {
    webDeviceHashPromise = (async () => {
      const deviceId = getWebDeviceId()
      try {
        const digest = await crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(`maxbird-web:${deviceId}`),
        )
        resolvedWebDeviceHash = [...new Uint8Array(digest)]
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('')
      } catch {
        resolvedWebDeviceHash = deviceId
      }
      return resolvedWebDeviceHash
    })()
  }
  return webDeviceHashPromise
}

function externalIdFor(identity: NormalizedIdentity): string {
  return (
    normalizeStudentPhone(identity.phone) || resolvedWebDeviceHash || getWebDeviceId()
  )
}

function isPushSupported(): boolean {
  return (
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  )
}

/**
 * Android getOneSignalAppId()/fetchRemoteOneSignalConfigIfNeeded() value
 * handling: trim, removeSurrounding("\"") then removeSurrounding("'"), and
 * a blank or "your-onesignal…" placeholder value is not an App ID.
 */
function normalizeAppId(value: unknown): string {
  if (typeof value !== 'string') return ''
  let result = value.trim()
  if (result.length >= 2 && result.startsWith('"') && result.endsWith('"')) {
    result = result.slice(1, -1)
  }
  if (result.length >= 2 && result.startsWith("'") && result.endsWith("'")) {
    result = result.slice(1, -1)
  }
  result = result.trim()
  if (!result || result.toLowerCase().includes('your-onesignal')) return ''
  return result
}

function cachedAppId(): string {
  return normalizeAppId(storageGet(APP_ID_CACHE_KEY))
}

async function fetchOneSignalAppIdOnce(): Promise<string> {
  const cached = cachedAppId()
  const fetchedAt = Number(storageGet(APP_ID_FETCHED_AT_KEY) || 0)
  // Android shouldSkipRemoteAppIdFetch(): a cached App ID younger than the
  // 12-hour TTL, or any successful fetch this session, skips the RPC.
  if (cached && fetchedAt > 0 && Date.now() - fetchedAt < APP_ID_CACHE_TTL_MS) {
    remoteConfigFetchedThisSession = true
    return cached
  }
  if (remoteConfigFetchedThisSession) return cached

  let response: unknown
  try {
    response = await shikhoApi.supabaseRpc<unknown>('get_onesignal_public_app_id', {})
  } catch {
    // Android swallows fetch failures without marking the session fetched
    // or touching the timestamp, so the next sync retries; the stale
    // cached App ID (if any) is still used meanwhile.
    return cached
  }
  // Successful RPC: Android always stamps fetched-at and marks the session,
  // even when the remote App ID is blank, and only overwrites the cache
  // with a non-blank value.
  remoteConfigFetchedThisSession = true
  const appId = normalizeAppId(
    typeof response === 'string'
      ? response
      : response && typeof response === 'object'
        ? (response as { onesignal_app_id?: unknown }).onesignal_app_id
        : '',
  )
  storageSet(APP_ID_FETCHED_AT_KEY, String(Date.now()))
  if (appId) storageSet(APP_ID_CACHE_KEY, appId)
  return appId || cached
}

function fetchOneSignalAppId(): Promise<string> {
  // Android configMutex: concurrent callers share one remote fetch.
  if (!appIdFetchPromise) {
    appIdFetchPromise = fetchOneSignalAppIdOnce().finally(() => {
      appIdFetchPromise = null
    })
  }
  return appIdFetchPromise
}

function loadSdk(): Promise<OneSignalSdk> {
  if (loadedSdk) return Promise.resolve(loadedSdk)
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise<OneSignalSdk>((resolve, reject) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      // Allow a later init to retry instead of caching the failure forever.
      sdkPromise = null
      reject(new Error('OneSignal SDK could not be loaded'))
    }, SDK_LOAD_TIMEOUT_MS)
    window.OneSignalDeferred = window.OneSignalDeferred ?? []
    // After the SDK loads it redefines OneSignalDeferred.push so later
    // pushes run immediately; before that this queues until load.
    window.OneSignalDeferred.push((oneSignal) => {
      loadedSdk = oneSignal
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      resolve(oneSignal)
    })
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${SDK_URL}"]`,
    )
    if (existing) return
    const script = document.createElement('script')
    script.src = SDK_URL
    script.defer = true
    script.onerror = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      sdkPromise = null
      script.remove()
      reject(new Error('OneSignal SDK could not be loaded'))
    }
    document.head.appendChild(script)
  })
  return sdkPromise
}

function resolvedStudentName(identity: NormalizedIdentity): string {
  // Android: name override, then session full name, then the saved student
  // name, then AppLang "Student"/"শিক্ষার্থী". The web first-run language
  // default is Bengali (preferences.ts), so only an explicit English choice
  // yields "Student" here.
  const savedName = storageGet('maxbird_saved_student_name').split('|')[0].trim()
  const language = storageGet('app_language').trim().toLowerCase()
  const english = language === 'en' || language === 'en-us' || language === 'english'
  return (
    identity.studentName.trim() || savedName || (english ? 'Student' : 'শিক্ষার্থী')
  )
}

async function applyIdentityNow(
  oneSignal: OneSignalSdk,
  identity: NormalizedIdentity,
  generation: number,
): Promise<void> {
  if (!hasIdentity || generation !== identityGeneration) return
  const deviceHash = await webDeviceHash()
  if (!hasIdentity || generation !== identityGeneration) return
  const studentPhone = normalizeStudentPhone(identity.phone)
  const externalId = studentPhone || deviceHash
  const studentName = resolvedStudentName(identity)
  const userId = identity.userId.trim()
  const subscriptionId = oneSignal.User.PushSubscription.id?.trim() ?? ''
  // Android signature: appId|token|externalUserId|studentName, 10-minute
  // TTL. The web subscription id is the token analogue; userId is included
  // because it is a tag. A subscription/opt-in change changes the
  // signature and therefore always re-applies.
  const signature = [
    initializedAppId,
    subscriptionId,
    oneSignal.User.PushSubscription.optedIn === true ? '1' : '0',
    externalId,
    studentName,
    userId,
  ].join('|')
  if (
    signature === lastAppliedSignature &&
    Date.now() - lastAppliedAtMs < IDENTITY_SYNC_TTL_MS
  ) {
    if (subscriptionId) storageSet(PLAYER_ID_KEY, subscriptionId)
    return
  }
  await oneSignal.login(externalId)
  // A logout/account switch queued behind this operation owns the final
  // state; do not tag the previous account in the meantime.
  if (!hasIdentity || generation !== identityGeneration) return
  const tags: Record<string, string> = {
    role: 'student',
    is_admin: 'false',
    platform: 'web',
    web_device_hash: deviceHash,
    student_name: studentName,
    student_key: studentPhone || deviceHash,
  }
  if (studentPhone) tags.student_phone = studentPhone
  if (userId) tags.shikho_user_id = userId
  oneSignal.User.addTags(tags)
  lastAppliedSignature = signature
  lastAppliedAtMs = Date.now()

  const nextSubscriptionId = oneSignal.User.PushSubscription.id?.trim() ?? ''
  if (nextSubscriptionId) storageSet(PLAYER_ID_KEY, nextSubscriptionId)
}

function applyIdentity(
  oneSignal: OneSignalSdk,
  identity: NormalizedIdentity = currentIdentity,
  generation: number = identityGeneration,
): Promise<void> {
  return enqueueIdentityOperation(() =>
    applyIdentityNow(oneSignal, identity, generation),
  )
}

/** Auto-subscribe: no toggle, so a granted permission always opts in. */
async function optInAndApply(oneSignal: OneSignalSdk): Promise<void> {
  if (!hasIdentity || Notification.permission !== 'granted') return
  await oneSignal.User.PushSubscription.optIn().catch(() => undefined)
  if (!hasIdentity) return
  await applyIdentity(oneSignal).catch(() => undefined)
}


/** ShikhoFirebaseMessagingService payload handling, web equivalent:
 * record the push, and on click route from additionalData exactly like
 * Android (lesson_id beats deeplink; content ids route to lesson/model). */
function attachPushListeners(oneSignal: OneSignalSdk): void {
  if (pushListenersAttached) return
  pushListenersAttached = true
  const record = (event: PushEventLike) => {
    try {
      const count = Number(localStorage.getItem('maxbird_push_rx_count') ?? '0') + 1
      localStorage.setItem('maxbird_push_rx_count', String(Number.isFinite(count) ? count : 1))
      const data = event.notification?.additionalData ?? {}
      const type = String(data.notification_type ?? data.event_type ?? data.type ?? 'GENERAL')
      const logs = JSON.parse(localStorage.getItem('maxbird_push_logs') ?? '[]') as string[]
      logs.push(`[${new Date().toTimeString().slice(0, 8)}] [PUSH] Push [${type}] -> "${event.notification?.title ?? ''}"`)
      localStorage.setItem('maxbird_push_logs', JSON.stringify(logs.slice(-200)))
    } catch { /* storage unavailable */ }
  }
  oneSignal.Notifications.addEventListener('foregroundWillDisplay', record)
  oneSignal.Notifications.addEventListener('click', (event) => {
    record(event)
    const data = event.notification?.additionalData ?? {}
    const params = new URLSearchParams()
    for (const key of ['lesson_id','deeplink','deep_link','url','link','click_action','action_url','content_id','live_class_id','model_test_id','program_id','type','notification_type']) {
      const value = data[key]
      if (typeof value === 'string' && value.trim()) params.set(key, value.trim())
      else if (typeof value === 'number') params.set(key, String(value))
    }
    const launch = event.notification?.launchURL ?? ''
    if (![...params.keys()].length && launch) {
      try {
        const url = new URL(launch, window.location.origin)
        if (url.origin === window.location.origin && url.hash) { navigateHash(url.hash); return }
        if (url.origin === window.location.origin) {
          const route = parseHashRoute('', url.search)
          navigateHash(route.lessonId ? `#/lesson/${encodeURIComponent(route.lessonId)}` : tabHash(route.tab))
          return
        }
        window.open(launch, '_blank', 'noopener')
        return
      } catch { return }
    }
    const route = parseHashRoute('', `?${params.toString()}`)
    if (route.modelTestId) navigateHash(modelTestHash({ modelTestId: route.modelTestId, lessonId: route.lessonId }))
    else if (route.liveClassId) navigateHash(liveHash(route.liveClassId, route.liveLessonId ?? route.liveClassId, route.title, route.subject))
    else if (route.lessonId) navigateHash(`#/lesson/${encodeURIComponent(route.lessonId)}`)
    else if (route.showRoutine) navigateHash(routineHash())
    else navigateHash(tabHash(route.tab))
  })
}

function attachSubscriptionChangeListener(oneSignal: OneSignalSdk): void {
  if (changeListenerAttached) return
  changeListenerAttached = true
  oneSignal.User.PushSubscription.addEventListener('change', () => {
    // After logout this listener must never resurrect the old identity.
    if (!hasIdentity) return
    void (async () => {
      await applyIdentity(oneSignal).catch(() => undefined)
      // A subscription that drops out while permission stays granted is
      // re-subscribed automatically; there is no off state on the website.
      if (
        hasIdentity &&
        Notification.permission === 'granted' &&
        oneSignal.User.PushSubscription.optedIn !== true
      ) {
        await optInAndApply(oneSignal)
      }
    })()
  })
}

/**
 * Initialize the SDK exactly once per page load (OneSignal requirement).
 * Returns false when the SDK is already initialized under a different
 * App ID: identity is then not applied to the wrong app, and a page
 * reload picks up the rotated App ID from cache.
 */
async function ensureSdkInitialized(appId: string): Promise<boolean> {
  if (initializedAppId) return initializedAppId === appId
  if (sdkInitPromise) {
    if (sdkInitAppId === appId) return sdkInitPromise
    // Never call SDK init twice concurrently; wait, then re-check.
    await sdkInitPromise.catch(() => undefined)
    return ensureSdkInitialized(appId)
  }
  sdkInitAppId = appId
  sdkInitPromise = (async () => {
    const oneSignal = await loadSdk()
    await oneSignal.init({
      appId,
      allowLocalhostAsSecureOrigin: true,
      autoResubscribe: true,
      serviceWorkerPath: 'OneSignalSDKWorker.js',
      serviceWorkerParam: { scope: '/' },
      // No subscription bell and no auto slidedown prompt: the website has
      // no notification on/off toggle and asks for the native permission
      // itself after login. No welcome notification, as in Android.
      notifyButton: { enable: false },
      welcomeNotification: { disable: true },
      promptOptions: {
        slidedown: {
          autoPrompt: false,
          prompts: [{ type: 'push', autoPrompt: false }],
        },
      },
    })
    initializedAppId = appId
    attachSubscriptionChangeListener(oneSignal)
    attachPushListeners(oneSignal)
    return true
  })().catch((error: unknown) => {
    // A failed init may be retried by a later call.
    sdkInitPromise = null
    sdkInitAppId = ''
    throw error
  })
  return sdkInitPromise
}

function disarmAutoPermissionRequest(): void {
  if (autoPermissionHandler) {
    window.removeEventListener('pointerdown', autoPermissionHandler)
    window.removeEventListener('keydown', autoPermissionHandler)
    autoPermissionHandler = null
  }
  autoPermissionListenerAttached = false
}

function armAutoPermissionRequest(oneSignal: OneSignalSdk): void {
  // Browsers require a user gesture for the first permission prompt, so
  // ask on the student's first tap/click/key press instead of showing a
  // toggle. Armed once per logged-in period; a dismissed/denied prompt is
  // not re-asked on every tap (the settings panel keeps an Enable action),
  // and logout disarms it so it can never fire for a signed-out browser.
  if (autoPermissionListenerAttached) return
  autoPermissionListenerAttached = true
  const requestOnGesture = () => {
    disarmAutoPermissionRequest()
    // Keep the once-per-login semantics even though disarm reset the flag.
    autoPermissionListenerAttached = true
    if (!hasIdentity) return
    void oneSignal.Notifications.requestPermission()
      .then(async (granted) => {
        if (granted) await optInAndApply(oneSignal)
        else if (hasIdentity) await applyIdentity(oneSignal).catch(() => undefined)
      })
      .catch(() => undefined)
  }
  autoPermissionHandler = requestOnGesture
  window.addEventListener('pointerdown', requestOnGesture, { once: true })
  window.addEventListener('keydown', requestOnGesture, { once: true })
}

export async function initOneSignal(
  identity: OneSignalIdentity,
): Promise<OneSignalStatus> {
  const nextIdentity: NormalizedIdentity = {
    phone: identity.phone ?? '',
    userId: identity.userId ?? '',
    studentName: identity.studentName ?? '',
  }
  const identityChanged =
    !hasIdentity ||
    nextIdentity.phone !== currentIdentity.phone ||
    nextIdentity.userId !== currentIdentity.userId ||
    nextIdentity.studentName !== currentIdentity.studentName
  currentIdentity = nextIdentity
  hasIdentity = true
  if (identityChanged) identityGeneration += 1
  const generation = identityGeneration
  if (!isPushSupported()) return getOneSignalStatus()
  try {
    const appId = await fetchOneSignalAppId()
    if (!appId) {
      return {
        ...getOneSignalStatus(),
        configured: false,
        error: 'OneSignal App ID is not configured',
      }
    }
    const initialized = await ensureSdkInitialized(appId)
    if (!initialized) {
      return {
        ...getOneSignalStatus(),
        error: 'OneSignal App ID changed; reload the page to reconnect notifications',
      }
    }
    const oneSignal = await loadSdk()
    // A newer identity (account switch) or a logout superseded this call
    // while it was loading; that call owns applying identity. If it was a
    // logout, it may have run before the SDK finished initializing (and
    // restoring the previous external ID), so unlink here as well.
    if (!hasIdentity) {
      await enqueueIdentityOperation(async () => {
        await oneSignal.logout().catch(() => undefined)
      })
      return getOneSignalStatus(oneSignal)
    }
    if (generation !== identityGeneration) {
      return getOneSignalStatus(oneSignal)
    }
    await applyIdentity(oneSignal, nextIdentity, generation)
    if (!hasIdentity || generation !== identityGeneration) {
      return getOneSignalStatus(oneSignal)
    }
    if (Notification.permission === 'granted') {
      await optInAndApply(oneSignal)
    } else if (Notification.permission === 'default') {
      armAutoPermissionRequest(oneSignal)
    }
    return getOneSignalStatus(oneSignal)
  } catch (error) {
    return {
      ...getOneSignalStatus(),
      configured: Boolean(initializedAppId || cachedAppId()),
      error:
        error instanceof Error ? error.message : 'OneSignal initialization failed',
    }
  }
}

export function getOneSignalStatus(oneSignal?: OneSignalSdk): OneSignalStatus {
  const sdk = oneSignal ?? loadedSdk ?? undefined
  const supported = isPushSupported()
  let optedIn = false
  let subscriptionId = ''
  if (sdk && initializedAppId) {
    try {
      optedIn = sdk.User.PushSubscription.optedIn === true
      subscriptionId = sdk.User.PushSubscription.id?.trim() ?? ''
    } catch {
      // SDK not ready yet; fall back to the stored subscription id.
    }
  }
  return {
    supported,
    configured: Boolean(initializedAppId || cachedAppId()),
    permission: supported ? Notification.permission : 'unsupported',
    optedIn,
    subscriptionId: subscriptionId || storageGet(PLAYER_ID_KEY),
    // No identity is reported before login or after logout.
    externalId: hasIdentity ? externalIdFor(currentIdentity) : '',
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
    if (!hasIdentity) {
      // Permission only; identity is applied by initOneSignal() after
      // login, never for a signed-out browser.
      await Notification.requestPermission()
      return getOneSignalStatus()
    }
    if (loadedSdk && initializedAppId) {
      const granted = await loadedSdk.Notifications.requestPermission()
      if (granted) await optInAndApply(loadedSdk)
    } else {
      await Notification.requestPermission()
      if (Notification.permission === 'granted' && hasIdentity) {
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
  // Clear local identity first: the subscription-change listener, the
  // armed permission gesture and any queued apply must never re-login the
  // signed-out account. The App ID cache survives logout, as in Android.
  hasIdentity = false
  currentIdentity = { phone: '', userId: '', studentName: '' }
  identityGeneration += 1
  lastAppliedSignature = ''
  lastAppliedAtMs = 0
  disarmAutoPermissionRequest()
  if (!initializedAppId) return
  const oneSignal = await loadSdk().catch(() => null)
  if (!oneSignal) return
  // Serialized behind any in-flight login/tags so logout is the final
  // state. OneSignal logout unlinks only this web subscription from the
  // external ID; the Android subscription is unaffected. No optOut: the
  // next login auto-subscribes again.
  await enqueueIdentityOperation(async () => {
    await oneSignal.logout().catch(() => undefined)
  })
}
