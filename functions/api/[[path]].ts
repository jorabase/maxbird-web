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
  'check_student_verification_status',
  'request_student_verification',
  'verify_device_heartbeat',
  'get_student_course_commerce_status',
  'request_course_purchase_access',
  'submit_course_payment_transaction',
  'start_course_free_trial',
  'is_global_kill_switch_active',
])

const SUPABASE_TABLES = new Set([
  'activation_support_links',
  'app_notices',
  'course_payment_settings',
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
      return json({ library_r2_base_url: env.LIBRARY_R2_BASE_URL ?? '' })
    }

    if (route.startsWith('shikho/auth/') && request.method === 'POST') {
      return handleAuth(route.slice('shikho/auth/'.length), request, cookies)
    }

    if (route === 'shikho/graphql' && request.method === 'POST') {
      const body = await readJson(request)
      return proxyShikho('/graphql', body, cookies, true)
    }

    if (route.startsWith('supabase/')) {
      const [, kind, name] = route.split('/')
      if (!kind || !name) return json({ error: 'Not found' }, 404)
      return handleSupabase(kind, name, request, env)
    }

    // Analytics routes are added module-by-module with an explicit allowlist.
    void ANALYTICS_BASE_URL
    return json({ error: 'Not found' }, 404)
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : 'Proxy error' },
      502,
    )
  }
}
