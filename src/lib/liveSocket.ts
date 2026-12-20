// Ported from MaxBirdN liveclass/LiveClassWebSocketManager.kt (student socket
// only). Excluded by design: teacher-identity socket, teacher role token,
// profile-name spoofing and auto-poll correct-answer submission.
// Default canViewProfiles=false: only teacher/announcement + own messages are
// kept, and sending is blocked unless a server-verified permission prop is
// passed in by the caller (never from localStorage).

import {
  fetchLiveWsEndpoint,
  isPollLive,
  type LiveChatMessage,
  type LiveChatTargetRole,
  type LivePollItem,
  type LivePollLeaderboardEntry,
  type LivePollQuestion,
  type LivePollUserResponse,
} from './liveClass'

export interface LiveSocketState {
  connected: boolean
  error: string | null
  masterUrl: string | null
  candidateUrls: string[]
  viewerCount: number
  teacherName: string
  roomTitle: string
  chatEnabled: boolean
  chatStateUpdatedBy: string
  handRaised: boolean
  raisedHandsCount: number
  messages: LiveChatMessage[]
  pinnedMessage: LiveChatMessage | null
  activePoll: LivePollItem | null
  previousPolls: LivePollItem[]
  pollLeaderboard: Record<string, LivePollLeaderboardEntry[]>
  currentPeerId: string
  currentUserId: string
}

type JsonRecord = Record<string, unknown>

interface RpcMeta {
  method: string
  pollId?: string
  extra?: string
  fallbackPayload?: string
  secondFallbackPayload?: string
}

const DEFAULT_WS_URL = 'wss://prod-in3.100ms.live/v2/ws'
const MAX_RECONNECT_ATTEMPTS = 5

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : null
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

function num(value: unknown, fallback = 0): number {
  // org.json optInt/optLong/optDouble(key, fallback): a missing/null/blank or
  // non-numeric value yields the fallback, never 0. Numeric strings parse.
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim())
    return Number.isFinite(parsed) ? parsed : fallback
  }
  return fallback
}

function bool(value: unknown, fallback = false): boolean {
  // org.json optBoolean(key, fallback) also accepts "true"/"false" strings.
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    if (value.toLowerCase() === 'true') return true
    if (value.toLowerCase() === 'false') return false
  }
  return fallback
}

function nonBlank(value: unknown): string {
  const text = str(value)
  return text.trim() ? text : ''
}

/** Kotlin/Java String.hashCode(), used by Android's chat dedup id. */
function javaHashCode(text: string): number {
  let hash = 0
  for (let i = 0; i < text.length; i += 1) {
    hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0
  }
  return hash
}

/** Android poll sort key: pollId.toLongOrNull() ?: createdAt. */
function pollSortKey(poll: LivePollItem): number {
  return /^[+-]?\d+$/.test(poll.pollId) ? Number(poll.pollId) : poll.createdAt
}

function parseMaybeJson(value: unknown): JsonRecord | null {
  const record = asRecord(value)
  if (record) return record
  if (typeof value === 'string' && value.trim().startsWith('{')) {
    try {
      return asRecord(JSON.parse(value))
    } catch {
      return null
    }
  }
  return null
}

function emptyPoll(pollId: string, title = pollId): LivePollItem {
  return {
    pollId,
    title,
    state: 'stopped',
    type: 'quiz',
    createdBy: '',
    startedBy: '',
    stoppedBy: '',
    teacherName: '',
    roomId: '',
    sessionId: '',
    anonymous: false,
    visibility: true,
    locked: true,
    mode: '',
    createdAt: 0,
    startedAt: 0,
    stoppedAt: 0,
    updatedAt: 0,
    durationSeconds: 0,
    questionsCount: 1,
    questions: [],
    userResponse: null,
    leaderboard: [],
    totalResponses: 0,
    votedUsers: 0,
    maxUsers: 0,
    totalUsers: 0,
    correctUsers: 0,
    avgTimeMs: 0,
    avgScore: 0,
  }
}

export class LiveClassSocket {
  private token: string
  private studentName: string
  private canViewProfiles: boolean
  private readonly language: 'bn' | 'en'
  private socket: WebSocket | null = null
  private listeners = new Set<(state: LiveSocketState) => void>()
  private shouldAutoReconnect = false
  private reconnectAttempts = 0
  private reconnectTimer: number | null = null
  private hlsWatcherTimer: number | null = null
  private handRaisedAt = 0
  private subscribedToBroadcastGroups = false
  private subscribedToTeacherGroup = false
  private currentPeerRole = 'viewer-near-realtime'
  private pendingRpc = new Map<string, RpcMeta>()
  private pendingChatCallbacks = new Map<string, (success: boolean) => void>()
  private peerNames = new Map<string, string>()
  private peerRoles = new Map<string, string>()
  private studentClientPeerIds = new Set<string>()
  private recentlySentClientMsgIds = new Map<string, number>()
  private processedIncomingMsgIds = new Map<string, number>()
  private teacherPeerId = ''
  private teacherUserId = ''
  private state: LiveSocketState

  constructor(options: {
    token: string
    studentName: string
    canViewProfiles?: boolean
    language?: 'bn' | 'en'
  }) {
    this.token = options.token
    this.studentName = options.studentName.trim()
    this.canViewProfiles = options.canViewProfiles === true
    this.language = options.language ?? 'bn'
    const jwt = this.parseJwtPayload(options.token)
    // Android: optString("user_id").ifBlank { optString("sub") }
    const userId = nonBlank(jwt?.user_id) || str(jwt?.sub)
    const role = str(jwt?.role).trim()
    if (role && role.toLowerCase() !== 'null') this.currentPeerRole = role
    this.state = {
      connected: false,
      error: null,
      masterUrl: null,
      candidateUrls: [],
      viewerCount: 0,
      teacherName: '',
      roomTitle: '',
      chatEnabled: true,
      chatStateUpdatedBy: '',
      handRaised: false,
      raisedHandsCount: 0,
      messages: [],
      pinnedMessage: null,
      activePoll: null,
      previousPolls: [],
      pollLeaderboard: {},
      currentPeerId: crypto.randomUUID(),
      currentUserId: userId,
    }
    this.studentClientPeerIds.add(this.state.currentPeerId)
    if (this.studentName) {
      this.peerNames.set(this.state.currentPeerId, this.studentName)
      if (userId) this.peerNames.set(userId, this.studentName)
    }
  }

  subscribe(listener: (state: LiveSocketState) => void): () => void {
    this.listeners.add(listener)
    listener(this.snapshot())
    return () => this.listeners.delete(listener)
  }

  getState(): LiveSocketState {
    return this.snapshot()
  }

  private snapshot(): LiveSocketState {
    return {
      ...this.state,
      candidateUrls: [...this.state.candidateUrls],
      messages: [...this.state.messages],
      previousPolls: [...this.state.previousPolls],
      pollLeaderboard: { ...this.state.pollLeaderboard },
    }
  }

  private emit(patch: Partial<LiveSocketState> = {}): void {
    this.state = { ...this.state, ...patch }
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }

  private tr(en: string, bn: string): string {
    return this.language === 'bn' ? bn : en
  }

  private parseJwtPayload(token: string): JsonRecord | null {
    try {
      const part = token.split('.')[1]
      if (!part) return null
      const normalized = part.replaceAll('-', '+').replaceAll('_', '/')
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
      return asRecord(JSON.parse(atob(padded)))
    } catch {
      return null
    }
  }

  private buildUserAgentV2(): string {
    const platform = (navigator.platform || 'web').replaceAll(',', '').replaceAll(' ', '_')
    const browser = /Edg\//.test(navigator.userAgent)
      ? 'edge'
      : /Chrome\//.test(navigator.userAgent)
        ? 'chrome'
        : /Firefox\//.test(navigator.userAgent)
          ? 'firefox'
          : /Safari\//.test(navigator.userAgent)
            ? 'safari'
            : 'browser'
    return `os:web,os_version:${platform},sdk:web,sdk_version:2.5,device_model:${browser},env:prod,is_prebuilt:false`
  }

  connect(): void {
    if (!this.token.trim()) return
    const role = this.currentPeerRole.toLowerCase()
    if (
      role === 'teacher' ||
      role.includes('host') ||
      role.includes('instructor') ||
      role.includes('moderator')
    ) {
      this.emit({
        connected: false,
        error: this.tr(
          'Failed to fetch live class token',
          'লাইভ ক্লাস টোকেন সংগ্রহে ত্রুটি হয়েছে',
        ),
      })
      return
    }
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    try {
      this.socket?.close(1000, 'Joining Live Class')
    } catch {
      // Socket already closed.
    }
    this.socket = null
    this.shouldAutoReconnect = true
    this.reconnectAttempts = 0
    this.subscribedToBroadcastGroups = false
    this.subscribedToTeacherGroup = false
    void this.openSocket()
  }

  /**
   * Android setCanViewAllMessages(), student-socket parts only: gaining the
   * permission joins the teacher/admin broadcast groups; losing it leaves the
   * teacher group and purges non-teacher, non-own messages immediately.
   */
  setCanViewProfiles(allowed: boolean): void {
    const previous = this.canViewProfiles
    this.canViewProfiles = allowed
    if (allowed) {
      if (
        this.socket?.readyState === WebSocket.OPEN &&
        this.state.connected &&
        !this.subscribedToTeacherGroup
      ) {
        this.subscribedToTeacherGroup = true
        this.sendRpc('group-join', { name: 'teacher' }, { extra: 'teacher' })
        this.sendRpc('group-join', { name: 'admin' }, { extra: 'admin' })
      }
    } else if (previous || this.subscribedToTeacherGroup) {
      if (
        this.socket?.readyState === WebSocket.OPEN &&
        this.state.connected &&
        this.subscribedToTeacherGroup
      ) {
        this.sendRpc(
          'group-leave',
          { name: 'teacher', version: '1.0' },
          { extra: 'teacher' },
        )
      }
      this.subscribedToTeacherGroup = false
      const filtered = this.state.messages.filter(
        (message) => message.isTeacher || message.isMine,
      )
      if (filtered.length !== this.state.messages.length) {
        this.emit({ messages: filtered })
      }
    }
  }

  disconnect(): void {
    this.shouldAutoReconnect = false
    this.reconnectAttempts = 0
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.stopHlsWatcher()
    try {
      this.socket?.close(1000, 'Leaving Live Class')
    } catch {
      // Socket already closed.
    }
    this.socket = null
    for (const callback of this.pendingChatCallbacks.values()) callback(false)
    this.pendingChatCallbacks.clear()
    this.pendingRpc.clear()
    this.recentlySentClientMsgIds.clear()
    this.processedIncomingMsgIds.clear()
    this.studentClientPeerIds.clear()
    this.emit({
      connected: false,
      masterUrl: null,
      candidateUrls: [],
      viewerCount: 0,
      error: null,
    })
  }

  setMasterUrl(url: string, viewers = 1): void {
    if (!url.trim()) return
    this.emit({
      masterUrl: url,
      viewerCount: this.state.viewerCount > 0 ? this.state.viewerCount : Math.max(1, viewers),
      connected: true,
      error: null,
    })
    this.startHlsWatcher(url)
  }

  addCandidateUrls(urls: string[]): void {
    // Android: filter { it.isNotBlank() && !it.equals("null", ignoreCase = true) }
    const merged = [
      ...this.state.candidateUrls,
      ...urls.filter((url) => url.trim() && url.toLowerCase() !== 'null'),
    ]
    this.emit({ candidateUrls: [...new Set(merged)] })
  }

  private async openSocket(): Promise<void> {
    this.subscribedToBroadcastGroups = false
    this.subscribedToTeacherGroup = false
    const userAgentV2 = this.buildUserAgentV2()
    let endpoint = DEFAULT_WS_URL
    try {
      endpoint = await fetchLiveWsEndpoint(this.token, userAgentV2)
    } catch {
      endpoint = DEFAULT_WS_URL
    }
    if (!this.shouldAutoReconnect) return
    const separator = endpoint.includes('?') ? '&' : '?'
    const wsUrl =
      `${endpoint}${separator}peer=${encodeURIComponent(this.state.currentPeerId)}` +
      `&token=${encodeURIComponent(this.token)}` +
      `&user_agent_v2=${encodeURIComponent(userAgentV2)}` +
      '&protocol_version=2.5&protocol_spec=20240720'
    const socket = new WebSocket(wsUrl)
    this.socket = socket

    socket.onopen = () => {
      this.reconnectAttempts = 0
      this.emit({ connected: true, error: null })
      const effectiveName = this.studentName.trim() || 'Student'
      const data: JsonRecord = {
        isBRBOn: false,
        name: effectiveName,
        isStudentClient: true,
      }
      if (this.state.handRaised && this.handRaisedAt > 0) data.handRaisedAt = this.handRaisedAt
      this.sendRpc('join', {
        name: effectiveName,
        data: JSON.stringify(data),
        disableVidAutoSub: true,
        simulcast: true,
      })
    }
    socket.onmessage = (event) => {
      if (typeof event.data === 'string') this.handleMessage(event.data)
    }
    socket.onerror = () => {
      // onclose follows and owns reconnect/error state.
    }
    socket.onclose = (event) => {
      if (this.socket === socket) this.socket = null
      this.emit({ connected: false })
      // Android reconnects only from OkHttp onFailure (transport failure);
      // a server close frame (onClosed) just marks disconnected. In the
      // browser, transport failure surfaces as abnormal closure 1006.
      if (!this.shouldAutoReconnect || event.code !== 1006) return
      if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS && this.token.trim()) {
        const attempt = ++this.reconnectAttempts
        const backoffMs = Math.min(1500 * attempt, 8000)
        if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer)
        this.reconnectTimer = window.setTimeout(() => {
          if (this.shouldAutoReconnect) void this.openSocket()
        }, backoffMs)
      } else if (!this.state.masterUrl) {
        this.emit({
          error: this.tr(
            'Disconnected from live server',
            'লাইভ সার্ভারের সাথে সংযোগ বিচ্ছিন্ন হয়েছে',
          ),
        })
      }
    }
  }

  private sendRpc(method: string, params: JsonRecord, meta: Partial<RpcMeta> = {}): string | null {
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) return null
    const id = crypto.randomUUID()
    this.pendingRpc.set(id, { method, ...meta })
    socket.send(JSON.stringify({ id, method, params, jsonrpc: '2.0' }))
    return id
  }

  private sendRaw(payload: string, meta: RpcMeta): string | null {
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) return null
    try {
      const id = str(asRecord(JSON.parse(payload))?.id)
      if (!id) return null
      this.pendingRpc.set(id, meta)
      socket.send(payload)
      return id
    } catch {
      return null
    }
  }

  private subscribeToBroadcastGroupsOnce(): void {
    if (this.subscribedToBroadcastGroups) return
    this.subscribedToBroadcastGroups = true
    this.subscribedToTeacherGroup = this.canViewProfiles
    const groups = this.canViewProfiles
      ? [
          'teacher',
          'admin',
          'viewer-near-realtime',
          'student-on-stage',
          'hls-viewer',
          'student',
          ...(this.teacherPeerId.trim() ? [this.teacherPeerId] : []),
          ...(this.teacherUserId.trim() ? [this.teacherUserId] : []),
        ]
      : ['viewer-near-realtime', 'student']
    for (const group of [...new Set(groups)]) {
      this.sendRpc('group-join', { name: group }, { extra: group })
    }
  }

  toggleHandRaise(studentName = this.studentName): void {
    // Android only requires a socket object; the optimistic state flips even
    // if the RPC cannot be written yet.
    if (!this.socket) return
    const next = !this.state.handRaised
    const displayName = studentName.trim() || this.studentName.trim() || 'Student'
    this.studentName = displayName
    this.emit({ handRaised: next })
    if (next) {
      this.handRaisedAt = Date.now()
      this.sendRpc('group-join', { name: '_handraise' }, { extra: '_handraise' })
      this.sendRpc('peer-update', {
        data: JSON.stringify({
          handRaisedAt: this.handRaisedAt,
          isBRBOn: false,
          name: displayName,
        }),
        version: '1.0',
      })
    } else {
      this.handRaisedAt = 0
      this.sendRpc(
        'group-leave',
        { name: '_handraise', version: '1.0' },
        { extra: '_handraise' },
      )
      this.sendRpc('peer-update', {
        data: JSON.stringify({ isBRBOn: false, name: displayName }),
        version: '1.0',
      })
    }
  }

  requestPollList(state = 'started', count = 50): void {
    this.sendRpc(
      'poll-list',
      { count, state, version: '1.0' },
      { pollId: state },
    )
  }

  fetchPollQuestions(pollId: string): void {
    this.sendRpc(
      'poll-questions-get',
      { index: 0, count: 50, poll_id: pollId, version: '1.0' },
      { pollId },
    )
  }

  fetchUserPollResponse(pollId: string): void {
    this.sendRpc(
      'poll-responses',
      { index: 0, count: 50, self: true, poll_id: pollId, version: '1.0' },
      { pollId },
    )
  }

  fetchPollLeaderboard(pollId: string): void {
    this.sendRpc(
      'poll-leaderboard',
      {
        count: 200,
        includeCurrentPeer: false,
        poll_id: pollId,
        position: 0,
        version: '1.0',
      },
      { pollId },
    )
  }

  loadFullPollDetails(pollId: string): void {
    if (!pollId) return
    this.fetchPollQuestions(pollId)
    this.fetchUserPollResponse(pollId)
    this.fetchPollLeaderboard(pollId)
  }

  dismissActivePoll(): void {
    this.emit({ activePoll: null })
  }

  private isStudentClient(peer: JsonRecord | null, info: JsonRecord | null): boolean {
    // Android reads only a JSON *string* in info.data (falling back to
    // peer.data only when info.data is blank), wrapped in { }.
    const dataStr = (
      nonBlank(info?.data) || (typeof peer?.data === 'string' ? peer.data : '')
    ).trim()
    if (!dataStr.startsWith('{') || !dataStr.endsWith('}')) return false
    try {
      return bool(asRecord(JSON.parse(dataStr))?.isStudentClient)
    } catch {
      return false
    }
  }

  private nameFromPeerData(peer: JsonRecord | null, info: JsonRecord | null): string {
    for (const candidate of [info?.data, peer?.data]) {
      if (typeof candidate !== 'string') continue
      const dataStr = candidate.trim()
      if (!dataStr.startsWith('{') || !dataStr.endsWith('}')) continue
      let data: JsonRecord | null
      try {
        data = asRecord(JSON.parse(dataStr))
      } catch {
        continue
      }
      const name =
        str(data?.name).trim() || str(data?.senderName).trim() || str(data?.username).trim()
      if (name && name.toLowerCase() !== 'null') return name
    }
    return ''
  }

  /**
   * Android registerDiscoveredTeacher() side effects that matter for the
   * student socket: teacher name state, poll teacher-name backfill, and the
   * teacher peer/user ids used for broadcast-group subscription.
   */
  private registerTeacher(peerId: string, userId: string, name: string): void {
    const cleanPeerId = peerId.trim()
    const cleanUserId = userId.trim()
    const cleanName = name.trim()
    if (!cleanPeerId && !cleanUserId && !cleanName) return
    if (cleanPeerId) this.teacherPeerId = cleanPeerId
    if (cleanUserId) this.teacherUserId = cleanUserId
    if (cleanName) {
      this.emit({ teacherName: cleanName })
      if (cleanPeerId) this.updatePollsTeacherName(cleanPeerId, cleanName)
    }
  }

  private updatePollsTeacherName(teacherPeerId: string, teacherName: string): void {
    const patch = (poll: LivePollItem): LivePollItem =>
      poll.createdBy === teacherPeerId || !poll.teacherName.trim()
        ? { ...poll, teacherName }
        : poll
    this.emit({
      activePoll: this.state.activePoll ? patch(this.state.activePoll) : null,
      previousPolls: this.state.previousPolls.map(patch),
    })
  }

  /**
   * Exact Android peer bookkeeping. Name comes from info.name only (never
   * peer.data) in on-peer-update / on-peer-join / peer-list, and teacher
   * discovery differs per event: peer-update never registers a teacher,
   * peer-join requires a name, peer-list accepts name or user id.
   */
  private registerPeer(
    peer: JsonRecord | null,
    options: {
      peerId: string
      studentClient: boolean
      teacherMode: 'none' | 'join' | 'list'
    },
  ): void {
    if (!peer) return
    const { peerId, studentClient, teacherMode } = options
    const role = str(peer.role)
    const info = asRecord(peer.info)
    const name = str(info?.name)
    const userId = str(info?.user_id)
    if (studentClient && peerId.trim()) this.studentClientPeerIds.add(peerId)
    if (name.trim()) {
      if (peerId.trim()) this.peerNames.set(peerId, name)
      if (userId.trim()) this.peerNames.set(userId, name)
    }
    if (role.trim() && peerId.trim()) {
      this.peerRoles.set(peerId, studentClient ? 'student' : role)
    }
    const teacherRole =
      role.toLowerCase() === 'teacher' ||
      role.toLowerCase().includes('host') ||
      role.toLowerCase().includes('instructor')
    if (!studentClient && teacherRole && teacherMode !== 'none') {
      const qualifies =
        teacherMode === 'join' ? Boolean(name.trim()) : Boolean(name.trim() || userId.trim())
      if (qualifies) this.registerTeacher(peerId, userId, name)
    }
  }

  private groupsIncludeHandraise(groups: unknown): boolean | null {
    if (!Array.isArray(groups)) return null
    return groups.some((group) => str(group) === '_handraise')
  }

  private handleMessage(text: string): void {
    let message: JsonRecord | null
    try {
      message = asRecord(JSON.parse(text))
    } catch {
      return
    }
    if (!message) return
    const method = str(message.method)
    const messageId = str(message.id)
    const params = asRecord(message.params)

    switch (method) {
      case 'on-policy-change': {
        const peer = asRecord(params?.peer)
        const peerId = str(peer?.peer_id)
        const peerRole = str(peer?.role).trim() || str(params?.name).trim()
        if (peerId.trim()) {
          this.studentClientPeerIds.add(peerId)
          this.emit({ currentPeerId: peerId })
        }
        if (peerRole && peerRole.toLowerCase() !== 'null') {
          this.currentPeerRole = peerRole
          if (this.state.currentPeerId.trim()) {
            this.peerRoles.set(this.state.currentPeerId, 'student')
          }
        }
        const info = asRecord(peer?.info)
        const userId = str(info?.user_id)
        if (userId.trim()) this.emit({ currentUserId: userId })
        if (this.studentName.trim()) {
          if (this.state.currentPeerId.trim()) {
            this.peerNames.set(this.state.currentPeerId, this.studentName)
          }
          if (this.state.currentUserId.trim()) {
            this.peerNames.set(this.state.currentUserId, this.studentName)
          }
        }
        this.subscribeToBroadcastGroupsOnce()
        const raised = this.groupsIncludeHandraise(peer?.groups)
        if (raised !== null) this.emit({ handRaised: raised })
        break
      }
      case 'on-peer-update': {
        if (!params) break
        const peerId = str(params.peer_id)
        const info = asRecord(params.info)
        const userId = str(info?.user_id)
        const studentClient =
          this.isStudentClient(params, info) ||
          peerId === this.state.currentPeerId ||
          (Boolean(userId.trim()) && userId === this.state.currentUserId)
        this.registerPeer(params, { peerId, studentClient, teacherMode: 'none' })
        if (peerId === this.state.currentPeerId) {
          const raised = this.groupsIncludeHandraise(params.groups)
          if (raised !== null) this.emit({ handRaised: raised })
        }
        break
      }
      case 'on-peer-join': {
        const peer = asRecord(params?.peer) ?? params
        const peerId = str(peer?.peer_id)
        const studentClient =
          this.isStudentClient(peer, asRecord(peer?.info)) ||
          peerId === this.state.currentPeerId
        this.registerPeer(peer, { peerId, studentClient, teacherMode: 'join' })
        if (this.state.viewerCount > 0) {
          this.emit({ viewerCount: this.state.viewerCount + 1 })
        }
        break
      }
      case 'on-peer-leave': {
        if (this.state.viewerCount > 1) {
          this.emit({ viewerCount: this.state.viewerCount - 1 })
        }
        break
      }
      case 'room-info': {
        const description = str(params?.description)
        if (description.trim()) {
          const beforeLast = description.includes(' - ')
            ? description.slice(0, description.lastIndexOf(' - ')).trim()
            : description.trim()
          if (beforeLast) this.emit({ roomTitle: beforeLast })
        }
        break
      }
      case 'peer-list': {
        const room = asRecord(params?.room)
        this.applyStreaming(room)
        const peers = asRecord(params?.peers)
        if (peers) {
          let count = 0
          let handRaiseCount = 0
          for (const [key, value] of Object.entries(peers)) {
            const peer = asRecord(value)
            if (!peer) continue
            count += 1
            if (this.groupsIncludeHandraise(peer.groups)) handRaiseCount += 1
            // org.json optString("peer_id", key): the map key is used only
            // when peer_id is absent or JSON null, not when it is "".
            const peerId =
              'peer_id' in peer && peer.peer_id !== null ? str(peer.peer_id) : key
            const studentClient =
              this.isStudentClient(peer, asRecord(peer.info)) ||
              peerId === this.state.currentPeerId
            this.registerPeer(peer, { peerId, studentClient, teacherMode: 'list' })
          }
          this.emit({
            raisedHandsCount: handRaiseCount,
            viewerCount:
              count > 0 && this.state.viewerCount === 0 ? count : this.state.viewerCount,
          })
        }
        break
      }
      case 'session-info': {
        const peerCount = num(params?.peer_count)
        if (peerCount > 0) this.emit({ viewerCount: peerCount })
        break
      }
      case 'on-metadata-change':
        this.handleMetadataChange(params)
        break
      case 'on-poll-start':
        this.handlePollsArray(asArray(params?.polls), 'started')
        break
      case 'on-poll-stop':
        this.handlePollsArray(asArray(params?.polls), 'stopped')
        break
      case 'on-poll-stats':
        for (const raw of asArray(params?.polls)) {
          const stats = asRecord(raw)
          const pollId = str(stats?.poll_id)
          if (stats && pollId) {
            this.updatePollWithStats(
              pollId,
              num(stats.total_response),
              num(stats.user_count),
              num(stats.max_user),
              asArray(stats.questions),
            )
          }
        }
        break
      case 'on-broadcast':
      case 'broadcast':
      case 'on-message':
      case 'message':
      case 'on-chat-message':
      case 'chat-message':
        this.parseIncomingChatMessage(params ?? message)
        break
      default:
        break
    }

    const meta = messageId ? this.pendingRpc.get(messageId) : undefined
    if (messageId) this.pendingRpc.delete(messageId)
    const error = asRecord(message.error)
    if (error && meta?.method === 'broadcast') {
      const fallback = meta.fallbackPayload
      if (fallback && this.socket?.readyState === WebSocket.OPEN) {
        const fallbackId = this.sendRaw(fallback, {
          method: 'broadcast',
          extra: meta.extra,
          fallbackPayload: meta.secondFallbackPayload,
        })
        const callback = this.pendingChatCallbacks.get(messageId)
        this.pendingChatCallbacks.delete(messageId)
        if (fallbackId && callback) this.pendingChatCallbacks.set(fallbackId, callback)
        else if (callback) callback(false)
      } else {
        const failedCallback = this.pendingChatCallbacks.get(messageId)
        this.pendingChatCallbacks.delete(messageId)
        failedCallback?.(false)
      }
    }

    const result = asRecord(message.result)
    if (result) {
      if (meta?.method === 'broadcast') {
        const sentCallback = this.pendingChatCallbacks.get(messageId)
        this.pendingChatCallbacks.delete(messageId)
        sentCallback?.(true)
      }
      this.handleRpcResult(result, meta)
    }

    if (!this.state.masterUrl?.trim() && text.toLowerCase().includes('.m3u8')) {
      // Android contains-check is case-insensitive but the regex is not.
      const match = text.match(/https?:\/\/[^\s"'\\]+\.m3u8[^\s"'\\]*/)?.[0]
      if (match) {
        const cleanUrl = match.replaceAll('\\/', '/')
        this.emit({ masterUrl: cleanUrl })
        this.startHlsWatcher(cleanUrl)
      }
    }
  }

  private applyStreaming(room: JsonRecord | null, result?: JsonRecord | null): void {
    const streaming = asRecord(room?.streaming) ?? asRecord(result?.streaming)
    const hls = asRecord(streaming?.hls)
    const variants = asArray(hls?.variants)
    const url = str(asRecord(variants[0])?.url)
    if (url.trim()) {
      this.emit({ masterUrl: url })
      this.startHlsWatcher(url)
    }
  }

  private handleMetadataChange(params: JsonRecord | null): void {
    for (const rawValue of asArray(params?.values)) {
      const value = asRecord(rawValue)
      if (!value) continue
      const key = str(value.key)
      if (key === 'chatState') {
        const data = asRecord(value.data)
        if (!data) continue
        const updatedBy = asRecord(data.updatedBy)
        const teacherName = str(updatedBy?.userName)
        const teacherPeerId = str(updatedBy?.peerId)
        const teacherUserId = str(updatedBy?.userId)
        if (teacherName.trim()) {
          if (teacherPeerId.trim()) this.peerNames.set(teacherPeerId, teacherName)
          if (teacherUserId.trim()) this.peerNames.set(teacherUserId, teacherName)
        }
        this.registerTeacher(teacherPeerId, teacherUserId, teacherName)
        this.emit({
          chatEnabled: bool(data.enabled, true),
          chatStateUpdatedBy: teacherName,
        })
      }
      if (key === 'pinnedMessages') {
        if (!Array.isArray(value.data)) continue
        const data = value.data
        if (data.length === 0) {
          this.emit({ pinnedMessage: null })
          continue
        }
        for (const rawPin of data) {
          const pin = asRecord(rawPin)
          if (!pin) continue
          const pinId = nonBlank(pin.id) || crypto.randomUUID()
          // Android keeps pinnedBy as-is (possibly blank) and only fills the
          // room teacher name from it when that is still blank.
          const pinnedBy = str(pin.pinnedBy)
          const rawText = str(pin.text).trim()
          if (!rawText) continue
          const clean =
            pinnedBy.trim() && rawText.startsWith(`${pinnedBy}:`)
              ? rawText.slice(pinnedBy.length + 1).trim()
              : rawText
          const pinned: LiveChatMessage = {
            id: `pin_${pinId}`,
            senderName: pinnedBy,
            message: clean,
            timestamp: this.tr('Pinned Announcement', 'পিন করা ঘোষণা'),
            isTeacher: true,
            role: 'teacher',
            targetRole: 'all',
            senderPeerId: '',
            status: 'SENT',
            isPinned: true,
            isMine: false,
          }
          this.emit({
            pinnedMessage: pinned,
            teacherName:
              !this.state.teacherName.trim() && pinnedBy.trim()
                ? pinnedBy
                : this.state.teacherName,
          })
          this.appendMessage(pinned)
        }
      }
    }
  }

  private handleRpcResult(result: JsonRecord, meta?: RpcMeta): void {
    if (meta?.method === 'join') {
      this.subscribeToBroadcastGroupsOnce()
      this.requestPollList('started', 50)
      this.requestPollList('stopped', 50)
    }
    if (meta?.method === 'group-join' || meta?.method === 'group-leave') {
      const raised = this.groupsIncludeHandraise(result.groups)
      if (raised !== null) this.emit({ handRaised: raised })
    }

    const room = asRecord(result.room)
    if (room) {
      const peerCount = num(room.peer_count)
      if (peerCount > 0) this.emit({ viewerCount: peerCount })
      const description = str(room.description)
      if (description.trim() && !this.state.roomTitle.trim()) {
        const beforeLast = description.includes(' - ')
          ? description.slice(0, description.lastIndexOf(' - ')).trim()
          : description.trim()
        if (beforeLast) this.emit({ roomTitle: beforeLast })
      }
    }
    this.applyStreaming(room, result)

    const polls = Array.isArray(result.polls)
      ? result.polls
      : Array.isArray(room?.polls)
        ? room.polls
        : null
    if (polls) this.handlePollsArray(polls, null)

    const pollId = nonBlank(result.poll_id) || meta?.pollId || ''
    const submission = asArray(result.result)
    if (submission.length && pollId.trim()) {
      const first = asRecord(submission[0])
      if (first) {
        this.updatePoll(pollId, (poll) => ({
          ...poll,
          userResponse: poll.userResponse
            ? {
                ...poll.userResponse,
                responseId: nonBlank(first.response_id) || poll.userResponse.responseId,
                questionIndex: num(first.question, 1),
                isCorrect: bool(first.correct),
                userName: nonBlank(this.studentName) || poll.userResponse.userName,
              }
            : poll.userResponse,
        }))
        this.fetchUserPollResponse(pollId)
        this.fetchPollLeaderboard(pollId)
      }
    }

    const questions = asArray(result.questions)
    if (Array.isArray(result.questions) && pollId.trim()) {
      const leaderboardResponse =
        meta?.method === 'poll-leaderboard' ||
        'voted_users' in result ||
        'total_users' in result ||
        'avg_time' in result ||
        (asRecord(questions[0]) !== null && 'position' in (asRecord(questions[0]) ?? {}))
      if (leaderboardResponse) this.parseLeaderboard(pollId, result, questions)
      else this.parsePollQuestions(pollId, questions)
    } else if (meta?.method === 'poll-leaderboard' && pollId.trim()) {
      this.parseLeaderboard(pollId, result, [])
    }

    const responses = asArray(result.responses)
    if (responses.length && pollId.trim()) this.parseUserPollResponses(pollId, responses)
  }

  private upsertPoll(poll: LivePollItem): void {
    const previous = [...this.state.previousPolls]
    const index = previous.findIndex((item) => item.pollId === poll.pollId)
    if (index >= 0) previous[index] = poll
    else previous.push(poll)
    previous.sort((a, b) => pollSortKey(b) - pollSortKey(a))
    this.emit({
      previousPolls: previous,
      activePoll:
        isPollLive(poll) || this.state.activePoll?.pollId === poll.pollId
          ? poll
          : this.state.activePoll,
    })
  }

  private updatePoll(pollId: string, transform: (poll: LivePollItem) => LivePollItem): void {
    const existing =
      this.state.previousPolls.find((poll) => poll.pollId === pollId) ??
      (this.state.activePoll?.pollId === pollId ? this.state.activePoll : null) ??
      { ...emptyPoll(pollId), teacherName: this.state.teacherName }
    this.upsertPoll(transform(existing))
  }

  private handlePollsArray(polls: unknown[], forceState: string | null): void {
    for (const raw of polls) {
      const item = asRecord(raw)
      if (!item) continue
      const pollId = nonBlank(item.poll_id) || str(item.id)
      if (!pollId.trim()) continue
      const existing =
        this.state.previousPolls.find((poll) => poll.pollId === pollId) ??
        (this.state.activePoll?.pollId === pollId ? this.state.activePoll : null)
      const createdBy = nonBlank(item.created_by) || existing?.createdBy || ''
      const startedBy = nonBlank(item.started_by) || existing?.startedBy || ''
      const resolvedTeacher = this.peerNames.has(createdBy)
        ? (this.peerNames.get(createdBy) ?? '')
        : this.peerNames.has(startedBy)
          ? (this.peerNames.get(startedBy) ?? '')
          : this.state.teacherName
      const teacherName = nonBlank(resolvedTeacher) || existing?.teacherName || ''
      // org.json optString(key, fallback): fallback applies only when the key
      // is missing or JSON null; an empty string stays empty.
      const optString = (key: string, fallback: string): string =>
        key in item && item[key] !== null ? str(item[key]) : fallback
      const merged: LivePollItem = {
        ...(existing ?? emptyPoll(pollId, str(item.title))),
        title: nonBlank(item.title) || existing?.title || pollId,
        state: forceState ?? optString('state', 'started'),
        type: optString('type', 'quiz'),
        createdBy,
        startedBy,
        stoppedBy: nonBlank(item.stopped_by) || existing?.stoppedBy || '',
        teacherName,
        roomId: nonBlank(item.room_id) || existing?.roomId || '',
        sessionId: nonBlank(item.session_id) || existing?.sessionId || '',
        anonymous: bool(item.anonymous, existing?.anonymous ?? false),
        visibility: bool(item.visibility, existing?.visibility ?? true),
        locked: bool(item.locked, existing?.locked ?? true),
        mode: optString('mode', existing?.mode ?? ''),
        createdAt: num(item.created_at, existing?.createdAt ?? 0),
        startedAt: num(item.started_at, existing?.startedAt ?? 0),
        stoppedAt: num(item.stopped_at, existing?.stoppedAt ?? 0),
        updatedAt: num(item.updated_at, existing?.updatedAt ?? 0),
        durationSeconds: num(item.duration, existing?.durationSeconds ?? 0),
        questionsCount: Math.max(
          1,
          num(item.questions_count, existing?.questionsCount ?? 1),
        ),
      }
      this.upsertPoll(merged)
      this.fetchPollQuestions(pollId)
      this.fetchUserPollResponse(pollId)
      this.fetchPollLeaderboard(pollId)
    }
  }

  private parsePollQuestions(pollId: string, questions: unknown[]): void {
    const parsed: LivePollQuestion[] = []
    questions.forEach((rawEntry, questionOffset) => {
      const entry = asRecord(rawEntry)
      if (!entry) return
      const question = asRecord(entry.question) ?? entry
      // Android: entry.optJSONArray("options") ?: question.optJSONArray("options")
      // — an empty entry options array is used as-is, not replaced.
      const optionsRaw = Array.isArray(entry.options)
        ? entry.options
        : Array.isArray(question.options)
          ? question.options
          : []
      const explicitCorrect: number[] = []
      const options = optionsRaw.flatMap((rawOption, optionOffset) => {
        const option = asRecord(rawOption)
        if (!option) return []
        const index = num(option.index, optionOffset + 1)
        const weight = num(option.weight)
        if (
          (bool(option.is_correct) || bool(option.correct) || bool(option.isCorrect) || weight > 0) &&
          index > 0
        ) {
          explicitCorrect.push(index)
        }
        return [{ index, text: str(option.text), weight, votesCount: 0 }]
      })
      const answer = asRecord(entry.answer) ?? asRecord(question.answer)
      const correctIndices: number[] = []
      for (const value of asArray(answer?.options)) {
        const index = num(value)
        // Android keeps duplicate answer indices; only explicit option flags
        // are de-duplicated against this list below.
        if (index > 0) correctIndices.push(index)
      }
      for (const index of explicitCorrect) {
        if (!correctIndices.includes(index)) correctIndices.push(index)
      }
      const directCorrect =
        [question.correct_option, entry.correct_option, question.answer_option]
          .map((value) => num(value))
          .find((value) => value > 0) ?? 0
      const answerOption = num(answer?.option)
      const correctOption =
        (answerOption > 0 ? answerOption : 0) || directCorrect || correctIndices[0] || null
      if (correctOption && !correctIndices.includes(correctOption)) {
        correctIndices.unshift(correctOption)
      }
      parsed.push({
        index: num(question.index, questionOffset + 1),
        text: str(question.text),
        type:
          'type' in question && question.type !== null
            ? str(question.type)
            : 'single-choice',
        skippable: bool(question.skippable),
        once: bool(question.once),
        weight: num(question.weight, 10),
        negative: bool(question.negative),
        durationSeconds: num(question.duration),
        options,
        correctOptionIndex: correctOption,
        correctOptionIndices: correctIndices,
        answerHidden: bool(answer?.hidden),
        totalVotes: 0,
        correctVotes: 0,
        skippedVotes: 0,
      })
    })
    if (!parsed.length) return
    this.updatePoll(pollId, (poll) => {
      const mergedQuestions = parsed.map((question) => {
        const old = poll.questions.find((item) => item.index === question.index)
        if (!old) return question
        return {
          ...question,
          totalVotes: old.totalVotes,
          correctVotes: old.correctVotes,
          skippedVotes: old.skippedVotes,
          options: question.options.map((option) => {
            const oldOption = old.options.find((item) => item.index === option.index)
            return oldOption ? { ...option, votesCount: oldOption.votesCount } : option
          }),
        }
      })
      const first = parsed[0]
      return {
        ...poll,
        title:
          poll.title.trim() && poll.title !== poll.pollId
            ? poll.title
            : first.text.replace(/\?$/, '').trim() || poll.title,
        questions: mergedQuestions,
        userResponse:
          poll.userResponse && first.correctOptionIndex !== null
            ? {
                ...poll.userResponse,
                isCorrect: poll.userResponse.selectedOptionIndex === first.correctOptionIndex,
              }
            : poll.userResponse,
      }
    })
  }

  private parseUserPollResponses(pollId: string, responses: unknown[]): void {
    const entry = asRecord(responses[0])
    if (!entry) return
    const peer = asRecord(entry.peer)
    const response = asRecord(entry.response) ?? entry
    const selected = asArray(response.options).map((value) => num(value))
    const responseOption = num(response.option)
    const chosen =
      (responseOption > 0 ? responseOption : 0) ||
      selected.find((value) => value > 0) ||
      0
    if (chosen <= 0) return
    if (!selected.includes(chosen)) selected.unshift(chosen)
    const userResponse: LivePollUserResponse = {
      responseId: str(response.response_id),
      pollId,
      questionIndex: num(response.question, 1),
      selectedOptionIndex: chosen,
      selectedOptionIndices: selected,
      durationMs: num(response.duration),
      isCorrect: bool(response.correct),
      skipped: bool(response.skipped),
      update: bool(response.update),
      peerId: nonBlank(peer?.peerid) || this.state.currentPeerId,
      userId: nonBlank(peer?.userid) || this.state.currentUserId,
      userName: nonBlank(this.studentName) || str(peer?.username),
    }
    this.updatePoll(pollId, (poll) => {
      const correct = poll.questions[0]?.correctOptionIndex
      return {
        ...poll,
        userResponse: {
          ...userResponse,
          isCorrect:
            'correct' in response
              ? userResponse.isCorrect
              : correct !== null && correct !== undefined
                ? chosen === correct
                : false,
        },
      }
    })
  }

  private parseLeaderboard(
    pollId: string,
    result: JsonRecord,
    questions: unknown[],
  ): void {
    const entries: LivePollLeaderboardEntry[] = questions.flatMap((raw, offset) => {
      const row = asRecord(raw)
      if (!row) return []
      const peer = asRecord(row.peer)
      const peerId = str(peer?.peerid)
      const userId = str(peer?.userid)
      const rawName =
        nonBlank(peer?.username) ||
        nonBlank(peer?.name) ||
        nonBlank(row.username) ||
        nonBlank(this.peerNames.get(peerId)) ||
        nonBlank(this.peerNames.get(userId)) ||
        ''
      const isCurrent =
        (Boolean(this.state.currentUserId.trim()) &&
          userId.toLowerCase() === this.state.currentUserId.toLowerCase()) ||
        (Boolean(this.state.currentPeerId.trim()) &&
          peerId.toLowerCase() === this.state.currentPeerId.toLowerCase()) ||
        (Boolean(this.studentName.trim()) &&
          rawName.toLowerCase() === this.studentName.toLowerCase())
      const durationMs = num(row.duration)
      return [
        {
          position: num(row.position, offset + 1),
          questionIndex: num(row.question),
          peerId,
          userId,
          userName: isCurrent && this.studentName.trim() ? this.studentName : rawName,
          score: num(row.score),
          totalScore: 10,
          durationMs,
          durationSeconds: durationMs / 1000,
          correctResponses: num(row.correct_responses),
          totalResponses: Math.max(1, num(row.total_responses, 1)),
        },
      ]
    })
    this.emit({
      pollLeaderboard: { ...this.state.pollLeaderboard, [pollId]: entries },
    })
    this.updatePoll(pollId, (poll) => {
      const withTotals: LivePollItem = {
        ...poll,
        leaderboard: entries,
        totalUsers: num(result.total_users, poll.totalUsers),
        votedUsers: num(result.voted_users, poll.votedUsers),
        correctUsers: num(result.correct_users, poll.correctUsers),
        avgTimeMs: num(result.avg_time, poll.avgTimeMs),
        avgScore: num(result.avg_score, poll.avgScore),
      }
      if (poll.userResponse) return withTotals
      // Android infers the student's own response from their leaderboard row
      // when no explicit response has been loaded yet.
      const currentEntry = entries.find(
        (entry) =>
          (Boolean(this.state.currentUserId.trim()) &&
            entry.userId.toLowerCase() === this.state.currentUserId.toLowerCase()) ||
          (Boolean(this.state.currentPeerId.trim()) &&
            entry.peerId.toLowerCase() === this.state.currentPeerId.toLowerCase()) ||
          (Boolean(this.studentName.trim()) &&
            entry.userName.toLowerCase() === this.studentName.toLowerCase()),
      )
      if (!currentEntry) return withTotals
      const correctOption = poll.questions[0]?.correctOptionIndex ?? null
      const inferredSelected =
        currentEntry.correctResponses > 0 && correctOption !== null ? correctOption : 0
      return {
        ...withTotals,
        userResponse: {
          responseId: '',
          pollId,
          questionIndex: 1,
          selectedOptionIndex: inferredSelected,
          selectedOptionIndices: inferredSelected > 0 ? [inferredSelected] : [],
          durationMs: currentEntry.durationMs,
          isCorrect: currentEntry.correctResponses > 0,
          skipped: false,
          update: false,
          peerId: currentEntry.peerId,
          userId: currentEntry.userId,
          userName: currentEntry.userName,
        },
      }
    })
  }

  private updatePollWithStats(
    pollId: string,
    totalResponses: number,
    userCount: number,
    maxUsers: number,
    questionStats: unknown[],
  ): void {
    this.updatePoll(pollId, (poll) => {
      const firstStats = asRecord(questionStats[0])
      const optionVotes = asArray(firstStats?.options)
      return {
        ...poll,
        totalResponses,
        votedUsers: userCount,
        maxUsers,
        questions:
          questionStats.length > 0
            ? poll.questions.map((question, index) =>
                index === 0
                  ? {
                      ...question,
                      options: firstStats
                        ? question.options.map((option, optionIndex) => ({
                            ...option,
                            votesCount: num(optionVotes[optionIndex], option.votesCount),
                          }))
                        : question.options,
                      totalVotes: num(firstStats?.total, totalResponses),
                      correctVotes: num(firstStats?.correct),
                      skippedVotes: num(firstStats?.skipped),
                    }
                  : question,
              )
            : poll.questions,
      }
    })
  }

  submitPollAnswer(
    pollId: string,
    questionIndex: number,
    optionIndex: number,
    durationMs: number,
  ): void {
    // Android submitPollAnswer has no unknown/already-voted/ended guard at
    // socket level; the dialog UI is what prevents duplicate submission.
    const poll =
      (this.state.activePoll?.pollId === pollId ? this.state.activePoll : null) ??
      this.state.previousPolls.find((item) => item.pollId === pollId)
    const question =
      poll?.questions.find((item) => item.index === questionIndex) ?? poll?.questions[0]
    const localResponse: LivePollUserResponse = {
      responseId: '',
      pollId,
      questionIndex,
      selectedOptionIndex: optionIndex,
      selectedOptionIndices: [optionIndex],
      durationMs,
      isCorrect:
        question?.correctOptionIndex !== null &&
        question?.correctOptionIndex !== undefined &&
        question.correctOptionIndex === optionIndex,
      skipped: false,
      update: false,
      peerId: this.state.currentPeerId,
      userId: this.state.currentUserId,
      userName: this.studentName,
    }
    this.updatePoll(pollId, (existing) => ({ ...existing, userResponse: localResponse }))
    this.sendRpc(
      'poll-response',
      {
        poll_id: pollId,
        responses: [
          {
            text: '',
            duration: durationMs,
            question: questionIndex,
            type: question ? question.type : 'single-choice',
            option: optionIndex,
            skipped: false,
            update: false,
          },
        ],
        version: '1.0',
      },
      { pollId },
    )
  }

  private stopHlsWatcher(): void {
    if (this.hlsWatcherTimer !== null) window.clearInterval(this.hlsWatcherTimer)
    this.hlsWatcherTimer = null
  }

  private startHlsWatcher(masterPlaylistUrl: string): void {
    // Android cancels and restarts the watcher on every start call, polling
    // immediately and then every 4,000 ms.
    this.stopHlsWatcher()
    const streamUrl = masterPlaylistUrl.toLowerCase().endsWith('master.m3u8')
      ? `${masterPlaylistUrl.includes('/') ? masterPlaylistUrl.slice(0, masterPlaylistUrl.lastIndexOf('/')) : masterPlaylistUrl}/stream_0/stream.m3u8`
      : masterPlaylistUrl
    const poll = async () => {
      try {
        const response = await fetch(streamUrl, { headers: { Accept: 'application/vnd.apple.mpegurl' } })
        if (!response.ok) return
        const text = await response.text()
        for (const match of text.matchAll(/X-100MSLIVE-PAYLOAD="([^"]+)"/g)) {
          try {
            // Android Base64.DEFAULT accepts URL-safe/unpadded payloads that
            // atob rejects; normalize before decoding as UTF-8.
            const normalized = match[1].replace(/-/g, '+').replace(/_/g, '/')
            const padded = normalized.padEnd(
              normalized.length + ((4 - (normalized.length % 4)) % 4),
              '=',
            )
            const binary = atob(padded)
            const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
            const decoded = new TextDecoder().decode(bytes)
            const payload = asRecord(JSON.parse(decoded))
            const value = str(payload?.payload)
            if (value.startsWith('poll:')) {
              const pollId = value.slice('poll:'.length).trim()
              if (
                pollId &&
                !this.state.previousPolls.some((poll) => poll.pollId === pollId)
              ) {
                this.loadFullPollDetails(pollId)
              }
            }
          } catch {
            // Ignore malformed HLS metadata payloads.
          }
        }
      } catch {
        // Browser CORS/network may block playlist polling; WS poll events remain.
      }
    }
    void poll()
    this.hlsWatcherTimer = window.setInterval(() => void poll(), 4000)
  }

  private appendMessage(message: LiveChatMessage): void {
    const messages = [...this.state.messages]
    const index = messages.findIndex((item) => item.id === message.id)
    if (index >= 0) messages[index] = message
    else messages.push(message)
    this.emit({ messages })
  }

  private parseIncomingChatMessage(params: JsonRecord | null): void {
    if (!params) return
    const peer = asRecord(params.peer)
    const peerIdFromParams = (
      nonBlank(params.peer_id) ||
      nonBlank(peer?.peer_id) ||
      nonBlank(peer?.id) ||
      nonBlank(peer?.peerid) ||
      (!peer ? nonBlank(params.peer) : '')
    ).trim()
    if (
      peerIdFromParams &&
      peerIdFromParams !== this.teacherPeerId &&
      peerIdFromParams === this.state.currentPeerId
    ) {
      return
    }

    let chatText = ''
    let sender = ''
    let role = ''
    let senderRoleFromInfo = ''
    let targetRole = ''
    let clientMsgId = ''
    let senderPeerIdFromInfo = ''
    let isStudentClientFromInfo = false
    let timestampMillis = Date.now()

    // Android: infoRaw = params.opt("info") ?: params.opt("data"). An
    // explicit info:null is JSONObject.NULL (non-null in Kotlin), so it does
    // not fall back to data; the string branch reads nested chat text but
    // not nested sender or a string-data fallback.
    const infoRaw = 'info' in params ? params.info : params.data
    const infoObject = asRecord(infoRaw)
    if (infoObject) {
      const info = infoObject
      const nested = asRecord(info.data)
      clientMsgId = nonBlank(info.clientMsgId)
      senderPeerIdFromInfo = nonBlank(info.senderPeerId)
      isStudentClientFromInfo = bool(info.isStudentClient)
      senderRoleFromInfo = nonBlank(info.senderRole)
      chatText =
        nonBlank(info.message) ||
        nonBlank(info.msg) ||
        nonBlank(info.text) ||
        nonBlank(info.body) ||
        nonBlank(nested?.msg) ||
        nonBlank(nested?.message) ||
        nonBlank(nested?.text) ||
        (typeof info.data === 'string' &&
        info.data.trim() &&
        !info.data.trim().startsWith('{')
          ? info.data
          : '')
      sender =
        nonBlank(info.sender) ||
        nonBlank(info.senderName) ||
        nonBlank(info.sender_name) ||
        nonBlank(info.name) ||
        nonBlank(nested?.sender) ||
        nonBlank(nested?.name)
      role = nonBlank(info.role)
      targetRole = nonBlank(info.targetRole)
      if ('time' in info) timestampMillis = num(info.time, timestampMillis)
    } else if (typeof infoRaw === 'string') {
      const trimmed = infoRaw.trim()
      const info =
        trimmed.startsWith('{') && trimmed.endsWith('}')
          ? parseMaybeJson(infoRaw)
          : null
      if (info) {
        const nested = asRecord(info.data)
        clientMsgId = nonBlank(info.clientMsgId)
        senderPeerIdFromInfo = nonBlank(info.senderPeerId)
        isStudentClientFromInfo = bool(info.isStudentClient)
        senderRoleFromInfo = nonBlank(info.senderRole)
        chatText =
          nonBlank(info.message) ||
          nonBlank(info.msg) ||
          nonBlank(info.text) ||
          nonBlank(info.body) ||
          nonBlank(nested?.msg) ||
          nonBlank(nested?.message) ||
          nonBlank(nested?.text)
        sender =
          nonBlank(info.sender) ||
          nonBlank(info.senderName) ||
          nonBlank(info.sender_name) ||
          nonBlank(info.name)
        role = nonBlank(info.role)
        targetRole = nonBlank(info.targetRole)
        if ('time' in info) timestampMillis = num(info.time, timestampMillis)
      } else {
        chatText = infoRaw
      }
    }

    if (
      senderPeerIdFromInfo &&
      senderPeerIdFromInfo !== this.teacherPeerId &&
      senderPeerIdFromInfo === this.state.currentPeerId
    ) {
      return
    }
    if (clientMsgId && this.recentlySentClientMsgIds.has(clientMsgId)) return
    if (!chatText.trim()) {
      chatText =
        nonBlank(params.message) || nonBlank(params.msg) || nonBlank(params.text)
    }
    if (!chatText.trim()) return

    const resolvedPeerId = peerIdFromParams.trim() ? peerIdFromParams : senderPeerIdFromInfo
    if (
      isStudentClientFromInfo &&
      resolvedPeerId.trim() &&
      resolvedPeerId !== this.teacherPeerId
    ) {
      this.studentClientPeerIds.add(resolvedPeerId)
    }
    const peerInfo = asRecord(peer?.info)
    if (
      this.isStudentClient(peer, peerInfo) &&
      resolvedPeerId.trim() &&
      resolvedPeerId !== this.teacherPeerId
    ) {
      this.studentClientPeerIds.add(resolvedPeerId)
    }

    if (!sender.trim()) {
      sender =
        this.nameFromPeerData(peer, peerInfo) ||
        nonBlank(peer?.name) ||
        nonBlank(peer?.username) ||
        nonBlank(peerInfo?.name) ||
        nonBlank(peerInfo?.username) ||
        // peerNamesMap[resolvedPeerId] is an elvis step: a present-but-blank
        // cached name stops the chain in Android.
        (this.peerNames.has(resolvedPeerId)
          ? (this.peerNames.get(resolvedPeerId) ?? '')
          : nonBlank(params.sender) ||
            nonBlank(params.from) ||
            this.tr('Student', 'শিক্ষার্থী'))
    } else if (resolvedPeerId.trim()) {
      this.peerNames.set(resolvedPeerId, sender)
    }

    const rawPeerRole = nonBlank(peer?.role) || this.peerRoles.get(resolvedPeerId) || ''
    const knownStudent =
      isStudentClientFromInfo ||
      senderRoleFromInfo.toLowerCase() === 'student' ||
      rawPeerRole.toLowerCase().includes('student') ||
      rawPeerRole.toLowerCase().includes('viewer') ||
      (Boolean(resolvedPeerId.trim()) &&
        resolvedPeerId !== this.teacherPeerId &&
        this.studentClientPeerIds.has(resolvedPeerId))
    const peerActualRole = knownStudent ? 'student' : rawPeerRole

    const rawRoles = Array.isArray(params.roles) ? params.roles : []
    const roles = rawRoles.map((value) => str(value).trim()).filter(Boolean)
    let rolesFromParams = ''
    // Android checks rolesArr.length() > 0 before filtering blanks, so
    // roles:[""] yields an empty list whose all{teacher} is vacuously true.
    if (rawRoles.length) {
      if (
        roles.length > 1 &&
        roles.some((item) => item.toLowerCase().includes('teacher')) &&
        roles.some(
          (item) =>
            item.toLowerCase().includes('viewer') || item.toLowerCase().includes('student'),
        )
      ) {
        rolesFromParams = 'all'
      } else if (roles.every((item) => item.toLowerCase().includes('teacher'))) {
        rolesFromParams = 'teacher'
      } else if (
        roles.some(
          (item) =>
            item.toLowerCase().includes('viewer') || item.toLowerCase().includes('student'),
        )
      ) {
        rolesFromParams = 'student'
      } else {
        rolesFromParams = roles[0]
      }
    }

    const isTeacher =
      (Boolean(resolvedPeerId.trim()) && resolvedPeerId === this.teacherPeerId) ||
      (!knownStudent &&
        (peerActualRole.toLowerCase().includes('teacher') ||
          peerActualRole.toLowerCase().includes('host') ||
          peerActualRole.toLowerCase().includes('moderator') ||
          peerActualRole.toLowerCase().includes('instructor') ||
          (!peerActualRole.trim() && role.toLowerCase() === 'teacher') ||
          (!peerActualRole.trim() &&
            Boolean(this.state.teacherName.trim()) &&
            sender.toLowerCase() === this.state.teacherName.toLowerCase())))

    // Privacy gate: without server-verified can_view_profiles, only the actual
    // teacher's messages are kept. Own messages are added locally on send.
    if (!this.canViewProfiles && !isTeacher) return

    let resolvedTargetRole: string
    if (targetRole) {
      resolvedTargetRole = targetRole.toLowerCase().includes('teacher')
        ? 'teacher'
        : targetRole === '*' || targetRole.toLowerCase().includes('all')
          ? 'all'
          : 'student'
    } else if (rolesFromParams === 'teacher' && !isTeacher) {
      resolvedTargetRole = 'teacher'
    } else if (role.toLowerCase().includes('teacher') && !isTeacher) {
      resolvedTargetRole = 'teacher'
    } else if (rolesFromParams) {
      resolvedTargetRole = rolesFromParams
    } else if (role === '*' || role.toLowerCase().includes('all')) {
      resolvedTargetRole = 'all'
    } else {
      resolvedTargetRole = isTeacher ? 'all' : 'teacher'
    }

    const dedupId =
      clientMsgId ||
      `msg_${resolvedPeerId.trim() ? resolvedPeerId : sender.trim().toLowerCase()}_${javaHashCode(chatText.trim())}_${Math.trunc(timestampMillis / 2500)}`
    if (this.processedIncomingMsgIds.has(dedupId)) return
    this.processedIncomingMsgIds.set(dedupId, timestampMillis)

    const timestamp = new Intl.DateTimeFormat(this.language === 'bn' ? 'bn-BD' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Dhaka',
    }).format(new Date(timestampMillis))

    this.appendMessage({
      id: dedupId,
      senderName: sender,
      message: chatText,
      timestamp,
      isTeacher,
      role: isTeacher ? 'teacher' : 'student',
      targetRole: resolvedTargetRole,
      senderPeerId: resolvedPeerId,
      status: 'SENT',
      isPinned: false,
      isMine: false,
    })
  }

  sendChatMessage(
    text: string,
    studentName: string,
    targetRole: LiveChatTargetRole = 'teacher',
    onComplete?: (success: boolean) => void,
  ): void {
    if (!this.canViewProfiles) {
      onComplete?.(false)
      return
    }
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.state.connected) {
      onComplete?.(false)
      return
    }
    const requestId = crypto.randomUUID()
    const clientMsgId = crypto.randomUUID()
    const now = Date.now()
    this.recentlySentClientMsgIds.set(clientMsgId, now)
    this.processedIncomingMsgIds.set(clientMsgId, now)
    const senderName =
      nonBlank(studentName) || nonBlank(this.studentName) || 'Student'
    this.studentName = senderName
    const activeStudentRole =
      this.currentPeerRole.trim() &&
      this.currentPeerRole.toLowerCase() !== 'teacher' &&
      this.currentPeerRole.toLowerCase() !== 'student'
        ? this.currentPeerRole
        : 'viewer-near-realtime'
    // Android: targetRole.lowercase().trim().ifBlank { "teacher" }, and
    // "students" takes the student branch while staying in info.targetRole.
    const effectiveTarget = targetRole.toLowerCase().trim() || 'teacher'

    const info: JsonRecord = {
      message: text,
      type: 'chat',
      msg: text,
      text,
      clientMsgId,
      sender: senderName,
      name: senderName,
      senderName,
      sender_name: senderName,
      role: 'student',
      senderRole: 'student',
      targetRole: effectiveTarget,
      isStudentClient: true,
      senderPeerId: this.state.currentPeerId,
      senderUserId: this.state.currentUserId,
      time: now,
    }
    const minimalInfo: JsonRecord = { message: text, type: 'chat' }
    const params: JsonRecord = { info }
    let fallbackPayload: string | undefined
    let secondFallbackPayload: string | undefined

    if (effectiveTarget === 'teacher') {
      params.roles = ['teacher']
      fallbackPayload = JSON.stringify({
        id: crypto.randomUUID(),
        method: 'broadcast',
        params: { info: minimalInfo, roles: ['teacher'] },
        jsonrpc: '2.0',
      })
    } else if (effectiveTarget === 'student' || effectiveTarget === 'students') {
      params.roles = [activeStudentRole]
      fallbackPayload = JSON.stringify({
        id: crypto.randomUUID(),
        method: 'broadcast',
        params: {
          info,
          roles: ['viewer-near-realtime', 'student-on-stage', 'hls-viewer'],
        },
        jsonrpc: '2.0',
      })
      secondFallbackPayload = JSON.stringify({
        id: crypto.randomUUID(),
        method: 'broadcast',
        params: { info },
        jsonrpc: '2.0',
      })
    } else {
      params.roles = ['teacher', activeStudentRole]
      fallbackPayload = JSON.stringify({
        id: crypto.randomUUID(),
        method: 'broadcast',
        params: { info },
        jsonrpc: '2.0',
      })
    }

    if (onComplete) this.pendingChatCallbacks.set(requestId, onComplete)
    this.pendingRpc.set(requestId, {
      method: 'broadcast',
      extra: effectiveTarget,
      fallbackPayload,
      secondFallbackPayload,
    })
    try {
      this.socket.send(
        JSON.stringify({ id: requestId, method: 'broadcast', params, jsonrpc: '2.0' }),
      )
    } catch {
      this.pendingRpc.delete(requestId)
      const catchCallback = this.pendingChatCallbacks.get(requestId)
      this.pendingChatCallbacks.delete(requestId)
      catchCallback?.(false)
      return
    }
    window.setTimeout(() => {
      const callback = this.pendingChatCallbacks.get(requestId)
      if (callback) {
        this.pendingChatCallbacks.delete(requestId)
        callback(this.state.connected)
      }
    }, 900)
  }
}
