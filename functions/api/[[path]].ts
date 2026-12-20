// Cloudflare Pages Functions proxy for MaxBird Web.
//
// Android source of truth:
// - ShikhoApiService.kt: base host, /auth/v2/*, /graphql, 401 refresh retry
// - AuthViewModel.kt: login/signup token handling
// - DeviceActivationRepository.kt / CourseCommerceRepository.kt /
//   AppNoticeRepository.kt: allowlisted Supabase RPCs and tables
//
// The proxy deliberately does not rewrite enrolment/locked/purchase fields.
// Server access state is returned to the browser exactly as received.

interface Env {
  SUPABASE_URL?: string
  SUPABASE_ANON_KEY?: string
  LIBRARY_R2_BASE_URL?: string
}

interface PagesContext {
  request: Request
  env: Env
  params: { path?: string | string[] }
}

const SHIKHO_BASE_URL = 'https://api.shikho.com'
const ANALYTICS_BASE_URL = 'https://analytics.shikho.com'

// Upstream fetch timeouts: a hung upstream must fail fast instead of holding
// the Pages Function (and the browser request) open indefinitely.
const SHIKHO_TIMEOUT_MS = 20_000
const ANALYTICS_TIMEOUT_MS = 20_000
const REFRESH_TIMEOUT_MS = 10_000
const SUPABASE_TIMEOUT_MS = 15_000
const LIBRARY_INDEX_TIMEOUT_MS = 15_000
const LIBRARY_FILE_TIMEOUT_MS = 30_000
const LIVE_WS_INIT_TIMEOUT_MS = 10_000

const AUTH_ROUTES: Record<string, string> = {
  'user/check': '/auth/v2/user/check',
  'send/sms': '/auth/v2/send/sms',
  'verify/otp': '/auth/v2/verify/otp',
  signup: '/auth/v2/signup',
  login: '/auth/v2/login',
  logout: '/auth/v2/logout',
}

// Exact Android RPC payload keys (CourseCommerceRepository,
// AppNoticeRepository, OneSignalManager). The generic proxy forwards only
// these key sets; dedicated access RPCs are never exposed here.
const SUPABASE_RPC_KEYS: Record<string, string[]> = {
  get_student_course_commerce_status: [
    'p_device_id',
    'p_shikho_account_key',
    'p_shikho_user_id',
    'p_user_phone',
  ],
  request_course_purchase_access: [
    'p_device_id',
    'p_shikho_account_key',
    'p_student_name',
    'p_student_phone',
    'p_student_class',
    'p_student_group',
    'p_program_id',
    'p_program_title',
  ],
  submit_course_payment_transaction: [
    'p_device_id',
    'p_shikho_account_key',
    'p_student_name',
    'p_program_id',
    'p_program_title',
    'p_plan_id',
    'p_plan_title',
    'p_total_installments',
    'p_installment_interval_days',
    'p_payment_method',
    'p_sender_mobile',
    'p_amount',
    'p_transaction_id',
  ],
  start_course_free_trial: ['p_student_key', 'p_program_id', 'p_program_title'],
  is_global_kill_switch_active: [],
  get_onesignal_public_app_id: [],
  // sync_student_push_identity is deliberately NOT allowlisted: calling it
  // from web could overwrite the Android device's push identity.
}

// Exact Android PostgREST table queries.
const SUPABASE_TABLE_QUERIES: Record<string, string> = {
  activation_support_links: '?is_active=eq.true&order=priority.desc,created_at.desc',
  app_notices: '?is_active=eq.true&order=priority.desc,created_at.desc',
  course_payment_settings: '?select=*&limit=1',
  app_updates: '?select=*&is_active=eq.true&order=updated_at.desc,created_at.desc&limit=1',
}

function stripSurroundingQuotes(value: string): string {
  // Android removeSurrounding("\"").removeSurrounding("'") sequence.
  let result = value.trim()
  if (result.length >= 2 && result.startsWith('"') && result.endsWith('"')) {
    result = result.slice(1, -1)
  }
  if (result.length >= 2 && result.startsWith("'") && result.endsWith("'")) {
    result = result.slice(1, -1)
  }
  return result.trim()
}

/** Android SupabaseConfig URL normalization. */
function supabaseBase(env: Env): string {
  const raw = stripSurroundingQuotes(env.SUPABASE_URL ?? '')
  if (!raw) return ''
  let normalized: string
  if (/^https:\/\//i.test(raw)) normalized = raw
  else if (/^http:\/\//i.test(raw)) normalized = `https://${raw.slice(raw.indexOf('://') + 3)}`
  else if (/^[a-z0-9-]+$/i.test(raw)) normalized = `https://${raw}.supabase.co`
  else normalized = `https://${raw}`
  return normalized.replace(/\/+$/, '')
}

/** Android SupabaseConfig anon-key normalization. */
function supabaseAnonKey(env: Env): string {
  return stripSurroundingQuotes(env.SUPABASE_ANON_KEY ?? '').replace(/\s+/g, '')
}

function supabaseHeaders(env: Env): Record<string, string> {
  const anonKey = supabaseAnonKey(env)
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
  }
}

function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...headers,
    },
  })
}

function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get('Cookie') ?? ''
  const cookies: Record<string, string> = {}
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    try {
      cookies[name] = decodeURIComponent(value)
    } catch {
      cookies[name] = value
    }
  }
  return cookies
}

function cookie(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`
}

function clearCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
}

// Numeric user_id/token values from upstream are coerced via String(value)
// when present; anything else (null/object/boolean) stays absent.
function tokenString(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : ''
}

function sessionCookies(tokens: Record<string, unknown>, phone?: string): string[] {
  const cookies: string[] = []
  const accessToken = tokenString(tokens.access_token)
  const refreshToken = tokenString(tokens.refresh_token)
  const userId = tokenString(tokens.user_id)

  if (accessToken) cookies.push(cookie('mb_access_token', accessToken, 60 * 60 * 24 * 30))
  if (refreshToken) cookies.push(cookie('mb_refresh_token', refreshToken, 60 * 60 * 24 * 90))
  if (userId) cookies.push(cookie('mb_user_id', userId, 60 * 60 * 24 * 90))
  if (phone) cookies.push(cookie('mb_phone', phone, 60 * 60 * 24 * 90))
  return cookies
}

function clearSessionCookies(): string[] {
  return [
    clearCookie('mb_access_token'),
    clearCookie('mb_refresh_token'),
    clearCookie('mb_user_id'),
    clearCookie('mb_phone'),
  ]
}

// Auth token fields must never reach the browser, wherever the upstream
// nests them. Login/signup strip the broad set (including a bare `token`);
// GraphQL strips only the auth-token set so unrelated `token` fields in
// other operations are untouched.
const AUTH_RESPONSE_TOKEN_KEYS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'auth_token',
  'session_token',
  'token',
  'tokens',
])
const GRAPHQL_TOKEN_KEYS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'tokens',
])

function stripTokenFields(
  value: unknown,
  keys: Set<string>,
): { sanitized: unknown; found: boolean } {
  if (Array.isArray(value)) {
    let found = false
    const sanitized = value.map((item) => {
      const result = stripTokenFields(item, keys)
      found = found || result.found
      return result.sanitized
    })
    return { sanitized, found }
  }
  if (value && typeof value === 'object') {
    let found = false
    const sanitized: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (keys.has(key)) {
        found = true
        continue
      }
      const result = stripTokenFields(item, keys)
      found = found || result.found
      sanitized[key] = result.sanitized
    }
    return { sanitized, found }
  }
  return { sanitized: value, found: false }
}

/**
 * Find auth tokens wherever a reasonable response shape puts them: a
 * top-level `tokens` object, `data.tokens`, `data.changeSyllabus`, a bare
 * top-level access_token, etc. Only objects that carry an access or refresh
 * token count as auth context, so a stray user_id elsewhere is not adopted.
 */
function extractAuthTokens(value: unknown): Record<string, unknown> | null {
  const collected: Record<string, unknown> = {}
  const queue: unknown[] = [value]
  let visited = 0
  while (queue.length > 0 && visited < 5000) {
    const current = queue.shift()
    visited += 1
    if (Array.isArray(current)) {
      queue.push(...current)
      continue
    }
    if (!current || typeof current !== 'object') continue
    const record = current as Record<string, unknown>
    if (tokenString(record.access_token) || tokenString(record.refresh_token)) {
      for (const key of ['access_token', 'refresh_token', 'id_token', 'user_id']) {
        if (!tokenString(collected[key]) && tokenString(record[key])) {
          collected[key] = record[key]
        }
      }
    }
    queue.push(...Object.values(record))
  }
  return tokenString(collected.access_token) ? collected : null
}

function withCookies(response: Response, cookies: string[]): Response {
  // Proxied (authenticated) responses must never be stored by any cache,
  // whatever Cache-Control the upstream sent.
  const headers = new Headers(response.headers)
  headers.set('Cache-Control', 'no-store')
  for (const value of cookies) headers.append('Set-Cookie', value)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (!text) return {}
  const parsed = JSON.parse(text) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('JSON object required')
  }
  return parsed as Record<string, unknown>
}

function upstreamHeaders(accessToken?: string): Headers {
  const headers = new Headers({
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-User-Timezone': 'Asia/Dhaka',
  })
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`)
  return headers
}

// Single-flight refresh: concurrent requests carrying the same token share
// one upstream refresh instead of racing each other (a rotated refresh token
// could otherwise invalidate the session). Module scope = per isolate,
// best-effort across isolates. Entries are removed as soon as they settle,
// so a later 401 refreshes again.
const refreshInFlight = new Map<
  string,
  Promise<{ accessToken: string; cookies: string[] } | null>
>()

async function performRefresh(
  cookies: Record<string, string>,
  token: string,
): Promise<{ accessToken: string; cookies: string[] } | null> {
  try {
    const response = await fetch(`${SHIKHO_BASE_URL}/auth/v2/token/refresh`, {
      method: 'POST',
      headers: upstreamHeaders(),
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    })
    if (!response.ok) return null

    const payload = (await response.json().catch(() => null)) as
      | { tokens?: Record<string, unknown> }
      | null
    // Tokens may be nested (e.g. data.tokens); accept any reasonable shape.
    const tokens = extractAuthTokens(payload)
    const accessToken = tokenString(tokens?.access_token)
    if (!tokens || !accessToken) return null

    const nextTokens = {
      ...tokens,
      refresh_token: tokenString(tokens.refresh_token) || token,
      user_id: tokenString(tokens.user_id) || cookies.mb_user_id || '',
    }
    return { accessToken, cookies: sessionCookies(nextTokens, cookies.mb_phone) }
  } catch {
    // Timeout/network failure is a failed refresh, not a proxy crash.
    return null
  }
}

function refreshTokens(
  cookies: Record<string, string>,
): Promise<{ accessToken: string; cookies: string[] } | null> {
  // Android performTokenRefresh(): refresh token first, access token fallback.
  const token = cookies.mb_refresh_token || cookies.mb_access_token
  if (!token) return Promise.resolve(null)

  const existing = refreshInFlight.get(token)
  if (existing) return existing

  const pending = performRefresh(cookies, token).finally(() => {
    if (refreshInFlight.get(token) === pending) refreshInFlight.delete(token)
  })
  refreshInFlight.set(token, pending)
  return pending
}

async function proxyShikho(
  path: string,
  body: Record<string, unknown>,
  cookies: Record<string, string>,
  authenticated: boolean,
  options: { clearSessionOn401?: boolean } = {},
): Promise<Response> {
  const send = (accessToken?: string) =>
    fetch(`${SHIKHO_BASE_URL}${path}`, {
      method: 'POST',
      headers: upstreamHeaders(accessToken),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SHIKHO_TIMEOUT_MS),
    })

  let response = await send(authenticated ? cookies.mb_access_token : undefined)
  let extraCookies: string[] = []

  // Android auth401Interceptor(): only 401 triggers one refresh and one retry.
  // Only the core GraphQL route may clear the session cookies when that
  // refresh fails or the retry is still 401; auth, live and every other
  // proxied route keep the session (their 401 is not proof it expired).
  if (authenticated && response.status === 401) {
    const refreshed =
      cookies.mb_access_token || cookies.mb_refresh_token
        ? await refreshTokens(cookies)
        : null
    if (refreshed) {
      response = await send(refreshed.accessToken)
      extraCookies =
        response.status === 401 && options.clearSessionOn401
          ? clearSessionCookies()
          : refreshed.cookies
    } else if (options.clearSessionOn401) {
      extraCookies = clearSessionCookies()
    }
  }

  return withCookies(response, extraCookies)
}

async function handleAuth(
  route: string,
  request: Request,
  cookies: Record<string, string>,
): Promise<Response> {
  const upstreamPath = AUTH_ROUTES[route]
  if (!upstreamPath) return json({ error: 'Not found' }, 404)

  const body = await readJson(request)
  const authenticated = route === 'logout'
  const upstream = await proxyShikho(upstreamPath, body, cookies, authenticated)

  if (route === 'logout') {
    return withCookies(upstream, clearSessionCookies())
  }

  if (route === 'login' || route === 'signup') {
    // Tokens are stripped from every login/signup response: success, error
    // status, or an unexpected shape. They only ever reach HttpOnly cookies,
    // and only a successful response carrying an access token authenticates.
    const text = await upstream.text().catch(() => '')
    let payload: unknown = null
    try {
      payload = text ? (JSON.parse(text) as unknown) : null
    } catch {
      payload = null
    }
    if (payload === null || typeof payload !== 'object') {
      // Non-JSON body cannot be proven token-free, so it is not forwarded.
      return json(
        {
          error: upstream.ok
            ? 'Unexpected response from server. Please try again.'
            : 'Request failed. Please try again.',
        },
        upstream.ok ? 502 : upstream.status,
      )
    }

    const tokens = extractAuthTokens(payload)
    const { sanitized } = stripTokenFields(payload, AUTH_RESPONSE_TOKEN_KEYS)
    const safePayload = (
      Array.isArray(sanitized) ? { data: sanitized } : sanitized
    ) as Record<string, unknown>

    if (upstream.ok && tokens) {
      const phone = typeof body.phone === 'string' ? body.phone : undefined
      return withCookies(
        json(
          {
            ...safePayload,
            authenticated: true,
            user_id: tokenString(tokens.user_id) || tokenString(safePayload.user_id) || null,
          },
          upstream.status,
        ),
        sessionCookies(tokens, phone),
      )
    }
    return json(safePayload, upstream.status)
  }

  return upstream
}

async function handleSupabase(
  kind: string,
  name: string,
  request: Request,
  env: Env,
): Promise<Response> {
  const base = supabaseBase(env)
  if (!base || !supabaseAnonKey(env)) {
    return json({ error: 'Supabase is not configured on the server' }, 503)
  }

  let url: string
  let init: RequestInit

  if (kind === 'rpc') {
    const allowedKeys = SUPABASE_RPC_KEYS[name]
    if (!allowedKeys) return json({ error: 'RPC not allowed' }, 403)
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    const body = await readJson(request)
    const keys = Object.keys(body)
    if (
      keys.length !== allowedKeys.length ||
      !allowedKeys.every((key) => Object.prototype.hasOwnProperty.call(body, key))
    ) {
      return json({ error: 'Invalid RPC payload' }, 400)
    }
    url = `${base}/rest/v1/rpc/${encodeURIComponent(name)}`
    init = { method: 'POST', body: JSON.stringify(body) }
  } else if (kind === 'table') {
    const query = SUPABASE_TABLE_QUERIES[name]
    if (query === undefined) return json({ error: 'Table not allowed' }, 403)
    if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
    const incoming = new URL(request.url)
    if (incoming.search !== query) {
      return json({ error: 'Invalid table query' }, 400)
    }
    url = `${base}/rest/v1/${encodeURIComponent(name)}${query}`
    init = { method: 'GET' }
  } else {
    return json({ error: 'Not found' }, 404)
  }

  const upstream = await fetch(url, {
    ...init,
    headers: supabaseHeaders(env),
    signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
  })
  // A Supabase 401 never clears the Shikho session cookies.
  return withCookies(upstream, [])
}


// Device access gate (Android DeviceActivationRepository.kt /
// DeviceActivationScreen.kt). The browser never calls the verification RPCs
// directly and never receives the device session token: these dedicated
// routes build the exact web payload server-side and keep the heartbeat token
// in an HttpOnly cookie. Website approval is a separate browser device row;
// it does not read or change Android hardware identity or app settings.
const ACCESS_DEVICE_TOKEN_COOKIE = 'mb_access_device_token'
const ACCESS_BLOCKED_STATUSES = new Set([
  'blocked',
  'banned',
  'rejected',
  'revoked',
  'disabled',
  'suspended',
])

type AccessStatus = 'not_requested' | 'pending' | 'approved' | 'blocked' | 'error'

interface AccessResult {
  status: AccessStatus
  is_approved: boolean
  can_view_profiles: boolean | null
  reason: string
  student_name: string
}

function sanitizeAccessText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return ''
  return [...value]
    .map((char) => {
      const code = char.charCodeAt(0)
      return code <= 31 || code === 127 ? ' ' : char
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

async function webDeviceHash(deviceId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`maxbird-web:${deviceId}`),
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function webDisplayDeviceId(deviceHash: string): string {
  return `WEB-${deviceHash.slice(0, 8).toUpperCase()}`
}

function browserNameFromUserAgent(userAgent: string): string {
  if (/Edg\//.test(userAgent)) return 'Microsoft Edge'
  if (/OPR\//.test(userAgent)) return 'Opera'
  if (/Firefox\//.test(userAgent)) return 'Firefox'
  if (/Chrome\//.test(userAgent)) return 'Chrome'
  if (/Safari\//.test(userAgent)) return 'Safari'
  return 'Web Browser'
}

function platformFromUserAgent(userAgent: string): string {
  if (/Android/i.test(userAgent)) return 'Android'
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'iOS'
  if (/Windows/i.test(userAgent)) return 'Windows'
  if (/Macintosh|Mac OS/i.test(userAgent)) return 'macOS'
  if (/Linux/i.test(userAgent)) return 'Linux'
  return 'Web'
}

async function callSupabaseRpc(
  env: Env,
  name: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const base = supabaseBase(env)
  if (!base || !supabaseAnonKey(env)) {
    return { ok: false, status: 503, data: null }
  }
  let response: Response
  try {
    response = await fetch(`${base}/rest/v1/rpc/${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: supabaseHeaders(env),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    })
  } catch {
    return { ok: false, status: 502, data: null }
  }
  const parsed = (await response.json().catch(() => null)) as unknown
  const data = Array.isArray(parsed)
    ? ((parsed[0] as Record<string, unknown> | undefined) ?? null)
    : parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null
  return { ok: response.ok, status: response.status, data }
}

function accessString(data: Record<string, unknown> | null, keys: string[]): string {
  for (const key of keys) {
    const value = sanitizeAccessText(data?.[key], 500)
    if (value && value.toLowerCase() !== 'null') return value
  }
  return ''
}

function accessBool(value: unknown, fallback = false): boolean {
  // org.json optBoolean also accepts "true"/"false" strings.
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true
    if (value.toLowerCase() === 'false') return false
  }
  return fallback
}

function accessCanViewProfiles(
  data: Record<string, unknown> | null,
): boolean | null {
  // Android: if (json.has("can_view_profiles")) optBoolean else null.
  return data && 'can_view_profiles' in data
    ? accessBool(data.can_view_profiles, false)
    : null
}

function normalizeAccessResult(
  data: Record<string, unknown> | null,
  mode: 'check' | 'request',
  submittedStudentName = '',
): AccessResult & { token: string } {
  const rawStatus =
    mode === 'request'
      ? (accessString(data, ['status']) || 'pending').toLowerCase()
      : accessString(data, ['status']).toLowerCase()
  const isBanned = accessBool(data?.is_banned) || accessBool(data?.banned)
  const isBlocked = accessBool(data?.is_blocked) || accessBool(data?.blocked)
  // Android reason keys differ by route: check uses reason, request uses
  // message; neither route reads the other route's key.
  const reason =
    mode === 'check'
      ? accessString(data, ['ban_reason', 'rejection_reason', 'reason'])
      : accessString(data, ['ban_reason', 'rejection_reason', 'message'])
  const studentName =
    mode === 'check'
      ? accessString(data, ['student_note', 'student_name'])
      : submittedStudentName
  const token =
    mode === 'check'
      ? accessString(data, ['session_token', 'token'])
      : accessString(data, ['session_token'])
  const canViewProfiles = accessCanViewProfiles(data)

  let status: AccessStatus
  if (isBanned || isBlocked || ACCESS_BLOCKED_STATUSES.has(rawStatus)) {
    status = 'blocked'
  } else if (
    mode === 'request' &&
    (rawStatus === 'error' ||
      (data !== null && 'success' in data && !accessBool(data.success, true)))
  ) {
    status = 'error'
  } else if (
    rawStatus === 'active' ||
    rawStatus === 'approved' ||
    (mode === 'check' && accessBool(data?.is_approved))
  ) {
    status = 'approved'
  } else if (mode === 'request') {
    // Android request: every other status (pending/requested/unverified/
    // none/blank/unknown) is Pending; is_approved alone does not approve.
    status = 'pending'
  } else if (rawStatus === 'pending' || rawStatus === 'requested') {
    status = 'pending'
  } else if (rawStatus === 'unverified' || rawStatus === 'none' || rawStatus === '') {
    status = 'not_requested'
  } else {
    // Unknown check status: Android falls back to local pending/not-requested
    // state. Web has no trusted local state, so this stays fail-closed.
    status = 'error'
  }

  return {
    status,
    is_approved: status === 'approved',
    // Approved preserves a missing can_view_profiles as null (unknown);
    // non-approved states never grant profile viewing.
    can_view_profiles: status === 'approved' ? canViewProfiles : false,
    reason:
      status === 'blocked'
        ? reason || 'Access on this device has been suspended.'
        : status === 'error'
          ? mode === 'request'
            ? accessString(data, ['message']) ||
              'Could not submit request. Please try again.'
            : reason || 'Could not verify this device. Please try again.'
          : '',
    student_name: mode === 'request' && status !== 'pending' ? '' : studentName,
    token,
  }
}

function accessResponse(
  result: AccessResult & { token?: string },
  httpStatus = 200,
  options: { clearToken?: boolean } = {},
): Response {
  const { token, ...safeResult } = result
  const cookies: string[] = []
  if (result.status === 'approved' && token) {
    cookies.push(cookie(ACCESS_DEVICE_TOKEN_COOKIE, token, 60 * 60 * 24 * 365))
  } else if (options.clearToken ?? result.status === 'blocked') {
    // Android clearActivation() runs on blocked/revoked only. A pending,
    // unverified, or transient-error check does not erase the stored token.
    cookies.push(clearCookie(ACCESS_DEVICE_TOKEN_COOKIE))
  }
  return withCookies(json(safeResult, httpStatus), cookies)
}

async function accessDeviceIdentity(
  body: Record<string, unknown>,
  request: Request,
): Promise<
  | {
      deviceHash: string
      displayDeviceId: string
      deviceModel: string
      deviceBrand: string
    }
  | Response
> {
  const deviceId = sanitizeAccessText(body.device_id, 64).toLowerCase()
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(deviceId)) {
    return json(
      {
        status: 'error',
        is_approved: false,
        can_view_profiles: false,
        reason: 'Invalid browser device identity.',
        student_name: '',
      },
      400,
    )
  }
  const deviceHash = await webDeviceHash(deviceId)
  const userAgent = request.headers.get('User-Agent') ?? ''
  const browser =
    sanitizeAccessText(body.browser_name, 60) || browserNameFromUserAgent(userAgent)
  const platform =
    sanitizeAccessText(body.browser_platform, 60) || platformFromUserAgent(userAgent)
  return {
    deviceHash,
    displayDeviceId: webDisplayDeviceId(deviceHash),
    deviceModel: sanitizeAccessText(`${browser} on ${platform}`, 120) || 'Web Browser',
    deviceBrand: browser || 'Web Browser',
  }
}

async function handleAccessCheckOrRequest(
  route: string,
  request: Request,
  env: Env,
  _cookies: Record<string, string>,
): Promise<Response> {
  if (!supabaseBase(env) || !supabaseAnonKey(env)) {
    return json(
      {
        status: 'error',
        is_approved: false,
        can_view_profiles: false,
        reason: 'Server connection is not configured.',
        student_name: '',
      },
      503,
    )
  }

  const body = await readJson(request)
  const identity = await accessDeviceIdentity(body, request)
  if (identity instanceof Response) return identity

  // p_app_version is deliberately empty for web. Sending a web version string
  // would trip the Android required-version gate; the live RPC skips that
  // gate for an omitted/empty version.
  const commonPayload = {
    p_device_hash: identity.deviceHash,
    p_display_device_id: identity.displayDeviceId,
    p_device_model: identity.deviceModel,
    p_device_brand: identity.deviceBrand,
    p_android_version: 'Web Browser',
    p_app_version: '',
  }

  if (route === 'access/check') {
    const upstream = await callSupabaseRpc(
      env,
      'check_student_verification_status',
      commonPayload,
    )
    if (!upstream.ok || !upstream.data) {
      return accessResponse(
        {
          status: 'error',
          is_approved: false,
          can_view_profiles: false,
          reason: 'Please check your internet connection and try again.',
          student_name: '',
        },
        502,
      )
    }
    const checked = normalizeAccessResult(upstream.data, 'check')
    if (checked.status === 'approved' && !checked.token) {
      checked.token = `VERIFIED-${identity.deviceHash}`
    }
    return accessResponse(checked)
  }

  // Android submitStudentVerificationRequest: p_student_note is the optional
  // student name only (blank stays blank). Phone/class are never appended,
  // and this route never writes Android settings or push identity.
  const studentName = sanitizeAccessText(body.student_name, 100)
  const studentNote = studentName

  const upstream = await callSupabaseRpc(env, 'request_student_verification', {
    ...commonPayload,
    p_student_note: studentNote,
    p_app_signature: 'WEB_MAXBIRD',
  })
  if (!upstream.ok || !upstream.data) {
    return accessResponse(
      {
        status: 'error',
        is_approved: false,
        can_view_profiles: false,
        reason: 'Could not submit request. Please try again.',
        student_name: studentName,
      },
      502,
    )
  }
  const result = normalizeAccessResult(upstream.data, 'request', studentName)
  if (result.status === 'approved' && !result.token) {
    result.token = `VERIFIED-${identity.deviceHash}`
  }
  return accessResponse(result, result.status === 'error' ? 502 : 200)
}

async function handleAccessHeartbeat(
  request: Request,
  env: Env,
  cookies: Record<string, string>,
): Promise<Response> {
  const body = await readJson(request)
  const identity = await accessDeviceIdentity(body, request)
  if (identity instanceof Response) return identity

  const token = cookies[ACCESS_DEVICE_TOKEN_COOKIE] ?? ''
  if (!token) {
    return json(
      {
        status: 'error',
        is_approved: false,
        can_view_profiles: null,
        reason: 'NO_TOKEN',
        student_name: '',
      },
      401,
    )
  }

  const upstream = await callSupabaseRpc(env, 'verify_device_heartbeat', {
    p_device_hash: identity.deviceHash,
    p_token: token,
    p_app_version: '',
  })
  if (!upstream.ok || !upstream.data) {
    // Network/upstream failure is not approval and not revocation. The client
    // keeps an already-approved session but never enters on this response.
    return json(
      {
        status: 'error',
        is_approved: false,
        can_view_profiles: null,
        reason: 'Heartbeat verification unreachable',
        student_name: '',
      },
      502,
    )
  }

  const data = upstream.data
  const rawStatus = accessString(data, ['status']).toLowerCase()
  const blocked =
    accessBool(data.is_banned) ||
    accessBool(data.banned) ||
    accessBool(data.is_blocked) ||
    accessBool(data.blocked) ||
    ACCESS_BLOCKED_STATUSES.has(rawStatus)
  const reason = accessString(data, ['reason'])
  if (accessBool(data.valid) && !blocked) {
    return json({
      status: 'approved',
      is_approved: true,
      can_view_profiles: accessCanViewProfiles(data),
      reason: '',
      student_name: accessString(data, ['student_note', 'student_name']),
    })
  }
  if (rawStatus === 'update_required') {
    // Android HeartbeatResult.NetworkError: activation is not cleared.
    return json(
      {
        status: 'error',
        is_approved: false,
        can_view_profiles: null,
        reason: reason || 'Update required',
        student_name: '',
      },
      502,
    )
  }

  return accessResponse(
    {
      status: blocked ? 'blocked' : 'not_requested',
    is_approved: false,
    can_view_profiles: false,
      // Android Revoked(reason) reads only the reason field.
      reason,
      student_name: accessString(data, ['student_note', 'student_name']),
    },
    200,
    { clearToken: true },
  )
}

function extractPublicOrigin(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    const host = url.hostname.toLowerCase()
    if (
      host.includes('github.com') ||
      host.includes('drive.google.com') ||
      host.includes('t.me') ||
      host.includes('telegram')
    ) {
      return ''
    }
    return url.origin
  } catch {
    return ''
  }
}

async function resolveLibraryBaseUrl(env: Env): Promise<string> {
  const configured = stripSurroundingQuotes(env.LIBRARY_R2_BASE_URL ?? '')
  if (/^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '')
  }

  // LibraryRepository.resolveR2BaseUrl(): discover the R2 origin from the
  // active app_updates.download_url when no explicit R2 base is configured.
  const base = supabaseBase(env)
  if (!base || !supabaseAnonKey(env)) return ''
  let response: Response
  try {
    response = await fetch(
      `${base}/rest/v1/app_updates${SUPABASE_TABLE_QUERIES.app_updates}`,
      {
        headers: supabaseHeaders(env),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
      },
    )
  } catch {
    return ''
  }
  if (!response.ok) return ''
  const rows = (await response.json().catch(() => [])) as Array<{
    download_url?: string
  }>
  return extractPublicOrigin(rows[0]?.download_url ?? '')
}

async function handleLibrary(
  route: string,
  request: Request,
  env: Env,
): Promise<Response> {
  const baseUrl = await resolveLibraryBaseUrl(env)
  if (!baseUrl) {
    return json(
      {
        error:
          'Cloudflare R2 link is not configured yet. Upload books from the admin app or set the R2 link to see books here.',
      },
      503,
    )
  }

  if (route === 'library/index') {
    const incoming = new URL(request.url)
    const forceRefresh = incoming.searchParams.get('refresh') === '1'
    const cacheBuster = forceRefresh
      ? `?t=${Date.now()}`
      : `?v=${Math.floor(Date.now() / 60000)}`
    const candidates = [
      `${baseUrl}/library/library_index.json${cacheBuster}`,
      `${baseUrl}/library_index.json${cacheBuster}`,
    ]
    let lastError = ''
    let lastStatus = 502
    for (const candidate of candidates) {
      try {
        const upstream = await fetch(candidate, {
          headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
          signal: AbortSignal.timeout(LIBRARY_INDEX_TIMEOUT_MS),
        })
        if (upstream.ok) {
          const text = await upstream.text()
          if (text.trim().startsWith('{')) {
            // Android parses the JSON object; a parse failure is caught by
            // the same handler as a network failure and tries the next URL.
            JSON.parse(text)
            return new Response(text, {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Library-R2-Base-Url': baseUrl,
              },
            })
          }
          // Successful non-object body: Android keeps any prior error.
        } else if (upstream.status === 404) {
          lastError =
            'No books have been uploaded to the library yet (library_index.json not found).'
          lastStatus = 404
        } else {
          lastError = `Could not load library from server (HTTP ${upstream.status}).`
          lastStatus = 502
        }
      } catch {
        lastError =
          'No internet connection. Showing the last loaded library list.'
        lastStatus = 502
      }
    }
    return json(
      { error: lastError || 'Could not load library.' },
      lastStatus === 404 ? 404 : 502,
    )
  }

  if (route === 'library/file') {
    const incoming = new URL(request.url)
    const rawUrl = incoming.searchParams.get('url') ?? ''
    let target: URL
    try {
      target = new URL(rawUrl, `${baseUrl}/`)
    } catch {
      return json({ error: 'Book link not found.' }, 400)
    }
    // Only proxy files from the resolved R2 origin; never arbitrary URLs.
    if (target.origin !== new URL(baseUrl).origin) {
      return json({ error: 'Book link is outside the library storage.' }, 403)
    }
    let upstream: Response
    try {
      upstream = await fetch(target.toString(), {
        headers: { Accept: 'text/html,application/xhtml+xml,*/*' },
        signal: AbortSignal.timeout(LIBRARY_FILE_TIMEOUT_MS),
      })
    } catch (error) {
      return json(
        {
          error: `Internet connection failed: ${
            error instanceof Error ? error.message : 'Please try again'
          }`,
        },
        502,
      )
    }
    if (!upstream.ok) {
      return json({ error: `Failed to load book (HTTP ${upstream.status}).` }, 502)
    }
    const bodyText = await upstream.clone().text().catch(() => '')
    if (!bodyText.trim()) {
      return json({ error: 'The HTML file is empty.' }, 502)
    }
    const headers = new Headers()
    headers.set(
      'Content-Type',
      upstream.headers.get('Content-Type') ?? 'text/html; charset=utf-8',
    )
    headers.set('Cache-Control', 'private, max-age=300')
    return new Response(upstream.body, { status: 200, headers })
  }

  return json({ error: 'Not found' }, 404)
}


async function handleAnalytics(
  route: string,
  request: Request,
  cookies: Record<string, string>,
): Promise<Response> {
  if (!cookies.mb_access_token && !cookies.mb_refresh_token) return json({ error: 'Please sign in first.' }, 401)

  let upstreamPath = ''
  let method = 'GET'
  let body: Record<string, unknown> | undefined
  const parts = route.split('/').map((part) => decodeURIComponent(part))

  if (
    request.method === 'GET' &&
    parts.length === 4 &&
    parts[0] === 'analytics' &&
    parts[1] === 'quarterly' &&
    parts[2] &&
    parts[3]
  ) {
    upstreamPath = `/api/v1/results/quarterly/quarter/${encodeURIComponent(parts[2])}/${encodeURIComponent(parts[3])}`
  } else if (
    request.method === 'GET' &&
    parts.length === 3 &&
    parts[0] === 'analytics' &&
    parts[1] === 'trend' &&
    parts[2]
  ) {
    const incoming = new URL(request.url)
    const metric = incoming.searchParams.has('metric')
      ? (incoming.searchParams.get('metric') ?? '')
      : 'class_completion'
    const compare = incoming.searchParams.has('compare_phase_id')
      ? (incoming.searchParams.get('compare_phase_id') ?? '')
      : 'no_compare'
    upstreamPath = `/api/v1/results/quarterly/performance/trend/${encodeURIComponent(parts[2])}?metric=${encodeURIComponent(metric)}&compare_phase_id=${encodeURIComponent(compare)}`
  } else if (request.method === 'POST' && route === 'analytics/rankings') {
    upstreamPath = '/api/v1/results/rankings'
    method = 'POST'
    const rawBody = await readJson(request)
    // Android LeaderboardRankingRequest exact fields/defaults; unknown keys
    // are not forwarded and null search fields are omitted (Moshi).
    const allowedKeys = new Set([
      'program_id',
      'result_type',
      'identifier',
      'scope',
      'subject_id',
      'metric',
      'pagination',
      'search',
      'query',
      'search_query',
    ])
    const pagination =
      rawBody.pagination && typeof rawBody.pagination === 'object' && !Array.isArray(rawBody.pagination)
        ? (rawBody.pagination as Record<string, unknown>)
        : null
    const stringField = (value: unknown): value is string => typeof value === 'string'
    const optionalString = (value: unknown): value is string | null | undefined =>
      value === undefined || value === null || typeof value === 'string'
    if (
      Object.keys(rawBody).some((key) => !allowedKeys.has(key)) ||
      !stringField(rawBody.program_id) ||
      !stringField(rawBody.identifier) ||
      !stringField(rawBody.subject_id) ||
      !optionalString(rawBody.result_type) ||
      !optionalString(rawBody.scope) ||
      !optionalString(rawBody.metric) ||
      !optionalString(rawBody.search) ||
      !optionalString(rawBody.query) ||
      !optionalString(rawBody.search_query) ||
      (rawBody.pagination !== undefined &&
        (!pagination ||
          Object.keys(pagination).some((key) => key !== 'limit' && key !== 'offset') ||
          (pagination.limit !== undefined && !Number.isInteger(pagination.limit)) ||
          (pagination.offset !== undefined && !Number.isInteger(pagination.offset))))
    ) {
      return json({ error: 'Invalid rankings payload' }, 400)
    }
    body = {
      program_id: rawBody.program_id,
      result_type: rawBody.result_type ?? 'phase',
      identifier: rawBody.identifier,
      scope: rawBody.scope ?? 'national',
      subject_id: rawBody.subject_id,
      metric: rawBody.metric ?? 'total_score',
      pagination: {
        limit: pagination?.limit ?? 50,
        offset: pagination?.offset ?? 0,
      },
      ...(typeof rawBody.search === 'string' ? { search: rawBody.search } : {}),
      ...(typeof rawBody.query === 'string' ? { query: rawBody.query } : {}),
      ...(typeof rawBody.search_query === 'string'
        ? { search_query: rawBody.search_query }
        : {}),
    }
  } else {
    return json({ error: 'Not found' }, 404)
  }

  const send = (accessToken?: string) =>
    fetch(`${ANALYTICS_BASE_URL}${upstreamPath}`, {
      method,
      headers: upstreamHeaders(accessToken),
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ANALYTICS_TIMEOUT_MS),
    })

  let response = await send(cookies.mb_access_token)
  let extraCookies: string[] = []
  // Analytics 401: one refresh + retry, but never clear the session cookies.
  if (response.status === 401) {
    const refreshed = await refreshTokens(cookies)
    if (refreshed) {
      extraCookies = refreshed.cookies
      response = await send(refreshed.accessToken)
    }
  }
  return withCookies(response, extraCookies)
}


async function handleShikhoGet(
  route: string,
  request: Request,
  cookies: Record<string, string>,
): Promise<Response> {
  const incoming = new URL(request.url)
  let upstreamPath = ''
  if (route === 'shikho/address') {
    const params = new URLSearchParams()
    const countryCode = incoming.searchParams.get('country_code')
    const divisionId = incoming.searchParams.get('division_id')
    if (countryCode) params.set('country_code', countryCode)
    if (divisionId) params.set('division_id', divisionId)
    upstreamPath = `/address${params.size ? `?${params.toString()}` : ''}`
  } else if (route === 'shikho/class-list') {
    const vendor = incoming.searchParams.get('vendor') || 'BD'
    const type = incoming.searchParams.get('type') || 'syllabus'
    upstreamPath = `/class_list?vendor=${encodeURIComponent(vendor)}&type=${encodeURIComponent(type)}`
  } else {
    return json({ error: 'Not found' }, 404)
  }

  const send = (accessToken?: string) =>
    fetch(`${SHIKHO_BASE_URL}${upstreamPath}`, {
      method: 'GET',
      headers: upstreamHeaders(accessToken),
      signal: AbortSignal.timeout(SHIKHO_TIMEOUT_MS),
    })
  let response = await send(cookies.mb_access_token)
  let extraCookies: string[] = []
  // Address/class-list 401: refresh + retry, never clear the session cookies.
  if (response.status === 401 && (cookies.mb_access_token || cookies.mb_refresh_token)) {
    const refreshed = await refreshTokens(cookies)
    if (refreshed) {
      extraCookies = refreshed.cookies
      response = await send(refreshed.accessToken)
    }
  }
  return withCookies(response, extraCookies)
}


const LIVE_DEFAULT_WS_URL = 'wss://prod-in3.100ms.live/v2/ws'

function cleanId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function extractRoomIdFromJoinLink(joinLink: string): string {
  if (!joinLink) return ''
  const meeting = joinLink.match(/\/meeting\/([a-zA-Z0-9_-]+)/)?.[1]
  if (meeting) return meeting
  return joinLink.match(/[?&]room_?id=([a-zA-Z0-9_-]+)/i)?.[1] ?? ''
}

async function executeJoinLiveClassMutation(
  primaryId: string,
  secondaryId: string,
  cookies: Record<string, string>,
): Promise<{ roomId: string; error: string; errorBn: string; cookies: string[] }> {
  // LiveClassService.executeJoinLiveClassMutation(): exact server spelling
  // joinLiveCLass. No official-app impersonation headers are sent.
  const upstream = await proxyShikho(
    '/graphql',
    {
      query:
        'mutation JoinLiveClass($joinLiveCLassId: String!, $lesson_id: String!) { joinLiveCLass(id: $joinLiveCLassId, lesson_id: $lesson_id) { join_link provider hms_room_id } }',
      variables: { joinLiveCLassId: primaryId, lesson_id: secondaryId },
    },
    cookies,
    true,
  )
  const setCookies = upstream.headers.getSetCookie?.() ?? []
  if (!upstream.ok) {
    return {
      roomId: '',
      error: `Could not connect to server (Code ${upstream.status})`,
      errorBn: `সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি (কোড ${upstream.status})`,
      cookies: setCookies,
    }
  }
  const payload = (await upstream.json().catch(() => null)) as
    | {
        data?: {
          joinLiveCLass?: {
            join_link?: string | null
            provider?: string | null
            hms_room_id?: string | null
          } | null
        } | null
        errors?: Array<{ message?: string }> | null
      }
    | null
  const joined = payload?.data?.joinLiveCLass
  const directRoomId = cleanId(joined?.hms_room_id)
  const joinLink = cleanId(joined?.join_link)
  const roomId =
    directRoomId && directRoomId.toLowerCase() !== 'null'
      ? directRoomId
      : extractRoomIdFromJoinLink(joinLink.toLowerCase() === 'null' ? '' : joinLink)
  return {
    roomId,
    error:
      payload?.errors?.[0]?.message && payload.errors[0].message.trim()
        ? payload.errors[0].message
        : '',
    errorBn: '',
    cookies: setCookies,
  }
}

async function handleLiveJoinRoom(
  request: Request,
  cookies: Record<string, string>,
): Promise<Response> {
  if (!cookies.mb_access_token) {
    return json(
      {
        error: 'Authentication not found. Please log in.',
        error_bn: 'ব্যবহারকারীর অথেন্টিকেশন পাওয়া যায়নি। অনুগ্রহ করে লগইন করুন।',
      },
      401,
    )
  }
  const body = await readJson(request)
  const classId = cleanId(body.class_id)
  const lessonId = cleanId(body.lesson_id) || classId
  if (!classId) return json({ error: 'class_id is required' }, 400)

  const first = await executeJoinLiveClassMutation(classId, lessonId, cookies)
  let roomId = first.roomId
  let lastError = first.error
  let lastErrorBn = first.errorBn
  let extraCookies = first.cookies

  if (!roomId && classId !== lessonId && lessonId) {
    const swapped = await executeJoinLiveClassMutation(lessonId, classId, cookies)
    extraCookies = [...extraCookies, ...swapped.cookies]
    if (swapped.roomId) {
      roomId = swapped.roomId
    } else if (swapped.error && !lastError) {
      lastError = swapped.error
      lastErrorBn = swapped.errorBn
    }
  }

  // Android fallback, only after both mutation attempts fail.
  if (!roomId && classId.length >= 20 && classId.length <= 36 && !classId.includes(' ')) {
    roomId = classId
  }

  if (!roomId) {
    return withCookies(
      json(
        {
          error: lastError || 'Live class room not found or class has not started yet.',
          error_bn:
            lastErrorBn || 'লাইভ ক্লাসের রুম পাওয়া যায়নি বা ক্লাসটি এখনো শুরু হয়নি।',
        },
        404,
      ),
      extraCookies,
    )
  }
  return withCookies(json({ room_id: roomId }), extraCookies)
}

async function requestHmsTokenOnce(
  body: Record<string, unknown>,
  cookies: Record<string, string>,
): Promise<{ token: string; status: number; cookies: string[] }> {
  const upstream = await proxyShikho('/hms/token', body, cookies, true)
  const setCookies = upstream.headers.getSetCookie?.() ?? []
  if (!upstream.ok) return { token: '', status: upstream.status, cookies: setCookies }
  const payload = (await upstream.json().catch(() => null)) as
    | { token?: string; data?: { token?: string } }
    | null
  const token = cleanId(payload?.token) || cleanId(payload?.data?.token)
  return {
    token: token.toLowerCase() === 'null' ? '' : token,
    status: upstream.status,
    cookies: setCookies,
  }
}

async function handleLiveHmsToken(
  request: Request,
  cookies: Record<string, string>,
): Promise<Response> {
  if (!cookies.mb_access_token) {
    return json(
      {
        error: 'Authentication not found. Please log in.',
        error_bn: 'ব্যবহারকারীর অথেন্টিকেশন পাওয়া যায়নি। অনুগ্রহ করে লগইন করুন।',
      },
      401,
    )
  }
  const body = await readJson(request)
  // Only room_id is accepted from the browser. Role/user/name overrides are
  // never forwarded; the token is issued for the signed-in student only.
  const roomId = cleanId(body.room_id)
  if (!roomId) return json({ error: 'room_id is required' }, 400)

  const webAttempt = await requestHmsTokenOnce({ room_id: roomId, type: 'web' }, cookies)
  if (webAttempt.token) {
    return withCookies(json({ token: webAttempt.token }), webAttempt.cookies)
  }
  const plainAttempt = await requestHmsTokenOnce({ room_id: roomId }, cookies)
  const extraCookies = [...webAttempt.cookies, ...plainAttempt.cookies]
  if (plainAttempt.token) {
    return withCookies(json({ token: plainAttempt.token }), extraCookies)
  }
  // Android returns the primary attempt's error when both attempts fail:
  // its HTTP code, or token-not-found when it succeeded without a token.
  const primaryStatus = webAttempt.status
  return withCookies(
    json(
      {
        error:
          primaryStatus && primaryStatus !== 200
            ? `Failed to fetch live class token (Code ${primaryStatus})`
            : '100ms token not found in response',
        error_bn:
          primaryStatus && primaryStatus !== 200
            ? `লাইভ ক্লাস টোকেন সংগ্রহে ত্রুটি হয়েছে (কোড ${primaryStatus})`
            : 'রেসপন্সে 100ms টোকেন পাওয়া যায়নি',
      },
      primaryStatus && primaryStatus !== 200 ? primaryStatus : 502,
    ),
    extraCookies,
  )
}

async function handleLiveWsEndpoint(request: Request): Promise<Response> {
  const body = await readJson(request)
  const token = cleanId(body.token)
  const userAgentV2 = cleanId(body.user_agent_v2)
  if (!token || !userAgentV2) return json({ error: 'token and user_agent_v2 are required' }, 400)

  try {
    const upstream = await fetch(
      `https://prod-init.100ms.live/init?user_agent_v2=${encodeURIComponent(userAgentV2)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'accept-type': 'application/json',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(LIVE_WS_INIT_TIMEOUT_MS),
      },
    )
    if (upstream.ok) {
      const payload = (await upstream.json().catch(() => null)) as { endpoint?: string } | null
      const endpoint = cleanId(payload?.endpoint)
      try {
        const parsed = new URL(endpoint)
        if (
          (parsed.protocol === 'wss:' || parsed.protocol === 'ws:') &&
          (parsed.hostname === '100ms.live' || parsed.hostname.endsWith('.100ms.live'))
        ) {
          return json({ endpoint })
        }
      } catch {
        // Fall through to the Android default endpoint.
      }
    }
  } catch {
    // Android falls back to DEFAULT_WS_URL on any init lookup failure.
  }
  return json({ endpoint: LIVE_DEFAULT_WS_URL })
}

// Lesson stream proxy (GET /api/stream?url=<https-url>).
//
// Android ShikhoPlayerManager sends Referer https://shikho.com/ and
// Origin https://shikho.com to the CDN; a browser cannot set those headers
// and instead sends this site's referer, which the CDN rejects (403/CORS),
// leaving hls.js retrying behind a permanent "loading class" spinner. This
// route fetches the stream server-side with the Shikho Referer/Origin and
// the browser's own User-Agent passed through (never an Android-app
// identity), then rewrites HLS playlist URIs back through itself so variant
// playlists, segments, keys and init maps get the same treatment.
//
// It is not an open proxy: a signed-in session cookie is required, only
// https targets are fetched, and localhost / private / link-local hosts
// (including redirect hops) are refused. The session cookie itself is never
// forwarded upstream.
function isBlockedIpv4(octets: number[]): boolean {
  const [a, b, c] = octets
  return (
    a === 0 || // 0.0.0.0/8 "this host"
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 shared/CGNAT
    (a === 169 && b === 254) || // link-local (incl. cloud metadata)
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 protocol assignments
    (a === 192 && b === 0 && c === 2) || // TEST-NET-1
    (a === 192 && b === 88 && c === 99) || // 6to4 relay (deprecated)
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast + reserved + broadcast
  )
}

function parseIpv4(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!match) return null
  const octets = match.slice(1).map(Number)
  return octets.some((octet) => octet > 255) ? null : octets
}

function isBlockedIpv6(host: string): boolean {
  // Embedded IPv4 forms: ::ffff:192.168.0.1 (mapped) etc.
  const embedded = /:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host)?.[1]
  let normalized = host
  if (embedded) {
    const octets = parseIpv4(embedded)
    if (!octets || isBlockedIpv4(octets)) return true
    const hi = ((octets[0] << 8) | octets[1]).toString(16)
    const lo = ((octets[2] << 8) | octets[3]).toString(16)
    normalized = `${host.slice(0, host.length - embedded.length)}${hi}:${lo}`
  }
  const halves = normalized.split('::')
  if (halves.length > 2) return true
  const head = halves[0] ? halves[0].split(':') : []
  const tail =
    halves.length === 2 && halves[1] ? halves[1].split(':') : []
  if (halves.length === 1 && head.length !== 8) return true
  if (head.length + tail.length > 8) return true
  const groups = [
    ...head,
    ...Array.from({ length: 8 - head.length - tail.length }, () => '0'),
    ...tail,
  ].map((group) => Number.parseInt(group || '0', 16))
  if (groups.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) {
    return true
  }
  const [g0, g1] = groups
  const isLoopbackOrUnspecified =
    groups.slice(0, 7).every((group) => group === 0) && groups[7] <= 1
  // IPv4 embedded in the last 32 bits: ::ffff:0:0/96 mapped and
  // 64:ff9b::/96 NAT64; in groups 1-2 for 2002::/16 6to4.
  const mappedIpv4 =
    groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff
      ? [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]
      : g0 === 0x0064 && g1 === 0xff9b
        ? [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]
        : g0 === 0x2002
          ? [g1 >> 8, g1 & 0xff, groups[2] >> 8, groups[2] & 0xff]
          : null
  return (
    isLoopbackOrUnspecified ||
    (g0 & 0xfe00) === 0xfc00 || // fc00::/7 unique-local
    (g0 & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (g0 & 0xffc0) === 0xfec0 || // fec0::/10 site-local (deprecated)
    (g0 & 0xff00) === 0xff00 || // multicast
    (g0 === 0x2001 && g1 === 0x0db8) || // documentation
    (mappedIpv4 !== null && isBlockedIpv4(mappedIpv4))
  )
}

function isBlockedStreamHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (!host) return true
  if (host.includes(':')) return isBlockedIpv6(host)
  const ipv4 = parseIpv4(host)
  if (ipv4) return isBlockedIpv4(ipv4)
  if (/^[\d.]+$/.test(host)) return true // malformed numeric host
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.') // single-label intranet name, never a public CDN
  )
}

/** Absolute https URL safe to fetch, or null (bad scheme/credentials/host). */
function allowedStreamUrl(raw: string, base?: string): URL | null {
  let url: URL
  try {
    url = base ? new URL(raw, base) : new URL(raw)
  } catch {
    return null
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    isBlockedStreamHost(url.hostname)
  ) {
    return null
  }
  return url
}

function proxiedPlaylistUri(uri: string, playlistUrl: URL): string | null {
  // Leave EXT-X-DEFINE variable references ({$name}) untouched: resolving
  // them as relative paths would corrupt the playlist.
  if (!uri || uri.includes('{$')) return null
  const absolute = allowedStreamUrl(uri, playlistUrl.toString())
  return absolute
    ? `/api/stream?url=${encodeURIComponent(absolute.toString())}`
    : null
}

function rewritePlaylist(text: string, playlistUrl: URL): string {
  return text
    .split('\n')
    .map((line) => {
      const cr = line.endsWith('\r') ? '\r' : ''
      const core = cr ? line.slice(0, -1) : line
      const trimmed = core.trim()
      if (!trimmed) return line
      if (trimmed.startsWith('#')) {
        // URI="..." attributes: EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA,
        // EXT-X-I-FRAME-STREAM-INF, EXT-X-PART, etc.
        const rewritten = core.replace(
          /(^|[,:\s])URI=(["'])([^"']*)\2/g,
          (match, prefix: string, quote: string, uri: string) => {
            const proxied = proxiedPlaylistUri(uri.trim(), playlistUrl)
            return proxied ? `${prefix}URI=${quote}${proxied}${quote}` : match
          },
        )
        return `${rewritten}${cr}`
      }
      // Bare URI line: variant playlist or media segment.
      const proxied = proxiedPlaylistUri(trimmed, playlistUrl)
      return proxied ? `${proxied}${cr}` : line
    })
    .join('\n')
}

const STREAM_CONTENT_TYPES: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.m4s': 'video/iso.segment',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
  '.vtt': 'text/vtt',
}

function streamContentType(target: URL, upstreamType: string): string {
  const path = target.pathname.toLowerCase()
  for (const [extension, type] of Object.entries(STREAM_CONTENT_TYPES)) {
    if (path.endsWith(extension)) return type
  }
  // Unknown extension (segment/key names vary): keep an upstream media
  // type, but never serve upstream HTML/JSON/etc. from this origin.
  const type = upstreamType.split(';')[0].trim().toLowerCase()
  if (
    type.startsWith('video/') ||
    type.startsWith('audio/') ||
    type === 'application/vnd.apple.mpegurl' ||
    type === 'application/x-mpegurl' ||
    type === 'application/octet-stream'
  ) {
    return type
  }
  return 'application/octet-stream'
}

async function handleStream(
  request: Request,
  cookies: Record<string, string>,
): Promise<Response> {
  if (!cookies.mb_access_token) {
    return json({ error: 'Please sign in first.' }, 401)
  }
  const rawUrl = new URL(request.url).searchParams.get('url') ?? ''
  if (!rawUrl) return json({ error: 'url is required' }, 400)
  let target: URL
  try {
    target = new URL(rawUrl)
  } catch {
    return json({ error: 'Invalid stream url' }, 400)
  }
  if (target.protocol !== 'https:' || target.username || target.password) {
    return json({ error: 'Only https stream urls are allowed' }, 400)
  }
  if (isBlockedStreamHost(target.hostname)) {
    return json({ error: 'Stream host is not allowed' }, 403)
  }

  const headers = new Headers({
    Referer: 'https://shikho.com/',
    Origin: 'https://shikho.com',
    Accept: request.headers.get('Accept') ?? '*/*',
  })
  // Browser User-Agent passes through unchanged; no app impersonation.
  const userAgent = request.headers.get('User-Agent')
  if (userAgent) headers.set('User-Agent', userAgent)
  const range = request.headers.get('Range')
  if (range) {
    headers.set('Range', range)
    const ifRange = request.headers.get('If-Range')
    if (ifRange) headers.set('If-Range', ifRange)
  }

  // Redirects are followed manually so every hop is re-validated against
  // the https / blocked-host rules instead of trusting the first URL.
  let current = target
  let upstream: Response | null = null
  for (let hop = 0; hop <= 5; hop += 1) {
    try {
      upstream = await fetch(current.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
      })
    } catch {
      return json({ error: 'Could not reach the video server.' }, 502)
    }
    if (![301, 302, 303, 307, 308].includes(upstream.status)) break
    const location = upstream.headers.get('Location')
    if (!location) break
    await upstream.body?.cancel().catch(() => undefined)
    upstream = null
    if (hop === 5) return json({ error: 'Too many video redirects.' }, 502)
    const next = allowedStreamUrl(location, current.toString())
    if (!next) {
      return json({ error: 'Video server redirect was blocked.' }, 502)
    }
    current = next
  }
  if (!upstream) return json({ error: 'Could not reach the video server.' }, 502)

  const upstreamType = upstream.headers.get('Content-Type') ?? ''
  const isPlaylist =
    upstream.status === 200 &&
    (current.pathname.toLowerCase().endsWith('.m3u8') ||
      upstreamType.toLowerCase().includes('mpegurl'))
  if (isPlaylist) {
    const text = await upstream.text().catch(() => '')
    if (!text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')) {
      return json({ error: 'Invalid video playlist.' }, 502)
    }
    return new Response(rewritePlaylist(text, current), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      },
    })
  }

  const responseHeaders = new Headers({
    'Content-Type': streamContentType(current, upstreamType),
    // Segments/progressive files may be cached by this browser only;
    // a shared cache must never serve authenticated stream bytes.
    'Cache-Control': upstream.ok ? 'private, max-age=3600' : 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  for (const name of ['Content-Range', 'Accept-Ranges', 'ETag', 'Last-Modified']) {
    const value = upstream.headers.get(name)
    if (value) responseHeaders.set(name, value)
  }
  if (upstream.headers.has('Content-Range') && !responseHeaders.has('Accept-Ranges')) {
    responseHeaders.set('Accept-Ranges', 'bytes')
  }
  // fetch() hands us a decoded body, so a compressed length/encoding pair
  // from upstream would no longer describe the bytes being sent.
  const encoding = (upstream.headers.get('Content-Encoding') ?? '').toLowerCase()
  const contentLength = upstream.headers.get('Content-Length')
  if (contentLength && (!encoding || encoding === 'identity')) {
    responseHeaders.set('Content-Length', contentLength)
  }
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  })
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context
  const url = new URL(request.url)
  const route = url.pathname.replace(/^\/api\/?/, '')
  const cookies = parseCookies(request)

  if (request.method === 'POST') {
    const origin = request.headers.get('Origin')
    if (origin && origin !== url.origin) {
      return json({ error: 'Invalid origin' }, 403)
    }
    if (request.headers.get('X-Requested-With') !== 'MaxBirdWeb') {
      return json({ error: 'Invalid request' }, 403)
    }
  }

  try {
    if (route === 'session' && request.method === 'GET') {
      return json({
        authenticated: Boolean(cookies.mb_access_token && cookies.mb_user_id),
        user_id: cookies.mb_user_id ?? null,
        phone: cookies.mb_phone ?? null,
      })
    }

    if (route === 'library-config' && request.method === 'GET') {
      return json({ library_r2_base_url: await resolveLibraryBaseUrl(env) })
    }

    if (route.startsWith('library/') && request.method === 'GET') {
      return handleLibrary(route, request, env)
    }

    if (route === 'stream') {
      if (request.method !== 'GET') {
        return json({ error: 'Method not allowed' }, 405)
      }
      return handleStream(request, cookies)
    }

    if (route.startsWith('shikho/auth/') && request.method === 'POST') {
      return handleAuth(route.slice('shikho/auth/'.length), request, cookies)
    }

    if (
      (route === 'shikho/address' || route === 'shikho/class-list') &&
      request.method === 'GET'
    ) {
      return handleShikhoGet(route, request, cookies)
    }

    if (route === 'shikho/graphql' && request.method === 'POST') {
      const body = await readJson(request)
      // Core GraphQL is the only route whose failed refresh / retry-401
      // clears the session cookies.
      const upstream = await proxyShikho('/graphql', body, cookies, true, {
        clearSessionOn401: true,
      })
      // ChangeSyllabus returns fresh auth tokens. Android stores them in
      // SessionManager; web stores them only in HttpOnly cookies. Stripping
      // is by response shape, not operation name: auth token fields anywhere
      // reasonable in the payload (data.changeSyllabus, data.tokens, a
      // top-level tokens object, nested in errors, ...) never reach the
      // browser, whatever operation produced them.
      const text = await upstream.clone().text().catch(() => '')
      if (/token/i.test(text)) {
        let payload: unknown = null
        try {
          payload = JSON.parse(text) as unknown
        } catch {
          payload = null
        }
        if (payload && typeof payload === 'object') {
          const { sanitized, found } = stripTokenFields(payload, GRAPHQL_TOKEN_KEYS)
          if (found) {
            const tokens = extractAuthTokens(payload)
            const safePayload = sanitized as Record<string, unknown>
            const upstreamCookies = upstream.headers.getSetCookie?.() ?? []
            // Only a successful response's fresh tokens replace the session;
            // an error shape is stripped but never stored.
            const storedCookies =
              upstream.ok && tokens ? sessionCookies(tokens, cookies.mb_phone) : []
            if (storedCookies.length > 0) {
              const data =
                safePayload.data && typeof safePayload.data === 'object' && !Array.isArray(safePayload.data)
                  ? (safePayload.data as Record<string, unknown>)
                  : null
              if (data) {
                const changeSyllabus =
                  data.changeSyllabus &&
                  typeof data.changeSyllabus === 'object' &&
                  !Array.isArray(data.changeSyllabus)
                    ? (data.changeSyllabus as Record<string, unknown>)
                    : null
                if (changeSyllabus) {
                  changeSyllabus.authenticated = true
                } else if (body.operationName === 'ChangeSyllabus') {
                  data.changeSyllabus = { authenticated: true }
                }
              }
            }
            return withCookies(json(safePayload, upstream.status), [
              ...upstreamCookies,
              ...storedCookies,
            ])
          }
        } else if (body.operationName === 'ChangeSyllabus') {
          // A ChangeSyllabus body that mentions tokens but is not JSON
          // cannot be proven token-free, so it is not forwarded.
          return withCookies(
            json(
              { error: 'Unexpected response from server. Please try again.' },
              upstream.ok ? 502 : upstream.status,
            ),
            upstream.headers.getSetCookie?.() ?? [],
          )
        }
      }
      return upstream
    }

    if (
      (route === 'access/check' || route === 'access/request') &&
      request.method === 'POST'
    ) {
      return handleAccessCheckOrRequest(route, request, env, cookies)
    }

    if (route === 'access/heartbeat' && request.method === 'POST') {
      return handleAccessHeartbeat(request, env, cookies)
    }

    if (route.startsWith('supabase/')) {
      const [, kind, name] = route.split('/')
      if (!kind || !name) return json({ error: 'Not found' }, 404)
      return handleSupabase(kind, name, request, env)
    }

    if (route === 'live/join-room' && request.method === 'POST') {
      return handleLiveJoinRoom(request, cookies)
    }

    if (route === 'live/hms-token' && request.method === 'POST') {
      return handleLiveHmsToken(request, cookies)
    }

    if (route === 'live/ws-endpoint' && request.method === 'POST') {
      return handleLiveWsEndpoint(request)
    }

    if (route.startsWith('analytics/')) {
      return handleAnalytics(route, request, cookies)
    }

    return json({ error: 'Not found' }, 404)
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : 'Proxy error' },
      502,
    )
  }
}
