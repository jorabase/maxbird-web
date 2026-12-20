// Ported from MaxBirdN liveclass/LiveClassPage.kt + LivePlayer.kt +
import { ModalPortal } from './ModalPortal'
// poll/LivePollComponents.kt. Student join only; no profile/syllabus/settings
// writes happen on load or join. Explicit student actions only: chat (when
// server permission is supplied), hand raise and manual poll answers.

import { useEffect, useMemo, useRef, useState } from 'react'
import Hls from 'hls.js'
import {
  BarChart3,
  Megaphone,
  CheckCircle2,
  Eye,
  FileText,
  Hand,
  LoaderCircle,
  Lock,
  Maximize,
  Pause,
  Pin,
  Play,
  Radio,
  RefreshCw,
  Send,
  Trophy,
  Users,
  X,
  XCircle,
} from 'lucide-react'
import {
  fetchHmsToken,
  hasUserVoted,
  isPollEnded,
  isPollLive,
  isPollQuiz,
  joinLiveRoom,
  lessonCandidateStreamUrlsExact,
  liveClassIds,
  type LiveChatMessage,
  type LiveChatTargetRole,
  type LivePollItem,
} from '../lib/liveClass'
import { LiveClassSocket, type LiveSocketState } from '../lib/liveSocket'
import {
  attachmentUrl,
  fetchLiveClassDetails,
  type AcademicProgramLiveClassItem,
  type LessonAttachmentItem,
  type StudentLessonItem,
} from '../lib/lessons'
import { tr, usePreferences } from '../lib/preferences'
import SlideViewerDialog from './SlideViewerDialog'

type LiveUiState =
  | { kind: 'Loading' }
  | { kind: 'Preview'; viewerCount: number }
  | { kind: 'Playing' }
  | { kind: 'Error'; message: string }

interface LiveClassPanelProps {
  lesson: StudentLessonItem
  studentName: string
  watermark: string
  /** Server-verified can_view_profiles only. Defaults false; never localStorage. */
  canViewProfiles?: boolean
  onClose?: () => void
}

const QUICK_CHIPS = {
  bn: [
    'হ্যালো স্যার 👋',
    'জি বুঝতে পেরেছি ✅',
    'আরেকবার বুঝিয়ে দিন 🙏',
    'ক্লিয়ার দেখা যাচ্ছে ✨',
    'সাউন্ড ও ভিডিও ঠিক আছে 👍',
  ],
  en: [
    'Hello Sir 👋',
    'Got it ✅',
    'Please explain again 🙏',
    'Video is clear ✨',
    'Audio & video are fine 👍',
  ],
}

export default function LiveClassPanel({
  lesson,
  studentName,
  watermark,
  canViewProfiles = false,
  onClose,
}: LiveClassPanelProps) {
  const { language } = usePreferences()
  const { classId, lessonId } = useMemo(() => liveClassIds(lesson), [lesson])
  const [uiState, setUiState] = useState<LiveUiState>({ kind: 'Loading' })
  const [academic, setAcademic] = useState<AcademicProgramLiveClassItem | null>(null)
  const [roomId, setRoomId] = useState('')
  const [cachedToken, setCachedToken] = useState('')
  const [fallbackUrls, setFallbackUrls] = useState<string[]>([])
  const [isLiveOnGoing, setIsLiveOnGoing] = useState(true)
  const [joining, setJoining] = useState(false)
  const [hasJoined, setHasJoined] = useState(false)
  const [socketState, setSocketState] = useState<LiveSocketState | null>(null)
  const [chatMessages, setChatMessages] = useState<LiveChatMessage[]>([])
  const [chatInput, setChatInput] = useState('')
  const [selectedRole, setSelectedRole] = useState<LiveChatTargetRole>('teacher')
  const [toast, setToast] = useState('')
  const [activeSlide, setActiveSlide] = useState<LessonAttachmentItem | null>(null)
  const [selectedPollId, setSelectedPollId] = useState<string | null>(null)
  const [showPreviousPolls, setShowPreviousPolls] = useState(false)
  const [showViewMessages, setShowViewMessages] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)
  const socketRef = useRef<LiveClassSocket | null>(null)
  const fallbackTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const loadAttemptRef = useRef(0)
  const seenSocketMessageIdsRef = useRef<Set<string>>(new Set())
  const autoOpenedPollKeyRef = useRef('')
  const chatListRef = useRef<HTMLDivElement>(null)

  const showToast = (message: string) => {
    setToast(message)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200)
  }

  const effectiveName = studentName.trim() || tr(language, 'Student', 'শিক্ষার্থী')
  // Android effectiveLessonTitle = serverRoomTitle.ifBlank { lessonTitle };
  // the academic GraphQL title is not part of the precedence.
  const title =
    (socketState?.roomTitle.trim() ? socketState.roomTitle : '') ||
    lesson.title ||
    tr(language, 'Live Class', 'লাইভ ক্লাস')
  const subjectName = lesson.subject_name?.trim()
    ? lesson.subject_name
    : tr(language, 'Subject', 'বিষয়')
  // Room-discovered teacher only; academic/lesson teacher is not displayed
  // in the Android student page preview/header.
  const teacherName = socketState?.teacherName ?? ''
  const viewerCount = socketState?.viewerCount ?? 0

  const attachments = useMemo<LessonAttachmentItem[]>(() => {
    // Android slides come only from academic study_materials: trimmed
    // file_url, blank/"null" skipped, slide_<n> / Lecture Note <n> fallbacks,
    // distinct by URL.
    const items: LessonAttachmentItem[] = []
    const seenUrls = new Set<string>()
    ;(academic?.study_materials ?? []).forEach((material, index) => {
      const url = material.file_url?.trim() ?? ''
      if (!url || url === 'null' || seenUrls.has(url)) return
      seenUrls.add(url)
      items.push({
        id: material.id?.trim() ? material.id : `slide_${index + 1}`,
        title: material.name?.trim()
          ? material.name
          : tr(language, `Lecture Note ${index + 1}`, `লেকচার নোট ${index + 1}`),
        url,
        file_type: 'pdf',
      })
    })
    return items
  }, [academic, language])

  useEffect(() => {
    const attempt = ++loadAttemptRef.current
    let cancelled = false
    socketRef.current?.disconnect()
    socketRef.current = null
    setSocketState(null)
    setUiState({ kind: 'Loading' })
    setAcademic(null)
    setRoomId('')
    setCachedToken('')
    setFallbackUrls([])
    setIsLiveOnGoing(true)
    setJoining(false)
    setHasJoined(false)
    setChatMessages([])
    seenSocketMessageIdsRef.current.clear()
    setChatInput('')
    setSelectedRole('teacher')
    setActiveSlide(null)
    setSelectedPollId(null)
    setShowPreviousPolls(false)
    setShowViewMessages(false)
    autoOpenedPollKeyRef.current = ''

    const load = async () => {
      const candidateIds = [...new Set([classId, lessonId].filter((id) => id.trim()))]
      const academicPromise = (async () => {
        for (const candidateId of candidateIds) {
          const details = await fetchLiveClassDetails(candidateId)
          if (details) return details
        }
        return null
      })()
      const roomPromise = joinLiveRoom(classId, lessonId)
        .then((value) => ({ roomId: value, error: null as Error | null }))
        .catch((error: unknown) => ({
          roomId: '',
          error: error instanceof Error ? error : new Error(String(error)),
        }))

      const [academicInfo, roomResult] = await Promise.all([academicPromise, roomPromise])
      if (cancelled || attempt !== loadAttemptRef.current) return
      setAcademic(academicInfo)
      setIsLiveOnGoing(academicInfo ? academicInfo.on_going === true : true)

      // Android candidateUrls: academic playbackUrl (+ its candidate list,
      // which is the same playbackUrl) then the lesson candidates; values
      // are kept untrimmed, filtered isNotBlank && != "null" (exact case).
      const discovered = [
        academicInfo?.playback_url,
        ...lessonCandidateStreamUrlsExact(lesson),
      ].filter(
        (url): url is string => Boolean(url?.trim()) && url !== 'null',
      )
      const cleanDiscovered = [...new Set(discovered)]
      setFallbackUrls(cleanDiscovered)
      setRoomId(roomResult.roomId)

      if (roomResult.roomId) {
        try {
          const token = await fetchHmsToken(roomResult.roomId)
          if (cancelled || attempt !== loadAttemptRef.current) return
          setCachedToken(token)
          setUiState({ kind: 'Preview', viewerCount: 0 })
          return
        } catch {
          // Fall through to academic/candidate playback exactly like Android.
        }
      }

      if (cleanDiscovered.length) {
        setUiState({ kind: 'Preview', viewerCount: 0 })
        return
      }
      setUiState({
        kind: 'Error',
        message:
          roomResult.error?.message ||
          tr(
            language,
            'Live broadcast connection unavailable. Please wait a moment and refresh.',
            'লাইভ ক্লাসের ব্রডকাস্ট সংযোগ পাওয়া যায়নি। ক্লাস শুরু হতে বিলম্ব হলে অনুগ্রহ করে একটু অপেক্ষা করে রিফ্রেশ করুন।',
          ),
      })
    }

    void load()
    return () => {
      cancelled = true
    }
    // language intentionally excluded: reloading would re-join the room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, lesson, lessonId, retryNonce])

  useEffect(
    () => () => {
      if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current)
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
      socketRef.current?.disconnect()
      socketRef.current = null
    },
    [],
  )

  useEffect(() => {
    socketRef.current?.setCanViewProfiles(canViewProfiles)
    if (!canViewProfiles) {
      setShowViewMessages(false)
      setSelectedRole('teacher')
      setChatMessages((messages) =>
        messages.filter((message) => message.isMine || message.isTeacher),
      )
    }
  }, [canViewProfiles])

  // Android keeps one arrival-ordered chat list: incoming history appends
  // (existing ids are skipped, not replaced) and own messages append at send
  // time, so a teacher reply never jumps ahead of an earlier own message.
  useEffect(() => {
    const incoming = socketState?.messages ?? []
    const fresh = incoming.filter((message) => !seenSocketMessageIdsRef.current.has(message.id))
    if (!fresh.length) return
    fresh.forEach((message) => seenSocketMessageIdsRef.current.add(message.id))
    setChatMessages((previous) => [
      ...previous,
      ...fresh.filter((message) => !previous.some((item) => item.id === message.id)),
    ])
  }, [socketState?.messages])

  useEffect(() => {
    if (!hasJoined) return
    if (socketState?.masterUrl) {
      setUiState({ kind: 'Playing' })
    } else if (uiState.kind === 'Loading' && socketState?.error) {
      const fallbackUrl =
        socketRef.current?.getState().candidateUrls.find((url) => url.trim()) ??
        fallbackUrls[0]
      if (fallbackUrl) {
        socketRef.current?.setMasterUrl(fallbackUrl)
        setUiState({ kind: 'Playing' })
      } else {
        setUiState({
          kind: 'Error',
          message: tr(
            language,
            `Connection error: ${socketState.error}`,
            `কানেকশন ত্রুটি: ${socketState.error}`,
          ),
        })
      }
    }
  }, [fallbackUrls, hasJoined, language, socketState?.error, socketState?.masterUrl, uiState.kind])

  useEffect(() => {
    const list = chatListRef.current
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' })
  }, [chatMessages.length, uiState.kind])

  const activePoll = socketState?.activePoll ?? null
  useEffect(() => {
    // Android auto-open effect keys are poll id + state (+ permission /
    // auto-poll, excluded here): closing the dialog does not reopen it for
    // the same poll/state, but the floating pill remains available.
    if (
      uiState.kind === 'Playing' &&
      activePoll &&
      isPollLive(activePoll) &&
      !hasUserVoted(activePoll) &&
      !selectedPollId
    ) {
      const key = `${activePoll.pollId}:${activePoll.state}`
      if (autoOpenedPollKeyRef.current !== key) {
        autoOpenedPollKeyRef.current = key
        setSelectedPollId(activePoll.pollId)
      }
    }
  }, [activePoll, selectedPollId, uiState.kind])

  const joinAsStudent = async () => {
    if (joining) return
    setJoining(true)
    try {
      let token = cachedToken
      if (roomId) {
        const fresh = await fetchHmsToken(roomId).catch(() => '')
        if (fresh) {
          token = fresh
          setCachedToken(fresh)
        }
      }
      setHasJoined(true)
      if (token) {
        socketRef.current?.disconnect()
        const socket = new LiveClassSocket({
          token,
          studentName: effectiveName,
          canViewProfiles,
          language,
        })
        socketRef.current = socket
        socket.addCandidateUrls(fallbackUrls)
        socket.subscribe(setSocketState)
        socket.connect()
        if (!isLiveOnGoing && academic?.playback_url) {
          socket.setMasterUrl(academic.playback_url)
        }
      }
      setUiState({ kind: 'Playing' })
      if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current)
      fallbackTimerRef.current = window.setTimeout(() => {
        const socket = socketRef.current
        const fallbackUrl =
          socket?.getState().candidateUrls.find((url) => url.trim()) ?? fallbackUrls[0]
        if (socket && !socket.getState().masterUrl && fallbackUrl) {
          socket.setMasterUrl(fallbackUrl)
        }
      }, 5000)
    } finally {
      setJoining(false)
    }
  }

  const leave = () => {
    socketRef.current?.disconnect()
    socketRef.current = null
    setSocketState(null)
    setHasJoined(false)
    setUiState({ kind: 'Preview', viewerCount: 0 })
    onClose?.()
  }

  const visibleMessages = useMemo(
    () =>
      canViewProfiles
        ? chatMessages
        : chatMessages.filter((message) => message.isMine || message.isTeacher),
    [canViewProfiles, chatMessages],
  )

  const sendChat = (rawText: string) => {
    if (!canViewProfiles) {
      showToast(
        tr(
          language,
          'Commenting requires profile view permission.',
          'শুধুমাত্র প্রোফাইল ভিউ পারমিশন অন থাকলে কমেন্ট করা যাবে।',
        ),
      )
      return
    }
    const text = rawText.trim()
    if (!text || socketState?.chatEnabled === false) return
    if (!socketState?.connected) {
      showToast(
        tr(
          language,
          'Not connected to live server! Message could not be sent.',
          'লাইভ সার্ভারের সাথে সংযোগ নেই! বার্তা পাঠানো সম্ভব হয়নি।',
        ),
      )
      return
    }
    const id = crypto.randomUUID()
    const timestamp = new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Dhaka',
    }).format(new Date())
    setChatMessages((messages) => [
      ...messages,
      {
        id,
        senderName: studentName.trim() ? studentName : tr(language, 'You', 'আপনি'),
        message: text,
        timestamp,
        isTeacher: false,
        role: 'student',
        targetRole: selectedRole,
        senderPeerId: socketState.currentPeerId,
        status: 'SENDING',
        isPinned: false,
        isMine: true,
      },
    ])
    setChatInput('')
    socketRef.current?.sendChatMessage(
      text,
      studentName.trim() ? studentName : tr(language, 'You', 'আপনি'),
      selectedRole,
      (success) => {
      setChatMessages((messages) =>
        messages.map((message) =>
          message.id === id
            ? { ...message, status: success ? 'SENT' : 'FAILED' }
            : message,
        ),
      )
      if (!success) {
        showToast(
          tr(
            language,
            'Failed to send message. Please retry.',
            'বার্তা পাঠানো যায়নি! অনুগ্রহ করে পুনরায় চেষ্টা করুন।',
          ),
        )
      }
      },
    )
  }

  const retryChat = (message: LiveChatMessage) => {
    if (!canViewProfiles) return
    if (!socketState?.connected) {
      showToast(
        tr(
          language,
          'Not connected to live server! Reconnecting...',
          'লাইভ সার্ভারের সাথে সংযোগ নেই! পুনরায় সংযোগের চেষ্টা করা হচ্ছে...',
        ),
      )
      return
    }
    const target = (message.targetRole || selectedRole) as LiveChatTargetRole
    setChatMessages((messages) =>
      messages.map((item) =>
        item.id === message.id ? { ...item, status: 'SENDING', targetRole: target } : item,
      ),
    )
    socketRef.current?.sendChatMessage(message.message, message.senderName, target, (success) => {
      setChatMessages((messages) =>
        messages.map((item) =>
          item.id === message.id ? { ...item, status: success ? 'SENT' : 'FAILED' } : item,
        ),
      )
    })
  }

  const selectedPoll =
    socketState?.previousPolls.find((poll) => poll.pollId === selectedPollId) ??
    (activePoll?.pollId === selectedPollId ? activePoll : null)
  const masterUrl = socketState?.masterUrl || (hasJoined ? fallbackUrls[0] : undefined)
  const candidateUrls = socketState?.candidateUrls.length
    ? socketState.candidateUrls
    : fallbackUrls

  return (
    <section className="mb3-panel mb3-panel-dark relative overflow-hidden rounded-[2rem] bg-[#0B1120] text-white shadow-2xl shadow-sky-950/30">
      {toast && (
        <div className="fixed left-1/2 top-5 z-[80] w-[min(92vw,34rem)] -translate-x-1/2 rounded-2xl bg-slate-950/95 px-5 py-4 text-center font-bold shadow-2xl ring-1 ring-white/15">
          {toast}
        </div>
      )}

      <header className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-7">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mb3-chip inline-flex items-center gap-2 rounded-full bg-rose-500 px-3 py-1 text-xs font-extrabold">
              <Radio size={14} /> LIVE
            </span>
            <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white/80">
              {subjectName}
            </span>
            {viewerCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white/80">
                <Eye size={14} />
                {tr(language, `${viewerCount} watching`, `${viewerCount} জন ক্লাসে আছেন`)}
              </span>
            )}
            {hasJoined && (
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  socketState?.connected
                    ? 'bg-emerald-500/15 text-emerald-300'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {socketState?.connected
                  ? tr(language, 'Connected', 'কানেক্টেড')
                  : tr(language, 'Offline', 'অফলাইন')}
              </span>
            )}
          </div>
          <h3 className="font-display mt-3 text-2xl font-extrabold leading-snug sm:text-3xl">{title}</h3>
          {teacherName && (
            <p className="mt-1 font-semibold text-white/65">
              {tr(language, `Instructor: ${teacherName}`, `ক্লাস নিচ্ছেন: ${teacherName}`)}
            </p>
          )}
        </div>
        {onClose && (
          <button
            aria-label={tr(language, 'Leave live class', 'লাইভ ক্লাস থেকে বের হোন')}
            className="mb3-icon-btn mb3-icon-btn-dark rounded-full bg-white/10 p-3 transition hover:bg-white/20"
            onClick={leave}
            type="button"
          >
            <X size={20} />
          </button>
        )}
      </header>

      {uiState.kind === 'Loading' && (
        <div className="grid min-h-80 place-items-center p-8 text-center">
          <div>
            <LoaderCircle className="mx-auto animate-spin text-[#38BDF8]" size={44} />
            <p className="mt-4 font-display text-xl font-extrabold">
              {tr(language, 'Loading live class...', 'লাইভ ক্লাসের তথ্য লোড হচ্ছে...')}
            </p>
            <p className="mt-1 text-white/60">{title}</p>
          </div>
        </div>
      )}

      {uiState.kind === 'Error' && (
        <div className="grid min-h-80 place-items-center p-8 text-center">
          <div className="max-w-xl">
            <XCircle className="mx-auto text-rose-400" size={48} />
            <p className="mt-4 font-display text-2xl font-extrabold">
              {tr(language, 'Could not connect to live class', 'লাইভ ক্লাসে কানেক্ট করা সম্ভব হয়নি')}
            </p>
            <p className="mt-2 text-white/70">{uiState.message}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {onClose && (
                <button
                  className="inline-flex items-center gap-2 rounded-2xl border border-white/25 px-6 py-3 font-extrabold transition hover:bg-white/10"
                  onClick={leave}
                  type="button"
                >
                  {tr(language, 'Go Back', 'ফিরে যান')}
                </button>
              )}
              <button
                className="inline-flex items-center gap-2 rounded-2xl bg-[#0284C7] px-6 py-3 font-extrabold transition hover:bg-[#0369A1]"
                onClick={() => setRetryNonce((value) => value + 1)}
                type="button"
              >
                <RefreshCw size={18} />
                {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
              </button>
            </div>
          </div>
        </div>
      )}

      {uiState.kind === 'Preview' && (
        <div className="px-5 pb-7 sm:px-7">
          <div className="mb3-card mb3-hero-card relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#0369A1] via-[#0B1426] to-[#4C1D95] p-6 sm:p-9">
            <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-sky-400/20 blur-3xl" />
            <div className="relative grid gap-8 lg:grid-cols-[1.25fr_.75fr] lg:items-end">
              <div>
                <span className="rounded-full bg-white/12 px-4 py-2 text-sm font-extrabold">
                  {viewerCount > 0
                    ? tr(
                        language,
                        `LIVE • ${viewerCount} watching`,
                        `LIVE • ${viewerCount} জন ক্লাসে আছেন`,
                      )
                    : isLiveOnGoing
                      ? tr(language, 'LIVE • In Progress', 'LIVE • ক্লাস চলছে')
                      : tr(language, 'Recorded / Preview', 'রেকর্ডেড / প্রিভিউ')}
                </span>
                <h4 className="font-display mt-5 text-3xl font-extrabold leading-tight sm:text-4xl">
                  {title}
                </h4>
                <p className="mt-3 text-white/75">
                  {subjectName}
                  {` • ${teacherName.trim() ? teacherName : tr(language, 'Assigned Teacher', 'নির্ধারিত শিক্ষক')}`}
                </p>
              </div>
              <div className="rounded-3xl bg-white/10 p-5 backdrop-blur">
                <p className="text-sm font-bold text-white/65">
                  {tr(language, 'Display Name', 'আপনার প্রদর্শিত নাম')}
                </p>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate font-display text-xl font-extrabold">{effectiveName}</p>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-950/35 px-3 py-1 text-xs font-bold">
                    <Lock size={13} />
                    {tr(language, 'Fixed Name', 'নির্ধারিত নাম')}
                  </span>
                </div>
                <button
                  className="mb3-btn mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0284C7] to-[#00B4D8] px-6 py-4 font-display text-lg font-extrabold shadow-xl transition hover:-translate-y-0.5 disabled:opacity-60"
                  disabled={joining}
                  onClick={() => void joinAsStudent()}
                  type="button"
                >
                  {joining ? <LoaderCircle className="animate-spin" /> : <Play />}
                  {joining
                    ? tr(language, 'Joining with your ID...', 'আপনার আইডি দিয়ে জয়েন হচ্ছে...')
                    : tr(language, 'Join Class', 'ক্লাসে জয়েন করুন')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {uiState.kind === 'Playing' && (
        <div className="grid gap-5 px-5 pb-7 sm:px-7 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-5">
            <LiveVideoPlayer
              candidateUrls={candidateUrls}
              language={language}
              masterUrl={masterUrl}
              onBack={onClose ? leave : undefined}
              watermark={watermark || effectiveName}
            />

            <div className="flex flex-wrap gap-3">
              <button
                className={`inline-flex items-center gap-2 rounded-2xl px-5 py-3 font-extrabold transition ${
                  socketState?.handRaised
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/10 hover:bg-white/20'
                }`}
                onClick={() => socketRef.current?.toggleHandRaise(effectiveName)}
                type="button"
              >
                <Hand size={19} />
                {socketState?.handRaised
                  ? tr(language, 'Lower Hand', 'হাত নামান')
                  : tr(language, 'Raise Hand', 'হাত তুলুন')}
              </button>
              <button
                className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-5 py-3 font-extrabold transition hover:bg-white/20"
                onClick={() => setShowPreviousPolls(true)}
                type="button"
              >
                <BarChart3 size={19} />
                {activePoll && isPollLive(activePoll)
                  ? tr(language, 'Live Poll', 'পোল চলছে')
                  : (socketState?.previousPolls.length ?? 0) > 0
                    ? tr(
                        language,
                        `Polls (${socketState?.previousPolls.length})`,
                        `পোল (${socketState?.previousPolls.length})`,
                      )
                    : tr(language, 'Poll/Quiz', 'পোল/কুইজ')}
              </button>
              {canViewProfiles && (
                <button
                  className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-5 py-3 font-extrabold transition hover:bg-white/20"
                  onClick={() => setShowViewMessages(true)}
                  type="button"
                >
                  <Users size={19} />
                  {visibleMessages.length > 0
                    ? tr(
                        language,
                        `Messages (${visibleMessages.length})`,
                        `ভিউ ম্যাসেজ (${visibleMessages.length})`,
                      )
                    : tr(language, 'Messages', 'ভিউ ম্যাসেজ')}
                </button>
              )}
              {attachments.length > 0 && (
                <button
                  className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-5 py-3 font-extrabold transition hover:bg-white/20"
                  onClick={() => setActiveSlide(attachments[0])}
                  type="button"
                >
                  <FileText size={19} />
                  {tr(language, 'Lecture slides', 'লেকচার স্লাইড')} ({attachments.length})
                </button>
              )}
            </div>

          </div>

          <aside className="mb3-card mb3-card-dark flex min-h-[28rem] flex-col overflow-hidden rounded-[1.75rem] bg-white/[.06] ring-1 ring-white/10">
            <div className="border-b border-white/10 p-5">
              <h4 className="font-display inline-flex items-center gap-2 text-xl font-extrabold">
                <Megaphone className="text-[#38BDF8]" />
                {canViewProfiles
                  ? tr(language, 'Live Chat', 'লাইভ চ্যাট')
                  : tr(language, 'Announcements', 'শিক্ষকের মেসেজ ও নোটিশ')}
              </h4>
              {socketState?.chatEnabled === false && (
                <p className="mt-2 text-sm font-bold text-amber-300">
                  {tr(
                    language,
                    'Live chat is currently paused by the teacher',
                    'শিক্ষক এই মুহূর্তে লাইভ চ্যাট বন্ধ রেখেছেন',
                  )}
                  {socketState.chatStateUpdatedBy ? ` ${socketState.chatStateUpdatedBy}` : ''}
                </p>
              )}
            </div>

            {socketState?.pinnedMessage && (
              <div className="m-4 mb-0 rounded-2xl bg-amber-400/12 p-4 ring-1 ring-amber-300/25">
                <p className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-300">
                  <Pin size={14} />
                  {tr(
                    language,
                    `📌 Pinned by ${socketState.pinnedMessage.senderName}:`,
                    `📌 শিক্ষকের পিন করা ঘোষণা (${socketState.pinnedMessage.senderName}):`,
                  )}
                </p>
                <p className="mt-2 font-bold">{socketState.pinnedMessage.message}</p>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-4" ref={chatListRef}>
              {visibleMessages.length === 0 ? (
                <div className="grid h-full place-items-center p-6 text-center">
                  <div>
                    <Megaphone className="mx-auto text-white/35" size={40} />
                    <p className="mt-3 font-display text-lg font-extrabold">
                      {canViewProfiles
                        ? tr(language, 'Welcome to Live Chat!', 'লাইভ চ্যাটে স্বাগতম!')
                        : tr(
                            language,
                            'Announcements Board',
                            'শিক্ষকের ঘোষণা ও মেসেজ বোর্ড',
                          )}
                    </p>
                    <p className="mt-1 text-sm text-white/55">
                      {canViewProfiles
                        ? tr(
                            language,
                            'Student comments and teacher messages appear here in real time',
                            'সকল শিক্ষার্থীর কমেন্ট এবং শিক্ষকের মেসেজ এখানে রিয়েল-টাইমে দেখা যাবে',
                          )
                        : tr(
                            language,
                            'Messages and links shared by the teacher will appear here',
                            'ক্লাস চলাকালীন শিক্ষকের পাঠানো সকল মেসেজ ও লিংক এখানে প্রদর্শিত হবে',
                          )}
                    </p>
                  </div>
                </div>
              ) : (
                visibleMessages.map((message) => (
                  <article
                    className={`rounded-2xl p-4 ${
                      message.isMine
                        ? 'ml-8 bg-[#0284C7]/25 ring-1 ring-sky-300/25'
                        : message.isTeacher
                          ? 'mr-4 bg-emerald-400/12 ring-1 ring-emerald-300/20'
                          : 'mr-8 bg-white/[.07]'
                    }`}
                    key={message.id}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-extrabold">{message.senderName}</p>
                      {message.isTeacher && (
                        <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-extrabold text-emerald-300">
                          {tr(language, 'Teacher', 'শিক্ষক')}
                        </span>
                      )}
                      <span className="text-xs text-white/45">• {message.timestamp}</span>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-bold text-white/60">
                        {message.targetRole.toLowerCase().trim() === 'teacher'
                          ? tr(language, '➔ Teacher', '➔ শিক্ষক')
                          : ['all', '*'].includes(message.targetRole.toLowerCase().trim())
                            ? tr(language, '➔ Everyone', '➔ সবাইকে (* All)')
                            : tr(language, '➔ Students', '➔ সকল স্টুডেন্ট')}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-white/90">
                      {message.message}
                    </p>
                    {message.isMine && (
                      <div className="mt-2 flex items-center gap-2 text-xs font-bold text-white/55">
                        <span>
                          {message.status === 'SENDING'
                            ? tr(language, 'Sending...', 'পাঠানো হচ্ছে...')
                            : message.status === 'SENT'
                              ? tr(language, 'Sent', 'গেছে')
                              : tr(language, 'Failed', 'ব্যর্থ')}
                        </span>
                        {message.status === 'FAILED' && (
                          <button
                            className="text-[#38BDF8] underline"
                            onClick={() => retryChat(message)}
                            type="button"
                          >
                            {tr(language, 'Retry', 'পুনরায় পাঠান')}
                          </button>
                        )}
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>

            {canViewProfiles ? (
              <div className="space-y-3 border-t border-white/10 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-extrabold text-white/60">
                    {tr(language, 'Send to:', 'পাঠান:')}
                  </span>
                  {(
                    [
                      ['teacher', tr(language, '➔ Teacher', '➔ শিক্ষক')],
                      ['student', tr(language, '➔ Students', '➔ সকল স্টুডেন্ট')],
                      ['all', tr(language, '➔ Everyone', '➔ সবাইকে (* All)')],
                    ] as Array<[LiveChatTargetRole, string]>
                  ).map(([role, label]) => (
                    <button
                      className={`rounded-full px-3 py-1.5 text-sm font-extrabold ${
                        selectedRole === role ? 'bg-[#0284C7]' : 'bg-white/10'
                      }`}
                      key={role}
                      onClick={() => setSelectedRole(role)}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {QUICK_CHIPS[language].map((chip) => (
                    <button
                      className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-sm font-bold transition hover:bg-white/20"
                      key={chip}
                      onClick={() => sendChat(chip)}
                      type="button"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 font-semibold text-white outline-none placeholder:text-white/35 focus:border-[#38BDF8]"
                    disabled={socketState?.chatEnabled === false}
                    onChange={(event) => setChatInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') sendChat(chatInput)
                    }}
                    placeholder={
                      selectedRole === 'teacher'
                        ? tr(language, 'Message teacher only...', 'শুধুমাত্র শিক্ষককে মেসেজ লিখুন...')
                        : selectedRole === 'student'
                          ? tr(language, 'Message all students...', 'সকল স্টুডেন্টকে মেসেজ লিখুন...')
                          : tr(language, 'Message everyone...', 'সকলকে (All) মেসেজ লিখুন...')
                    }
                    value={chatInput}
                  />
                  <button
                    aria-label={tr(language, 'Send', 'পাঠান')}
                    className="rounded-2xl bg-[#0284C7] p-3 transition hover:bg-[#0369A1] disabled:opacity-50"
                    disabled={!chatInput.trim() || socketState?.chatEnabled === false}
                    onClick={() => sendChat(chatInput)}
                    type="button"
                  >
                    <Send size={20} />
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="flex items-center justify-center gap-2 border-t border-white/10 p-4 font-bold text-white/55 transition hover:bg-white/[.04]"
                onClick={() => sendChat('')}
                type="button"
              >
                <Lock size={16} />
                {tr(
                  language,
                  'Only users with profile view permission can comment in live classes.',
                  'শুধুমাত্র প্রোফাইল ভিউ পারমিশন অন থাকা ব্যবহারকারীরা লাইভ ক্লাসে কমেন্ট করতে পারবেন।',
                )}
              </button>
            )}
          </aside>
        </div>
      )}

      {activePoll &&
        isPollLive(activePoll) &&
        selectedPollId !== activePoll.pollId &&
        uiState.kind === 'Playing' && (
          <div className="fixed bottom-24 left-1/2 z-[70] flex w-[min(94vw,38rem)] -translate-x-1/2 items-center gap-3 rounded-3xl bg-slate-950/95 p-4 shadow-2xl ring-1 ring-sky-300/30 lg:bottom-6">
            <BarChart3 className="shrink-0 text-[#38BDF8]" size={30} />
            <p className="min-w-0 flex-1 font-extrabold">
              {tr(
                language,
                `Live Poll: ${activePoll.title}`,
                `লাইভ পোল: ${activePoll.title}`,
              )}
            </p>
            <button
              className="shrink-0 rounded-2xl bg-[#0284C7] px-4 py-2 font-extrabold"
              onClick={() => {
                socketRef.current?.loadFullPollDetails(activePoll.pollId)
                setSelectedPollId(activePoll.pollId)
              }}
              type="button"
            >
              {tr(language, 'Answer', 'উত্তর দিন')}
            </button>
          </div>
        )}

      {activeSlide && (
        <SlideViewerDialog
          initialIndex={Math.max(
            attachments.findIndex(
              (attachment) => attachmentUrl(attachment) === attachmentUrl(activeSlide),
            ),
            0,
          )}
          items={attachments.flatMap((attachment) => {
            const url = attachmentUrl(attachment)
            return url
              ? [{ url, title: attachment.title || attachment.name || null }]
              : []
          })}
          onClose={() => setActiveSlide(null)}
          onIndexChange={(index) => {
            const next = attachments[index]
            if (next) setActiveSlide(next)
          }}
          title={`${title} - ${tr(language, 'Lecture Slide', 'লেকচার স্লাইড')}`}
          watermark={watermark || effectiveName}
        />
      )}

      {canViewProfiles && showViewMessages && (
        <ViewMessagesDialog
          chatEnabled={socketState?.chatEnabled !== false}
          language={language}
          messages={visibleMessages}
          onClose={() => setShowViewMessages(false)}
          onRetry={retryChat}
          onSelectRole={setSelectedRole}
          onSend={sendChat}
          selectedRole={selectedRole}
        />
      )}

      {showPreviousPolls && (
        <PreviousPollsDialog
          language={language}
          onClose={() => setShowPreviousPolls(false)}
          onSelect={(pollId) => {
            setShowPreviousPolls(false)
            setSelectedPollId(pollId)
            socketRef.current?.loadFullPollDetails(pollId)
          }}
          polls={socketState?.previousPolls ?? []}
        />
      )}

      {selectedPoll && (
        <PollDialog
          currentPeerId={socketState?.currentPeerId ?? ''}
          currentUserId={socketState?.currentUserId ?? ''}
          key={selectedPoll.pollId}
          language={language}
          leaderboard={
            socketState?.pollLeaderboard[selectedPoll.pollId] ?? selectedPoll.leaderboard
          }
          onClose={() => setSelectedPollId(null)}
          onViewResults={() => socketRef.current?.loadFullPollDetails(selectedPoll.pollId)}
          roomTeacherName={teacherName}
          studentName={effectiveName}
          onSubmit={(questionIndex, optionIndex, durationMs) =>
            socketRef.current?.submitPollAnswer(
              selectedPoll.pollId,
              questionIndex,
              optionIndex,
              durationMs,
            )
          }
          poll={selectedPoll}
        />
      )}
    </section>
  )
}

function cleanResolutionHeight(height: number): number {
  // Android LivePlayer resolution cleaning ranges.
  if (height >= 120 && height <= 160) return 144
  if (height >= 220 && height <= 260) return 240
  if (height >= 340 && height <= 380) return 360
  if (height >= 460 && height <= 500) return 480
  if (height >= 520 && height <= 560) return 540
  if (height >= 700 && height <= 740) return 720
  if (height >= 1060 && height <= 1100) return 1080
  if (height >= 1400 && height <= 1480) return 1440
  return height
}

function LiveVideoPlayer({
  masterUrl,
  candidateUrls,
  watermark,
  language,
  onBack,
}: {
  masterUrl?: string
  candidateUrls: string[]
  watermark: string
  language: 'bn' | 'en'
  onBack?: () => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [activeSource, setActiveSource] = useState<string | undefined>(undefined)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [levels, setLevels] = useState<
    Array<{ index: number; height: number; bitrate: number }>
  >([])
  const [selectedLevel, setSelectedLevel] = useState(-1)
  const [currentHeight, setCurrentHeight] = useState<number | undefined>(undefined)
  const [liveDelay, setLiveDelay] = useState(0)
  const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'fill'>('contain')
  const [scale, setScale] = useState(1)
  const [error, setError] = useState('')
  const [ended, setEnded] = useState(false)
  const bufferingTimerRef = useRef<number | null>(null)
  const retryCountRef = useRef(0)
  const retryTimerRef = useRef<number | null>(null)
  const pausedByUserRef = useRef(false)
  const [pausedByUser, setPausedByUser] = useState(false)
  const setPausedByUserBoth = (value: boolean) => {
    pausedByUserRef.current = value
    setPausedByUser(value)
  }

  // Android allUrls = [masterUrl] + candidateUrls, distinct, non-blank and
  // not "null" (case-insensitive). The active source is state, so candidate
  // reordering does not silently switch playback.
  const sources = useMemo(
    () => [
      ...new Set(
        [masterUrl, ...candidateUrls].filter(
          (url): url is string =>
            Boolean(url?.trim()) && url!.toLowerCase() !== 'null',
        ),
      ),
    ],
    [candidateUrls, masterUrl],
  )
  const source =
    activeSource && sources.includes(activeSource) ? activeSource : sources[0]

  useEffect(() => {
    if (masterUrl?.trim() && masterUrl.toLowerCase() !== 'null') {
      setActiveSource(masterUrl)
    }
  }, [masterUrl])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !source) return
    setError('')
    setEnded(false)
    setBuffering(true)
    setLevels([])
    setSelectedLevel(-1)
    setCurrentHeight(undefined)
    retryCountRef.current = 0

    const sourceIndex = sources.indexOf(source)
    const showStreamError = () => {
      setBuffering(false)
      setError(
        tr(
          language,
          'Network or stream connection error.',
          'নেটওয়ার্ক বা স্ট্রিম সংযোগে সমস্যা হয়েছে।',
        ),
      )
    }
    const failover = (): boolean => {
      if (sourceIndex >= 0 && sourceIndex < sources.length - 1) {
        setActiveSource(sources[sourceIndex + 1])
        return true
      }
      return false
    }
    const isNaturalEnd = () =>
      Number.isFinite(video.duration) &&
      video.duration > 0 &&
      video.duration - video.currentTime <= 3
    const scheduleRetry = (delayMs: number, action: () => void) => {
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = window.setTimeout(action, delayMs)
    }
    const seekToLiveEdge = () => {
      const livePosition = hlsRef.current?.liveSyncPosition
      if (livePosition && Number.isFinite(livePosition)) {
        video.currentTime = livePosition
      }
    }

    if (source.includes('.m3u8') && Hls.isSupported()) {
      // Closest Hls.js mapping of Android's ExoPlayer live configuration:
      // 7.5s target offset, 25s max offset, 60s max / 30s back buffer,
      // 3.5 Mbps initial estimate, up to 16 load retries.
      const hls = new Hls({
        enableWorker: true,
        liveSyncDuration: 7.5,
        liveMaxLatencyDuration: 25,
        maxBufferLength: 60,
        backBufferLength: 30,
        abrEwmaDefaultEstimate: 3_500_000,
        fragLoadingMaxRetry: 16,
        manifestLoadingMaxRetry: 16,
        levelLoadingMaxRetry: 16,
        fragLoadingRetryDelay: 350,
        manifestLoadingRetryDelay: 350,
        levelLoadingRetryDelay: 350,
      })
      hlsRef.current = hls
      hls.loadSource(source)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const byHeight = new Map<number, { index: number; height: number; bitrate: number }>()
        hls.levels.forEach((level, index) => {
          const shortSide = Math.min(level.width || level.height, level.height || level.width)
          const height = cleanResolutionHeight(shortSide)
          const existing = byHeight.get(height)
          if (!existing || level.bitrate > existing.bitrate) {
            byHeight.set(height, { index, height, bitrate: level.bitrate })
          }
        })
        setLevels([...byHeight.values()].sort((a, b) => b.height - a.height))
        void video.play().catch(() => undefined)
      })
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
        const level = hls.levels[data.level]
        if (level) {
          setCurrentHeight(
            cleanResolutionHeight(
              Math.min(level.width || level.height, level.height || level.width),
            ),
          )
        }
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (isNaturalEnd()) {
          if (!failover()) {
            setBuffering(false)
            setPlaying(false)
            setEnded(true)
          }
          return
        }
        const behindLiveWindow =
          data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR ||
          data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL
        if (behindLiveWindow && retryCountRef.current < 3) {
          retryCountRef.current += 1
          scheduleRetry(0, () => {
            seekToLiveEdge()
            hls.startLoad()
            void video.play().catch(() => undefined)
          })
          return
        }
        if (retryCountRef.current < 4) {
          retryCountRef.current += 1
          const delayMs = 900 * retryCountRef.current
          scheduleRetry(delayMs, () => {
            seekToLiveEdge()
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError()
            else hls.startLoad()
            void video.play().catch(() => undefined)
          })
          return
        }
        if (!failover()) showStreamError()
      })
    } else {
      video.src = source
      void video.play().catch(() => undefined)
    }

    const onError = () => {
      if (isNaturalEnd()) {
        if (!failover()) {
          setBuffering(false)
          setPlaying(false)
          setEnded(true)
        }
      } else if (!failover()) {
        showStreamError()
      }
    }
    video.addEventListener('error', onError)
    return () => {
      video.removeEventListener('error', onError)
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
    // sources identity changes with socket candidates; activeSource owns failover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, source])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const video = videoRef.current
      const hls = hlsRef.current
      if (!video) return
      const livePosition = hls?.liveSyncPosition
      if (livePosition && Number.isFinite(livePosition)) {
        setLiveDelay(Math.max(0, Math.trunc(livePosition - video.currentTime)))
      } else if (!Number.isFinite(video.duration) && video.seekable.length > 0) {
        // Duration fallback is for live media only, never VOD.
        const liveEdge = video.seekable.end(video.seekable.length - 1)
        setLiveDelay(Math.max(0, Math.trunc(liveEdge - video.currentTime)))
      } else {
        setLiveDelay(0)
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const backToLive = () => {
    const video = videoRef.current
    if (!video) return
    const livePosition = hlsRef.current?.liveSyncPosition
    if (livePosition && Number.isFinite(livePosition)) video.currentTime = livePosition
    else if (Number.isFinite(video.duration) && video.duration > 5) {
      video.currentTime = video.duration - 4.5
    }
    video.playbackRate = 1
    setPausedByUserBoth(false)
    void video.play().catch(() => undefined)
  }

  const togglePlay = () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      setPausedByUserBoth(false)
      void video.play().catch(() => undefined)
    } else {
      setPausedByUserBoth(true)
      video.pause()
    }
  }

  const qualityLabel =
    selectedLevel === -1
      ? currentHeight
        ? `Auto • ${currentHeight}p`
        : 'Auto'
      : `${levels.find((level) => level.index === selectedLevel)?.height ?? ''}p`

  return (
    <div
      className="group relative overflow-hidden rounded-[1.75rem] bg-black ring-1 ring-white/10"
      ref={containerRef}
    >
      {source ? (
        <video
          className="aspect-video w-full bg-black transition-transform duration-300"
          onCanPlay={() => {
            retryCountRef.current = 0
            if (bufferingTimerRef.current !== null) {
              window.clearTimeout(bufferingTimerRef.current)
            }
            setBuffering(false)
          }}
          onClick={togglePlay}
          onEnded={() => {
            setPlaying(false)
            setBuffering(false)
            setEnded(true)
          }}
          onDoubleClick={() => setScale((value) => (value > 1 ? 1 : 1.5))}
          onPause={() => {
            setPlaying(false)
            if (bufferingTimerRef.current !== null) {
              window.clearTimeout(bufferingTimerRef.current)
            }
            setBuffering(false)
          }}
          onPlay={() => {
            setPlaying(true)
            if (bufferingTimerRef.current !== null) {
              window.clearTimeout(bufferingTimerRef.current)
            }
            setBuffering(false)
          }}
          onWaiting={() => {
            // Android debounces the buffering spinner by 400 ms and
            // suppresses it while paused by the user.
            if (pausedByUserRef.current) return
            if (bufferingTimerRef.current !== null) {
              window.clearTimeout(bufferingTimerRef.current)
            }
            bufferingTimerRef.current = window.setTimeout(
              () => setBuffering(true),
              400,
            )
          }}
          playsInline
          ref={videoRef}
          style={{
            objectFit: fitMode,
            transform: `scale(${scale})`,
          }}
        />
      ) : (
        <div className="grid aspect-video place-items-center p-8 text-center">
          <div>
            <LoaderCircle className="mx-auto animate-spin text-[#38BDF8]" size={42} />
            <p className="mt-4 font-display text-xl font-extrabold">
              {tr(language, 'Connecting to live stream…', 'লাইভ স্ট্রিমে সংযোগ হচ্ছে…')}
            </p>
          </div>
        </div>
      )}

      {watermark && (
        <div className="pointer-events-none absolute right-4 top-4 max-w-[55%] truncate rounded-full bg-black/35 px-3 py-1 text-xs font-bold text-white/75 backdrop-blur">
          {watermark}
        </div>
      )}
      <div className="pointer-events-none absolute left-4 top-4 rounded-full bg-rose-500 px-3 py-1 text-xs font-extrabold">
        LIVE{liveDelay > 15 ? ` • -${liveDelay}s` : ''}
      </div>
      {buffering && source && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/25">
          <LoaderCircle className="animate-spin text-white" size={46} />
        </div>
      )}
      {ended && !error && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 p-6 text-center">
          <div>
            <p className="font-display text-2xl font-extrabold">
              {tr(language, 'Live broadcast ended', 'লাইভ ক্লাস সম্প্রচার সমাপ্ত হয়েছে')}
            </p>
            <p className="mt-2 text-white/70">
              {tr(
                language,
                'You can replay the class from the beginning',
                'আপনি ক্লাসটি পুনরায় প্রথম থেকে দেখতে পারেন',
              )}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                className="rounded-2xl bg-[#0284C7] px-5 py-3 font-extrabold"
                onClick={() => {
                  const video = videoRef.current
                  setEnded(false)
                  if (video) {
                    video.currentTime = 0
                    setPausedByUserBoth(false)
                    void video.play().catch(() => undefined)
                  }
                }}
                type="button"
              >
                {tr(language, 'Replay', 'পুনরায় দেখুন')}
              </button>
              {sources.length > 1 && (
                <button
                  className="rounded-2xl bg-white/15 px-5 py-3 font-extrabold"
                  onClick={() => {
                    setEnded(false)
                    setActiveSource(sources[(sources.indexOf(source ?? '') + 1) % sources.length])
                  }}
                  type="button"
                >
                  {tr(language, 'Watch Recording', 'রেকর্ডিং দেখুন')}
                </button>
              )}
              {onBack && (
                <button
                  className="rounded-2xl border border-white/25 px-5 py-3 font-extrabold"
                  onClick={onBack}
                  type="button"
                >
                  {tr(language, 'Go Back', 'ফিরে যান')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {error && !ended && (
        <div className="absolute inset-0 grid place-items-center bg-black/70 p-6 text-center">
          <div>
            <p className="font-display text-2xl font-extrabold">
              {tr(language, 'Video stream interrupted', 'ভিডিও স্ট্রিম লোড হতে বিঘ্ন ঘটেছে')}
            </p>
            <p className="mt-2 text-white/70">{error}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <button
                className="rounded-2xl bg-[#0284C7] px-5 py-3 font-extrabold"
                onClick={() => {
                  setError('')
                  retryCountRef.current = 0
                  const video = videoRef.current
                  if (hlsRef.current) hlsRef.current.startLoad()
                  else if (video && source) video.src = source
                  void video?.play().catch(() => undefined)
                }}
                type="button"
              >
                {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
              </button>
              {sources.length > 1 && (
                <button
                  className="rounded-2xl bg-white/15 px-5 py-3 font-extrabold text-[#38BDF8]"
                  onClick={() => {
                    setError('')
                    setActiveSource(sources[(sources.indexOf(source ?? '') + 1) % sources.length])
                  }}
                  type="button"
                >
                  {tr(language, 'Alternate Stream', 'বিকল্প স্ট্রিম')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-2 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-4 pt-12">
        <button
          aria-label={playing ? tr(language, 'Pause', 'পজ') : tr(language, 'Play', 'প্লে')}
          className="rounded-full bg-white/15 p-3 backdrop-blur transition hover:bg-white/25"
          onClick={togglePlay}
          type="button"
        >
          {playing ? <Pause size={20} /> : <Play size={20} />}
        </button>
        <button
          className="rounded-full bg-rose-500 px-4 py-2 text-sm font-extrabold transition hover:bg-rose-600"
          onClick={backToLive}
          type="button"
        >
          {!playing && pausedByUser
            ? tr(language, '⚡ Back to Live', '⚡ লাইভে ফিরুন')
            : liveDelay > 15
              ? tr(
                  language,
                  `⚡ ${liveDelay}s behind • Sync`,
                  `⚡ ${liveDelay}s পিছিয়ে • সিঙ্ক করুন`,
                )
              : tr(language, 'Live Synced', 'লাইভ সিঙ্কড')}
        </button>
        {levels.length > 1 && (
          <select
            aria-label={tr(language, 'Quality', 'কোয়ালিটি')}
            className="rounded-full border border-white/15 bg-slate-950/80 px-3 py-2 text-sm font-bold text-white outline-none"
            onChange={(event) => {
              const level = Number(event.target.value)
              setSelectedLevel(level)
              if (hlsRef.current) hlsRef.current.currentLevel = level
            }}
            value={selectedLevel}
          >
            <option value={-1}>
              {selectedLevel === -1 && !currentHeight
                ? tr(language, 'Auto (Adaptive)', 'Auto (স্বয়ংক্রিয়)')
                : qualityLabel}
            </option>
            {levels.map((level) => (
              <option key={level.index} value={level.index}>
                {level.height
                  ? `${level.height}p • ${
                      level.height >= 1080
                        ? 'Full HD'
                        : level.height >= 720
                          ? 'HD'
                          : level.height >= 480
                            ? 'SD'
                            : level.height >= 360
                              ? 'Medium'
                              : level.height >= 240
                                ? 'Low'
                                : 'Data Saver'
                    }`
                  : `Level ${level.index + 1}`}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={tr(language, 'Video fit', 'ভিডিও ফিট')}
          className="rounded-full border border-white/15 bg-slate-950/80 px-3 py-2 text-sm font-bold text-white outline-none"
          onChange={(event) => {
            setFitMode(event.target.value as typeof fitMode)
            setScale(1)
          }}
          value={fitMode}
        >
          <option value="contain">{tr(language, 'Fit Screen', 'ফিট স্ক্রিন (Fit)')}</option>
          <option value="cover">{tr(language, 'Zoom & Fill', 'জুম ও ফিল স্ক্রিন (Zoom & Fill)')}</option>
          <option value="fill">{tr(language, 'Stretch Full', 'পূর্ণ পর্দা (Stretch Full)')}</option>
        </select>
        <button
          aria-label={tr(language, 'Zoom out', 'জুম কমান')}
          className="rounded-full bg-white/15 px-3 py-2 text-sm font-extrabold disabled:opacity-40"
          disabled={scale <= 1}
          onClick={() => setScale((value) => Math.max(1, value - 0.25))}
          type="button"
        >
          −
        </button>
        <span className="min-w-14 text-center text-sm font-extrabold">
          {Math.round(scale * 100)}%
        </span>
        <button
          aria-label={tr(language, 'Zoom in', 'জুম বাড়ান')}
          className="rounded-full bg-white/15 px-3 py-2 text-sm font-extrabold disabled:opacity-40"
          disabled={scale >= 4}
          onClick={() => setScale((value) => Math.min(4, value + 0.25))}
          type="button"
        >
          +
        </button>
        {'pictureInPictureEnabled' in document && document.pictureInPictureEnabled && (
          <button
            className="rounded-full bg-white/15 px-4 py-2 text-sm font-extrabold"
            onClick={() => {
              const video = videoRef.current as
                | (HTMLVideoElement & { requestPictureInPicture?: () => Promise<void> })
                | null
              void video?.requestPictureInPicture?.().catch(() => undefined)
            }}
            type="button"
          >
            PiP
          </button>
        )}
        <button
          aria-label={tr(language, 'Fullscreen', 'পূর্ণ পর্দা')}
          className="ml-auto rounded-full bg-white/15 p-3 transition hover:bg-white/25"
          onClick={() => void containerRef.current?.requestFullscreen().catch(() => undefined)}
          type="button"
        >
          <Maximize size={19} />
        </button>
      </div>
    </div>
  )
}

function ViewMessagesDialog({
  messages,
  language,
  chatEnabled,
  selectedRole,
  onSelectRole,
  onSend,
  onRetry,
  onClose,
}: {
  messages: LiveChatMessage[]
  language: 'bn' | 'en'
  chatEnabled: boolean
  selectedRole: LiveChatTargetRole
  onSelectRole: (role: LiveChatTargetRole) => void
  onSend: (text: string) => void
  onRetry: (message: LiveChatMessage) => void
  onClose: () => void
}) {
  // Android LiveViewMessagesDialog: only rendered for can_view_profiles.
  const [category, setCategory] = useState<'all' | 'students' | 'teacher' | 'mine'>('all')
  const [senderFilter, setSenderFilter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [input, setInput] = useState('')
  const senders = useMemo(() => {
    const byName = new Map<string, { name: string; count: number; isTeacher: boolean }>()
    for (const message of messages) {
      const name = message.senderName.trim() || tr(language, 'Student', 'শিক্ষার্থী')
      const entry = byName.get(name.toLowerCase()) ?? { name, count: 0, isTeacher: false }
      entry.count += 1
      entry.isTeacher = entry.isTeacher || (message.isTeacher && !message.isMine)
      byName.set(name.toLowerCase(), entry)
    }
    return [...byName.values()]
  }, [language, messages])
  const filtered = messages.filter((message) => {
    if (category === 'students' && message.isTeacher && !message.isMine) return false
    if (
      category === 'teacher' &&
      !((message.isTeacher && !message.isMine) || message.targetRole === 'teacher')
    )
      return false
    if (category === 'mine' && !message.isMine) return false
    if (
      senderFilter &&
      (message.senderName.trim() || tr(language, 'Student', 'শিক্ষার্থী')).toLowerCase() !==
        senderFilter.toLowerCase()
    )
      return false
    const query = search.trim().toLowerCase()
    return (
      !query ||
      message.senderName.toLowerCase().includes(query) ||
      message.message.toLowerCase().includes(query)
    )
  })
  const categories: Array<[typeof category, string]> = [
    ['all', tr(language, `All (${messages.length})`, `সব (${messages.length})`)],
    [
      'students',
      tr(
        language,
        `Students (${messages.filter((m) => !(m.isTeacher && !m.isMine)).length})`,
        `স্টুডেন্ট (${messages.filter((m) => !(m.isTeacher && !m.isMine)).length})`,
      ),
    ],
    [
      'teacher',
      tr(
        language,
        `Teacher (${messages.filter((m) => (m.isTeacher && !m.isMine) || m.targetRole === 'teacher').length})`,
        `শিক্ষক (${messages.filter((m) => (m.isTeacher && !m.isMine) || m.targetRole === 'teacher').length})`,
      ),
    ],
    [
      'mine',
      tr(
        language,
        `Mine (${messages.filter((m) => m.isMine).length})`,
        `আমার (${messages.filter((m) => m.isMine).length})`,
      ),
    ],
  ]
  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[75] grid place-items-center bg-slate-950/80 p-3 backdrop-blur sm:p-6">
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-[1.75rem] bg-[#0B1426] ring-1 ring-white/15">
        <div className="flex items-start justify-between gap-4 p-6 pb-4">
          <div>
            <h4 className="font-display text-2xl font-extrabold">
              {tr(language, 'All Messages', 'ভিউ ম্যাসেজ')}
            </h4>
            <p className="mt-1 text-sm font-bold text-white/55">
              {tr(
                language,
                `${messages.length} messages • ${senders.length} participants`,
                `মোট ${messages.length}টি মেসেজ • ${senders.length} জন অংশগ্রহণকারী`,
              )}
            </p>
          </div>
          <button
            aria-label={tr(language, 'Close', 'বন্ধ করুন')}
            className="rounded-full bg-white/10 p-2.5"
            onClick={onClose}
            type="button"
          >
            <X size={19} />
          </button>
        </div>
        <div className="space-y-3 px-6">
          <div className="flex flex-wrap gap-2">
            {categories.map(([key, label]) => (
              <button
                className={`rounded-full px-3 py-1.5 text-sm font-extrabold ${category === key ? 'bg-[#0284C7]' : 'bg-white/10'}`}
                key={key}
                onClick={() => setCategory(key)}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          {senders.length > 0 && (
            <div>
              <p className="text-sm font-bold text-white/55">
                {tr(
                  language,
                  'Senders (tap a name to filter):',
                  'কে মেসেজ করেছে (নামের ওপর ট্যাপ করে ফিল্টার করুন):',
                )}
              </p>
              <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                <button
                  className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-bold ${senderFilter === null ? 'bg-[#0284C7]' : 'bg-white/10'}`}
                  onClick={() => setSenderFilter(null)}
                  type="button"
                >
                  {tr(
                    language,
                    `All Senders (${senders.length})`,
                    `সকল প্রেরক (${senders.length})`,
                  )}
                </button>
                {senders.map((sender) => (
                  <button
                    className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-bold ${senderFilter?.toLowerCase() === sender.name.toLowerCase() ? 'bg-[#0284C7]' : 'bg-white/10'}`}
                    key={sender.name}
                    onClick={() =>
                      setSenderFilter((current) =>
                        current?.toLowerCase() === sender.name.toLowerCase() ? null : sender.name,
                      )
                    }
                    type="button"
                  >
                    {sender.name} ({sender.count})
                  </button>
                ))}
              </div>
            </div>
          )}
          <input
            className="w-full rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 font-semibold text-white outline-none placeholder:text-white/35 focus:border-[#38BDF8]"
            onChange={(event) => setSearch(event.target.value)}
            placeholder={tr(language, 'Search by name or message...', 'নাম বা মেসেজ লিখে খুঁজুন...')}
            value={search}
          />
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-6">
          {filtered.length === 0 ? (
            <div className="grid h-full place-items-center text-center">
              <div>
                <p className="font-display text-lg font-extrabold">
                  {tr(language, 'No messages found', 'কোনো মেসেজ পাওয়া যায়নি')}
                </p>
                <p className="mt-1 text-sm text-white/55">
                  {tr(
                    language,
                    'Messages sent in class will appear here instantly',
                    'ক্লাসে কেউ মেসেজ পাঠালে তা সাথে সাথে এখানে দেখা যাবে',
                  )}
                </p>
              </div>
            </div>
          ) : (
            filtered.map((message) => (
              <article className="rounded-2xl bg-white/[.06] p-4" key={message.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-extrabold">{message.senderName}</p>
                  {message.isTeacher && !message.isMine && (
                    <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-extrabold text-emerald-300">
                      {tr(language, 'Teacher', 'শিক্ষক')}
                    </span>
                  )}
                  <span className="text-xs text-white/45">• {message.timestamp}</span>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-white/90">{message.message}</p>
                {message.isMine && message.status === 'FAILED' && (
                  <button
                    className="mt-2 text-sm font-bold text-[#38BDF8] underline"
                    onClick={() => onRetry(message)}
                    type="button"
                  >
                    {tr(language, 'Failed', 'ব্যর্থ')} • {tr(language, 'Retry', 'পুনরায় পাঠান')}
                  </button>
                )}
              </article>
            ))
          )}
        </div>
        <div className="space-y-3 border-t border-white/10 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-extrabold text-white/60">
              {tr(language, 'Send to:', 'পাঠান:')}
            </span>
            {(
              [
                ['teacher', tr(language, '➔ Teacher', '➔ শিক্ষক')],
                ['student', tr(language, '➔ Students', '➔ সকল স্টুডেন্ট')],
                ['all', tr(language, '➔ Everyone', '➔ সবাইকে (* All)')],
              ] as Array<[LiveChatTargetRole, string]>
            ).map(([role, label]) => (
              <button
                className={`rounded-full px-3 py-1.5 text-sm font-extrabold ${selectedRole === role ? 'bg-[#0284C7]' : 'bg-white/10'}`}
                key={role}
                onClick={() => onSelectRole(role)}
                type="button"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 font-semibold text-white outline-none placeholder:text-white/35 focus:border-[#38BDF8]"
              disabled={!chatEnabled}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && input.trim()) {
                  onSend(input)
                  setInput('')
                }
              }}
              placeholder={tr(language, 'Write a message...', 'মেসেজ লিখুন...')}
              value={input}
            />
            <button
              aria-label={tr(language, 'Send', 'পাঠান')}
              className="rounded-2xl bg-[#0284C7] p-3 disabled:opacity-50"
              disabled={!input.trim() || !chatEnabled}
              onClick={() => {
                onSend(input)
                setInput('')
              }}
              type="button"
            >
              <Send size={20} />
            </button>
          </div>
        </div>
      </div>
    </div>
    </ModalPortal>
  )
}

function PreviousPollsDialog({
  polls,
  language,
  onClose,
  onSelect,
}: {
  polls: LivePollItem[]
  language: 'bn' | 'en'
  onClose: () => void
  onSelect: (pollId: string) => void
}) {
  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[75] grid place-items-center bg-slate-950/80 p-3 backdrop-blur sm:p-6">
      <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-[1.75rem] bg-[#0B1426] p-6 ring-1 ring-white/15">
        <div className="flex items-center justify-between gap-4">
          <h4 className="font-display text-2xl font-extrabold">
            {tr(language, 'All Polls & Quizzes', 'সকল পোল ও কুইজ')}
          </h4>
          <button
            aria-label={tr(language, 'Close polls', 'পোল বন্ধ করুন')}
            className="rounded-full bg-white/10 p-2.5"
            onClick={onClose}
            type="button"
          >
            <X size={19} />
          </button>
        </div>
        {polls.length === 0 ? (
          <p className="mt-8 text-center font-bold text-white/60">
            {tr(
              language,
              'No polls or quizzes started yet',
              'এখনো কোনো পোল বা কুইজ শুরু হয়নি',
            )}
          </p>
        ) : (
          <div className="mt-6 space-y-3">
            {polls.map((poll) => {
              const voted = hasUserVoted(poll)
              return (
                <button
                  className="flex w-full items-center gap-3 rounded-3xl bg-white/[.06] p-4 text-left sm:gap-4 sm:p-5 transition hover:bg-white/[.1]"
                  key={poll.pollId}
                  onClick={() => onSelect(poll.pollId)}
                  type="button"
                >
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-500/15 text-[#38BDF8]">
                    <BarChart3 />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-extrabold">{poll.title}</span>
                    <span className="mt-1 block text-sm font-bold text-white/55">
                      {isPollEnded(poll) ? 'ENDED' : 'LIVE'}
                      {' • '}
                      {voted
                        ? tr(language, '✓ Answered', '✓ আপনি উত্তর দিয়েছেন')
                        : tr(language, 'Not answered', 'উত্তর দেওয়া হয়নি')}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-[#0284C7] px-4 py-2 text-sm font-extrabold">
                    {isPollLive(poll) && !voted
                      ? tr(language, 'Answer', 'উত্তর দিন')
                      : tr(language, 'View', 'দেখুন')}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
    </ModalPortal>
  )
}

function formatDurationSeconds(seconds: number): string {
  // Android BigDecimal scale 2 HALF_UP, strip trailing zeros.
  const rounded = Math.round((seconds + Number.EPSILON) * 100) / 100
  return String(rounded)
}

function PollDialog({
  poll,
  leaderboard,
  language,
  roomTeacherName,
  studentName,
  currentUserId,
  currentPeerId,
  onClose,
  onSubmit,
  onViewResults,
}: {
  poll: LivePollItem
  leaderboard: LivePollItem['leaderboard']
  language: 'bn' | 'en'
  roomTeacherName: string
  studentName: string
  currentUserId: string
  currentPeerId: string
  onClose: () => void
  onSubmit: (questionIndex: number, optionIndex: number, durationMs: number) => void
  onViewResults: () => void
}) {
  const [selectedOption, setSelectedOption] = useState<number | null>(null)
  const [showResults, setShowResults] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [openedAt] = useState(() => Date.now())
  const question = poll.questions[0]
  const submitted = hasUserVoted(poll)
  const effectiveSelectedOption = submitted
    ? poll.userResponse!.selectedOptionIndex > 0
      ? poll.userResponse!.selectedOptionIndex
      : (poll.userResponse!.selectedOptionIndices[0] ?? selectedOption)
    : selectedOption
  const ended = isPollEnded(poll)
  const live = isPollLive(poll)
  const quizOrPoll = isPollQuiz(poll)
      ? tr(language, 'Quiz', 'কুইজ')
      : tr(language, 'Poll', 'পোল')
  const teacher = poll.teacherName.trim() ? poll.teacherName : roomTeacherName

  useEffect(() => {
    if (!live || submitted) return
    const update = () =>
      setElapsedSeconds(
        Math.max(0, Math.trunc((Date.now() - openedAt) / 1000)),
      )
    update()
    const timer = window.setInterval(update, 500)
    return () => window.clearInterval(timer)
  }, [live, openedAt, submitted])

  const isMineEntry = (entry: LivePollItem['leaderboard'][number]): boolean =>
    (Boolean(currentUserId.trim()) &&
      entry.userId.toLowerCase() === currentUserId.toLowerCase()) ||
    (Boolean(currentPeerId.trim()) &&
      entry.peerId.toLowerCase() === currentPeerId.toLowerCase()) ||
    (Boolean(studentName.trim()) &&
      entry.userName.toLowerCase() === studentName.trim().toLowerCase())
  const myLeaderboard = leaderboard.find(isMineEntry)
  const totalQuestions = Math.max(poll.questionsCount, 1)
  const maxScore = (question?.weight ?? 10) * totalQuestions
  const summaryCorrect = myLeaderboard
    ? myLeaderboard.correctResponses > 0
    : poll.userResponse && question?.correctOptionIndex != null
      ? poll.userResponse.selectedOptionIndex === question.correctOptionIndex
      : poll.userResponse
        ? poll.userResponse.isCorrect
        : false
  const rankText =
    myLeaderboard && myLeaderboard.position > 0 ? `#${myLeaderboard.position}` : '-'
  const pointsText = myLeaderboard
    ? `${myLeaderboard.score}/${maxScore}`
    : poll.userResponse
      ? `${summaryCorrect ? maxScore : 0}/${maxScore}`
      : `0/${maxScore}`
  const timeText =
    myLeaderboard && myLeaderboard.durationSeconds > 0
      ? `${formatDurationSeconds(myLeaderboard.durationSeconds)}s`
      : poll.userResponse && poll.userResponse.durationMs > 0
        ? `${formatDurationSeconds(poll.userResponse.durationMs / 1000)}s`
        : '-'
  const correctText = `${
    myLeaderboard?.correctResponses ?? (summaryCorrect ? 1 : 0)
  }/${totalQuestions}`
  const totalOptionVotes = question
    ? Math.max(
        question.totalVotes,
        question.options.reduce((sum, option) => sum + option.votesCount, 0),
      )
    : 0

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[76] grid place-items-center bg-slate-950/80 p-3 backdrop-blur sm:p-6">
      <div className="max-h-[94dvh] w-full max-w-3xl overflow-y-auto rounded-[1.75rem] bg-[#0B1426] p-6 ring-1 ring-white/15 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-2">
              <span
                className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                  ended ? 'bg-white/10 text-white/65' : 'bg-rose-500 text-white'
                }`}
              >
                {ended ? tr(language, 'ENDED', 'শেষ') : tr(language, 'LIVE', 'লাইভ')}
              </span>
              {live && !submitted && (
                <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold text-[#38BDF8]">
                  {elapsedSeconds}s
                </span>
              )}
            </span>
            <h4 className="font-display mt-3 text-2xl font-extrabold">
              {poll.title} {quizOrPoll}
            </h4>
            {teacher.trim() && (
              <p className="mt-1 font-semibold text-white/60">
                {tr(
                  language,
                  `${teacher} started a ${quizOrPoll}`,
                  `${teacher} একটি ${quizOrPoll} শুরু করেছেন`,
                )}
              </p>
            )}
          </div>
          <button
            aria-label={tr(language, 'Close poll', 'পোল বন্ধ করুন')}
            className="shrink-0 rounded-full bg-white/10 p-2.5"
            onClick={onClose}
            type="button"
          >
            <X size={19} />
          </button>
        </div>

        {!question ? (
          <div className="grid min-h-56 place-items-center text-center">
            <div>
              <LoaderCircle className="mx-auto animate-spin text-[#38BDF8]" size={38} />
              <p className="mt-3 font-bold text-white/65">
                {tr(language, 'Loading poll question...', 'পোলের প্রশ্ন লোড হচ্ছে...')}
              </p>
            </div>
          </div>
        ) : (
          <>
            <p className="mt-7 text-xs font-extrabold tracking-wide text-white/50">
              {`QUESTION ${question.index} OF ${totalQuestions} : ${question.type
                .toUpperCase()
                .replaceAll('-', ' ')}`}
            </p>
            <p className="font-display mt-2 text-xl font-extrabold leading-relaxed">
              {question.text}
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {question.options.map((option) => {
                const mine = effectiveSelectedOption === option.index
                const revealCorrect =
                  ended && question.correctOptionIndex === option.index
                const revealWrong = ended && mine && !revealCorrect
                const percent =
                  totalOptionVotes > 0
                    ? Math.trunc((option.votesCount * 100) / totalOptionVotes)
                    : 0
                return (
                  <button
                    className={`relative overflow-hidden rounded-3xl p-5 text-left ring-2 transition ${
                      revealCorrect
                        ? 'bg-emerald-500/18 ring-emerald-400'
                        : revealWrong
                          ? 'bg-rose-500/18 ring-rose-400'
                          : mine
                            ? 'bg-sky-500/18 ring-[#38BDF8]'
                            : 'bg-white/[.06] ring-transparent hover:bg-white/[.1]'
                    }`}
                    disabled={submitted || ended}
                    key={option.index}
                    onClick={() => setSelectedOption(option.index)}
                    type="button"
                  >
                    {ended && totalOptionVotes > 0 && option.votesCount > 0 && (
                      <span
                        className="absolute inset-y-0 left-0 bg-white/[.07]"
                        style={{ width: `${percent}%` }}
                      />
                    )}
                    <span className="relative flex items-start gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/12 font-display font-extrabold">
                        {String.fromCharCode(64 + option.index)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-extrabold">{option.text}</span>
                        {mine && (
                          <span className="mt-1 block text-sm font-bold text-[#7DD3FC]">
                            {tr(language, 'Your Answer', 'আপনার উত্তর')}
                          </span>
                        )}
                        {ended && totalOptionVotes > 0 && option.votesCount > 0 && (
                          <span className="mt-1 block text-sm font-bold text-white/55">
                            {percent}%
                          </span>
                        )}
                      </span>
                      {revealCorrect && <CheckCircle2 className="shrink-0 text-emerald-300" />}
                      {revealWrong && <XCircle className="shrink-0 text-rose-300" />}
                    </span>
                  </button>
                )
              })}
            </div>

            {submitted && !ended && (
              <div className="mt-6 rounded-3xl bg-emerald-500/12 p-5 text-center ring-1 ring-emerald-300/30">
                <p className="font-bold text-emerald-100">
                  {tr(
                    language,
                    'Your answer has been submitted! Results and leaderboard will appear once the poll ends.',
                    'আপনার উত্তর সফলভাবে জমা হয়েছে! পোল শেষ হলে চূড়ান্ত ফলাফল ও লিডারবোর্ড দেখতে পাবেন।',
                  )}
                </p>
              </div>
            )}

            {!ended && !submitted ? (
              <button
                className="mt-6 w-full rounded-2xl bg-gradient-to-r from-[#0284C7] to-[#00B4D8] px-6 py-4 font-display text-lg font-extrabold transition disabled:opacity-50"
                disabled={effectiveSelectedOption === null}
                onClick={() => {
                  if (effectiveSelectedOption === null) return
                  onSubmit(
                    question.index,
                    effectiveSelectedOption,
                    Math.max(100, Date.now() - openedAt),
                  )
                }}
                type="button"
              >
                {tr(language, 'Submit Answer', 'উত্তর দিন')}
              </button>
            ) : (
              !showResults && (
                <button
                  className="mt-6 w-full rounded-2xl bg-[#0284C7] px-6 py-4 font-display text-lg font-extrabold transition hover:bg-[#0369A1]"
                  onClick={() => {
                    onViewResults()
                    setShowResults(true)
                  }}
                  type="button"
                >
                  {tr(language, 'View Results', 'ফলাফল দেখুন')}
                </button>
              )
            )}

            {showResults && (
              <div className="mt-7">
                <h5 className="font-display text-xl font-extrabold">
                  {tr(language, 'Participation Summary', 'অংশগ্রহণের সারসংক্ষেপ')}
                </h5>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    [tr(language, 'YOUR RANK', 'আপনার র‍্যাঙ্ক'), rankText],
                    [tr(language, 'POINTS', 'পয়েন্ট'), pointsText],
                    [tr(language, 'TIME TAKEN', 'ব্যয়িত সময়'), timeText],
                    [tr(language, 'CORRECT ANSWERS', 'সঠিক উত্তর'), correctText],
                  ].map(([label, value]) => (
                    <div className="rounded-3xl bg-white/[.06] p-4 text-center" key={label}>
                      <p className="text-[11px] font-extrabold tracking-wide text-white/50">{label}</p>
                      <p className="font-display mt-1 text-2xl font-extrabold">{value}</p>
                    </div>
                  ))}
                </div>

                <div className="mt-7 flex items-center justify-between gap-3">
                  <h5 className="font-display inline-flex items-center gap-2 text-xl font-extrabold">
                    <Trophy className="text-amber-300" />
                    {tr(language, 'Leaderboard', 'লিডারবোর্ড')}
                  </h5>
                  <span className="inline-flex items-center gap-1 text-sm font-bold text-white/55">
                    <Users size={16} />
                    {tr(language, `Total ${leaderboard.length}`, `মোট ${leaderboard.length} জন`)}
                  </span>
                </div>
                {leaderboard.length === 0 ? (
                  <p className="mt-5 rounded-3xl bg-white/[.05] p-6 text-center font-bold text-white/55">
                    {tr(language, 'No results available yet', 'এখনো কোনো ফলাফল পাওয়া যায়নি')}
                  </p>
                ) : (
                  <div className="mt-4 space-y-2">
                    {leaderboard.map((entry) => {
                      const mine = isMineEntry(entry)
                      const displayName = (
                        mine && studentName.trim() ? studentName : entry.userName
                      ).trim()
                      return (
                        <div
                          className={`flex items-center gap-3 rounded-2xl p-4 ${
                            mine ? 'bg-sky-500/18 ring-1 ring-sky-300/35' : 'bg-white/[.05]'
                          }`}
                          key={`${entry.position}-${entry.peerId}-${entry.userId}`}
                        >
                          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10 font-display font-extrabold">
                            {entry.position}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-extrabold">
                              {displayName ||
                                tr(
                                  language,
                                  `Student #${entry.position}`,
                                  `শিক্ষার্থী #${entry.position}`,
                                )}
                              {mine ? ` • ${tr(language, 'You', 'আপনি')}` : ''}
                            </span>
                            <span className="text-sm font-bold text-white/50">
                              {formatDurationSeconds(entry.durationSeconds)}s • {entry.correctResponses}/
                              {entry.totalResponses}
                            </span>
                          </span>
                          <span className="shrink-0 font-extrabold text-[#7DD3FC]">
                            {tr(
                              language,
                              `${entry.score}/${entry.totalScore} points`,
                              `${entry.score}/${entry.totalScore} পয়েন্ট`,
                            )}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
    </ModalPortal>
  )
}
