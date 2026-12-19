// Ported from MaxBirdN liveclass/LiveClassWebSocketManager.kt (student socket
// only). Excluded by design: teacher-identity socket, teacher role token,
// profile-name spoofing and auto-poll correct-answer submission.
// Default canViewProfiles=false: only teacher/announcement + own messages are
// kept, and sending is blocked unless a server-verified permission prop is
// passed in by the caller (never from localStorage).

import {
  fetchLiveWsEndpoint,
  hasUserVoted,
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
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback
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
  private readonly canViewProfiles: boolean
  private readonly language: 'bn' | 'en'
  private socket: WebSocket | null = null
  private listeners = new Set<(state: LiveSocketState) => void>()
  private shouldAutoReconnect = false
  private reconnectAttempts = 0
  private reconnectTimer: number | null = null
  private hlsWatcherTimer: number | null = null
  private hlsWatcherUrl = ''
  private handRaisedAt = 0
  private subscribedToBroadcastGroups = false
  private currentPeerRole = 'viewer-near-realtime'
  private pendingRpc = new Map<string, RpcMeta>()
  private pendingChatCallbacks = new Map<string, (success: boolean) => void>()
  private peerNames = new Map<string, string>()
  private peerRoles = new Map<string, string>()
  private studentClientPeerIds = new Set<string>()
  private recentlySentClientMsgIds = new Map<string, number>()
  private processedIncomingMsgIds = new Map<string, number>()
  private teacherPeerId = ''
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
    const userId = str(jwt?.user_id) || str(jwt?.sub)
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
    if (!this.token) return
    this.shouldAutoReconnect = true
    this.reconnectAttempts = 0
    this.subscribedToBroadcastGroups = false
    void this.openSocket()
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
    const merged = [
      ...this.state.candidateUrls,
      ...urls.filter((url) => url.trim() && url.trim().toLowerCase() !== 'null'),
    ]
    this.emit({ candidateUrls: [...new Set(merged)] })
  }

  private async openSocket(): Promise<void> {
    this.subscribedToBroadcastGroups = false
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
      if (!this.shouldAutoReconnect || event.code === 1000) return
      if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS && this.token) {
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
    const groups = this.canViewProfiles
      ? [
          'teacher',
          'admin',
          'viewer-near-realtime',
          'student-on-stage',
          'hls-viewer',
          'student',
          ...(this.teacherPeerId ? [this.teacherPeerId] : []),
        ]
      : ['viewer-near-realtime', 'student']
    for (const group of [...new Set(groups)]) {
      this.sendRpc('group-join', { name: group }, { extra: group })
    }
  }

  toggleHandRaise(studentName = this.studentName): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return
    const next = !this.state.handRaised
    const displayName = studentName.trim() || this.studentName || 'Student'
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
    const data = parseMaybeJson(info?.data) ?? parseMaybeJson(peer?.data)
    return data?.isStudentClient === true
  }

  private nameFromPeerData(peer: JsonRecord | null, info: JsonRecord | null): string {
    for (const candidate of [info?.data, peer?.data]) {
      const data = parseMaybeJson(candidate)
      const name = str(data?.name).trim() || str(data?.senderName).trim() || str(data?.username).trim()
      if (name && name.toLowerCase() !== 'null') return name
    }
    return ''
  }

  private registerPeer(peer: JsonRecord | null, fallbackId = ''): void {
    if (!peer) return
    const peerId = str(peer.peer_id) || fallbackId
    const role = str(peer.role)
    const info = asRecord(peer.info)
    const name = str(info?.name) || this.nameFromPeerData(peer, info)
    const userId = str(info?.user_id)
    const studentClient =
      this.isStudentClient(peer, info) || peerId === this.state.currentPeerId
    if (studentClient && peerId) this.studentClientPeerIds.add(peerId)
    if (name) {
      if (peerId) this.peerNames.set(peerId, name)
      if (userId) this.peerNames.set(userId, name)
    }
    if (role && peerId) {
      this.peerRoles.set(peerId, studentClient ? 'student' : role)
    }
    if (
      !studentClient &&
      (role.toLowerCase() === 'teacher' ||
        role.toLowerCase().includes('host') ||
        role.toLowerCase().includes('instructor')) &&
      (name || userId)
    ) {
      this.teacherPeerId = peerId || this.teacherPeerId
      if (name) this.emit({ teacherName: name })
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
        if (peerId) {
          this.studentClientPeerIds.add(peerId)
          this.emit({ currentPeerId: peerId })
        }
        if (peerRole && peerRole.toLowerCase() !== 'null') {
          this.currentPeerRole = peerRole
          if (peerId) this.peerRoles.set(peerId, 'student')
        }
        const info = asRecord(peer?.info)
        const userId = str(info?.user_id)
        if (userId) this.emit({ currentUserId: userId })
        if (this.studentName) {
          if (peerId) this.peerNames.set(peerId, this.studentName)
          if (userId) this.peerNames.set(userId, this.studentName)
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
          (Boolean(userId) && userId === this.state.currentUserId)
        if (studentClient && peerId) this.studentClientPeerIds.add(peerId)
        this.registerPeer(params)
        if (peerId === this.state.currentPeerId) {
          const raised = this.groupsIncludeHandraise(params.groups)
          if (raised !== null) this.emit({ handRaised: raised })
        }
        break
      }
      case 'on-peer-join': {
        const peer = asRecord(params?.peer) ?? params
        this.registerPeer(peer)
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
        if (description) {
          const title = description.includes(' - ')
            ? description.slice(0, description.lastIndexOf(' - ')).trim()
            : description.trim()
          if (title) this.emit({ roomTitle: title })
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
            this.registerPeer(peer, key)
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

    if (!this.state.masterUrl && text.toLowerCase().includes('.m3u8')) {
      const match = text.match(/https?:\/\/[^\s"'\\]+\.m3u8[^\s"'\\]*/i)?.[0]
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
    if (url) {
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
        if (teacherPeerId) this.teacherPeerId = teacherPeerId
        this.emit({
          chatEnabled: bool(data.enabled, true),
          chatStateUpdatedBy: teacherName || this.state.chatStateUpdatedBy,
          teacherName: teacherName || this.state.teacherName,
        })
      }
      if (key === 'pinnedMessages') {
        const data = asArray(value.data)
        if (data.length === 0) {
          this.emit({ pinnedMessage: null })
          continue
        }
        for (const rawPin of data) {
          const pin = asRecord(rawPin)
          if (!pin) continue
          const pinId = str(pin.id) || crypto.randomUUID()
          const pinnedBy =
            str(pin.pinnedBy) || this.state.teacherName || this.tr('Teacher', 'শিক্ষক')
          const rawText = str(pin.text).trim()
          if (!rawText) continue
          const clean = rawText.startsWith(`${pinnedBy}:`)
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
            senderPeerId: this.teacherPeerId,
            status: 'SENT',
            isPinned: true,
            isMine: false,
          }
          this.emit({ pinnedMessage: pinned, teacherName: pinnedBy })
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
      if (description && !this.state.roomTitle) {
        const title = description.includes(' - ')
          ? description.slice(0, description.lastIndexOf(' - ')).trim()
          : description.trim()
        if (title) this.emit({ roomTitle: title })
      }
    }
    this.applyStreaming(room, result)

    const polls = asArray(result.polls).length ? asArray(result.polls) : asArray(room?.polls)
    if (polls.length) this.handlePollsArray(polls, null)

    const pollId = str(result.poll_id) || meta?.pollId || ''
    const submission = asArray(result.result)
    if (submission.length && pollId) {
      const first = asRecord(submission[0])
      if (first) {
        this.updatePoll(pollId, (poll) => ({
          ...poll,
          userResponse: poll.userResponse
            ? {
                ...poll.userResponse,
                responseId: str(first.response_id) || poll.userResponse.responseId,
                questionIndex: num(first.question, 1),
                isCorrect: bool(first.correct),
                userName: this.studentName || poll.userResponse.userName,
              }
            : poll.userResponse,
        }))
        this.fetchUserPollResponse(pollId)
        this.fetchPollLeaderboard(pollId)
      }
    }

    const questions = asArray(result.questions)
    if (questions.length && pollId) {
      const leaderboardResponse =
        meta?.method === 'poll-leaderboard' ||
        'voted_users' in result ||
        'total_users' in result ||
        'avg_time' in result ||
        (asRecord(questions[0]) !== null && 'position' in (asRecord(questions[0]) ?? {}))
      if (leaderboardResponse) this.parseLeaderboard(pollId, result, questions)
      else this.parsePollQuestions(pollId, questions)
    } else if (meta?.method === 'poll-leaderboard' && pollId) {
      this.parseLeaderboard(pollId, result, [])
    }

    const responses = asArray(result.responses)
    if (responses.length && pollId) this.parseUserPollResponses(pollId, responses)
  }

  private upsertPoll(poll: LivePollItem): void {
    const previous = [...this.state.previousPolls]
    const index = previous.findIndex((item) => item.pollId === poll.pollId)
    if (index >= 0) previous[index] = poll
    else previous.push(poll)
    previous.sort(
      (a, b) => (Number(b.pollId) || b.createdAt) - (Number(a.pollId) || a.createdAt),
    )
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
      const pollId = str(item.poll_id) || str(item.id)
      if (!pollId) continue
      const existing =
        this.state.previousPolls.find((poll) => poll.pollId === pollId) ??
        (this.state.activePoll?.pollId === pollId ? this.state.activePoll : null)
      const createdBy = str(item.created_by)
      const startedBy = str(item.started_by)
      const teacherName =
        this.peerNames.get(createdBy) || this.peerNames.get(startedBy) || this.state.teacherName
      const merged: LivePollItem = {
        ...(existing ?? emptyPoll(pollId, str(item.title))),
        title: str(item.title) || existing?.title || pollId,
        state: forceState ?? (str(item.state) || 'started'),
        type: str(item.type) || 'quiz',
        createdBy: createdBy || existing?.createdBy || '',
        startedBy: startedBy || existing?.startedBy || '',
        stoppedBy: str(item.stopped_by) || existing?.stoppedBy || '',
        teacherName: teacherName || existing?.teacherName || '',
        roomId: str(item.room_id) || existing?.roomId || '',
        sessionId: str(item.session_id) || existing?.sessionId || '',
        anonymous: bool(item.anonymous, existing?.anonymous ?? false),
        visibility: bool(item.visibility, existing?.visibility ?? true),
        locked: bool(item.locked, existing?.locked ?? true),
        mode: str(item.mode) || existing?.mode || '',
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
      const optionsRaw = asArray(entry.options).length ? asArray(entry.options) : asArray(question.options)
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
        if (index > 0 && !correctIndices.includes(index)) correctIndices.push(index)
      }
      for (const index of explicitCorrect) {
        if (!correctIndices.includes(index)) correctIndices.push(index)
      }
      const directCorrect =
        num(question.correct_option) || num(entry.correct_option) || num(question.answer_option)
      let correctOption: number | null = null
      if (answer && 'option' in answer && answer.option !== null) {
        correctOption = num(answer.option) || directCorrect || correctIndices[0] || null
      } else {
        correctOption = directCorrect || correctIndices[0] || null
      }
      if (correctOption && !correctIndices.includes(correctOption)) {
        correctIndices.unshift(correctOption)
      }
      parsed.push({
        index: num(question.index, questionOffset + 1),
        text: str(question.text),
        type: str(question.type) || 'single-choice',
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
          poll.title && poll.title !== poll.pollId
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
    const selected = asArray(response.options)
      .map((value) => num(value))
      .filter((value) => value > 0)
    const chosen = num(response.option) || selected[0] || 0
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
      peerId: str(peer?.peerid) || this.state.currentPeerId,
      userId: str(peer?.userid) || this.state.currentUserId,
      userName: this.studentName || str(peer?.username),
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
      const isCurrent =
        (Boolean(this.state.currentUserId) &&
          userId.toLowerCase() === this.state.currentUserId.toLowerCase()) ||
        (Boolean(this.state.currentPeerId) &&
          peerId.toLowerCase() === this.state.currentPeerId.toLowerCase())
      const rawName =
        str(peer?.username) ||
        str(peer?.name) ||
        str(row.username) ||
        this.peerNames.get(peerId) ||
        this.peerNames.get(userId) ||
        ''
      const durationMs = num(row.duration)
      return [
        {
          position: num(row.position, offset + 1),
          questionIndex: num(row.question),
          peerId,
          userId,
          userName: isCurrent && this.studentName ? this.studentName : rawName,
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
    this.updatePoll(pollId, (poll) => ({
      ...poll,
      leaderboard: entries,
      totalUsers: num(result.total_users) || poll.totalUsers,
      votedUsers: num(result.voted_users) || poll.votedUsers,
      correctUsers: num(result.correct_users) || poll.correctUsers,
      avgTimeMs: num(result.avg_time) || poll.avgTimeMs,
      avgScore: num(result.avg_score) || poll.avgScore,
    }))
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
        questions: firstStats
          ? poll.questions.map((question, index) =>
              index === 0
                ? {
                    ...question,
                    options: question.options.map((option, optionIndex) => ({
                      ...option,
                      votesCount: num(optionVotes[optionIndex], option.votesCount),
                    })),
                    totalVotes: num(firstStats.total, totalResponses),
                    correctVotes: num(firstStats.correct),
                    skippedVotes: num(firstStats.skipped),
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
    const poll =
      (this.state.activePoll?.pollId === pollId ? this.state.activePoll : null) ??
      this.state.previousPolls.find((item) => item.pollId === pollId)
    if (!poll || hasUserVoted(poll)) return
    const question =
      poll.questions.find((item) => item.index === questionIndex) ?? poll.questions[0]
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
            type: question?.type || 'single-choice',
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
    this.hlsWatcherUrl = ''
  }

  private startHlsWatcher(masterPlaylistUrl: string): void {
    if (this.hlsWatcherUrl === masterPlaylistUrl && this.hlsWatcherTimer !== null) return
    this.stopHlsWatcher()
    this.hlsWatcherUrl = masterPlaylistUrl
    const streamUrl = masterPlaylistUrl.toLowerCase().endsWith('master.m3u8')
      ? `${masterPlaylistUrl.slice(0, masterPlaylistUrl.lastIndexOf('/'))}/stream_0/stream.m3u8`
      : masterPlaylistUrl
    const poll = async () => {
      try {
        const response = await fetch(streamUrl, { headers: { Accept: 'application/vnd.apple.mpegurl' } })
        if (!response.ok) return
        const text = await response.text()
        for (const match of text.matchAll(/X-100MSLIVE-PAYLOAD="([^"]+)"/g)) {
          try {
            const decoded = atob(match[1])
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
      str(params.peer_id) ||
      str(peer?.peer_id) ||
      str(peer?.id) ||
      str(peer?.peerid) ||
      (!peer ? str(params.peer) : '')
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

    const infoRaw = params.info ?? params.data
    const info = parseMaybeJson(infoRaw)
    if (info) {
      const nested = asRecord(info.data)
      clientMsgId = str(info.clientMsgId)
      senderPeerIdFromInfo = str(info.senderPeerId)
      isStudentClientFromInfo = bool(info.isStudentClient)
      senderRoleFromInfo = str(info.senderRole)
      chatText =
        str(info.message) ||
        str(info.msg) ||
        str(info.text) ||
        str(info.body) ||
        str(nested?.msg) ||
        str(nested?.message) ||
        str(nested?.text) ||
        (typeof info.data === 'string' && !info.data.trim().startsWith('{') ? info.data : '')
      sender =
        str(info.sender) ||
        str(info.senderName) ||
        str(info.sender_name) ||
        str(info.name) ||
        str(nested?.sender) ||
        str(nested?.name)
      role = str(info.role)
      targetRole = str(info.targetRole)
      if ('time' in info) timestampMillis = num(info.time, timestampMillis)
    } else if (typeof infoRaw === 'string') {
      chatText = infoRaw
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
      chatText = str(params.message) || str(params.msg) || str(params.text)
    }
    if (!chatText.trim()) return

    const resolvedPeerId = peerIdFromParams || senderPeerIdFromInfo
    if (isStudentClientFromInfo && resolvedPeerId && resolvedPeerId !== this.teacherPeerId) {
      this.studentClientPeerIds.add(resolvedPeerId)
    }
    const peerInfo = asRecord(peer?.info)
    if (
      this.isStudentClient(peer, peerInfo) &&
      resolvedPeerId &&
      resolvedPeerId !== this.teacherPeerId
    ) {
      this.studentClientPeerIds.add(resolvedPeerId)
    }

    if (!sender.trim()) {
      sender =
        this.nameFromPeerData(peer, peerInfo) ||
        str(peer?.name) ||
        str(peer?.username) ||
        str(peerInfo?.name) ||
        str(peerInfo?.username) ||
        this.peerNames.get(resolvedPeerId) ||
        str(params.sender) ||
        str(params.from) ||
        this.tr('Student', 'শিক্ষার্থী')
    } else if (resolvedPeerId) {
      this.peerNames.set(resolvedPeerId, sender)
    }

    const rawPeerRole = str(peer?.role) || this.peerRoles.get(resolvedPeerId) || ''
    const knownStudent =
      isStudentClientFromInfo ||
      senderRoleFromInfo.toLowerCase() === 'student' ||
      rawPeerRole.toLowerCase().includes('student') ||
      rawPeerRole.toLowerCase().includes('viewer') ||
      (Boolean(resolvedPeerId) &&
        resolvedPeerId !== this.teacherPeerId &&
        this.studentClientPeerIds.has(resolvedPeerId))
    const peerActualRole = knownStudent ? 'student' : rawPeerRole

    const roles = asArray(params.roles).map((value) => str(value).trim()).filter(Boolean)
    let rolesFromParams = ''
    if (roles.length) {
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
      (Boolean(resolvedPeerId) && resolvedPeerId === this.teacherPeerId) ||
      (!knownStudent &&
        (peerActualRole.toLowerCase().includes('teacher') ||
          peerActualRole.toLowerCase().includes('host') ||
          peerActualRole.toLowerCase().includes('moderator') ||
          peerActualRole.toLowerCase().includes('instructor') ||
          (!peerActualRole && role.toLowerCase() === 'teacher') ||
          (!peerActualRole &&
            Boolean(this.state.teacherName) &&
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
      `msg_${(resolvedPeerId || sender.trim().toLowerCase())}_${chatText.trim()}_${Math.floor(timestampMillis / 2500)}`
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
      senderName: sender || this.tr('Student', 'শিক্ষার্থী'),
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
    const senderName = studentName.trim() || this.studentName || 'Student'
    this.studentName = senderName
    const activeStudentRole =
      this.currentPeerRole.trim() &&
      this.currentPeerRole.toLowerCase() !== 'teacher' &&
      this.currentPeerRole.toLowerCase() !== 'student'
        ? this.currentPeerRole.trim()
        : 'viewer-near-realtime'
    const effectiveTarget = targetRole.toLowerCase() as LiveChatTargetRole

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
    } else if (effectiveTarget === 'student') {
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
