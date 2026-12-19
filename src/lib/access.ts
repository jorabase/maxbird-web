// Device access gate client.
//
// Android source of truth: DeviceActivationRepository.kt and
// DeviceActivationScreen.kt. The browser has its own persistent device UUID;
// approval belongs to this browser device only and is always decided by the
// server. Nothing in localStorage can approve the device or grant
// can_view_profiles.

import { getWebDeviceId } from './api'

export type DeviceAccessStatus =
  | 'loading'
  | 'not_requested'
  | 'pending'
  | 'approved'
  | 'blocked'
  | 'error'

export interface DeviceAccessResult {
  status: Exclude<DeviceAccessStatus, 'loading'>
  is_approved: boolean
  can_view_profiles: boolean | null
  reason: string
  student_name: string
}

interface NavigatorUserAgentData {
  brands?: Array<{ brand: string; version: string }>
  platform?: string
}

function browserInfo(): { browser_name: string; browser_platform: string } {
  const userAgent = navigator.userAgent
  const userAgentData = (
    navigator as Navigator & { userAgentData?: NavigatorUserAgentData }
  ).userAgentData
  const brand = userAgentData?.brands
    ?.map((item) => item.brand)
    .find((name) => !/not.a.brand/i.test(name))
  const browserName =
    brand ||
    (/Edg\//.test(userAgent)
      ? 'Microsoft Edge'
      : /OPR\//.test(userAgent)
        ? 'Opera'
        : /Firefox\//.test(userAgent)
          ? 'Firefox'
          : /Chrome\//.test(userAgent)
            ? 'Chrome'
            : /Safari\//.test(userAgent)
              ? 'Safari'
              : 'Web Browser')
  const platform =
    userAgentData?.platform ||
    (/Android/i.test(userAgent)
      ? 'Android'
      : /iPhone|iPad|iPod/i.test(userAgent)
        ? 'iOS'
        : /Windows/i.test(userAgent)
          ? 'Windows'
          : /Macintosh|Mac OS/i.test(userAgent)
            ? 'macOS'
            : /Linux/i.test(userAgent)
              ? 'Linux'
              : 'Web')
  return { browser_name: browserName, browser_platform: platform }
}

function cleanAccessString(value: unknown): string {
  if (typeof value !== 'string') return ''
  const cleaned = value.trim()
  return cleaned && cleaned.toLowerCase() !== 'null' ? cleaned : ''
}

async function postAccess(
  path: string,
  body: Record<string, unknown>,
): Promise<DeviceAccessResult> {
  // Android DeviceActivationRepository httpClient: 15s connect/read/write.
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 15_000)
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Requested-With': 'MaxBirdWeb',
      },
      body: JSON.stringify({
        device_id: getWebDeviceId(),
        ...browserInfo(),
        ...body,
      }),
    })
  } finally {
    window.clearTimeout(timeout)
  }
  const payload = (await response.json().catch(() => null)) as
    | Partial<DeviceAccessResult>
    | null
  if (
    payload &&
    (payload.status === 'not_requested' ||
      payload.status === 'pending' ||
      payload.status === 'approved' ||
      payload.status === 'blocked' ||
      payload.status === 'error')
  ) {
    return {
      status: payload.status,
      is_approved: payload.status === 'approved' && payload.is_approved === true,
      can_view_profiles:
        typeof payload.can_view_profiles === 'boolean'
          ? payload.can_view_profiles
          : null,
      // Android JSONObject.optCleanString: blank / "null" becomes "".
      reason: cleanAccessString(payload.reason),
      student_name: cleanAccessString(payload.student_name),
    }
  }
  throw new Error(`Device verification failed (${response.status})`)
}

export function checkDeviceAccess(): Promise<DeviceAccessResult> {
  return postAccess('/api/access/check', {})
}

export function requestDeviceAccess(studentName: string): Promise<DeviceAccessResult> {
  return postAccess('/api/access/request', { student_name: studentName.trim() })
}

export function heartbeatDeviceAccess(): Promise<DeviceAccessResult> {
  return postAccess('/api/access/heartbeat', {})
}

export async function getWebDisplayDeviceId(): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`maxbird-web:${getWebDeviceId()}`),
  )
  const hash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return `WEB-${hash.slice(0, 8).toUpperCase()}`
}
