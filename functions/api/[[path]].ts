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

const AUTH_ROUTES: Record<string, string> = {
  'user/check': '/auth/v2/user/check',
  'send/sms': '/auth/v2/send/sms',
  'verify/otp': '/auth/v2/verify/otp',
  signup: '/auth/v2/signup',
  login: '/auth/v2/login',
  logout: '/auth/v2/logout',
}

const SUPABASE_RPCS = new Set([
  'get_student_course_commerce_status',
  'request_course_purchase_access',
  'submit_course_payment_transaction',
  'start_course_free_trial',
  'is_global_kill_switch_active',
  'get_onesignal_public_app_id',
])

const SUPABASE_TABLES = new Set([
  'activation_support_links',
  'app_notices',
  'course_payment_settings',
  'app_updates',
])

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

function sessionCookies(tokens: Record<string, unknown>, phone?: string): string[] {
  const cookies: string[] = []
  const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : ''
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : ''
  const userId = typeof tokens.user_id === 'string' ? tokens.user_id : ''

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

function withCookies(response: Response, cookies: string[]): Response {
  if (cookies.length === 0) return response
  const headers = new Headers(response.headers)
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

async function refreshTokens(
  cookies: Record<string, string>,
): Promise<{ accessToken: string; cookies: string[] } | null> {
  // Android performTokenRefresh(): refresh token first, access token fallback.
  const token = cookies.mb_refresh_token || cookies.mb_access_token
  if (!token) return null

  const response = await fetch(`${SHIKHO_BASE_URL}/auth/v2/token/refresh`, {
    method: 'POST',
    headers: upstreamHeaders(),
    body: JSON.stringify({ token }),
  })
  if (!response.ok) return null

  const payload = (await response.json().catch(() => null)) as
    | { tokens?: Record<string, unknown> }
    | null
  const tokens = payload?.tokens
  const accessToken = typeof tokens?.access_token === 'string' ? tokens.access_token : ''
  if (!tokens || !accessToken) return null

  const nextTokens = {
    ...tokens,
    refresh_token:
      typeof tokens.refresh_token === 'string' && tokens.refresh_token
        ? tokens.refresh_token
        : token,
  }
  return { accessToken, cookies: sessionCookies(nextTokens, cookies.mb_phone) }
}

async function proxyShikho(
  path: string,
  body: Record<string, unknown>,
  cookies: Record<string, string>,
  authenticated: boolean,
): Promise<Response> {
  const send = (accessToken?: string) =>
    fetch(`${SHIKHO_BASE_URL}${path}`, {
      method: 'POST',
      headers: upstreamHeaders(accessToken),
      body: JSON.stringify(body),
    })

  let response = await send(authenticated ? cookies.mb_access_token : undefined)
  let extraCookies: string[] = []

  // Android auth401Interceptor(): only 401 triggers one refresh and one retry.
  if (authenticated && response.status === 401 && cookies.mb_access_token) {
    const refreshed = await refreshTokens(cookies)
    if (refreshed) {
      extraCookies = refreshed.cookies
      response = await send(refreshed.accessToken)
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
  const payload = (await upstream.clone().json().catch(() => null)) as
    | Record<string, unknown>
    | null

  if ((route === 'login' || route === 'signup') && payload?.tokens) {
    const tokens = payload.tokens as Record<string, unknown>
    const phone = typeof body.phone === 'string' ? body.phone : undefined
    const { tokens: _tokens, ...safePayload } = payload
    return withCookies(
      json(
        {
          ...safePayload,
          authenticated: true,
          user_id: typeof tokens.user_id === 'string' ? tokens.user_id : null,
        },
        upstream.status,
      ),
      sessionCookies(tokens, phone),
    )
  }

  if (route === 'logout') {
    return withCookies(upstream, clearSessionCookies())
  }

  return upstream
}

async function handleSupabase(
  kind: string,
  name: string,
  request: Request,
  env: Env,
): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return json({ error: 'Supabase is not configured on the server' }, 503)
  }

  const base = env.SUPABASE_URL.replace(/\/$/, '')
  let url: string
  let init: RequestInit

  if (kind === 'rpc') {
    if (!SUPABASE_RPCS.has(name)) return json({ error: 'RPC not allowed' }, 403)
    url = `${base}/rest/v1/rpc/${encodeURIComponent(name)}`
    init = {
      method: 'POST',
      body: JSON.stringify(await readJson(request)),
    }
  } else if (kind === 'table') {
    if (!SUPABASE_TABLES.has(name)) return json({ error: 'Table not allowed' }, 403)
    const incoming = new URL(request.url)
    url = `${base}/rest/v1/${encodeURIComponent(name)}${incoming.search}`
    init = { method: 'GET' }
  } else {
    return json({ error: 'Not found' }, 404)
  }

  return fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
    },
  })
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

function sanitizeAccessPhone(value: unknown): string {
  if (typeof value !== 'string') return ''
  const digits = value
    .replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
    .replace(/\D/g, '')
    .slice(0, 15)
  return digits.length >= 10 ? digits : ''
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
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
    return { ok: false, status: 503, data: null }
  }
  const base = env.SUPABASE_URL.replace(/\/$/, '')
  const response = await fetch(`${base}/rest/v1/rpc/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
    },
    body: JSON.stringify(payload),
  })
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

function normalizeAccessResult(
  data: Record<string, unknown> | null,
  fallbackStatus: AccessStatus = 'error',
): AccessResult & { token: string } {
  const rawStatus = accessString(data, ['status']).toLowerCase()
  const isBanned = data?.is_banned === true || data?.banned === true
  const isBlocked = data?.is_blocked === true || data?.blocked === true
  const reason = accessString(data, ['ban_reason', 'rejection_reason', 'reason', 'message'])
  const studentName = accessString(data, ['student_name', 'student_note'])
  const token = accessString(data, ['session_token', 'token'])
  const canViewProfiles =
    typeof data?.can_view_profiles === 'boolean' ? data.can_view_profiles : null

  let status: AccessStatus
  if (isBanned || isBlocked || ACCESS_BLOCKED_STATUSES.has(rawStatus)) {
    status = 'blocked'
  } else if (rawStatus === 'active' || rawStatus === 'approved' || data?.is_approved === true) {
    status = 'approved'
  } else if (rawStatus === 'pending' || rawStatus === 'requested') {
    status = 'pending'
  } else if (rawStatus === 'unverified' || rawStatus === 'none' || rawStatus === '') {
    status = fallbackStatus === 'error' && !data ? 'error' : 'not_requested'
  } else if (rawStatus === 'error' || data?.success === false) {
    status = 'error'
  } else {
    status = fallbackStatus
  }

  return {
    status,
    is_approved: status === 'approved',
    can_view_profiles: status === 'approved' ? canViewProfiles === true : false,
    reason:
      status === 'blocked'
        ? reason || 'Access on this device has been suspended.'
        : status === 'error'
          ? reason || 'Could not verify this device. Please try again.'
          : '',
    student_name: studentName,
    token,
  }
}

function accessResponse(result: AccessResult & { token?: string }, httpStatus = 200): Response {
  const { token, ...safeResult } = result
  const cookies: string[] = []
  if (result.status === 'approved' && token) {
    cookies.push(cookie(ACCESS_DEVICE_TOKEN_COOKIE, token, 60 * 60 * 24 * 365))
  } else if (result.status !== 'approved') {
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
  cookies: Record<string, string>,
): Promise<Response> {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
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
    return accessResponse(normalizeAccessResult(upstream.data))
  }

  const studentName = sanitizeAccessText(body.student_name, 100)
  const studentPhone =
    sanitizeAccessPhone(cookies.mb_phone) || sanitizeAccessPhone(body.student_phone)
  const studentClass = sanitizeAccessText(body.student_class, 60)
  const studentNote = [studentName, studentPhone, studentClass]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 220)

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
  const result = normalizeAccessResult(upstream.data, 'pending')
  return accessResponse(
    { ...result, student_name: result.student_name || studentName },
    result.status === 'error' ? 502 : 200,
  )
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
    data.is_banned === true ||
    data.banned === true ||
    data.is_blocked === true ||
    data.blocked === true ||
    ACCESS_BLOCKED_STATUSES.has(rawStatus)
  if (data.valid === true && !blocked) {
    return json({
      status: 'approved',
      is_approved: true,
      can_view_profiles:
        typeof data.can_view_profiles === 'boolean' ? data.can_view_profiles : null,
      reason: '',
      student_name: accessString(data, ['student_name', 'student_note']),
    })
  }

  return accessResponse({
    status: blocked ? 'blocked' : 'not_requested',
    is_approved: false,
    can_view_profiles: false,
    reason:
      accessString(data, ['ban_reason', 'rejection_reason', 'reason', 'message']) ||
      'Access on this device has been suspended.',
    student_name: accessString(data, ['student_name', 'student_note']),
  })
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
  const configured = env.LIBRARY_R2_BASE_URL?.trim().replace(/\/$/, '') ?? ''
  if (configured.startsWith('https://') || configured.startsWith('http://')) {
    return configured
  }

  // LibraryRepository.resolveR2BaseUrl(): discover the R2 origin from the
  // active app_updates.download_url when no explicit R2 base is configured.
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return ''
  const base = env.SUPABASE_URL.replace(/\/$/, '')
  const response = await fetch(
    `${base}/rest/v1/app_updates?select=download_url&is_active=eq.true&order=updated_at.desc,created_at.desc&limit=1`,
    {
      headers: {
        Accept: 'application/json',
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
      },
    },
  )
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
    let lastStatus = 404
    for (const candidate of candidates) {
      const upstream = await fetch(candidate, {
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      })
      lastStatus = upstream.status
      if (!upstream.ok) continue
      const text = await upstream.text()
      if (!text.trim().startsWith('{')) continue
      return new Response(text, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Library-R2-Base-Url': baseUrl,
        },
      })
    }
    return json(
      {
        error:
          lastStatus === 404
            ? 'No books have been uploaded to the library yet (library_index.json not found).'
            : `Could not load library from server (HTTP ${lastStatus}).`,
      },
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
    const upstream = await fetch(target.toString(), {
      headers: { Accept: 'text/html,application/xhtml+xml,application/pdf,*/*' },
    })
    if (!upstream.ok) {
      return json({ error: `Failed to load book (HTTP ${upstream.status}).` }, 502)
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
  if (!cookies.mb_access_token) return json({ error: 'Please sign in first.' }, 401)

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
    const metric = incoming.searchParams.get('metric') || 'class_completion'
    const compare = incoming.searchParams.get('compare_phase_id') || 'no_compare'
    upstreamPath = `/api/v1/results/quarterly/performance/trend/${encodeURIComponent(parts[2])}?metric=${encodeURIComponent(metric)}&compare_phase_id=${encodeURIComponent(compare)}`
  } else if (request.method === 'POST' && route === 'analytics/rankings') {
    upstreamPath = '/api/v1/results/rankings'
    method = 'POST'
    body = await readJson(request)
  } else {
    return json({ error: 'Not found' }, 404)
  }

  const send = (accessToken: string) =>
    fetch(`${ANALYTICS_BASE_URL}${upstreamPath}`, {
      method,
      headers: upstreamHeaders(accessToken),
      body: body ? JSON.stringify(body) : undefined,
    })

  let response = await send(cookies.mb_access_token)
  let extraCookies: string[] = []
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
    })
  let response = await send(cookies.mb_access_token)
  let extraCookies: string[] = []
  if (response.status === 401 && cookies.mb_access_token) {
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
      operationName: 'JoinLiveClass',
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
    error: payload?.errors?.[0]?.message?.trim() ?? '',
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
  const status = plainAttempt.status || webAttempt.status
  return withCookies(
    json(
      {
        error:
          status && status !== 200
            ? `Failed to fetch live class token (Code ${status})`
            : 'Failed to fetch live class token',
        error_bn:
          status && status !== 200
            ? `লাইভ ক্লাস টোকেন সংগ্রহে ত্রুটি হয়েছে (কোড ${status})`
            : 'লাইভ ক্লাস টোকেন সংগ্রহে ত্রুটি হয়েছে',
      },
      status && status !== 200 ? status : 502,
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
      const upstream = await proxyShikho('/graphql', body, cookies, true)
      // ChangeSyllabus returns fresh auth tokens. Android stores them in
      // SessionManager; web stores them only in HttpOnly cookies and strips
      // token fields before the response reaches the browser.
      if (body.operationName === 'ChangeSyllabus') {
        const payload = (await upstream.clone().json().catch(() => null)) as
          | { data?: { changeSyllabus?: Record<string, unknown> | null }; errors?: unknown }
          | null
        const tokens = payload?.data?.changeSyllabus
        if (tokens && typeof tokens === 'object') {
          return withCookies(
            json(
              {
                data: { changeSyllabus: { authenticated: true } },
                errors: payload?.errors ?? null,
              },
              upstream.status,
            ),
            sessionCookies(tokens, cookies.mb_phone),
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
