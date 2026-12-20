import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import Hls from 'hls.js'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  Link2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Download,
  LibraryBig,
  Presentation,
  CalendarClock,
  FileText,
  Gauge,
  Headphones,
  Lock,
  LockOpen,
  Maximize,
  Minimize,
  MonitorPlay,
  Pause,
  PictureInPicture2,
  Play,
  Proportions,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { db, markLessonCompleted } from '../lib/db'
import {
  attachmentDisplayTitle,
  attachmentUrl,
  lessonAllAttachments,
  lessonCandidateStreamUrls,
  lessonResolvedSlideUrl,
  markLessonCompletedInCache,
  teacherDisplayAvatar,
  teacherDisplayName,
  topicHasValidVideo,
  type LessonAttachmentItem,
  type StudentLessonItem,
  type TopicFullItem,
} from '../lib/lessons'
import { toLocalizedDigits } from '../lib/courses'
import { tr, usePreferences, type AppLanguage } from '../lib/preferences'
import { recordLessonActivity } from '../lib/gamification'
import { buildClassContentJson, isSavedItem, toggleSavedItem } from '../lib/savedItems'
import SlideViewerDialog, { type SlideViewerItem } from './SlideViewerDialog'
import AmbientAudioVisualizer from './AmbientAudioVisualizer'
import { checkDeviceAccess } from '../lib/access'

const SmartNotesPanel = lazy(() => import('./SmartNotesPanel'))

interface LessonPlayerProps {
  lesson: StudentLessonItem
  videoUrl: string | null
  slideUrl: string | null
  attachments: LessonAttachmentItem[]
  topicVideos: TopicFullItem[]
  programId: string
  phaseId?: string | null
  subjectCode?: string | null
  chapterId?: string | null
  chapterName?: string | null
  watermark: string
  onBack?: () => void
  onRefreshLesson?: () => void
}

// PlayerSettingsDialogs.PlaybackSpeedDialog presets. The dialog also allows
// 0.25x..3.00x in 0.05 steps, with +/-0.05 and +/-0.10 micro-adjustments.
const SPEEDS = [0.5, 0.75, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5]
const SEEK_STEP_SECONDS = 10

type ResizeMode = 'fit' | 'zoom' | 'fill'
type PlayerPanel = 'speed' | 'quality' | null

interface QualityOption {
  id: string
  label: string
  height: number
  width: number
  bitrate: number
  badge: string
  levelIndex?: number
  targetUrl?: string
}

interface PlaybackErrorState {
  title: string
  details: string
}

// ShikhoPlayerManager.formatTime: MM:SS / HH:MM:SS, localized digits.
function formatTime(seconds: number, language: AppLanguage): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return toLocalizedDigits('00:00', language)
  }
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const formatted =
    hours > 0
      ? `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return toLocalizedDigits(formatted, language)
}

function formatSpeed(speed: number): string {
  // PlayerControlsOverlay: "%.2f" with a trailing ".00" removed.
  return `${speed.toFixed(2).replace(/\.00$/, '')}x`
}

// LessonPlayerUtils.kt date helpers. Android parses the first 19 chars
// ("yyyy-MM-dd'T'HH:mm:ss") as UTC, then renders in Asia/Dhaka; any
// trailing offset/fraction is ignored, exactly like SimpleDateFormat.
function parseLessonUtcMs(raw: string | null | undefined): number | null {
  if (!raw?.trim()) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(
    raw.slice(0, 19),
  )
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match.map(Number)
  const date = new Date(Date.UTC(2000, month - 1, day, hour, minute, second))
  date.setUTCFullYear(year)
  return date.getTime()
}

function dhakaPart(
  ms: number,
  language: AppLanguage,
  options: Intl.DateTimeFormatOptions,
  type: Intl.DateTimeFormatPartTypes,
): string {
  const locale = language === 'bn' ? 'bn-BD' : 'en-US'
  return (
    new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Dhaka', ...options })
      .formatToParts(new Date(ms))
      .find((part) => part.type === type)?.value ?? ''
  )
}

function dhakaTime(ms: number, lowerCaseAmPm: boolean): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(ms))
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? ''
  const amPm = lowerCaseAmPm ? get('dayPeriod').toLowerCase() : get('dayPeriod')
  return `${get('hour')}:${get('minute')} ${amPm}`
}

// formatBanglaDateTime: blank -> fixed fallback, unparseable -> raw string.
function formatBanglaDateTime(
  raw: string | null | undefined,
  language: AppLanguage,
): string {
  if (!raw?.trim()) {
    return tr(language, '1 Sep 2026 • 5:00 pm', '১ সেপ্টেম্বর ২০২৬ • ৫:০০ pm')
  }
  const ms = parseLessonUtcMs(raw)
  if (ms === null) return raw
  const day = dhakaPart(ms, 'en', { day: 'numeric' }, 'day')
  const month = dhakaPart(ms, language, { month: 'long' }, 'month')
  const year = dhakaPart(ms, 'en', { year: 'numeric' }, 'year')
  return toLocalizedDigits(
    `${day} ${month} ${year} • ${dhakaTime(ms, true)}`,
    language,
  )
}

// formatLessonDateDetailed: "EEEE, dd MMMM yyyy" in Asia/Dhaka.
function formatLessonDateDetailed(
  raw: string | null | undefined,
  language: AppLanguage,
): string {
  if (!raw?.trim()) return tr(language, 'Coming soon', 'শীঘ্রই আসছে')
  const ms = parseLessonUtcMs(raw)
  if (ms === null) return raw
  const weekday = dhakaPart(ms, language, { weekday: 'long' }, 'weekday')
  const day = dhakaPart(ms, 'en', { day: '2-digit' }, 'day')
  const month = dhakaPart(ms, language, { month: 'long' }, 'month')
  const year = dhakaPart(ms, 'en', { year: 'numeric' }, 'year')
  return toLocalizedDigits(`${weekday}, ${day} ${month} ${year}`, language)
}

// formatLessonTimeRange: "hh:mm a - hh:mm a" (AM/PM not lowercased here).
function formatLessonTimeRange(
  startRaw: string | null | undefined,
  endRaw: string | null | undefined,
  language: AppLanguage,
): string {
  if (!startRaw?.trim()) return ''
  const startMs = parseLessonUtcMs(startRaw)
  if (startMs === null) return ''
  const start = toLocalizedDigits(dhakaTime(startMs, false), language)
  if (!endRaw?.trim()) return start
  const endMs = parseLessonUtcMs(endRaw)
  if (endMs === null) return ''
  return `${start} - ${toLocalizedDigits(dhakaTime(endMs, false), language)}`
}

// calculateTimeDifference: ms until start, never negative.
function calculateTimeDifferenceMs(
  raw: string | null | undefined,
  nowMs: number,
): number {
  const startMs = parseLessonUtcMs(raw)
  if (startMs === null) return 0
  const diff = startMs - nowMs
  return diff > 0 ? diff : 0
}

// PipHelper.kt web equivalent: Document Picture-in-Picture (custom
// -10s / play-pause / +10s controls, 16:9) where available, falling back
// to the standard video PiP (whose OS controls are wired through the
// Media Session handlers below) and then Safari's presentation mode.
// Android setAutoEnterEnabled(false): PiP is only entered from the button.
interface DocumentPictureInPicture {
  requestWindow(options?: {
    width?: number
    height?: number
  }): Promise<Window>
  readonly window: Window | null
}

function getDocumentPictureInPicture(): DocumentPictureInPicture | null {
  if (typeof window === 'undefined') return null
  return (
    (window as Window & {
      documentPictureInPicture?: DocumentPictureInPicture
    }).documentPictureInPicture ?? null
  )
}

function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const bitLength = bytes.length * 8
  const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6
  const buffer = new Uint8Array(paddedLength)
  buffer.set(bytes)
  buffer[bytes.length] = 0x80
  const view = new DataView(buffer.buffer)
  view.setUint32(paddedLength - 8, bitLength >>> 0, true)
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 2 ** 32), true)
  const shifts = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  const constants = Array.from({ length: 64 }, (_, i) =>
    Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32),
  )
  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const leftRotate = (value: number, amount: number) =>
    (value << amount) | (value >>> (32 - amount))
  for (let offset = 0; offset < paddedLength; offset += 64) {
    const words = Array.from({ length: 16 }, (_, i) =>
      view.getUint32(offset + i * 4, true),
    )
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i += 1) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const sum = (a + f + constants[i] + words[g]) | 0
      a = d
      d = c
      c = b
      b = (b + leftRotate(sum, shifts[i])) | 0
    }
    a0 = (a0 + a) | 0
    b0 = (b0 + b) | 0
    c0 = (c0 + c) | 0
    d0 = (d0 + d) | 0
  }
  return [a0, b0, c0, d0]
    .map((value) =>
      [0, 8, 16, 24]
        .map((shift) =>
          ((value >>> shift) & 0xff).toString(16).padStart(2, '0'),
        )
        .join(''),
    )
    .join('')
}

// VideoProgressManager.generateVideoKey
function generateVideoKey(
  lessonId: string | null | undefined,
  contentId: string | null | undefined,
  remoteUrl: string | null | undefined,
  title: string | null | undefined,
): string {
  const clean = (value?: string | null) => {
    const trimmed = value?.trim()
    return trimmed && trimmed !== 'null' ? trimmed : null
  }
  const cleanLessonId = clean(lessonId)
  if (cleanLessonId) return `lesson_${cleanLessonId}`
  const cleanContentId = clean(contentId)
  if (cleanContentId) return `content_${cleanContentId}`
  const cleanTitle = clean(title)
  const cleanUrl = clean(remoteUrl?.split('?')[0])
  if (cleanTitle && cleanUrl) return `vid_${md5Hex(`${cleanTitle}_${cleanUrl}`)}`
  if (cleanTitle) return `title_${md5Hex(cleanTitle)}`
  if (cleanUrl) return `url_${md5Hex(cleanUrl)}`
  return `hash_${md5Hex(`${title?.trim() ?? ''}_${remoteUrl?.trim() ?? ''}`)}`
}

// ShikhoPlayerManager.createMediaSource HLS detection.
function isHlsUrl(url: string): boolean {
  const cleanPath = url.split('?')[0].toLowerCase()
  const isExplicitProgressive =
    cleanPath.endsWith('.mp4') ||
    cleanPath.endsWith('.webm') ||
    cleanPath.endsWith('.mkv') ||
    cleanPath.endsWith('.mov')
  return (
    !isExplicitProgressive &&
    (cleanPath.endsWith('.m3u8') || url.toLowerCase().includes('.m3u8'))
  )
}

function cleanQualityHeight(rawHeight: number): number {
  if (rawHeight >= 120 && rawHeight <= 165) return 144
  if (rawHeight >= 220 && rawHeight <= 265) return 240
  if (rawHeight >= 340 && rawHeight <= 385) return 360
  if (rawHeight >= 460 && rawHeight <= 505) return 480
  if (rawHeight >= 520 && rawHeight <= 565) return 540
  if (rawHeight >= 700 && rawHeight <= 745) return 720
  if (rawHeight >= 1060 && rawHeight <= 1105) return 1080
  if (rawHeight >= 1400 && rawHeight <= 1485) return 1440
  return rawHeight
}

function qualityBadge(height: number): string {
  if (height >= 1440) return 'QHD'
  if (height >= 1080) return 'FHD'
  if (height >= 720) return 'HD'
  if (height >= 480) return 'SD'
  return 'Low'
}

function qualityDescription(height: number, language: AppLanguage): string {
  if (height >= 1080) return tr(language, 'Highest clarity', 'সর্বোচ্চ ক্লিয়ারিটি')
  if (height >= 720) return tr(language, 'Crisp HD video', 'পরিষ্কার এইচডি ভিডিও')
  if (height >= 480) return tr(language, 'Standard quality', 'মাঝারি মান')
  if (height >= 360) return tr(language, 'Low data usage', 'কম ডেটা খরচ')
  return tr(language, 'Data saver', 'ডেটা সেভার')
}

// ShikhoPlayerManager.createRealVideoTrackQuality
function makeQuality(
  rawHeight: number,
  width: number,
  bitrate: number,
  extra: Pick<QualityOption, 'levelIndex' | 'targetUrl'> = {},
): QualityOption {
  const height = cleanQualityHeight(rawHeight)
  return {
    id: extra.targetUrl
      ? `${height}p`
      : extra.levelIndex !== undefined
        ? `level_${extra.levelIndex}_${height}_${bitrate}`
        : `${height}_${bitrate}`,
    label: `${height}p`,
    height,
    width: width > 0 ? width : Math.round((height * 16) / 9),
    bitrate,
    badge: qualityBadge(height),
    ...extra,
  }
}

function dedupeQualities(items: QualityOption[]): QualityOption[] {
  const seen = new Set<number>()
  return [...items]
    .sort((a, b) => b.height - a.height)
    .filter((item) => {
      if (item.height <= 0 || seen.has(item.height)) return false
      seen.add(item.height)
      return true
    })
}

function qualitySubtitle(quality: QualityOption, language: AppLanguage): string {
  const parts = [`${quality.width}×${quality.height}`]
  if (quality.bitrate >= 1_000_000) {
    parts.push(`${(quality.bitrate / 1_000_000).toFixed(1)} Mbps`)
  } else if (quality.bitrate > 0) {
    parts.push(`${Math.round(quality.bitrate / 1000)} kbps`)
  }
  parts.push(qualityDescription(quality.height, language))
  return parts.join(' • ')
}

// Android ShikhoPlayerManager sends Referer https://shikho.com/ and
// Origin https://shikho.com to the CDN. Browsers forbid setting those
// headers and send this site's referer instead, so direct hls.js/native
// playback is rejected (403/CORS) and the class never leaves the loading
// spinner. Playback and probing therefore go through the same-origin
// /api/stream proxy, which adds the Shikho Referer/Origin server-side.
// Candidate/target URLs stay in their direct form everywhere else, so
// candidate order, quality selection and saved progress are unchanged;
// only https URLs can be proxied (the proxy refuses anything else), so a
// non-https candidate is left direct and fails over as before.
function proxiedStreamUrl(url: string): string {
  try {
    if (new URL(url).protocol !== 'https:') return url
  } catch {
    return url
  }
  return `/api/stream?url=${encodeURIComponent(url)}`
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 8000,
): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      // /api/stream requires the session cookie; same-origin credentials
      // send it there and nowhere cross-origin.
      credentials: 'same-origin',
      mode: 'cors',
      signal: controller.signal,
    })
  } finally {
    window.clearTimeout(timer)
  }
}

function parseMasterPlaylist(text: string, masterUrl: string): QualityOption[] {
  const lines = text.split(/\r?\n/)
  const parsed: QualityOption[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line.toUpperCase().startsWith('#EXT-X-STREAM-INF')) continue
    const resolution = /RESOLUTION=(\d+)x(\d+)/i.exec(line)
    const bandwidth = /(?:AVERAGE-)?BANDWIDTH=(\d+)/i.exec(line)
    const width = resolution ? Number(resolution[1]) : 0
    const height = resolution ? Number(resolution[2]) : 0
    const shortSide = width > 0 && height > 0 ? Math.min(width, height) : height
    let variantUri: string | null = null
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j].trim()
      if (!next || next.startsWith('#')) continue
      try {
        // A proxied master playlist has its variant URIs rewritten to
        // /api/stream?url=<direct-url>; unwrap so the quality target stays
        // the direct URL and is proxied once, at playback time.
        variantUri = next.startsWith('/api/stream?')
          ? new URLSearchParams(next.slice('/api/stream?'.length)).get('url')
          : new URL(next, masterUrl).toString()
      } catch {
        variantUri = null
      }
      break
    }
    if (shortSide > 0 && variantUri) {
      parsed.push(
        makeQuality(shortSide, Math.max(width, height), bandwidth ? Number(bandwidth[1]) : 0, {
          targetUrl: variantUri,
        }),
      )
    }
  }
  return dedupeQualities(parsed)
}

// ShikhoPlayerManager.probeRealStreamQualities, adapted to browser fetch.
// Probing goes through the /api/stream proxy (see proxiedStreamUrl) so the
// CDN sees the Shikho Referer/Origin Android sends. Any failure returns []
// and playback is untouched.
async function probeRealStreamQualities(
  streamUrl: string,
): Promise<QualityOption[]> {
  const masterCandidates: string[] = []
  if (streamUrl.includes('/stream_')) {
    masterCandidates.push(
      streamUrl.replace(/\/stream_\d+\/stream\.m3u8/, '/master.m3u8'),
      streamUrl.replace(/\/stream_\d+\/stream\.m3u8/, '/playlist.m3u8'),
    )
  } else if (streamUrl.toLowerCase().includes('.m3u8')) {
    masterCandidates.push(streamUrl)
  }

  for (const candidate of [...new Set(masterCandidates)]) {
    try {
      const response = await fetchWithTimeout(proxiedStreamUrl(candidate))
      if (!response.ok) continue
      const body = await response.text()
      if (body.includes('#EXT-X-STREAM-INF')) {
        const parsed = parseMasterPlaylist(body, candidate)
        if (parsed.length > 0) return parsed
      }
    } catch {
      // CORS/network failure: fall through to sibling probing / no list.
    }
  }

  if (streamUrl.includes('/stream_')) {
    const tierHeights = [1080, 720, 480, 360, 240]
    const verified = await Promise.all(
      tierHeights.map(async (height, index) => {
        const candidate = streamUrl.replace(
          /\/stream_\d+\/stream\.m3u8/,
          `/stream_${index}/stream.m3u8`,
        )
        try {
          const response = await fetchWithTimeout(proxiedStreamUrl(candidate))
          const ok = response.ok
          await response.body?.cancel().catch(() => undefined)
          return ok
            ? makeQuality(height, Math.round((height * 16) / 9), 0, {
                targetUrl: candidate,
              })
            : null
        } catch {
          return null
        }
      }),
    )
    return dedupeQualities(
      verified.filter((item): item is QualityOption => item !== null),
    )
  }
  return []
}

// Closest hls.js mapping of ShikhoPlayerManager's ExoPlayer setup:
// aggressive recorded-class LoadControl (65s..180s buffer, 60s back
// buffer), 3.5 Mbps initial ABR estimate and 0.92 bandwidth fraction.
// hls.js has no exact equivalents for bufferForPlaybackMs /
// quality-increase timing, and its byte cap is kept below ExoPlayer's 4x
// target to protect mobile RAM. Load retries deliberately do NOT copy
// Android's resilient 16x policy: in the browser that meant a rejected
// manifest retried for minutes behind the loading spinner. Bounded
// retries (manifest/level 3, fragment 4, 12s timeouts) fail fast into the
// candidate failover / error overlay instead.
function createHls(): Hls {
  return new Hls({
    enableWorker: true,
    autoStartLoad: true,
    startFragPrefetch: true,
    testBandwidth: false,
    lowLatencyMode: false,
    capLevelToPlayerSize: false,
    abrEwmaDefaultEstimate: 3_500_000,
    abrBandWidthFactor: 0.92,
    maxBufferLength: 180,
    maxMaxBufferLength: 180,
    maxBufferSize: 120 * 1000 * 1000,
    backBufferLength: 60,
    manifestLoadingTimeOut: 12_000,
    manifestLoadingMaxRetry: 3,
    manifestLoadingRetryDelay: 350,
    manifestLoadingMaxRetryTimeout: 2_000,
    levelLoadingTimeOut: 12_000,
    levelLoadingMaxRetry: 3,
    levelLoadingRetryDelay: 350,
    levelLoadingMaxRetryTimeout: 2_000,
    fragLoadingTimeOut: 12_000,
    fragLoadingMaxRetry: 4,
    fragLoadingRetryDelay: 350,
    fragLoadingMaxRetryTimeout: 2_000,
  })
}

function playbackErrorDetails(
  language: AppLanguage,
  httpCode?: number | null,
): string {
  if (httpCode === 404) {
    return tr(
      language,
      'Video file not found on server (HTTP 404)',
      'ভিডিও ফাইলটি সার্ভারে পাওয়া যায়নি (HTTP 404)',
    )
  }
  if (httpCode === 403) {
    return tr(
      language,
      'CDN access rejected (HTTP 403)',
      'CDN অ্যাক্সেস রিজেক্টেড (HTTP 403)',
    )
  }
  if (httpCode) {
    return tr(
      language,
      `CDN network response error (HTTP ${httpCode})`,
      `CDN নেটওয়ার্ক রেসপন্স ত্রুটি (HTTP ${httpCode})`,
    )
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return tr(
      language,
      'No internet connection or CDN unreachable',
      'ইন্টারনেট সংযোগ নেই বা CDN সার্ভারে পৌঁছানো যাচ্ছে না',
    )
  }
  return tr(
    language,
    'The video could not be loaded. Please try again.',
    'ভিডিও লোড করা যায়নি। আবার চেষ্টা করুন।',
  )
}

export default function LessonPlayer({
  lesson,
  videoUrl,
  slideUrl,
  attachments,
  topicVideos,
  programId,
  phaseId,
  subjectCode,
  chapterId,
  chapterName,
  watermark,
  onBack,
  onRefreshLesson,
}: LessonPlayerProps) {
  const { language } = usePreferences()
  const queryClient = useQueryClient()
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoAnchorRef = useRef<HTMLSpanElement>(null)
  const docPipWindowRef = useRef<Window | null>(null)
  const hlsRef = useRef<Hls | null>(null)

  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [seekPreview, setSeekPreview] = useState<number | null>(null)
  const [speed, setSpeedState] = useState(1)
  const [temporaryFastForward, setTemporaryFastForward] = useState(false)
  const [panel, setPanel] = useState<PlayerPanel>(null)
  const [error, setError] = useState<PlaybackErrorState | null>(null)
  const [isSaved, setIsSaved] = useState(false)
  const [canDownloadVideo, setCanDownloadVideo] = useState(false)
  const [downloadHint, setDownloadHint] = useState('')
  const [showVideoLink, setShowVideoLink] = useState(false)
  useEffect(() => {
    let cancelled = false
    void checkDeviceAccess()
      .then((res) => { if (!cancelled) setCanDownloadVideo(res.can_view_profiles === true) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [lesson.id])
  useEffect(() => {
    if (!downloadHint) return
    const t = window.setTimeout(() => setDownloadHint(''), 3200)
    return () => window.clearTimeout(t)
  }, [downloadHint])
  const handleVideoDownload = () => {
    if (!canDownloadVideo || !videoUrl) return
    const cleanTitle = (lesson.title ?? 'maxbird-lesson').replace(/[\\/:*?"<>|]+/g, '_').trim()
    const isHls = videoUrl.toLowerCase().includes('.m3u8')
    const anchorEl = document.createElement('a')
    anchorEl.href = isHls ? proxiedStreamUrl(videoUrl) : videoUrl
    anchorEl.download = isHls ? `${cleanTitle}.m3u8` : `${cleanTitle}.mp4`
    anchorEl.target = '_blank'
    anchorEl.rel = 'noopener noreferrer'
    document.body.appendChild(anchorEl)
    anchorEl.click()
    anchorEl.remove()
    setDownloadHint(
      isHls
        ? tr(language, 'Stream link opened (HLS video).', 'HLS ভিডিও স্ট্রিম লিংক খোলা হয়েছে।')
        : tr(language, 'Video download started!', 'ভিডিও ডাউনলোড শুরু হয়েছে!'),
    )
  }
  const [saveMessage, setSaveMessage] = useState('')
  const [audioOnly, setAudioOnly] = useState(false)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [controlsNonce, setControlsNonce] = useState(0)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isPip, setIsPip] = useState(false)
  const [resizeMode, setResizeMode] = useState<ResizeMode>('fit')
  const [brightness, setBrightness] = useState(1)
  const [screenLocked, setScreenLocked] = useState(false)
  const [showUnlockPill, setShowUnlockPill] = useState(false)
  const [resumeText, setResumeText] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [doubleTap, setDoubleTap] = useState<{
    side: 'left' | 'right'
    seconds: number
  } | null>(null)
  const [gestureHud, setGestureHud] = useState<{
    mode: 'brightness' | 'volume'
    level: number
  } | null>(null)
  const [activeSlideIndex, setActiveSlideIndex] = useState<number | null>(null)
  const [activeTopic, setActiveTopic] = useState<TopicFullItem | null>(null)
  const [topicsExpanded, setTopicsExpanded] = useState(true)
  const [notesMode, setNotesMode] = useState<'chapter' | 'subject' | null>(null)
  const [manualZoom, setManualZoom] = useState(1)
  const [slideRefreshing, setSlideRefreshing] = useState(false)
  const [currentLevelIndex, setCurrentLevelIndex] = useState(-1)
  const [retryNonce, setRetryNonce] = useState(0)
  const [probeRequestedBase, setProbeRequestedBase] = useState<string | null>(null)

  // Android candidateStreams + currentStreamIndex, keyed by lesson so a
  // lesson change never briefly plays the previous lesson's fallback index.
  const candidateStreams = useMemo(() => {
    const raw = lessonCandidateStreamUrls(lesson)
    const list = raw.length ? raw : videoUrl ? [videoUrl] : []
    return [...new Set(list.filter((url) => url?.trim()))]
  }, [lesson, videoUrl])
  const [streamSelection, setStreamSelection] = useState<{
    lessonId: string
    index: number
    overrideUrl: string | null
  }>({ lessonId: lesson.id, index: 0, overrideUrl: null })
  const streamIndex =
    streamSelection.lessonId === lesson.id ? streamSelection.index : 0
  const qualityOverrideUrl =
    streamSelection.lessonId === lesson.id ? streamSelection.overrideUrl : null
  const baseStreamUrl =
    candidateStreams[streamIndex] ?? candidateStreams[0] ?? videoUrl
  const activeStreamUrl = qualityOverrideUrl ?? baseStreamUrl

  const [qualityState, setQualityState] = useState<{
    baseUrl: string | null
    items: QualityOption[]
  }>({ baseUrl: null, items: [] })
  const qualities =
    qualityState.baseUrl === baseStreamUrl ? qualityState.items : []
  const [qualitySelection, setQualitySelection] = useState<{
    lessonId: string
    id: string
  }>({ lessonId: lesson.id, id: 'auto' })
  const selectedQualityId =
    qualitySelection.lessonId === lesson.id ? qualitySelection.id : 'auto'
  const selectedQuality =
    qualities.find((quality) => quality.id === selectedQualityId) ?? null
  const currentAutoQuality =
    qualities.find((quality) => quality.levelIndex === currentLevelIndex) ?? null
  const qualityButtonLabel =
    selectedQualityId === 'auto'
      ? tr(language, 'Auto', 'অটো')
      : (selectedQuality?.label ?? tr(language, 'Auto', 'অটো'))

  const videoKey = generateVideoKey(
    lesson.id,
    lesson.content_id,
    activeStreamUrl,
    lesson.title,
  )
  const legacyVideoKey = lesson.content_id || lesson.live_class?.id || lesson.id

  const languageRef = useRef(language)
  const candidatesRef = useRef(candidateStreams)
  const streamIndexRef = useRef(streamIndex)
  const baseStreamUrlRef = useRef(baseStreamUrl)
  const qualitiesRef = useRef(qualities)
  const playingRef = useRef(playing)
  const bufferingRef = useRef(buffering)
  const errorRef = useRef(error)
  const audioOnlyRef = useRef(audioOnly)
  const speedRef = useRef(speed)
  const panelRef = useRef(panel)
  const seekPreviewRef = useRef(seekPreview)
  // Keep handler/effect refs current without writing refs during render.
  // Declared before the source effect so it runs first after each commit.
  useEffect(() => {
    languageRef.current = language
    candidatesRef.current = candidateStreams
    streamIndexRef.current = streamIndex
    baseStreamUrlRef.current = baseStreamUrl
    qualitiesRef.current = qualities
    playingRef.current = playing
    bufferingRef.current = buffering
    errorRef.current = error
    audioOnlyRef.current = audioOnly
    speedRef.current = speed
    panelRef.current = panel
    seekPreviewRef.current = seekPreview
  })

  const bypassedUrlRef = useRef<string | null>(null)
  const pendingLevelRef = useRef<number | null>(null)
  const lastLessonRef = useRef<string | null>(null)
  const lastPositionMsRef = useRef(0)
  const pendingResumeMsRef = useRef(0)
  const hasAutoResumedRef = useRef(false)
  const resumeTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const previousVolumeRef = useRef(1)
  const wasPlayingBeforeHiddenRef = useRef(false)
  const speedBeforeHoldRef = useRef(1)
  // Android playWhenReady: true on every (re)prepare, false only when the
  // user explicitly pauses, so a seek while paused never autoplays.
  const wantPlayRef = useRef(true)
  const temporaryFastRef = useRef(false)

  const showToast = (message: string) => {
    setToast(message)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600)
  }

  const showControls = () => {
    setControlsVisible(true)
    setControlsNonce((value) => value + 1)
  }

  // Android controls auto-hide after 4s while playing (not while seeking
  // or while a speed/quality panel is open). Any interaction bumps
  // controlsNonce via showControls(), restarting the timer.
  useEffect(() => {
    if (!playing || !controlsVisible || panel || seekPreview !== null) return
    const timer = window.setTimeout(() => setControlsVisible(false), 4000)
    return () => window.clearTimeout(timer)
  }, [playing, controlsVisible, controlsNonce, panel, seekPreview])

  // Reset per-lesson UI (speed/volume/resize persist, matching Android
  // remember{} state that is not keyed by lesson).
  useEffect(() => {
    setCurrentTime(0)
    setDuration(0)
    setBufferedEnd(0)
    setSeekPreview(null)
    setError(null)
    setBuffering(Boolean(activeStreamUrl))
    setAudioOnly(false)
    setPanel(null)
    setScreenLocked(false)
    setShowUnlockPill(false)
    setResumeText(null)
    setSaveMessage('')
    setNotesMode(null)
    setManualZoom(1)
    setBrightness(1)
    setCurrentLevelIndex(-1)
    setProbeRequestedBase(null)
    bypassedUrlRef.current = null
    pendingLevelRef.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson.id])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !activeStreamUrl) {
      setBuffering(false)
      return
    }
    if (lastLessonRef.current !== lesson.id) {
      lastLessonRef.current = lesson.id
      lastPositionMsRef.current = 0
      pendingResumeMsRef.current = 0
      hasAutoResumedRef.current = false
    }

    let cancelled = false
    let appliedTarget = false
    let targetFromDb = false
    let networkRecoveries = 0
    let mediaRecoveries = 0
    // Set once this source has failed over / shown the error overlay, so a
    // late watchdog, hls.js error or canplay from the dead source cannot
    // advance the candidate list a second time or resurrect playback
    // behind the overlay.
    let streamFailed = false
    let playbackReady = false
    let loadingWatchdog: number | null = null
    // Android target priority: last in-session position (>1s), then pending
    // resume, then the saved progress if it is eligible for resume.
    let targetMs =
      lastPositionMsRef.current > 1000
        ? lastPositionMsRef.current
        : pendingResumeMsRef.current > 1000
          ? pendingResumeMsRef.current
          : 0

    setError(null)
    setBuffering(true)
    setCurrentLevelIndex(-1)
    wantPlayRef.current = true

    const applyTarget = () => {
      if (appliedTarget || targetMs <= 1000 || video.readyState < 1) return
      const durationMs = Math.round((video.duration || 0) * 1000)
      appliedTarget = true
      if (durationMs > 0 && targetMs >= durationMs - 3000) return
      if (Math.abs(video.currentTime * 1000 - targetMs) > 1500) {
        video.currentTime = targetMs / 1000
      }
      setCurrentTime(targetMs / 1000)
      lastPositionMsRef.current = targetMs
      if (targetFromDb && !hasAutoResumedRef.current) {
        hasAutoResumedRef.current = true
        const timeFormatted = formatTime(targetMs / 1000, languageRef.current)
        setResumeText(
          tr(
            languageRef.current,
            `Resumed from ${timeFormatted}`,
            `পূর্বের ${timeFormatted} মিনিট থেকে চলছে`,
          ),
        )
        if (resumeTimerRef.current) window.clearTimeout(resumeTimerRef.current)
        resumeTimerRef.current = window.setTimeout(() => setResumeText(null), 6000)
      }
    }

    const restoreProgress = async () => {
      if (targetMs <= 1000) {
        // Synchronous cache first (Android SharedPreferences).
        try {
          const pos = Number(localStorage.getItem(`pos_${videoKey}`) ?? 0)
          const dur = Number(localStorage.getItem(`dur_${videoKey}`) ?? 0)
          const done = localStorage.getItem(`done_${videoKey}`) === 'true'
          if (pos > 5000 && (dur <= 0 || pos < dur - 10000) && !done) {
            targetMs = pos
            targetFromDb = true
            applyTarget()
            return
          }
        } catch { /* fall through to Dexie */ }
        const saved =
          (await db.videoPlaybackProgress.get(videoKey).catch(() => undefined)) ??
          (legacyVideoKey !== videoKey
            ? await db.videoPlaybackProgress.get(legacyVideoKey).catch(() => undefined)
            : undefined)
        if (cancelled || !saved) return
        // ProgressInfo.isEligibleForResume: >5s, not within last 10s,
        // not completed.
        const eligible =
          saved.lastPositionMs > 5000 &&
          (saved.totalDurationMs <= 0 ||
            saved.lastPositionMs < saved.totalDurationMs - 10000) &&
          !saved.isCompleted
        if (!eligible) return
        targetMs = saved.lastPositionMs
        pendingResumeMsRef.current = targetMs
        targetFromDb = true
      }
      applyTarget()
    }

    const updateBuffered = () => {
      try {
        let end = 0
        for (let i = 0; i < video.buffered.length; i += 1) {
          if (
            video.currentTime >= video.buffered.start(i) - 0.5 &&
            video.currentTime <= video.buffered.end(i)
          ) {
            end = video.buffered.end(i)
            break
          }
          end = Math.max(end, video.buffered.end(i))
        }
        setBufferedEnd(end)
      } catch {
        // Buffered ranges are best-effort UI only.
      }
    }

    const handleStreamError = (httpCode?: number | null) => {
      if (cancelled || streamFailed) return
      streamFailed = true
      if (loadingWatchdog !== null) {
        window.clearTimeout(loadingWatchdog)
        loadingWatchdog = null
      }
      const positionMs = Math.round(video.currentTime * 1000)
      if (positionMs > 1000) lastPositionMsRef.current = positionMs
      // 1. Next candidate stream URL. 2. One bypass-cache style retry of
      // the same URL. 3. Diagnostic error overlay with manual Retry.
      if (streamIndexRef.current + 1 < candidatesRef.current.length) {
        setStreamSelection({
          lessonId: lesson.id,
          index: streamIndexRef.current + 1,
          overrideUrl: null,
        })
        setQualitySelection({ lessonId: lesson.id, id: 'auto' })
        return
      }
      if (bypassedUrlRef.current !== activeStreamUrl) {
        bypassedUrlRef.current = activeStreamUrl
        setRetryNonce((value) => value + 1)
        return
      }
      setBuffering(false)
      setPlaying(false)
      setControlsVisible(true)
      // Stop downloading behind the error overlay (the watchdog can fire
      // while hls.js is still loading); Retry re-prepares from scratch.
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
      setError({
        title: tr(languageRef.current, 'Playback Error', 'প্লেব্যাক এরর'),
        details: playbackErrorDetails(languageRef.current, httpCode),
      })
    }

    const onLoadedMetadata = () => {
      setDuration(video.duration || 0)
      updateBuffered()
      applyTarget()
    }
    const markPlaybackReady = () => {
      playbackReady = true
      if (loadingWatchdog !== null) {
        window.clearTimeout(loadingWatchdog)
        loadingWatchdog = null
      }
    }
    const onCanPlay = () => {
      if (streamFailed) return
      markPlaybackReady()
      setBuffering(false)
      applyTarget()
      // Android playWhenReady = true; browsers may reject autoplay with
      // sound, in which case the centre Play button remains available.
      if (!wantPlayRef.current) return
      void video.play().catch(() => {
        setBuffering(false)
        setControlsVisible(true)
      })
    }
    const onPlaying = () => {
      if (streamFailed) return
      markPlaybackReady()
      setBuffering(false)
      setError(null)
    }
    const onWaiting = () => setBuffering(true)
    const onProgress = () => updateBuffered()
    const onVideoError = () => {
      // hls.js reports its own fatal errors; the element error event is
      // for native HLS / progressive sources.
      if (hlsRef.current) return
      handleStreamError(null)
    }
    video.addEventListener('loadedmetadata', onLoadedMetadata)
    video.addEventListener('canplay', onCanPlay)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('waiting', onWaiting)
    video.addEventListener('stalled', onWaiting)
    video.addEventListener('progress', onProgress)
    video.addEventListener('error', onVideoError)
    void restoreProgress()

    // Loading watchdog: a source that reaches neither canplay nor playing
    // within 20s is stuck (rejected CDN, dead candidate, silent network
    // stall), so fail over to the next candidate / error overlay with
    // Retry instead of spinning on "ক্লাস লোড হচ্ছে..." forever.
    loadingWatchdog = window.setTimeout(() => {
      loadingWatchdog = null
      if (!cancelled && !playbackReady) handleStreamError(null)
    }, 20_000)

    if (isHlsUrl(activeStreamUrl) && Hls.isSupported()) {
      const hls = createHls()
      hlsRef.current = hls
      hls.loadSource(proxiedStreamUrl(activeStreamUrl))
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const extracted = dedupeQualities(
          hls.levels.flatMap((level, index) => {
            const shortSide =
              level.width > 0 && level.height > 0
                ? Math.min(level.width, level.height)
                : level.height
            return shortSide > 0
              ? [
                  makeQuality(shortSide, Math.max(level.width, level.height), level.bitrate || 0, {
                    levelIndex: index,
                  }),
                ]
              : []
          }),
        )
        // Android onTracksChanged: replace when >1 quality is known,
        // otherwise only fill an empty list (keeps probed target-URL
        // qualities when a single variant is playing).
        if (extracted.length > 1 || qualitiesRef.current.length === 0) {
          setQualityState({ baseUrl: baseStreamUrlRef.current, items: extracted })
        }
        if (extracted.length <= 1) {
          setProbeRequestedBase(baseStreamUrlRef.current)
        }
        if (pendingLevelRef.current !== null) {
          hls.nextLevel = pendingLevelRef.current
          pendingLevelRef.current = null
        }
      })
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        setCurrentLevelIndex(data.level)
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || cancelled || streamFailed) return
        const httpCode = data.response?.code ?? null
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 1) {
          // hls.js has already retried the load itself (bounded policy in
          // createHls); restart loading once before falling back to the
          // next candidate, instead of looping startLoad() forever.
          networkRecoveries += 1
          setBuffering(true)
          window.setTimeout(() => {
            if (!cancelled && !streamFailed) hls.startLoad(video.currentTime)
          }, Math.min(2000, networkRecoveries * 350))
          return
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
          mediaRecoveries += 1
          setBuffering(true)
          hls.recoverMediaError()
          return
        }
        handleStreamError(httpCode)
      })
    } else {
      // Native HLS (Safari) or progressive MP4/WebM/etc., via the proxy so
      // the CDN gets the Shikho Referer/Origin and Range seeks still work.
      video.src = proxiedStreamUrl(activeStreamUrl)
      video.load()
    }

    return () => {
      cancelled = true
      if (loadingWatchdog !== null) {
        window.clearTimeout(loadingWatchdog)
        loadingWatchdog = null
      }
      video.removeEventListener('loadedmetadata', onLoadedMetadata)
      video.removeEventListener('canplay', onCanPlay)
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('waiting', onWaiting)
      video.removeEventListener('stalled', onWaiting)
      video.removeEventListener('progress', onProgress)
      video.removeEventListener('error', onVideoError)
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStreamUrl, lesson.id, retryNonce, videoKey])

  // Probe real qualities when the manifest itself does not expose them:
  // direct stream_N variants, single-level manifests, or native HLS.
  useEffect(() => {
    if (!baseStreamUrl || qualities.length > 1) return
    const needsProbe =
      baseStreamUrl.includes('/stream_') ||
      !Hls.isSupported() ||
      probeRequestedBase === baseStreamUrl
    if (!needsProbe || !isHlsUrl(baseStreamUrl)) return
    let cancelled = false
    void probeRealStreamQualities(baseStreamUrl).then((probed) => {
      if (cancelled || probed.length <= 1) return
      if (qualitiesRef.current.length <= 1) {
        setQualityState({ baseUrl: baseStreamUrl, items: probed })
      }
    })
    return () => {
      cancelled = true
    }
  }, [baseStreamUrl, probeRequestedBase, qualities.length])

  useEffect(() => {
    const video = videoRef.current
    if (video && !temporaryFastRef.current) video.playbackRate = speed
  }, [speed, activeStreamUrl])

  // Android LessonDetailPlayerScreen LaunchedEffect(lesson.id)
  useEffect(() => {
    if (lesson?.id) recordLessonActivity()
  }, [lesson?.id])

  useEffect(() => {
    let cancelled = false
    void isSavedItem(lesson.id).then((saved) => {
      if (!cancelled) setIsSaved(saved)
    })
    return () => {
      cancelled = true
    }
  }, [lesson.id])

  const saveProgress = async () => {
    const video = videoRef.current
    if (!video) return
    const totalDurationMs = Math.round((video.duration || duration || 0) * 1000)
    const lastPositionMs = Math.round(video.currentTime * 1000)
    // VideoProgressManager.saveProgress: returns only when positionMs < 2000.
    if (!videoKey.trim() || lastPositionMs < 2000) return
    const isCompleted =
      totalDurationMs > 0 &&
      (lastPositionMs >= totalDurationMs * 0.8 ||
        totalDurationMs - lastPositionMs < 15000)
    // Synchronous layer (Android SharedPreferences) so resume is instant
    // and survives tab close; Dexie remains the structured store.
    try {
      localStorage.setItem(`pos_${videoKey}`, String(lastPositionMs))
      localStorage.setItem(`dur_${videoKey}`, String(totalDurationMs))
      localStorage.setItem(`done_${videoKey}`, String(isCompleted))
      localStorage.setItem(`time_${videoKey}`, String(Date.now()))
      if (lesson.content_id?.trim()) localStorage.setItem(`meta_cid_${videoKey}`, lesson.content_id)
      if (lesson.live_class?.id?.trim()) localStorage.setItem(`meta_lcid_${videoKey}`, lesson.live_class.id)
      if (activeStreamUrl?.trim()) localStorage.setItem(`meta_url_${videoKey}`, activeStreamUrl)
      const metaChapter = chapterId ?? lesson.chapter_id ?? lesson.live_class?.chapter_id
      if (metaChapter?.trim()) localStorage.setItem(`meta_chap_${videoKey}`, metaChapter)
    } catch { /* storage unavailable */ }
    const subjectNameForSave =
      lesson.subject_name ?? lesson.live_class?.subject_name ?? null
    const titleForSave =
      lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার')
    await db.videoPlaybackProgress.put({
      videoKey,
      lessonId: lesson.id,
      title: titleForSave,
      subjectName: subjectNameForSave,
      courseId: lesson.phase_id ?? null,
      phaseId: phaseId ?? lesson.phase_id ?? null,
      subjectCode: subjectCode ?? lesson.subject_id ?? lesson.live_class?.subject_id ?? null,
      chapterId: chapterId ?? lesson.chapter_id ?? lesson.live_class?.chapter_id ?? null,
      chapterName: chapterName ?? lesson.chapter_name ?? lesson.live_class?.chapter_name ?? null,
      lessonJson: JSON.stringify(lesson),
      lastPositionMs,
      totalDurationMs,
      // VideoPlaybackProgressEntity.percentage: 0..1 fraction, coerced.
      percentage:
        totalDurationMs > 0
          ? Math.min(1, Math.max(0, lastPositionMs / totalDurationMs))
          : 0,
      isCompleted,
      lastWatchedTimestamp: Date.now(),
    })
    if (isCompleted && lesson.id?.trim()) {
      await markLessonCompleted({
        itemId: lesson.id,
        itemType: 'LESSON',
        title: titleForSave,
        subjectId: subjectNameForSave ?? '',
        programId: lesson.phase_id ?? '',
        chapterId: lesson.chapter_id ?? lesson.live_class?.chapter_id ?? '',
        completedAt: Date.now(),
      })
      markLessonCompletedInCache(lesson.id)
    }
  }
  const saveProgressRef = useRef(saveProgress)
  useEffect(() => {
    saveProgressRef.current = saveProgress
  })

  // Persist every 2s while playing; save on pause/end (handlers below),
  // on lesson change/unmount, and when the page is hidden.
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      void saveProgressRef.current()
    }, 2000)
    return () => window.clearInterval(timer)
  }, [playing, videoKey])
  useEffect(() => {
    const save = saveProgressRef.current
    return () => {
      void save()
    }
  }, [videoKey])

  // Android lifecycle: pause on background unless audio-only or PiP,
  // resume on foreground if it was playing. Plus network recovery:
  // when connectivity returns during an error/stall, re-prepare and
  // resume from the last position.
  useEffect(() => {
    const onVisibility = () => {
      const video = videoRef.current
      if (!video) return
      if (document.visibilityState === 'hidden') {
        void saveProgressRef.current()
        if (
          !audioOnlyRef.current &&
          !document.pictureInPictureElement &&
          !docPipWindowRef.current
        ) {
          wasPlayingBeforeHiddenRef.current = !video.paused
          video.pause()
        }
      } else if (wasPlayingBeforeHiddenRef.current && !audioOnlyRef.current) {
        wasPlayingBeforeHiddenRef.current = false
        void video.play().catch(() => undefined)
      }
    }
    const onPageHide = () => void saveProgressRef.current()
    const onOnline = () => {
      if (errorRef.current || (bufferingRef.current && !playingRef.current)) {
        showToast(
          tr(
            languageRef.current,
            'Back online, resuming class...',
            'ইন্টারনেট পুনরায় সংযুক্ত হয়েছে, ক্লাস চালু হচ্ছে...',
          ),
        )
        setError(null)
        bypassedUrlRef.current = activeStreamUrl
        setRetryNonce((value) => value + 1)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('online', onOnline)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStreamUrl])

  useEffect(() => {
    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement)
      setIsFullscreen(active)
      if (!active) {
        setScreenLocked(false)
        setShowUnlockPill(false)
        try {
          screen.orientation?.unlock()
        } catch {
          // Orientation unlock is best-effort.
        }
      }
      showControls()
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const onEnter = () => setIsPip(true)
    const onLeave = () => {
      if (!docPipWindowRef.current) setIsPip(false)
    }
    const onWebkitMode = () => {
      const mode = (
        video as HTMLVideoElement & { webkitPresentationMode?: string }
      ).webkitPresentationMode
      setIsPip(mode === 'picture-in-picture')
    }
    video.addEventListener('enterpictureinpicture', onEnter)
    video.addEventListener('leavepictureinpicture', onLeave)
    video.addEventListener('webkitpresentationmodechanged', onWebkitMode)
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnter)
      video.removeEventListener('leavepictureinpicture', onLeave)
      video.removeEventListener('webkitpresentationmodechanged', onWebkitMode)
    }
  }, [activeStreamUrl])

  const togglePlay = async () => {
    const video = videoRef.current
    if (!video || screenLocked) return
    showControls()
    if (video.paused || video.ended) {
      wantPlayRef.current = true
      if (video.ended) video.currentTime = 0
      await video.play().catch(() => undefined)
    } else {
      wantPlayRef.current = false
      video.pause()
    }
  }

  const applyVolume = (next: number) => {
    const video = videoRef.current
    const clamped = Math.min(1, Math.max(0, next))
    setVolume(clamped)
    if (video) {
      video.volume = clamped
      video.muted = clamped === 0
      setMuted(video.muted)
    }
    if (clamped > 0) previousVolumeRef.current = clamped
  }

  const toggleMute = () => {
    const video = videoRef.current
    if (!video) return
    if (video.muted || video.volume === 0) {
      const restore = previousVolumeRef.current > 0 ? previousVolumeRef.current : 1
      video.muted = false
      applyVolume(restore)
      showToast(tr(language, '🔊 Sound unmuted', '🔊 সাউন্ড চালু করা হয়েছে'))
    } else {
      previousVolumeRef.current = video.volume > 0 ? video.volume : 1
      video.muted = true
      setMuted(true)
      showToast(tr(language, '🔇 Sound muted', '🔇 সাউন্ড বন্ধ করা হয়েছে'))
    }
    showControls()
  }

  const seekTo = (seconds: number) => {
    const video = videoRef.current
    if (!video) return
    const max = Number.isFinite(video.duration) && video.duration > 0
      ? video.duration
      : Math.max(seconds, 0)
    const target = Math.min(max, Math.max(0, seconds))
    const wasEnded = video.ended
    video.currentTime = target
    setCurrentTime(target)
    lastPositionMsRef.current = Math.round(target * 1000)
    if (wasEnded && target < max) void video.play().catch(() => undefined)
    showControls()
  }

  const seekBy = (seconds: number) => {
    const video = videoRef.current
    if (!video) return
    seekTo(video.currentTime + seconds)
  }

  const restartFromBeginning = async () => {
    const video = videoRef.current
    if (!video) return
    seekTo(0)
    lastPositionMsRef.current = 0
    pendingResumeMsRef.current = 0
    setResumeText(null)
    await db.videoPlaybackProgress.delete(videoKey).catch(() => undefined)
    if (legacyVideoKey !== videoKey) {
      await db.videoPlaybackProgress.delete(legacyVideoKey).catch(() => undefined)
    }
    try {
      for (const prefix of ['pos_', 'dur_', 'done_', 'time_']) {
        localStorage.removeItem(`${prefix}${videoKey}`)
      }
    } catch { /* ignore */ }
    showToast(tr(language, 'Playing from beginning', 'শুরু থেকে প্লে করা হচ্ছে'))
  }

  const setSpeed = (next: number) => {
    const clamped = Math.min(3, Math.max(0.25, Math.round(next * 100) / 100))
    setSpeedState(clamped)
    const video = videoRef.current
    if (video && !temporaryFastRef.current) video.playbackRate = clamped
  }

  const selectQuality = (quality: QualityOption | null) => {
    const video = videoRef.current
    if (video && video.currentTime > 1) {
      lastPositionMsRef.current = Math.round(video.currentTime * 1000)
    }
    setPanel(null)
    showControls()
    if (!quality) {
      setQualitySelection({ lessonId: lesson.id, id: 'auto' })
      if (qualityOverrideUrl) {
        // Return to the adaptive master/base stream for true Auto.
        setStreamSelection({ lessonId: lesson.id, index: streamIndex, overrideUrl: null })
      } else if (hlsRef.current) {
        hlsRef.current.nextLevel = -1
      }
      return
    }
    setQualitySelection({ lessonId: lesson.id, id: quality.id })
    if (quality.levelIndex !== undefined) {
      if (qualityOverrideUrl) {
        pendingLevelRef.current = quality.levelIndex
        setStreamSelection({ lessonId: lesson.id, index: streamIndex, overrideUrl: null })
      } else if (hlsRef.current) {
        // nextLevel switches at the next fragment (seamless, like an
        // ExoPlayer track override) instead of flushing the buffer.
        hlsRef.current.nextLevel = quality.levelIndex
      }
    } else if (quality.targetUrl && quality.targetUrl !== activeStreamUrl) {
      setStreamSelection({
        lessonId: lesson.id,
        index: streamIndex,
        overrideUrl: quality.targetUrl,
      })
    }
  }

  const retryPlayback = () => {
    const video = videoRef.current
    if (video && video.currentTime > 1) {
      lastPositionMsRef.current = Math.round(video.currentTime * 1000)
    }
    setError(null)
    setBuffering(true)
    bypassedUrlRef.current = baseStreamUrl
    setStreamSelection({ lessonId: lesson.id, index: 0, overrideUrl: null })
    setQualitySelection({ lessonId: lesson.id, id: 'auto' })
    setRetryNonce((value) => value + 1)
  }

  const toggleFullscreen = async () => {
    const container = containerRef.current
    const video = videoRef.current
    showControls()
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
        return
      }
      if (container?.requestFullscreen) {
        await container.requestFullscreen()
        // Android fullscreen forces sensor-landscape; browsers only allow
        // orientation lock inside fullscreen and may still refuse.
        try {
          await screen.orientation?.lock('landscape')
        } catch {
          // Keep fullscreen without orientation lock.
        }
        return
      }
      const webkitVideo = video as
        | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
        | null
      webkitVideo?.webkitEnterFullscreen?.()
    } catch {
      showToast(
        tr(language, 'Fullscreen is not available', 'ফুলস্ক্রিন পাওয়া যাচ্ছে না'),
      )
    }
  }

  // PipHelper RemoteActions, in order: Rewind 10s, Play/Pause, Forward 10s.
  const pipSeekBy = (seconds: number) => {
    const video = videoRef.current
    if (!video) return
    if (seconds < 0) {
      seekTo(Math.max(0, video.currentTime + seconds))
    } else if (Number.isFinite(video.duration) && video.duration > 0) {
      seekTo(Math.min(video.duration, video.currentTime + seconds))
    } else {
      seekTo(video.currentTime + seconds)
    }
  }

  const pipTogglePlay = () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused || video.ended) {
      wantPlayRef.current = true
      if (video.ended) video.currentTime = 0
      void video.play().catch(() => undefined)
    } else {
      wantPlayRef.current = false
      video.pause()
    }
  }

  const enterDocumentPip = async (video: HTMLVideoElement): Promise<boolean> => {
    const docPip = getDocumentPictureInPicture()
    if (!docPip) return false
    let pipWindow: Window
    try {
      // 16:9 video area plus the control bar below it.
      pipWindow = await docPip.requestWindow({ width: 480, height: 322 })
    } catch {
      return false
    }
    docPipWindowRef.current = pipWindow
    const pipDocument = pipWindow.document
    pipDocument.title =
      lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার')
    pipDocument.body.style.cssText =
      'margin:0;background:#000;display:flex;flex-direction:column;height:100vh;font-family:system-ui,sans-serif'
    const stage = pipDocument.createElement('div')
    stage.style.cssText = 'flex:1;min-height:0;display:flex;background:#000'
    const bar = pipDocument.createElement('div')
    bar.style.cssText =
      'display:flex;align-items:center;justify-content:center;gap:12px;padding:8px 12px;background:#0F172A'
    const makeButton = (label: string, title: string, onClick: () => void) => {
      const button = pipDocument.createElement('button')
      button.type = 'button'
      button.textContent = label
      button.title = title
      button.setAttribute('aria-label', title)
      button.style.cssText =
        'min-width:56px;height:36px;padding:0 14px;border:0;border-radius:999px;background:rgba(255,255,255,.14);color:#fff;font-size:14px;font-weight:700;cursor:pointer'
      button.addEventListener('click', onClick)
      return button
    }
    const ten = toLocalizedDigits(SEEK_STEP_SECONDS, language)
    const rewindButton = makeButton(
      `\u21ba ${ten}`,
      tr(language, 'Rewind 10s', '১০ সেকেন্ড পেছনে'),
      () => pipSeekBy(-SEEK_STEP_SECONDS),
    )
    const playButton = makeButton('', '', pipTogglePlay)
    const syncPlayButton = () => {
      const isPlayingNow = !video.paused && !video.ended
      playButton.textContent = isPlayingNow ? '\u275a\u275a' : '\u25b6'
      const title = isPlayingNow
        ? tr(language, 'Pause', 'পজ')
        : tr(language, 'Play', 'প্লে')
      playButton.title = title
      playButton.setAttribute('aria-label', title)
    }
    const forwardButton = makeButton(
      `${ten} \u21bb`,
      tr(language, 'Forward 10s', '১০ সেকেন্ড সামনে'),
      () => pipSeekBy(SEEK_STEP_SECONDS),
    )
    bar.append(rewindButton, playButton, forwardButton)
    pipDocument.body.append(stage, bar)

    const savedStyle = {
      position: video.style.position,
      width: video.style.width,
      height: video.style.height,
      objectFit: video.style.objectFit,
      backgroundColor: video.style.backgroundColor,
    }
    video.style.position = 'static'
    video.style.width = '100%'
    video.style.height = '100%'
    video.style.objectFit = 'contain'
    video.style.backgroundColor = '#000'
    stage.append(video)
    syncPlayButton()
    video.addEventListener('play', syncPlayButton)
    video.addEventListener('pause', syncPlayButton)
    video.addEventListener('ended', syncPlayButton)
    setIsPip(true)

    pipWindow.addEventListener(
      'pagehide',
      () => {
        video.removeEventListener('play', syncPlayButton)
        video.removeEventListener('pause', syncPlayButton)
        video.removeEventListener('ended', syncPlayButton)
        video.style.position = savedStyle.position
        video.style.width = savedStyle.width
        video.style.height = savedStyle.height
        video.style.objectFit = savedStyle.objectFit
        video.style.backgroundColor = savedStyle.backgroundColor
        const anchor = videoAnchorRef.current
        if (anchor?.parentNode) {
          anchor.parentNode.insertBefore(video, anchor.nextSibling)
        }
        if (docPipWindowRef.current === pipWindow) {
          docPipWindowRef.current = null
        }
        setIsPip(Boolean(document.pictureInPictureElement))
      },
      { once: true },
    )
    return true
  }

  const togglePip = async () => {
    const video = videoRef.current
    if (!video) return
    showControls()
    try {
      if (docPipWindowRef.current) {
        docPipWindowRef.current.close()
        return
      }
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture()
        return
      }
      const webkitVideo = video as HTMLVideoElement & {
        webkitSetPresentationMode?: (mode: string) => void
        webkitSupportsPresentationMode?: (mode: string) => boolean
        webkitPresentationMode?: string
      }
      if (webkitVideo.webkitPresentationMode === 'picture-in-picture') {
        webkitVideo.webkitSetPresentationMode?.('inline')
        return
      }
      // Android onPipEntered exits fullscreen; web PiP cannot be entered
      // reliably from fullscreen, so exit first.
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => undefined)
      }
      if (await enterDocumentPip(video)) return
      if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        await video.requestPictureInPicture()
        return
      }
      if (webkitVideo.webkitSupportsPresentationMode?.('picture-in-picture')) {
        webkitVideo.webkitSetPresentationMode?.('picture-in-picture')
        return
      }
      throw new Error('PiP unsupported')
    } catch {
      showToast(
        tr(
          language,
          'Picture-in-picture is not available in this browser',
          'এই ব্রাউজারে পিকচার-ইন-পিকচার পাওয়া যাচ্ছে না',
        ),
      )
    }
  }

  // Close Document PiP when the stream goes away or the player unmounts;
  // its pagehide handler moves the video back to its anchor.
  useEffect(() => {
    if (!activeStreamUrl) docPipWindowRef.current?.close()
  }, [activeStreamUrl])
  useEffect(
    () => () => {
      docPipWindowRef.current?.close()
    },
    [],
  )

  // Media Session: the standard-PiP / OS equivalent of PipHelper's
  // RemoteActions (rewind 10s, play/pause, forward 10s) plus title.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    const teacher = lesson.live_class?.teacher ?? lesson.live_class?.instructor
    const artist = teacher ? teacherDisplayName(teacher, language) : ''
    const album = lesson.subject_name ?? lesson.live_class?.subject_name ?? ''
    try {
      session.metadata = new MediaMetadata({
        title: lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার'),
        artist: artist || album || undefined,
        album: album || undefined,
      })
    } catch {
      // Metadata is best-effort.
    }
    session.playbackState = playing ? 'playing' : 'paused'
    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      [
        'play',
        () => {
          const video = videoRef.current
          if (!video || (!video.paused && !video.ended)) return
          wantPlayRef.current = true
          if (video.ended) video.currentTime = 0
          void video.play().catch(() => undefined)
        },
      ],
      [
        'pause',
        () => {
          wantPlayRef.current = false
          videoRef.current?.pause()
        },
      ],
      ['seekbackward', () => pipSeekBy(-SEEK_STEP_SECONDS)],
      ['seekforward', () => pipSeekBy(SEEK_STEP_SECONDS)],
      [
        'seekto',
        (details) => {
          if (details.seekTime != null) seekTo(details.seekTime)
        },
      ],
    ]
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler)
      } catch {
        // Unsupported action in this browser.
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson, language, playing])
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    if (!Number.isFinite(duration) || duration <= 0) return
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: speed,
        position: Math.min(Math.max(currentTime, 0), duration),
      })
    } catch {
      // Position state is best-effort.
    }
  }, [currentTime, duration, speed])
  useEffect(
    () => () => {
      if (!('mediaSession' in navigator)) return
      const session = navigator.mediaSession
      for (const action of [
        'play',
        'pause',
        'seekbackward',
        'seekforward',
        'seekto',
      ] as MediaSessionAction[]) {
        try {
          session.setActionHandler(action, null)
        } catch {
          // Ignore.
        }
      }
      session.metadata = null
      session.playbackState = 'none'
    },
    [],
  )

  const cycleResizeMode = () => {
    const next: ResizeMode =
      resizeMode === 'fit' ? 'zoom' : resizeMode === 'zoom' ? 'fill' : 'fit'
    setResizeMode(next)
    showToast(
      next === 'fit'
        ? tr(language, 'Video Size: Fit Screen (16:9)', 'ভিডিও সাইজ: ফিট স্ক্রিন (১৬:৯)')
        : next === 'zoom'
          ? tr(language, 'Video Size: Zoom & Fill', 'ভিডিও সাইজ: জুম ও ফিল স্ক্রিন')
          : tr(language, 'Video Size: Full Screen Stretch', 'ভিডিও সাইজ: ফুল স্ক্রিন স্ট্রেচ'),
    )
    showControls()
  }

  const toggleAudioOnly = () => {
    const next = !audioOnly
    setAudioOnly(next)
    showToast(
      next
        ? tr(
            language,
            'Audio mode enabled! You can listen with screen off. 🎧',
            'অডিও মোড চালু হয়েছে! এখন স্ক্রিন বন্ধ করলেও লেকচার শুনতে পারবেন। 🎧',
          )
        : tr(language, 'Switched back to Video mode', 'ভিডিও মোডে ফিরে আসা হয়েছে'),
    )
    showControls()
  }

  // --- Touch / mouse gestures (PlayerControlsOverlay) ---
  const pointerRef = useRef<{
    id: number
    startX: number
    startY: number
    startBrightness: number
    startVolume: number
    gestured: boolean
    holdFired: boolean
  } | null>(null)
  const holdTimerRef = useRef<number | null>(null)
  const singleTapTimerRef = useRef<number | null>(null)
  const lastTapRef = useRef<{ time: number; side: 'left' | 'center' | 'right' }>({
    time: 0,
    side: 'center',
  })
  const doubleTapTimerRef = useRef<number | null>(null)
  const gestureHudTimerRef = useRef<number | null>(null)
  const unlockTimerRef = useRef<number | null>(null)

  const stopTemporaryFastForward = () => {
    if (!temporaryFastRef.current) return
    temporaryFastRef.current = false
    setTemporaryFastForward(false)
    const video = videoRef.current
    if (video) video.playbackRate = speedBeforeHoldRef.current
  }

  const onGesturePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (event.pointerType === 'mouse' && event.button !== 0) return
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Pointer capture is best-effort.
    }
    const rect = containerRef.current?.getBoundingClientRect()
    pointerRef.current = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startBrightness: brightness,
      startVolume: muted ? 0 : volume,
      gestured: false,
      holdFired: false,
    }
    if (screenLocked) return
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current)
    // Press & hold 400ms -> temporary 2x (Android), restored on release.
    holdTimerRef.current = window.setTimeout(() => {
      const video = videoRef.current
      if (!video || video.paused || screenLocked) return
      if (pointerRef.current) pointerRef.current.holdFired = true
      speedBeforeHoldRef.current = speedRef.current
      temporaryFastRef.current = true
      setTemporaryFastForward(true)
      video.playbackRate = 2
      navigator.vibrate?.(10)
    }, 400)
    void rect
  }

  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null)
  const activePointersRef = useRef(new Map<number, { x: number; y: number }>())

  const onGesturePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (activePointersRef.current.size === 2 && !screenLocked) {
      const [a, b] = [...activePointersRef.current.values()]
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      if (!pinchRef.current) {
        pinchRef.current = { distance, zoom: manualZoom }
      } else if (pinchRef.current.distance > 0) {
        const next = Math.min(4, Math.max(1, pinchRef.current.zoom * (distance / pinchRef.current.distance)))
        setManualZoom(next)
      }
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current)
      stopTemporaryFastForward()
      return
    }
    const pointer = pointerRef.current
    const container = containerRef.current
    if (!pointer || pointer.id !== event.pointerId || !container) return
    // Fullscreen vertical swipe: left half brightness, right half volume.
    if (!isFullscreen || screenLocked || audioOnly) return
    const rect = container.getBoundingClientRect()
    const dy = event.clientY - pointer.startY
    if (!pointer.gestured && Math.abs(dy) < 24) return
    const relativeY = (pointer.startY - rect.top) / Math.max(rect.height, 1)
    if (relativeY < 0.12 || relativeY > 0.88) return
    pointer.gestured = true
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current)
    stopTemporaryFastForward()
    const delta = -dy / Math.max(rect.height * 0.65, 220)
    if (pointer.startX - rect.left < rect.width / 2) {
      const level = Math.min(1, Math.max(0.02, pointer.startBrightness + delta))
      setBrightness(level)
      setGestureHud({ mode: 'brightness', level })
    } else {
      const level = Math.min(1, Math.max(0, pointer.startVolume + delta))
      applyVolume(level)
      setGestureHud({ mode: 'volume', level })
    }
  }

  const onGesturePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId)
    if (activePointersRef.current.size < 2) pinchRef.current = null
    const pointer = pointerRef.current
    pointerRef.current = null
    if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current)
    const wasHold = pointer?.holdFired
    stopTemporaryFastForward()
    if (!pointer || pointer.id !== event.pointerId || wasHold) return
    if (pointer.gestured) {
      if (gestureHudTimerRef.current) window.clearTimeout(gestureHudTimerRef.current)
      gestureHudTimerRef.current = window.setTimeout(() => setGestureHud(null), 900)
      return
    }
    if (screenLocked) {
      setShowUnlockPill(true)
      if (unlockTimerRef.current) window.clearTimeout(unlockTimerRef.current)
      unlockTimerRef.current = window.setTimeout(() => setShowUnlockPill(false), 3500)
      return
    }
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const ratio = (event.clientX - rect.left) / Math.max(rect.width, 1)
    const side = ratio < 0.38 ? 'left' : ratio > 0.62 ? 'right' : 'center'
    const now = performance.now()
    const isDoubleTap =
      now - lastTapRef.current.time < 300 && lastTapRef.current.side === side
    lastTapRef.current = { time: now, side }
    if (isDoubleTap) {
      if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current)
      navigator.vibrate?.(10)
      if (side === 'center') {
        if (manualZoom > 1.05) setManualZoom(1)
        else void togglePlay()
      } else {
        seekBy(side === 'left' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS)
        setDoubleTap((current) => ({
          side,
          seconds:
            current && current.side === side
              ? Math.min(120, current.seconds + SEEK_STEP_SECONDS)
              : SEEK_STEP_SECONDS,
        }))
        if (doubleTapTimerRef.current) window.clearTimeout(doubleTapTimerRef.current)
        doubleTapTimerRef.current = window.setTimeout(() => setDoubleTap(null), 750)
      }
      return
    }
    if (singleTapTimerRef.current) window.clearTimeout(singleTapTimerRef.current)
    singleTapTimerRef.current = window.setTimeout(() => {
      if (controlsVisible && playingRef.current && !panelRef.current) {
        setControlsVisible(false)
      } else {
        showControls()
      }
    }, 260)
  }

  const onPlayerKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (
      target.closest('input, select, textarea, [contenteditable="true"]')
    ) {
      return
    }
    const key = event.key.toLowerCase()
    if ((key === ' ' || key === 'enter') && target.closest('button')) return
    if (screenLocked) return
    if (key === ' ' || key === 'k') {
      event.preventDefault()
      void togglePlay()
    } else if (key === 'arrowleft' || key === 'j') {
      event.preventDefault()
      seekBy(-SEEK_STEP_SECONDS)
    } else if (key === 'arrowright' || key === 'l') {
      event.preventDefault()
      seekBy(SEEK_STEP_SECONDS)
    } else if (key === 'arrowup') {
      event.preventDefault()
      applyVolume((muted ? 0 : volume) + 0.1)
      showControls()
    } else if (key === 'arrowdown') {
      event.preventDefault()
      applyVolume((muted ? 0 : volume) - 0.1)
      showControls()
    } else if (key === 'm') {
      toggleMute()
    } else if (key === 'f') {
      void toggleFullscreen()
    } else if (key === 'i') {
      void togglePip()
    } else if (key === 'home' || key === '0') {
      event.preventDefault()
      seekTo(0)
    }
  }

  const teacher = lesson.live_class?.teacher ?? lesson.live_class?.instructor
  const teacherName = teacher ? teacherDisplayName(teacher, language) : ''
  const teacherAvatar = teacherDisplayAvatar(teacher)
  const subjectName = lesson.subject_name ?? lesson.live_class?.subject_name ?? ''

  const slideItems = useMemo<SlideViewerItem[]>(() => {
    const all = lessonAllAttachments(lesson, language)
    const source = all.length ? all : attachments
    const pdfLike = (attachment: LessonAttachmentItem) =>
      attachment.file_type?.toLowerCase() === 'pdf' ||
      attachmentUrl(attachment)?.toLowerCase().includes('.pdf') === true
    const primary = source.find(pdfLike) ?? source[0]
    const ordered = primary
      ? [
          primary,
          ...source.filter(
            (attachment) => attachmentUrl(attachment) !== attachmentUrl(primary),
          ),
        ]
      : []
    const items = ordered.flatMap((attachment) => {
      const url = attachmentUrl(attachment)
      return url?.trim()
        ? [{ url, title: attachmentDisplayTitle(attachment, language) }]
        : []
    })
    if (!items.length) {
      const fallback = slideUrl ?? lessonResolvedSlideUrl(lesson)
      if (fallback?.trim()) {
        items.push({
          url: fallback,
          title: tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)'),
        })
      }
    }
    return items
  }, [attachments, language, lesson, slideUrl])

  const toggleSaveClass = async () => {
    if (!lesson.id) return
    const nowSaved = await toggleSavedItem({
      id: lesson.id,
      type: 'CLASS',
      title: lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার'),
      subtitle:
        [subjectName, lesson.chapter_name]
          .filter((part): part is string => Boolean(part?.trim()))
          .join(' • ') || null,
      contentJson: buildClassContentJson({
        lessonId: lesson.id,
        streamUrl: activeStreamUrl,
        teacherName: teacherName || null,
        chapterName: lesson.chapter_name ?? null,
        subjectName,
      }),
      timestamp: Date.now(),
    })
    setIsSaved(nowSaved)
    setSaveMessage(
      nowSaved
        ? tr(language, 'Class saved', 'ক্লাসটি সফলভাবে সংরক্ষিত হয়েছে')
        : tr(language, 'Removed from saved', 'সংরক্ষণ থেকে সরানো হয়েছে'),
    )
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['saved-items'] }),
      queryClient.invalidateQueries({ queryKey: ['home-local-progress'] }),
      queryClient.invalidateQueries({ queryKey: ['gamification-stats'] }),
    ])
  }

  const openSlide = (index: number) => {
    wantPlayRef.current = false
    videoRef.current?.pause()
    setActiveSlideIndex(index)
  }

  const displayTime = seekPreview ?? currentTime
  const playedFraction = duration > 0 ? Math.min(1, displayTime / duration) : 0
  const bufferedFraction =
    duration > 0 ? Math.min(1, Math.max(playedFraction, bufferedEnd / duration)) : 0
  const controlsShown =
    controlsVisible || !playing || panel !== null || Boolean(error)
  const resizeLabel =
    resizeMode === 'fit'
      ? tr(language, 'Fit', 'ফিট')
      : resizeMode === 'zoom'
        ? tr(language, 'Zoom', 'জুম')
        : tr(language, 'Fill', 'ফুল')
  const topicTitles = (lesson.topics?.length ? lesson.topics : (lesson.live_class?.topics ?? []))
    .map((topic) => topic.title ?? topic.name ?? topic.description)
    .filter((title): title is string => Boolean(title?.trim()))
  const lessonDateRaw = lesson.live_class?.start_time ?? lesson.start_time
  const startMs = parseLessonUtcMs(lessonDateRaw) ?? Number.NaN
  const endMs =
    parseLessonUtcMs(lesson.live_class?.end_time ?? lesson.end_time) ??
    Number.NaN
  // UpcomingCountdownPlayerHeader ticks every second.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (activeStreamUrl || !Number.isFinite(startMs)) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeStreamUrl, startMs])
  const isUpcomingLesson = Number.isFinite(startMs) && nowMs < startMs - 5 * 60 * 1000
  const isProcessingLesson =
    !activeStreamUrl && Number.isFinite(endMs) && nowMs >= endMs
  const placeholderTitle = isUpcomingLesson
    ? tr(language, 'Upcoming Live', 'আপকামিং লাইভ')
    : isProcessingLesson
      ? tr(language, 'Processing Recording', 'রেকর্ড প্রসেসিং হচ্ছে')
      : tr(language, 'Recording link unavailable', 'এই ক্লাসের রেকর্ডিং লিংক পাওয়া যায়নি')
  const countdownMs = calculateTimeDifferenceMs(lessonDateRaw, nowMs)
  const countdownTotalSeconds = Math.floor(countdownMs / 1000)
  const countdownTiles = [
    {
      value: Math.floor(countdownTotalSeconds / 86400),
      label: tr(language, 'Days', 'দিন'),
      show: countdownTotalSeconds >= 86400,
    },
    {
      value: Math.floor((countdownTotalSeconds % 86400) / 3600),
      label: tr(language, 'Hrs', 'ঘণ্টা'),
      show: true,
    },
    {
      value: Math.floor((countdownTotalSeconds % 3600) / 60),
      label: tr(language, 'Min', 'মিনিট'),
      show: true,
    },
    {
      value: countdownTotalSeconds % 60,
      label: tr(language, 'Sec', 'সেকেন্ড'),
      show: true,
    },
  ].filter((tile) => tile.show)
  const placeholderBody = isUpcomingLesson
    ? tr(language, 'Scheduled: ', 'নির্ধারিত সময়: ') +
      [
        formatLessonDateDetailed(lessonDateRaw, language),
        formatLessonTimeRange(
          lessonDateRaw,
          lesson.end_time ?? lesson.live_class?.end_time,
          language,
        ),
      ]
        .filter((part) => part.trim())
        .join(' • ')
    : isProcessingLesson
      ? tr(language, 'Recordings are usually added within 1 hour after the live class ends.', 'লাইভ ক্লাস শেষের ১ ঘণ্টার মধ্যে সাধারণত রেকর্ডিং যোগ হয়।')
      : tr(language, 'The recording link for this class is not available yet. Please check again later.', 'এই ক্লাসের রেকর্ডিং লিংক এখনো পাওয়া যায়নি। পরে আবার দেখুন।')
  const pipSupported =
    typeof document !== 'undefined' &&
    (getDocumentPictureInPicture() !== null ||
      (document.pictureInPictureEnabled &&
        typeof HTMLVideoElement !== 'undefined' &&
        'requestPictureInPicture' in HTMLVideoElement.prototype) ||
      (typeof HTMLVideoElement !== 'undefined' &&
        'webkitSetPresentationMode' in HTMLVideoElement.prototype))

  return (
    <div className="space-y-4 sm:space-y-5">
      <div
        aria-label={lesson.title ?? tr(language, 'Lesson player', 'লেসন প্লেয়ার')}
        className={`group relative w-full overflow-hidden bg-black shadow-2xl shadow-sky-950/25 outline-none ${
          isFullscreen
            ? 'h-full rounded-none'
            : 'aspect-video rounded-[1.25rem] sm:rounded-[2rem]'
        }`}
        onContextMenu={(event) => event.preventDefault()}
        onKeyDown={onPlayerKeyDown}
        onMouseMove={() => {
          if (!controlsVisible) showControls()
        }}
        ref={containerRef}
        tabIndex={0}
      >
        {activeStreamUrl ? (
          <>
            <span aria-hidden="true" hidden ref={videoAnchorRef} />
            <video
            className={`absolute inset-0 h-full w-full bg-black ${
              resizeMode === 'fit'
                ? 'object-contain'
                : resizeMode === 'zoom'
                  ? 'object-cover'
                  : 'object-fill'
            }`}
            controls={false}
            disablePictureInPicture={false}
            muted={muted}
            onEnded={() => {
              setPlaying(false)
              setBuffering(false)
              setControlsVisible(true)
              void saveProgress()
            }}
            onPause={() => {
              setPlaying(false)
              void saveProgress()
            }}
            onPlay={() => {
              setPlaying(true)
              showControls()
            }}
            onTimeUpdate={(event) => {
              const video = event.currentTarget
              if (seekPreview === null) setCurrentTime(video.currentTime)
              if (video.currentTime > 1) {
                lastPositionMsRef.current = Math.round(video.currentTime * 1000)
              }
            }}
            onVolumeChange={(event) => {
              setMuted(event.currentTarget.muted)
              setVolume(event.currentTarget.volume)
            }}
            playsInline
            preload="auto"
            ref={videoRef}
              style={{ filter: `brightness(${brightness})`, transform: manualZoom > 1 ? `scale(${manualZoom})` : undefined }}
            />
          </>
        ) : (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-white sm:p-8">
            <div>
              <p className="font-display text-xl font-extrabold sm:text-2xl">
                {placeholderTitle}
              </p>
              {isUpcomingLesson && (
                <>
                  <p className="mt-3 flex items-center justify-center gap-1.5 text-[13px] font-bold text-slate-200">
                    <CalendarClock className="text-[#38BDF8]" size={15} />
                    {tr(language, 'Live class starts in', 'লাইভ ক্লাস শুরু হতে বাকি')}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-start justify-center gap-1.5">
                    {countdownTiles.map((tile, index) => (
                      <span className="flex items-start gap-1.5" key={tile.label}>
                        {index > 0 && (
                          <span className="pt-1.5 text-base font-bold text-slate-500">:</span>
                        )}
                        <span className="flex w-11 flex-col items-center rounded-[10px] border border-[#38BDF8]/35 bg-[#1E293B]/90 px-1 py-1.5">
                          <span className="text-[15px] font-extrabold leading-tight text-white">
                            {toLocalizedDigits(
                              String(tile.value).padStart(2, '0'),
                              language,
                            )}
                          </span>
                          <span className="text-[8.5px] font-medium text-slate-400">
                            {tile.label}
                          </span>
                        </span>
                      </span>
                    ))}
                  </div>
                </>
              )}
              <p className="mx-auto mt-2 max-w-full text-sm text-white/70 [overflow-wrap:anywhere] sm:text-base">
                {placeholderBody}
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {onRefreshLesson && (
                  <button className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#2563EB] px-4 py-2 text-sm font-bold text-white" onClick={onRefreshLesson} type="button">
                    <RefreshCw size={16} /> {tr(language, 'Refresh', 'রিফ্রেশ')}
                  </button>
                )}
                {slideItems.length > 0 && (
                  <button className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/45 px-4 py-2 text-sm font-semibold text-white" onClick={() => openSlide(0)} type="button">
                    <FileText size={16} /> {tr(language, 'Read Lecture Slides & Notes', 'লেকচার স্লাইড ও নোটস পড়ুন')}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {audioOnly && activeStreamUrl && !error && (
          <AmbientAudioVisualizer
            isMuted={muted}
            isPlaying={playing}
            onExitAudioMode={toggleAudioOnly}
            onToggleMute={toggleMute}
            onTogglePlayPause={() => void togglePlay()}
            subjectName={subjectName}
            title={lesson.title || tr(language, 'Recorded Class', 'রেকর্ডকৃত ক্লাস')}
          />
        )}

        {/* Gesture layer: tap toggles controls, double-tap sides seek
            10s (accumulating), centre double-tap play/pause, hold = 2x,
            fullscreen vertical swipe = brightness / volume. */}
        {activeStreamUrl && !audioOnly && !error && (
          <div
            aria-hidden="true"
            className={`absolute inset-0 z-20 ${isFullscreen ? 'touch-none' : 'touch-pan-y'}`}
            onPointerCancel={() => {
              pointerRef.current = null
              if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current)
              stopTemporaryFastForward()
            }}
            onPointerDown={onGesturePointerDown}
            onPointerMove={onGesturePointerMove}
            onPointerUp={onGesturePointerUp}
          />
        )}

        {watermark && (
          <div className="pointer-events-none absolute right-3 top-3 z-20 max-w-[42%] truncate rounded-full bg-black/35 px-2.5 py-1 text-[10px] font-bold text-white/80 backdrop-blur sm:right-4 sm:top-4 sm:px-3 sm:text-xs">
            {watermark}
          </div>
        )}

        {temporaryFastForward && (
          <div className="pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2 rounded-full border border-[#38BDF8]/80 bg-black/85 px-4 py-1.5 text-xs font-bold text-white shadow-lg">
            {tr(language, '2X Speed', '2X স্পিড')}
          </div>
        )}

        {doubleTap && (
          <div
            className={`pointer-events-none absolute top-1/2 z-30 -translate-y-1/2 rounded-[20px] border border-white/25 bg-black/75 px-5 py-3.5 text-center text-white ${
              doubleTap.side === 'left' ? 'left-6 sm:left-12' : 'right-6 sm:right-12'
            }`}
          >
            {doubleTap.side === 'left' ? (
              <RotateCcw className="mx-auto" size={30} />
            ) : (
              <RotateCw className="mx-auto" size={30} />
            )}
            <p className="mt-1 text-xs font-bold">
              {doubleTap.side === 'left' ? '-' : '+'}
              {toLocalizedDigits(doubleTap.seconds, language)}
              {language === 'bn' ? ' সেকেন্ড' : 's'}
            </p>
          </div>
        )}

        {gestureHud && (
          <div className="pointer-events-none absolute left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-white/20 bg-[#071120]/90 px-4 py-2 text-white shadow-lg">
            {gestureHud.mode === 'brightness' ? (
              <Sun className="text-amber-300" size={18} />
            ) : gestureHud.level === 0 ? (
              <VolumeX className="text-[#38BDF8]" size={18} />
            ) : (
              <Volume2 className="text-[#38BDF8]" size={18} />
            )}
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/20">
              <span
                className={`block h-full rounded-full ${gestureHud.mode === 'brightness' ? 'bg-amber-300' : 'bg-[#38BDF8]'}`}
                style={{ width: `${Math.round(gestureHud.level * 100)}%` }}
              />
            </span>
            <span className="text-xs font-extrabold">
              {toLocalizedDigits(Math.round(gestureHud.level * 100), language)}%
            </span>
          </div>
        )}

        {screenLocked && showUnlockPill && (
          <button
            className="absolute left-1/2 top-4 z-40 -translate-x-1/2 rounded-full border border-amber-500 bg-[#0F172A]/90 px-4 py-2 text-xs font-bold text-white shadow-lg"
            onClick={() => {
              setScreenLocked(false)
              setShowUnlockPill(false)
              showToast(tr(language, 'Screen unlocked', 'স্ক্রিন আনলক হয়েছে'))
              showControls()
            }}
            type="button"
          >
            <span className="inline-flex items-center gap-1.5">
              <LockOpen className="text-amber-500" size={16} />
              {tr(language, 'Tap to unlock', 'আনলক করতে ট্যাপ করুন')}
            </span>
          </button>
        )}

        {buffering && activeStreamUrl && !error && !screenLocked && (
          <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center">
            <div className="flex flex-col items-center gap-3">
              <span
                aria-label={tr(language, 'Loading class...', 'ক্লাস লোড হচ্ছে...')}
                className="grid h-14 w-14 place-items-center rounded-full border border-white/25 bg-black/60 sm:h-16 sm:w-16"
                role="status"
              >
                <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
              </span>
              {duration === 0 && (
                <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-semibold text-white">
                  {tr(language, 'Loading class...', 'ক্লাস লোড হচ্ছে...')}
                </span>
              )}
            </div>
          </div>
        )}

        {error && activeStreamUrl && (
          <div className="absolute inset-0 z-40 grid place-items-center bg-[#0F172A]/90 p-4 text-center text-white sm:p-6">
            <div className="max-w-md">
              <CircleAlert className="mx-auto text-amber-400" size={38} />
              <p className="mt-3 text-base font-bold sm:text-lg">{error.title}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-white/85 sm:text-sm">
                {error.details}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#2563EB] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#1D4ED8]"
                  onClick={retryPlayback}
                  type="button"
                >
                  <RefreshCw size={16} />
                  {tr(language, 'Retry', 'পুনরায় চেষ্টা')}
                </button>
                {onRefreshLesson && (
                  <button
                    className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/45 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/10"
                    onClick={onRefreshLesson}
                    type="button"
                  >
                    {tr(language, 'Reload', 'রিলোড')}
                  </button>
                )}
                {slideItems.length > 0 && (
                  <button
                    className="inline-flex items-center gap-1.5 rounded-[10px] px-4 py-2 text-sm font-semibold text-sky-300 transition hover:bg-white/10"
                    onClick={() => openSlide(0)}
                    type="button"
                  >
                    <FileText size={16} />
                    {tr(
                      language,
                      'Read Lecture Slides & Notes',
                      'লেকচার স্লাইড ও নোটস পড়ুন',
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {activeStreamUrl && !error && !screenLocked && (
          <>
            {/* Top bar */}
            <div
              className={`absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-3 pb-8 pt-3 text-white transition-opacity duration-200 sm:px-4 sm:pt-4 ${
                controlsShown ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <div className="flex items-center gap-2.5 pr-[44%] sm:pr-48">
                {onBack && (
                  <button
                    aria-label={tr(language, 'Back', 'পেছনে')}
                    className="mb3-player-btn grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
                    onClick={() => {
                      if (isFullscreen) void toggleFullscreen()
                      else onBack()
                    }}
                    type="button"
                  >
                    <ArrowLeft size={18} />
                  </button>
                )}
                <p className="min-w-0 truncate text-[13px] font-bold leading-tight sm:text-[15px]">
                  {lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার')}
                </p>
              </div>
              <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:justify-end">
                {isFullscreen && (
                  <button
                    aria-label={tr(language, 'Lock screen', 'স্ক্রিন লক')}
                    className="mb3-player-chip inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1.5 text-[11px] font-bold transition hover:bg-white/25"
                    onClick={() => {
                      setScreenLocked(true)
                      setPanel(null)
                      setShowUnlockPill(true)
                      if (unlockTimerRef.current) window.clearTimeout(unlockTimerRef.current)
                      unlockTimerRef.current = window.setTimeout(
                        () => setShowUnlockPill(false),
                        3500,
                      )
                    }}
                    type="button"
                  >
                    <Lock size={14} />
                    <span className="hidden min-[420px]:inline">
                      {tr(language, 'Lock', 'লক')}
                    </span>
                  </button>
                )}
                <button
                  aria-label={tr(language, 'Aspect ratio', 'ভিডিও সাইজ')}
                  className="mb3-player-chip inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1.5 text-[11px] font-bold transition hover:bg-white/25"
                  onClick={cycleResizeMode}
                  type="button"
                >
                  <Proportions size={14} />
                  {resizeLabel}
                </button>
                <button
                  aria-expanded={panel === 'quality'}
                  aria-label={tr(language, 'Quality', 'কোয়ালিটি')}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold transition ${
                    panel === 'quality' ? 'bg-[#0284C7]' : 'bg-white/15 hover:bg-white/25'
                  }`}
                  onClick={() => {
                    setPanel(panel === 'quality' ? null : 'quality')
                    showControls()
                  }}
                  type="button"
                >
                  <MonitorPlay size={14} />
                  {qualityButtonLabel}
                </button>
                <button
                  aria-expanded={panel === 'speed'}
                  aria-label={tr(language, 'Playback speed', 'প্লেব্যাক স্পিড')}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold transition ${
                    panel === 'speed' ? 'bg-[#0284C7]' : 'bg-white/15 hover:bg-white/25'
                  }`}
                  onClick={() => {
                    setPanel(panel === 'speed' ? null : 'speed')
                    showControls()
                  }}
                  type="button"
                >
                  <Gauge size={14} />
                  {formatSpeed(speed)}
                </button>
                {pipSupported && (
                  <button
                    aria-label="PiP"
                    aria-pressed={isPip}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-bold transition ${
                      isPip ? 'bg-[#0284C7]' : 'bg-white/15 hover:bg-white/25'
                    }`}
                    onClick={() => void togglePip()}
                    type="button"
                  >
                    <PictureInPicture2 size={14} />
                    PiP
                  </button>
                )}
              </div>
            </div>

            {/* Centre transport */}
            {!audioOnly && (
              <div
                className={`absolute left-1/2 top-1/2 z-30 flex -translate-x-1/2 -translate-y-1/2 items-center gap-5 transition-opacity duration-200 sm:gap-9 ${
                  controlsShown ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  aria-label={tr(language, 'Rewind 10 seconds', '১০ সেকেন্ড পেছনে')}
                  className="mb3-player-btn grid h-12 w-12 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/65 sm:h-14 sm:w-14"
                  onClick={() => seekBy(-SEEK_STEP_SECONDS)}
                  type="button"
                >
                  <RotateCcw size={24} />
                </button>
                <button
                  aria-label={
                    playing
                      ? tr(language, 'Pause', 'পজ')
                      : tr(language, 'Play', 'প্লে')
                  }
                  className="mb3-player-btn mb3-player-btn-main grid h-16 w-16 place-items-center rounded-full bg-white text-slate-950 shadow-xl transition hover:scale-[1.04] sm:h-[72px] sm:w-[72px]"
                  onClick={() => void togglePlay()}
                  type="button"
                >
                  {playing ? (
                    <Pause size={34} />
                  ) : (
                    <Play className="ml-1" size={34} />
                  )}
                </button>
                <button
                  aria-label={tr(language, 'Forward 10 seconds', '১০ সেকেন্ড সামনে')}
                  className="mb3-player-btn grid h-12 w-12 place-items-center rounded-full bg-black/45 text-white backdrop-blur transition hover:bg-black/65 sm:h-14 sm:w-14"
                  onClick={() => seekBy(SEEK_STEP_SECONDS)}
                  type="button"
                >
                  <RotateCw size={24} />
                </button>
              </div>
            )}

            {/* Speed / quality panels */}
            {panel && (
              <div
                className="absolute inset-x-3 bottom-28 z-40 max-h-[68%] overflow-y-auto rounded-3xl border border-white/15 bg-slate-950/95 p-4 text-white shadow-2xl backdrop-blur sm:inset-x-auto sm:bottom-24 sm:right-4 sm:w-[24rem]"
                onPointerDown={(event) => event.stopPropagation()}
                role="dialog"
                aria-label={
                  panel === 'speed'
                    ? tr(language, 'Playback Speed', 'প্লেব্যাক স্পিড')
                    : tr(language, 'Video Quality', 'ভিডিও কোয়ালিটি')
                }
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-display text-base font-extrabold">
                      {panel === 'speed'
                        ? tr(language, 'Playback Speed', 'প্লেব্যাক স্পিড')
                        : tr(language, 'Video Quality', 'ভিডিও কোয়ালিটি')}
                    </p>
                    {panel === 'quality' && (
                      <p className="text-[11px] font-semibold text-white/60">
                        {tr(
                          language,
                          'Select streaming quality',
                          'স্ট্রিমিং কোয়ালিটি নির্বাচন করুন',
                        )}
                      </p>
                    )}
                  </div>
                  <button
                    aria-label={tr(language, 'Close', 'বন্ধ করুন')}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"
                    onClick={() => setPanel(null)}
                    type="button"
                  >
                    <X size={16} />
                  </button>
                </div>

                {panel === 'speed' ? (
                  <div>
                    <p className="mx-auto w-fit rounded-2xl border border-[#38BDF8]/30 bg-[#0284C7]/15 px-6 py-1.5 font-display text-3xl font-extrabold text-[#38BDF8]">
                      {speed.toFixed(2)}x
                    </p>
                    <div className="mt-3 grid grid-cols-4 gap-1.5">
                      {[-0.1, -0.05, 0.05, 0.1].map((delta) => (
                        <button
                          className="rounded-lg border border-white/20 px-1 py-1.5 text-[11px] font-bold transition hover:bg-white/10"
                          key={delta}
                          onClick={() => setSpeed(speed + delta)}
                          type="button"
                        >
                          {delta > 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)}
                        </button>
                      ))}
                    </div>
                    <input
                      aria-label={tr(language, 'Playback speed slider', 'প্লেব্যাক স্পিড স্লাইডার')}
                      className="mt-3 w-full accent-[#38BDF8]"
                      max={3}
                      min={0.25}
                      onChange={(event) => setSpeed(Number(event.target.value))}
                      step={0.05}
                      type="range"
                      value={speed}
                    />
                    <p className="mt-2 text-xs font-semibold text-white/60">
                      {tr(language, 'Presets:', 'দ্রুত নির্বাচন:')}
                    </p>
                    <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {SPEEDS.map((preset) => {
                        const selected = Math.abs(speed - preset) < 0.02
                        return (
                          <button
                            aria-pressed={selected}
                            className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                              selected
                                ? 'bg-[#0284C7] text-white'
                                : 'bg-white/10 text-white/85 hover:bg-white/20'
                            }`}
                            key={preset}
                            onClick={() => setSpeed(preset)}
                            type="button"
                          >
                            {preset}x
                          </button>
                        )
                      })}
                    </div>
                    <button
                      className="mt-4 w-full rounded-xl bg-[#0284C7] py-2.5 text-sm font-bold transition hover:bg-[#0369A1]"
                      onClick={() => setPanel(null)}
                      type="button"
                    >
                      {tr(language, 'Done', 'সম্পন্ন')}
                    </button>
                  </div>
                ) : qualities.length === 0 ? (
                  <p className="rounded-2xl bg-white/5 p-3 text-sm text-white/75">
                    {tr(
                      language,
                      'Auto quality active (or only one stream available)',
                      'অটো রেজোলিউশন চলছে (বা একটিই কোয়ালিটি রয়েছে)',
                    )}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <button
                      aria-pressed={selectedQualityId === 'auto'}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
                        selectedQualityId === 'auto'
                          ? 'border-[#38BDF8] bg-[#0284C7]/15'
                          : 'border-white/10 bg-white/5 hover:bg-white/10'
                      }`}
                      onClick={() => selectQuality(null)}
                      type="button"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold">
                            {tr(language, 'Auto', 'অটো')}
                          </span>
                          <span className="rounded-md bg-[#0284C7] px-1.5 py-0.5 text-[10px] font-extrabold">
                            AUTO
                          </span>
                          {selectedQualityId === 'auto' && currentAutoQuality && (
                            <span className="text-[11px] font-bold text-[#38BDF8]">
                              {currentAutoQuality.label}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-white/60">
                          {tr(
                            language,
                            'Best quality for your network',
                            'ইন্টারনেট স্পিড অনুযায়ী সেরা রেজুলেশন',
                          )}
                        </span>
                      </span>
                      {selectedQualityId === 'auto' && (
                        <Check className="shrink-0 text-[#38BDF8]" size={18} />
                      )}
                    </button>
                    {qualities.map((quality) => {
                      const selected = selectedQualityId === quality.id
                      return (
                        <button
                          aria-pressed={selected}
                          className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${
                            selected
                              ? 'border-[#38BDF8] bg-[#0284C7]/15'
                              : 'border-white/10 bg-white/5 hover:bg-white/10'
                          }`}
                          key={quality.id}
                          onClick={() => selectQuality(quality)}
                          type="button"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold">
                                {quality.label}
                              </span>
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                                  selected
                                    ? 'bg-[#0284C7] text-white'
                                    : 'bg-[#0284C7]/20 text-[#38BDF8]'
                                }`}
                              >
                                {quality.badge}
                              </span>
                              {selected && (
                                <span className="rounded-md bg-[#0284C7]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#38BDF8]">
                                  {tr(language, 'Active', 'সক্রিয়')}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-white/60">
                              {qualitySubtitle(quality, language)}
                            </span>
                          </span>
                          {selected && (
                            <Check className="shrink-0 text-[#38BDF8]" size={18} />
                          )}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Bottom bar */}
            <div
              className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-3 pt-10 text-white transition-opacity duration-200 sm:px-4 sm:pb-4 ${
                controlsShown ? 'opacity-100' : 'pointer-events-none opacity-0'
              }`}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {resumeText && (
                <div className="mx-auto mb-2 flex w-fit max-w-full items-center gap-2 rounded-full border border-[#38BDF8]/80 bg-[#07152B]/95 py-1.5 pl-3.5 pr-1.5 text-xs font-medium shadow-lg">
                  <span className="truncate">{resumeText}</span>
                  <button
                    className="shrink-0 rounded-[10px] bg-[#0284C7]/40 px-2.5 py-1 text-[11px] font-bold transition hover:bg-[#0284C7]/60"
                    onClick={() => void restartFromBeginning()}
                    type="button"
                  >
                    {tr(language, '↺ Restart', '↺ শুরু থেকে')}
                  </button>
                </div>
              )}
              {seekPreview !== null && (
                <div className="mx-auto mb-1.5 w-fit rounded-xl border border-[#38BDF8] bg-[#0F172A]/95 px-3 py-1 text-[13px] font-bold shadow-lg">
                  {formatTime(seekPreview, language)} / {formatTime(duration, language)}
                </div>
              )}
              <div className="relative flex h-8 items-center">
                <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-white/20">
                  <div
                    className="absolute inset-y-0 left-0 bg-[#38BDF8]/55"
                    style={{ width: `${bufferedFraction * 100}%` }}
                  />
                  <div
                    className="absolute inset-y-0 left-0 bg-[#38BDF8]"
                    style={{ width: `${playedFraction * 100}%` }}
                  />
                </div>
                <input
                  aria-label={tr(language, 'Seek', 'ভিডিওর অবস্থান')}
                  className="relative w-full accent-[#38BDF8]"
                  max={duration || 0}
                  min={0}
                  onBlur={() => {
                    if (seekPreviewRef.current !== null) {
                      seekTo(seekPreviewRef.current)
                      setSeekPreview(null)
                    }
                  }}
                  onChange={(event) => setSeekPreview(Number(event.target.value))}
                  onKeyUp={(event) => {
                    seekTo(Number(event.currentTarget.value))
                    setSeekPreview(null)
                  }}
                  onPointerUp={(event) => {
                    seekTo(Number(event.currentTarget.value))
                    setSeekPreview(null)
                  }}
                  step={0.1}
                  type="range"
                  value={Math.min(displayTime, duration || displayTime)}
                />
              </div>
              <div className="mt-1 flex items-center gap-1.5 sm:gap-2">
                <span className="hidden items-center gap-1.5 sm:flex">
                  <button
                    aria-label={
                      playing
                        ? tr(language, 'Pause', 'পজ')
                        : tr(language, 'Play', 'প্লে')
                    }
                    className="grid h-10 w-10 place-items-center rounded-full bg-white text-slate-950 transition hover:scale-[1.04]"
                    onClick={() => void togglePlay()}
                    type="button"
                  >
                    {playing ? <Pause size={19} /> : <Play className="ml-0.5" size={19} />}
                  </button>
                  <button
                    aria-label={tr(language, 'Rewind 10 seconds', '১০ সেকেন্ড পেছনে')}
                    className="grid h-10 w-10 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
                    onClick={() => seekBy(-SEEK_STEP_SECONDS)}
                    type="button"
                  >
                    <RotateCcw size={18} />
                  </button>
                  <button
                    aria-label={tr(language, 'Forward 10 seconds', '১০ সেকেন্ড সামনে')}
                    className="grid h-10 w-10 place-items-center rounded-full bg-white/15 transition hover:bg-white/25"
                    onClick={() => seekBy(SEEK_STEP_SECONDS)}
                    type="button"
                  >
                    <RotateCw size={18} />
                  </button>
                </span>
                <span className="whitespace-nowrap text-xs font-semibold sm:text-sm sm:font-bold">
                  {formatTime(displayTime, language)} / {formatTime(duration, language)}
                </span>
                <span className="flex-1" />
                {currentTime > 15 && (
                  <button
                    aria-label={tr(language, 'Restart from beginning', 'শুরু থেকে দেখুন')}
                    className="hidden items-center gap-1 rounded-lg bg-white/15 px-2 py-1.5 text-[10px] font-bold transition hover:bg-white/25 min-[420px]:inline-flex"
                    onClick={() => void restartFromBeginning()}
                    type="button"
                  >
                    <RotateCcw size={13} />
                    {tr(language, 'Restart', 'শুরু থেকে')}
                  </button>
                )}
                <button
                  aria-label={
                    muted
                      ? tr(language, 'Unmute', 'সাউন্ড অন করুন')
                      : tr(language, 'Mute', 'সাউন্ড অফ করুন')
                  }
                  aria-pressed={muted}
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition sm:h-10 sm:w-10 ${
                    muted ? 'bg-red-500/85' : 'bg-white/15 hover:bg-white/25'
                  }`}
                  onClick={toggleMute}
                  type="button"
                >
                  {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </button>
                <input
                  aria-label={tr(language, 'Volume', 'ভলিউম')}
                  className="hidden w-20 accent-[#38BDF8] lg:block"
                  max={1}
                  min={0}
                  onChange={(event) => applyVolume(Number(event.target.value))}
                  step={0.05}
                  type="range"
                  value={muted ? 0 : volume}
                />
                <button
                  aria-label={
                    audioOnly
                      ? tr(language, 'Back to video mode', 'ভিডিও মোডে ফিরুন')
                      : tr(language, 'Audio-only mode', 'শুধুমাত্র অডিও শুনুন')
                  }
                  aria-pressed={audioOnly}
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition sm:h-10 sm:w-10 ${
                    audioOnly ? 'bg-[#0284C7] text-white' : 'bg-white/15 hover:bg-white/25'
                  }`}
                  onClick={toggleAudioOnly}
                  type="button"
                >
                  <Headphones size={18} />
                </button>
                <button
                  aria-label={
                    isFullscreen
                      ? tr(language, 'Exit fullscreen', 'ছোট স্ক্রিন')
                      : tr(language, 'Fullscreen', 'বড় স্ক্রিন')
                  }
                  aria-pressed={isFullscreen}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 transition hover:bg-white/25 sm:h-10 sm:w-10"
                  onClick={() => void toggleFullscreen()}
                  type="button"
                >
                  {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                </button>
              </div>
            </div>
          </>
        )}

        {manualZoom > 1.05 && !screenLocked && (
          <button
            className="absolute bottom-24 right-3 z-40 rounded-full bg-black/75 px-3 py-1.5 text-[11px] font-bold text-white shadow-lg sm:bottom-28"
            onClick={() => setManualZoom(1)}
            type="button"
          >
            {tr(language, `Zoom ${Math.round(manualZoom * 100)}% (Reset)`, `জুম ${toLocalizedDigits(Math.round(manualZoom * 100), language)}% (রিসেট)`)}
          </button>
        )}

        {toast && (
          <div className="pointer-events-none absolute bottom-24 left-1/2 z-40 w-max max-w-[92%] -translate-x-1/2 rounded-full bg-black/85 px-4 py-2 text-center text-xs font-bold text-white shadow-lg sm:bottom-28">
            {toast}
          </div>
        )}
      </div>

      <div className="surface rounded-[1.5rem] p-4 shadow-sm sm:rounded-[2rem] sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-[#14B8A6] px-3 py-1 text-xs font-bold text-white">
            {subjectName?.trim() || tr(language, 'Subject', 'বিষয়')}
          </span>
          {teacher && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-500/10 py-0.5 pl-0.5 pr-3 text-[13px] font-medium">
              {teacherAvatar && /^https?:\/\//.test(teacherAvatar) ? (
                <img decoding="async" alt="" className="h-6 w-6 rounded-full object-cover" src={teacherAvatar} />
              ) : (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-sky-500/15 text-[#2563EB]">
                  <BookOpen size={14} />
                </span>
              )}
              {teacherName}
            </span>
          )}
        </div>
        <div className="mt-3 flex items-start gap-3">
          <h3 className="font-display min-w-0 flex-1 text-xl font-extrabold leading-snug sm:text-2xl">
            {lesson.title ?? tr(language, 'Class Lecture', 'ক্লাস লেকচার')}
          </h3>
          <div className="flex shrink-0 items-center gap-2">
            {canDownloadVideo && Boolean(videoUrl) && (
              <button
                aria-label={tr(language, 'Video link', 'ভিডিও লিংক')}
                aria-pressed={showVideoLink}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-500/12 text-sky-600 transition hover:bg-sky-500/20 dark:text-sky-400"
                onClick={() => setShowVideoLink((value) => !value)}
                title={tr(language, 'Video link', 'ভিডিও লিংক')}
                type="button"
              >
                <Link2 size={20} />
              </button>
            )}
            {canDownloadVideo && Boolean(videoUrl) && (
              <button
                aria-label={tr(language, 'Download video', 'ভিডিও ডাউনলোড করুন')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-500/12 text-emerald-600 transition hover:bg-emerald-500/20 dark:text-emerald-400"
                onClick={handleVideoDownload}
                title={tr(language, 'Download video', 'ভিডিও ডাউনলোড করুন')}
                type="button"
              >
                <Download size={20} />
              </button>
            )}
            <button
              aria-label={isSaved ? tr(language, 'Remove bookmark', 'সংরক্ষণ থেকে সরান') : tr(language, 'Save class', 'ক্লাস সংরক্ষণ করুন')}
              aria-pressed={isSaved}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition ${isSaved ? 'bg-amber-500/15 text-amber-500' : 'bg-sky-500/10 text-[#0284C7] hover:bg-sky-500/15'}`}
              onClick={() => void toggleSaveClass()}
              type="button"
            >
              {isSaved ? <Bookmark className="fill-amber-500" size={21} /> : <Bookmark size={21} />}
            </button>
          </div>
        </div>
        {canDownloadVideo && showVideoLink && videoUrl && (
          <div className="mt-3 flex items-center gap-2">
            <input
              aria-label={tr(language, 'Direct video link', 'সরাসরি ভিডিও লিংক')}
              className="min-w-0 flex-1 rounded-xl border border-slate-500/20 bg-slate-500/5 px-3 py-2.5 text-xs outline-none"
              onFocus={(event) => event.target.select()}
              readOnly
              value={videoUrl}
            />
            <button
              className="shrink-0 rounded-xl bg-sky-600 px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-sky-500"
              onClick={() => {
                void navigator.clipboard
                  .writeText(videoUrl)
                  .then(() =>
                    setDownloadHint(
                      tr(language, 'Video link copied!', 'ভিডিও লিংক কপি করা হয়েছে!'),
                    ),
                  )
                  .catch(() => setDownloadHint(videoUrl))
              }}
              type="button"
            >
              {tr(language, 'Copy', 'কপি')}
            </button>
          </div>
        )}
        {downloadHint && (
          <p className="mt-2 rounded-xl bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300" role="status">
            {downloadHint}
          </p>
        )}
        <p className="muted mt-2 flex items-center gap-1.5 text-[13px] font-medium">
          <CalendarClock className="shrink-0" size={15} />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {formatBanglaDateTime(lessonDateRaw, language)}
          </span>
        </p>
        {saveMessage && (
          <p className="mt-3 rounded-2xl bg-sky-500/10 px-4 py-2 text-sm font-bold text-[#0369A1] dark:text-sky-300">{saveMessage}</p>
        )}
      </div>

      {/* Class Topics accordion (Android LessonDetailComponents) */}
      <div className="overflow-hidden rounded-2xl border border-[#DCEAFE] bg-[#F1F7FF] dark:border-sky-500/20 dark:bg-sky-500/10">
        <button
          aria-expanded={topicsExpanded}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left"
          onClick={() => setTopicsExpanded((v) => !v)}
          type="button"
        >
          <span className="text-[15px] font-bold text-[#2563EB] dark:text-sky-300">
            {tr(language, 'Class Topics', 'ক্লাসের বিষয়বস্তু')}
          </span>
          <ChevronDown className={`text-[#2563EB] transition-transform dark:text-sky-300 ${topicsExpanded ? 'rotate-180' : ''}`} size={20} />
        </button>
        {topicsExpanded && (
          <div className="border-t border-[#BFDBFE]/50 px-4 py-3 dark:border-sky-500/20">
            {(topicTitles.length ? topicTitles : [lesson.title?.trim() || tr(language, 'All key topics of this class are included', 'এই ক্লাসের সকল মূল আলোচ্য বিষয় অন্তর্ভুক্ত রয়েছে')]).map((title, index) => (
              <p className="flex gap-2 py-1 text-sm font-medium leading-5 text-[#1E293B] dark:text-slate-100" key={`${title}-${index}`}>
                <span className="font-bold text-[#E11D48]">✦</span>
                <span className="min-w-0">{title}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      <div>
        <h4 className="font-display mb-3 text-base font-extrabold sm:text-lg">
          {tr(language, 'Class Resources', 'ক্লাস রিসোর্সেস')}
        </h4>
        <div className="surface rounded-[1.5rem] p-4 shadow-sm sm:rounded-[2rem] sm:p-5">
          {slideItems.length > 0 ? (
            <div className="space-y-1">
              {slideItems.map((item, index) => (
                <button
                  className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left transition hover:bg-sky-500/10 ${index > 0 ? 'border-t border-slate-500/10' : ''}`}
                  key={`${item.url}-${index}`}
                  onClick={() => openSlide(index)}
                  type="button"
                >
                  {index === 0 ? (
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EBF3FE] text-[#2563EB] dark:bg-sky-500/15">
                      <Presentation size={24} />
                    </span>
                  ) : (
                    <FileText className="shrink-0 text-[#E11D48]" size={20} />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-bold">
                      {index === 0 ? tr(language, 'Lecture Slide', 'লেকচার স্লাইড') : item.title}
                    </span>
                    {index === 0 && (
                      <span className="muted block truncate text-sm">
                        {item.title && item.title !== tr(language, 'Lecture Slide', 'লেকচার স্লাইড')
                          ? item.title
                          : tr(language, 'View PDF slides & notes', 'পিডিএফ স্লাইড ও নোটস পড়ুন')}
                      </span>
                    )}
                  </span>
                  <ChevronRight className="shrink-0 text-slate-400" size={index === 0 ? 18 : 15} />
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-3 p-1">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-500/10 text-slate-400">
                <Presentation size={24} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">{tr(language, 'Lecture Slide', 'লেকচার স্লাইড')}</span>
                <span className="muted block text-sm">
                  {tr(language, 'Slides for this class will be uploaded soon', 'এই ক্লাসের স্লাইড শীঘ্রই আপলোড করা হবে')}
                </span>
              </span>
              <button
                aria-label={tr(language, 'Refresh', 'রিফ্রেশ')}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sky-500/10 text-[#0284C7] transition hover:bg-sky-500/15 disabled:opacity-60"
                disabled={slideRefreshing}
                onClick={() => {
                  if (slideRefreshing) return
                  setSlideRefreshing(true)
                  showToast(tr(language, 'Checking for slide updates...', 'স্লাইড আপডেট চেক করা হচ্ছে...'))
                  onRefreshLesson?.()
                  window.setTimeout(() => setSlideRefreshing(false), 1500)
                }}
                type="button"
              >
                <RefreshCw className={slideRefreshing ? 'animate-spin' : ''} size={18} />
              </button>
            </div>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button
            className="surface flex items-center gap-2.5 rounded-2xl p-3.5 text-left text-[13px] font-bold shadow-sm transition hover:-translate-y-0.5"
            onClick={() => setNotesMode(notesMode === 'chapter' ? null : 'chapter')}
            type="button"
          >
            <BookOpen className="shrink-0 text-[#D97706]" size={22} />
            {tr(language, 'Chapter Notes', 'চ্যাপ্টার রিসোর্স')}
          </button>
          <button
            className="surface flex items-center gap-2.5 rounded-2xl p-3.5 text-left text-[13px] font-bold shadow-sm transition hover:-translate-y-0.5"
            onClick={() => setNotesMode(notesMode === 'subject' ? null : 'subject')}
            type="button"
          >
            <LibraryBig className="shrink-0 text-[#059669]" size={22} />
            {tr(language, 'Subject Notes', 'সাবজেক্ট রিসোর্স')}
          </button>
        </div>
        {notesMode && subjectCode && (
          <div className="mt-3">
            <Suspense fallback={<div className="surface rounded-[2rem] p-8 text-center font-bold">{tr(language, 'Loading smart notes…', 'স্মার্ট নোট লোড হচ্ছে…')}</div>}>
              <SmartNotesPanel
                chapterId={chapterId ?? lesson.chapter_id ?? ''}
                chapterName={chapterName ?? lesson.chapter_name}
                initialTab={notesMode}
                key={notesMode}
                phaseId={phaseId}
                programId={programId}
                subjectCode={subjectCode}
                subjectTitle={subjectName || subjectCode}
              />
            </Suspense>
          </div>
        )}
      </div>

      {topicVideos.some(topicHasValidVideo) && (
        <div>
          <h4 className="font-display mb-4 text-lg font-extrabold sm:text-xl">
            {tr(language, 'Animated Lessons', 'অ্যানিমেটেড লেসন')} 
            {toLocalizedDigits(topicVideos.filter(topicHasValidVideo).length, language)})
          </h4>
          {activeTopic &&
            (() => {
              const video = activeTopic.videos?.data?.find((item) =>
                item.playback_url?.trim(),
              )
              return video?.playback_url ? (
                <div className="mb-4 overflow-hidden rounded-[1.25rem] bg-black sm:rounded-[1.5rem]">
                  <TopicVideoPlayer url={video.playback_url} />
                  <p className="p-4 font-extrabold text-white">
                    {activeTopic.name ?? tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন')}
                  </p>
                </div>
              ) : null
            })()}
          <div className="grid gap-4 sm:grid-cols-2">
            {topicVideos.filter(topicHasValidVideo).map((topic, index) => {
              const video = topic.videos?.data?.find((item) =>
                item.playback_url?.trim(),
              )
              return (
                <article
                  className="surface overflow-hidden rounded-[1.25rem] shadow-sm sm:rounded-[1.5rem]"
                  key={topic.id ?? index}
                >
                  {video?.video_thumbnail_url?.[0] && (
                    <img
                      alt=""
                      className="h-36 w-full object-cover sm:h-40"
                      loading="lazy"
                      src={video.video_thumbnail_url[0]}
                    />
                  )}
                  <div className="p-4">
                    <h5 className="font-extrabold leading-snug">
                      {topic.no != null
                        ? `${toLocalizedDigits(topic.no, language)}. `
                        : ''}
                      {topic.name ?? tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন')}
                    </h5>
                    {topic.description && (
                      <p className="muted mt-1 line-clamp-2 text-sm">
                        {topic.description}
                      </p>
                    )}
                    {video?.playback_url && (
                      <button
                        className="mt-3 inline-flex items-center gap-2 font-extrabold text-[#0284C7]"
                        onClick={() => {
                          wantPlayRef.current = false
                          videoRef.current?.pause()
                          setActiveTopic(topic)
                        }}
                        type="button"
                      >
                        <Play size={17} />
                        {tr(language, 'Animated Lesson', 'অ্যানিমেটেড লেসন')}
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}
      {activeSlideIndex !== null && slideItems.length > 0 && (
        <SlideViewerDialog
          initialIndex={activeSlideIndex}
          items={slideItems}
          onClose={() => setActiveSlideIndex(null)}
          onIndexChange={setActiveSlideIndex}
          title={tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)')}
          watermark={watermark}
        />
      )}
    </div>
  )
}

// Animated lessons repeat (Android REPEAT_MODE_ONE for ANIMATED) and use
// the same ShikhoPlayerManager HLS configuration / bounded recovery.
function TopicVideoPlayer({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    let hls: Hls | null = null
    let cancelled = false
    let networkRecoveries = 0
    let mediaRecoveries = 0
    if (isHlsUrl(url) && Hls.isSupported()) {
      hls = createHls()
      hls.loadSource(proxiedStreamUrl(url))
      hls.attachMedia(video)
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || cancelled || !hls) return
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 1) {
          networkRecoveries += 1
          hls.startLoad(video.currentTime)
        } else if (
          data.type === Hls.ErrorTypes.MEDIA_ERROR &&
          mediaRecoveries < 1
        ) {
          mediaRecoveries += 1
          hls.recoverMediaError()
        }
      })
    } else {
      video.src = proxiedStreamUrl(url)
      video.load()
    }
    void video.play().catch(() => undefined)
    return () => {
      cancelled = true
      hls?.destroy()
      video.removeAttribute('src')
      video.load()
    }
  }, [url])
  return (
    <video
      className="aspect-video w-full bg-black"
      controls
      loop
      playsInline
      preload="auto"
      ref={ref}
    />
  )
}
