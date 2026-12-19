// Ported from MaxBirdN:
// - app/src/main/java/com/example/api/ShikhoApiService.kt
// - app/src/main/java/com/example/api/ApiModels.kt
// - app/src/main/java/com/example/auth/AuthViewModel.kt
// Endpoint paths, payload field names, status checks and branch direction are kept
// the same as Android. The browser talks to same-origin Pages Functions instead
// of api.shikho.com directly, so CORS and token storage stay server-side.

export interface UserCheckResponse {
  code?: number | null
  message?: string | null
  error?: string | null
  pin_exist?: boolean | null
  has_fixed_otp?: boolean | null
}

export interface SendSmsResponse {
  code?: number | null
  message?: string | null
  error?: string | null
  next_otp_in_seconds?: number | null
}

export interface VerifyOtpResponse {
  code?: number | null
  message?: string | null
  error?: string | null
}

export interface AuthResponse {
  code?: number | null
  message?: string | null
  error?: string | null
  authenticated?: boolean
  user_id?: string | null
}

export interface GraphQlResponse<T> {
  data?: T | null
  errors?: Array<{ message?: string }> | null
}

export class ApiError extends Error {
  status: number
  payload: unknown

  constructor(status: number, payload: unknown, message: string) {
    super(message)
    this.status = status
    this.payload = payload
  }
}

const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯'

export function normalizeDigits(input: string): string {
  return input.replace(/[০-৯]/g, (digit) => String(BENGALI_DIGITS.indexOf(digit)))
}

// AuthViewModel.formatPhone()
export function formatPhone(input: string): string {
  let clean = normalizeDigits(input).replace(/\D/g, '')
  if (clean.startsWith('01')) {
    clean = `88${clean}`
  } else if (clean.length === 10 && clean.startsWith('1')) {
    clean = `880${clean}`
  }
  return clean
}

export function getWebDeviceId(): string {
  const key = 'maxbird_web_device_id'
  let deviceId = localStorage.getItem(key)
  if (!deviceId) {
    deviceId = crypto.randomUUID()
    localStorage.setItem(key, deviceId)
  }
  return deviceId
}

// SessionManager.getGoogleAdsId(): a persisted UUID is generated on first
// use and sent on sendSms/login; it is never null/blank in Android.
export function getGoogleAdsId(): string {
  const key = 'google_ads_id'
  let adsId = localStorage.getItem(key)
  if (!adsId?.trim()) {
    adsId = crypto.randomUUID()
    localStorage.setItem(key, adsId)
  }
  return adsId
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(30000),
    ...init,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'MaxBirdWeb',
      ...(init.headers ?? {}),
    },
  })

  const text = await response.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = { message: text }
    }
  }

  if (!response.ok) {
    // SessionManager.notifyUnauthorized(): only a core GraphQL 401 (after
    // the proxy's refresh/retry) means the session expired. Analytics,
    // address/class-list, Supabase, live and auth 401s must not sign the
    // user out or show the session-expired dialog.
    if (response.status === 401 && path === '/api/shikho/graphql') {
      window.dispatchEvent(new CustomEvent('maxbird:unauthorized'))
    }
    const record = payload as { error?: string; message?: string } | null
    throw new ApiError(
      response.status,
      payload,
      record?.error || record?.message || `Request failed (${response.status})`,
    )
  }

  return payload as T
}

function postJson<T>(path: string, body: unknown): Promise<T> {
  return requestJson<T>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export const shikhoApi = {
  checkUser(phone: string) {
    return postJson<UserCheckResponse>('/api/shikho/auth/user/check', {
      phone,
      type: 'student',
      vendor: 'shikho',
    })
  },

  sendSms(phone: string, authType: string) {
    return postJson<SendSmsResponse>('/api/shikho/auth/send/sms', {
      phone,
      type: 'student',
      auth_type: authType,
      vendor: 'shikho',
      google_ads_id: getGoogleAdsId(),
    })
  },

  verifyOtp(phone: string, otp: string) {
    return postJson<VerifyOtpResponse>('/api/shikho/auth/verify/otp', {
      phone,
      otp,
      type: 'student',
    })
  },

  signup(
    phone: string,
    otp: string,
    password?: string,
    profileOverride?: { first_name?: string; gender?: string },
  ) {
    return postJson<AuthResponse>('/api/shikho/auth/signup', {
      type: 'student',
      auth_type: 'signup',
      phone,
      otp,
      source: 'website',
      profile: {
        first_name: profileOverride?.first_name ?? '',
        class: { code: 'C11' },
        gender: profileOverride?.gender ?? '',
        avatar: '',
        study_group: 'HUM',
        type: 'student',
      },
      vendor: 'shikho',
      ...(password ? { password } : {}),
    })
  },

  login(phone: string, otp: string) {
    return postJson<AuthResponse>('/api/shikho/auth/login', {
      phone,
      otp,
      type: 'student',
      profile: { device_id: getWebDeviceId() },
      google_ads_id: getGoogleAdsId(),
    })
  },

  logout() {
    return postJson<{ message?: string; code?: number }>('/api/shikho/auth/logout', {})
  },

  session() {
    return requestJson<{ authenticated: boolean; user_id?: string | null; phone?: string | null }>(
      '/api/session',
    )
  },

  graphql<T>(operationName: string, query: string, variables: Record<string, unknown> = {}) {
    return postJson<GraphQlResponse<T>>('/api/shikho/graphql', {
      operationName,
      query,
      variables,
    })
  },

  supabaseRpc<T>(name: string, body: Record<string, unknown>) {
    return postJson<T>(`/api/supabase/rpc/${encodeURIComponent(name)}`, body)
  },

  supabaseTable<T>(name: string, query = '') {
    return requestJson<T>(`/api/supabase/table/${encodeURIComponent(name)}${query}`)
  },

  address<T>(countryCode?: string, divisionId?: string) {
    const params = new URLSearchParams()
    if (countryCode) params.set('country_code', countryCode)
    if (divisionId) params.set('division_id', divisionId)
    return requestJson<T>(`/api/shikho/address${params.size ? `?${params.toString()}` : ''}`)
  },

  classList<T>(vendor = 'BD', type = 'syllabus') {
    return requestJson<T>(
      `/api/shikho/class-list?vendor=${encodeURIComponent(vendor)}&type=${encodeURIComponent(type)}`,
    )
  },

  analyticsQuarterly<T>(programId: string, phaseId: string) {
    return requestJson<T>(
      `/api/analytics/quarterly/${encodeURIComponent(programId)}/${encodeURIComponent(phaseId)}`,
    )
  },

  analyticsTrend<T>(phaseId: string, metric = 'class_completion') {
    return requestJson<T>(
      `/api/analytics/trend/${encodeURIComponent(phaseId)}?metric=${encodeURIComponent(metric)}&compare_phase_id=no_compare`,
    )
  },

  analyticsRankings<T>(body: Record<string, unknown>) {
    return postJson<T>('/api/analytics/rankings', body)
  },
}

// Aligned with profile.ts EDIT_PROFILE_QUERY (complete ApiModels.UserProfile
// selection) plus id.
export const GET_PROFILE_QUERY = `
query GetProfile($user_id: String, $type: String!) {
  profile(user_id: $user_id, type: $type) {
    id first_name last_name avatar gender dob shift
    guardian_name guardian_mobile
    ssc_board_name hsc_board_name
    board_roll_number hsc_board_roll_number board_reg_number
    study_group passing_year other_tutoring_source
    class { code display }
    school {
      id name
      address {
        district { code display }
        division { code display }
      }
    }
    user { email phone }
  }
}`

export const SET_PIN_MUTATION =
  'mutation SetPin($pin: String!) { setUserPin(pin:$pin) { message } }'
