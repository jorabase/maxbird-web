// Ported from MaxBirdN liveclass/LiveClassPage.kt + LivePlayer.kt +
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

function teacherDisplayName(
  academic: AcademicProgramLiveClassItem | null,
  lesson: StudentLessonItem,
  socketTeacherName: string,
): string {
  const teacher =
    academic?.teacher ?? academic?.instructor ?? lesson.live_class?.teacher ?? lesson.live_class?.instructor
  return (
    socketTeacherName ||
    teacher?.name ||
    [teacher?.first_name, teacher?.last_name].filter(Boolean).join(' ') ||
    ''
  )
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
  const [ownMessages, setOwnMessages] = useState<LiveChatMessage[]>([])
  const [chatInput, setChatInput] = useState('')
  const [selectedRole, setSelectedRole] = useState<LiveChatTargetRole>('teacher')
  const [toast, setToast] = useState('')
  const [activeSlide, setActiveSlide] = useState<LessonAttachmentItem | null>(null)
  const [selectedPollId, setSelectedPollId] = useState<string | null>(null)
  const [showPreviousPolls, setShowPreviousPolls] = useState(false)
  const [dismissedPollId, setDismissedPollId] = useState('')
  const socketRef = useRef<LiveClassSocket | null>(null)
  const fallbackTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const loadAttemptRef = useRef(0)

  const showToast = (message: string) => {
    setToast(message)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200)
  }

  const effectiveName = studentName.trim() || tr(language, 'Student', 'শিক্ষার্থী')
  const title =
    socketState?.roomTitle || academic?.title || lesson.title || tr(language, 'Live Class', 'লাইভ ক্লাস')
  const subjectName =
    academic?.subject?.display_bn ||
    academic?.subject?.display ||
    lesson.subject_name ||
    lesson.live_class?.subject_name ||
    tr(language, 'Subject', 'বিষয়')
  const teacherName = teacherDisplayName(academic, lesson, socketState?.teacherName ?? '')
  const viewerCount = socketState?.viewerCount ?? 0

  const attachments = useMemo<LessonAttachmentItem[]>(() => {
    const items: LessonAttachmentItem[] = []
    for (const material of academic?.study_materials ?? []) {
      if (material.file_url?.trim()) {
        items.push({
          id: material.id,
          title: material.name || tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)'),
          url: material.file_url,
          file_type: 'pdf',
        })
      }
    }
    items.push(
      ...(lesson.live_class?.attachments ?? []),
      ...(lesson.live_class?.attachment_list ?? []),
      ...(lesson.attachments ?? []),
    )
    const directSlide = lesson.live_class?.slide_url || lesson.slide_url
    if (directSlide && !items.some((item) => attachmentUrl(item) === directSlide)) {
      items.unshift({
        title: tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)'),
        url: directSlide,
        file_type: 'pdf',
      })
    }
    return items.filter((item, index, values) => {
      const url = attachmentUrl(item)
      return Boolean(url) && values.findIndex((candidate) => attachmentUrl(candidate) === url) === index
    })
  }, [academic, language, lesson])

  useEffect(() => {
    const attempt = ++loadAttemptRef.current
    let cancelled = false
    setUiState({ kind: 'Loading' })
    setHasJoined(false)
    setOwnMessages([])
    setSelectedPollId(null)

    const load = async () => {
      const candidateIds = [...new Set([classId, lessonId].filter(Boolean))]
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
      if (academicInfo) setIsLiveOnGoing(academicInfo.on_going === true)

      const discovered = [
        academicInfo?.playback_url,
        academicInfo?.recording_url,
        academicInfo?.stream_url,
        academicInfo?.video_url,
        academicInfo?.url,
        academicInfo?.hls_url,
        ...lessonCandidateStreamUrlsExact(lesson),
      ]
        .map((url) => url?.trim())
        .filter((url): url is string => Boolean(url) && url!.toLowerCase() !== 'null')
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
  }, [classId, lesson, lessonId])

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
    if (!hasJoined) return
    if (socketState?.masterUrl) {
      setUiState({ kind: 'Playing' })
    } else if (uiState.kind === 'Loading' && socketState?.error) {
      if (fallbackUrls.length) {
        socketRef.current?.setMasterUrl(fallbackUrls[0])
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

  const activePoll = socketState?.activePoll ?? null
  useEffect(() => {
    if (
      uiState.kind === 'Playing' &&
      activePoll &&
      isPollLive(activePoll) &&
      !activePoll.userResponse &&
      !selectedPollId &&
      dismissedPollId !== activePoll.pollId
    ) {
      setSelectedPollId(activePoll.pollId)
    }
  }, [activePoll, dismissedPollId, selectedPollId, uiState.kind])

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
        if (socket && !socket.getState().masterUrl && fallbackUrls.length) {
          socket.setMasterUrl(fallbackUrls[0])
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

  const visibleMessages = useMemo(() => {
    const merged = [...(socketState?.messages ?? []), ...ownMessages]
    const deduped = merged.filter(
      (message, index, values) => values.findIndex((item) => item.id === message.id) === index,
    )
    return canViewProfiles
      ? deduped
      : deduped.filter((message) => message.isMine || message.isTeacher)
  }, [canViewProfiles, ownMessages, socketState?.messages])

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
    setOwnMessages((messages) => [
      ...messages,
      {
        id,
        senderName: effectiveName,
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
    socketRef.current?.sendChatMessage(text, effectiveName, selectedRole, (success) => {
      setOwnMessages((messages) =>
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
    })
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
    setOwnMessages((messages) =>
      messages.map((item) =>
        item.id === message.id ? { ...item, status: 'SENDING', targetRole: target } : item,
      ),
    )
    socketRef.current?.sendChatMessage(message.message, message.senderName, target, (success) => {
      setOwnMessages((messages) =>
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
    <section className="relative overflow-hidden rounded-[2rem] bg-[#0B1120] text-white shadow-2xl shadow-sky-950/30">
      {toast && (
        <div className="fixed left-1/2 top-5 z-[80] w-[min(92vw,34rem)] -translate-x-1/2 rounded-2xl bg-slate-950/95 px-5 py-4 text-center font-bold shadow-2xl ring-1 ring-white/15">
          {toast}
        </div>
      )}

      <header className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-7">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full bg-rose-500 px-3 py-1 text-xs font-extrabold">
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
                  ? tr(language, 'Connected', 'সংযুক্ত')
                  : tr(language, 'Reconnecting…', 'পুনরায় সংযোগ হচ্ছে…')}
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
            className="rounded-full bg-white/10 p-3 transition hover:bg-white/20"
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
              {tr(language, 'Could not join live class', 'লাইভ ক্লাসে জয়েন করা যায়নি')}
            </p>
            <p className="mt-2 text-white/70">{uiState.message}</p>
            <button
              className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-[#0284C7] px-6 py-3 font-extrabold transition hover:bg-[#0369A1]"
              onClick={() => window.location.reload()}
              type="button"
            >
              <RefreshCw size={18} />
              {tr(language, 'Refresh', 'রিফ্রেশ করুন')}
            </button>
          </div>
        </div>
      )}

      {uiState.kind === 'Preview' && (
        <div className="px-5 pb-7 sm:px-7">
          <div className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-[#0369A1] via-[#0B1426] to-[#4C1D95] p-6 sm:p-9">
            <div className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-sky-400/20 blur-3xl" />
            <div className="relative grid gap-8 lg:grid-cols-[1.25fr_.75fr] lg:items-end">
              <div>
                <span className="rounded-full bg-white/12 px-4 py-2 text-sm font-extrabold">
                  {isLiveOnGoing
                    ? viewerCount > 0
                      ? tr(
                          language,
                          `LIVE • ${viewerCount} watching`,
                          `LIVE • ${viewerCount} জন ক্লাসে আছেন`,
                        )
                      : tr(language, 'LIVE • In Progress', 'LIVE • ক্লাস চলছে')
                    : tr(language, 'Recorded / Preview', 'রেকর্ডেড / প্রিভিউ')}
                </span>
                <h4 className="font-display mt-5 text-3xl font-extrabold leading-tight sm:text-4xl">
                  {title}
                </h4>
                <p className="mt-3 text-white/75">
                  {subjectName}
                  {teacherName ? ` • ${teacherName}` : ''}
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
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0284C7] to-[#00B4D8] px-6 py-4 font-display text-lg font-extrabold shadow-xl transition hover:-translate-y-0.5 disabled:opacity-60"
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
              watermark={watermark || effectiveName}
            />

            <div className="flex flex-wrap gap-3">
              <button
                className={`inline-flex items-center gap-2 rounded-2xl px-5 py-3 font-extrabold transition ${
                  socketState?.handRaised
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/10 hover:bg-white/20'
                }`}
                disabled={!socketState?.connected}
                onClick={() => socketRef.current?.toggleHandRaise(effectiveName)}
                type="button"
              >
                <Hand size={19} />
                {socketState?.handRaised
                  ? tr(language, 'Lower hand', 'হাত নামান')
                  : tr(language, 'Raise hand', 'হাত তুলুন')}
                {(socketState?.raisedHandsCount ?? 0) > 0 &&
                  ` (${socketState?.raisedHandsCount})`}
              </button>
              <button
                className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-5 py-3 font-extrabold transition hover:bg-white/20"
                onClick={() => setShowPreviousPolls(true)}
                type="button"
              >
                <BarChart3 size={19} />
                {tr(language, 'Polls & Quizzes', 'পোল ও কুইজ')}
                {(socketState?.previousPolls.length ?? 0) > 0 &&
                  ` (${socketState?.previousPolls.length})`}
              </button>
              {attachments.length > 0 && (
                <span className="inline-flex items-center gap-2 rounded-2xl bg-white/10 px-5 py-3 font-extrabold">
                  <FileText size={19} />
                  {tr(language, 'Lecture slides', 'লেকচার স্লাইড')} ({attachments.length})
                </span>
              )}
            </div>

            {attachments.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {attachments.map((attachment) => (
                  <button
                    className="flex items-center gap-3 rounded-2xl bg-white/[.07] p-4 text-left font-bold transition hover:bg-white/[.12]"
                    key={attachmentUrl(attachment)}
                    onClick={() => setActiveSlide(attachment)}
                    type="button"
                  >
                    <FileText className="shrink-0 text-[#38BDF8]" />
                    <span className="line-clamp-2">
                      {attachment.title ||
                        attachment.name ||
                        tr(language, 'Lecture Slide (PDF)', 'লেকচার স্লাইড (PDF)')}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <aside className="flex min-h-[28rem] flex-col overflow-hidden rounded-[1.75rem] bg-white/[.06] ring-1 ring-white/10">
            <div className="border-b border-white/10 p-5">
              <h4 className="font-display inline-flex items-center gap-2 text-xl font-extrabold">
                <Megaphone className="text-[#38BDF8]" />
                {canViewProfiles
                  ? tr(language, 'Live Chat', 'লাইভ চ্যাট')
                  : tr(language, 'Announcements', 'শিক্ষকের ঘোষণা')}
              </h4>
              {socketState?.chatEnabled === false && (
                <p className="mt-2 text-sm font-bold text-amber-300">
                  {tr(language, 'Chat is disabled by the teacher.', 'শিক্ষক চ্যাট বন্ধ রেখেছেন।')}
                  {socketState.chatStateUpdatedBy ? ` ${socketState.chatStateUpdatedBy}` : ''}
                </p>
              )}
            </div>

            {socketState?.pinnedMessage && (
              <div className="m-4 mb-0 rounded-2xl bg-amber-400/12 p-4 ring-1 ring-amber-300/25">
                <p className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-amber-300">
                  <Pin size={14} />
                  {tr(language, 'Pinned Announcement', 'পিন করা ঘোষণা')}
                </p>
                <p className="mt-2 font-bold">{socketState.pinnedMessage.message}</p>
                <p className="mt-1 text-sm text-white/60">{socketState.pinnedMessage.senderName}</p>
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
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
                            'Messages from the class will appear here.',
                            'ক্লাসের বার্তাগুলো এখানে দেখা যাবে।',
                          )
                        : tr(
                            language,
                            'Teacher announcements will appear here.',
                            'শিক্ষকের ঘোষণাগুলো এখানে দেখা যাবে।',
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
                      <span className="text-xs text-white/45">{message.timestamp}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-white/90">
                      {message.message}
                    </p>
                    {message.isMine && (
                      <div className="mt-2 flex items-center gap-2 text-xs font-bold text-white/55">
                        <span>
                          {message.status === 'SENDING'
                            ? tr(language, 'Sending…', 'পাঠানো হচ্ছে…')
                            : message.status === 'SENT'
                              ? tr(language, 'Sent', 'পাঠানো হয়েছে')
                              : tr(language, 'Failed', 'পাঠানো যায়নি')}
                        </span>
                        {message.status === 'FAILED' && (
                          <button
                            className="text-[#38BDF8] underline"
                            onClick={() => retryChat(message)}
                            type="button"
                          >
                            {tr(language, 'Retry', 'আবার চেষ্টা করুন')}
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
                <div className="flex gap-2">
                  {(
                    [
                      ['teacher', tr(language, 'Teacher', 'শিক্ষক')],
                      ['student', tr(language, 'Students', 'শিক্ষার্থী')],
                      ['all', tr(language, 'All', 'সবাই')],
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
                    placeholder={tr(language, 'Write a message…', 'বার্তা লিখুন…')}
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
                {tr(language, 'Announcements only', 'শুধুমাত্র শিক্ষকের ঘোষণা')}
              </button>
            )}
          </aside>
        </div>
      )}

      {activePoll &&
        isPollLive(activePoll) &&
        !hasUserVoted(activePoll) &&
        selectedPollId !== activePoll.pollId &&
        dismissedPollId !== activePoll.pollId &&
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
              onClick={() => setSelectedPollId(activePoll.pollId)}
              type="button"
            >
              {tr(language, 'Answer', 'উত্তর দিন')}
            </button>
            <button
              aria-label={tr(language, 'Dismiss poll', 'পোল বন্ধ করুন')}
              className="shrink-0 rounded-full bg-white/10 p-2"
              onClick={() => setDismissedPollId(activePoll.pollId)}
              type="button"
            >
              <X size={17} />
            </button>
          </div>
        )}

      {activeSlide && (
        <SlideDialog
          attachment={activeSlide}
          language={language}
          onClose={() => setActiveSlide(null)}
          title={`${title} - ${tr(language, 'Lecture Slide', 'লেকচার স্লাইড')}`}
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
          key={selectedPoll.pollId}
          language={language}
          leaderboard={
            socketState?.pollLeaderboard[selectedPoll.pollId] ?? selectedPoll.leaderboard
          }
          onClose={() => {
            setDismissedPollId(selectedPoll.pollId)
            setSelectedPollId(null)
          }}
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

function LiveVideoPlayer({
  masterUrl,
  candidateUrls,
  watermark,
  language,
}: {
  masterUrl?: string
  candidateUrls: string[]
  watermark: string
  language: 'bn' | 'en'
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<Hls | null>(null)
  const [sourceIndex, setSourceIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(true)
  const [levels, setLevels] = useState<Array<{ index: number; height?: number }>>([])
  const [selectedLevel, setSelectedLevel] = useState(-1)
  const [currentLevel, setCurrentLevel] = useState(-1)
  const [liveDelay, setLiveDelay] = useState(0)
  const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'fill'>('contain')
  const [zoomed, setZoomed] = useState(false)
  const [error, setError] = useState('')

  const sources = useMemo(
    () => [...new Set([masterUrl, ...candidateUrls].filter(Boolean) as string[])],
    [candidateUrls, masterUrl],
  )
  const source = sources[sourceIndex] ?? sources[0]

  useEffect(() => {
    setSourceIndex(0)
  }, [masterUrl])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !source) return
    setError('')
    setBuffering(true)
    setLevels([])
    setSelectedLevel(-1)
    setCurrentLevel(-1)

    const failover = () => {
      if (sourceIndex < sources.length - 1) {
        setSourceIndex((index) => index + 1)
      } else {
        setBuffering(false)
        setError(
          tr(
            language,
            'The live stream could not be loaded. Please wait a moment.',
            'লাইভ স্ট্রিম লোড করা যায়নি। অনুগ্রহ করে একটু অপেক্ষা করুন।',
          ),
        )
      }
    }

    if (source.includes('.m3u8') && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, liveSyncDurationCount: 3 })
      hlsRef.current = hls
      hls.loadSource(source)
      hls.attachMedia(video)
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setLevels(hls.levels.map((level, index) => ({ index, height: level.height })))
        void video.play().catch(() => undefined)
      })
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => setCurrentLevel(data.level))
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (sourceIndex < sources.length - 1) failover()
          else hls.startLoad()
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError()
        } else {
          failover()
        }
      })
    } else {
      video.src = source
      void video.play().catch(() => undefined)
    }

    const onError = () => failover()
    video.addEventListener('error', onError)
    return () => {
      video.removeEventListener('error', onError)
      hlsRef.current?.destroy()
      hlsRef.current = null
      video.removeAttribute('src')
      video.load()
    }
    // sources identity changes with socket candidates; sourceIndex owns failover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, source])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const video = videoRef.current
      const hls = hlsRef.current
      if (!video) return
      const livePosition = hls?.liveSyncPosition
      if (livePosition && Number.isFinite(livePosition)) {
        setLiveDelay(Math.max(0, Math.round(livePosition - video.currentTime)))
      } else if (Number.isFinite(video.duration) && video.duration > 0) {
        setLiveDelay(Math.max(0, Math.round(video.duration - video.currentTime)))
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [])

  const backToLive = () => {
    const video = videoRef.current
    if (!video) return
    const livePosition = hlsRef.current?.liveSyncPosition
    if (livePosition && Number.isFinite(livePosition)) video.currentTime = livePosition
    else if (Number.isFinite(video.duration)) video.currentTime = Math.max(0, video.duration - 3)
    void video.play().catch(() => undefined)
  }

  const togglePlay = () => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => undefined)
    else video.pause()
  }

  const currentHeight = levels.find((level) => level.index === currentLevel)?.height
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
          onCanPlay={() => setBuffering(false)}
          onClick={togglePlay}
          onPause={() => setPlaying(false)}
          onPlay={() => {
            setPlaying(true)
            setBuffering(false)
          }}
          onWaiting={() => setBuffering(true)}
          playsInline
          ref={videoRef}
          style={{
            objectFit: fitMode,
            transform: zoomed ? 'scale(1.5)' : 'scale(1)',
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
        LIVE{liveDelay > 3 ? ` • -${liveDelay}s` : ''}
      </div>
      {buffering && source && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/25">
          <LoaderCircle className="animate-spin text-white" size={46} />
        </div>
      )}
      {error && (
        <div className="absolute inset-x-4 bottom-24 rounded-2xl bg-rose-950/90 p-4 text-center font-bold text-rose-100">
          {error}
        </div>
      )}

      <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-2 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-4 pt-12">
        <button
          aria-label={playing ? tr(language, 'Pause', 'বিরতি') : tr(language, 'Play', 'চালান')}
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
          {tr(language, 'Back to live', 'লাইভে ফিরুন')}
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
            <option value={-1}>{qualityLabel}</option>
            {levels.map((level) => (
              <option key={level.index} value={level.index}>
                {level.height ? `${level.height}p` : `Level ${level.index + 1}`}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={tr(language, 'Video fit', 'ভিডিও ফিট')}
          className="rounded-full border border-white/15 bg-slate-950/80 px-3 py-2 text-sm font-bold text-white outline-none"
          onChange={(event) => setFitMode(event.target.value as typeof fitMode)}
          value={fitMode}
        >
          <option value="contain">{tr(language, 'Fit Screen', 'ফিট স্ক্রিন (Fit)')}</option>
          <option value="cover">{tr(language, 'Zoom & Fill', 'জুম ও ফিল স্ক্রিন (Zoom & Fill)')}</option>
          <option value="fill">{tr(language, 'Stretch Full', 'পূর্ণ পর্দা (Stretch Full)')}</option>
        </select>
        <button
          className={`rounded-full px-4 py-2 text-sm font-extrabold ${
            zoomed ? 'bg-amber-400 text-slate-950' : 'bg-white/15'
          }`}
          onClick={() => setZoomed((value) => !value)}
          type="button"
        >
          {zoomed ? '1.5x' : '1.0x'}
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

function SlideDialog({
  attachment,
  title,
  language,
  onClose,
}: {
  attachment: LessonAttachmentItem
  title: string
  language: 'bn' | 'en'
  onClose: () => void
}) {
  const url = attachmentUrl(attachment) ?? ''
  const isImage = /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url)
  return (
    <div className="fixed inset-0 z-[75] grid place-items-center bg-slate-950/80 p-3 backdrop-blur sm:p-6">
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-[1.75rem] bg-[#0B1426] ring-1 ring-white/15">
        <div className="flex items-center justify-between gap-4 p-5">
          <h4 className="font-display min-w-0 truncate text-xl font-extrabold">
            {attachment.title || attachment.name || title}
          </h4>
          <button
            aria-label={tr(language, 'Close slide', 'স্লাইড বন্ধ করুন')}
            className="shrink-0 rounded-full bg-white/10 p-2.5"
            onClick={onClose}
            type="button"
          >
            <X size={19} />
          </button>
        </div>
        {isImage ? (
          <img alt={title} className="min-h-0 flex-1 object-contain" src={url} />
        ) : (
          <iframe className="h-[76vh] w-full bg-white" src={url} title={title} />
        )}
        <a
          className="m-5 mt-4 text-center font-extrabold text-[#38BDF8] underline"
          href={url}
          rel="noreferrer"
          target="_blank"
        >
          {tr(language, 'Open in new tab', 'নতুন ট্যাবে খুলুন')}
        </a>
      </div>
    </div>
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
    <div className="fixed inset-0 z-[75] grid place-items-center bg-slate-950/80 p-3 backdrop-blur sm:p-6">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[1.75rem] bg-[#0B1426] p-6 ring-1 ring-white/15">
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
                  className="flex w-full items-center gap-4 rounded-3xl bg-white/[.06] p-5 text-left transition hover:bg-white/[.1]"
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
                      {isPollEnded(poll)
                        ? tr(language, 'Ended', 'শেষ')
                        : tr(language, 'Live', 'লাইভ')}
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
  )
}

function PollDialog({
  poll,
  leaderboard,
  language,
  onClose,
  onSubmit,
}: {
  poll: LivePollItem
  leaderboard: LivePollItem['leaderboard']
  language: 'bn' | 'en'
  onClose: () => void
  onSubmit: (questionIndex: number, optionIndex: number, durationMs: number) => void
}) {
  const [selectedOption, setSelectedOption] = useState<number | null>(null)
  const [showResultsManually, setShowResultsManually] = useState(false)
  const openedAtRef = useRef(0)
  const question = poll.questions[0]
  const voted = hasUserVoted(poll)
  const quizOrPoll = poll.type.toLowerCase() === 'quiz'
    ? tr(language, 'Quiz', 'কুইজ')
    : tr(language, 'Poll', 'পোল')
  const teacher = poll.teacherName || tr(language, 'Teacher', 'শিক্ষক')

  useEffect(() => {
    openedAtRef.current = Date.now()
  }, [])
  const showResults = voted || showResultsManually

  const myLeaderboard = leaderboard.find(
    (entry) =>
      poll.userResponse &&
      ((poll.userResponse.userId && entry.userId === poll.userResponse.userId) ||
        (poll.userResponse.peerId && entry.peerId === poll.userResponse.peerId)),
  )

  return (
    <div className="fixed inset-0 z-[76] grid place-items-center bg-slate-950/80 p-3 backdrop-blur sm:p-6">
      <div className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-[1.75rem] bg-[#0B1426] p-6 ring-1 ring-white/15 sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                isPollEnded(poll) ? 'bg-white/10 text-white/65' : 'bg-rose-500 text-white'
              }`}
            >
              {isPollEnded(poll) ? tr(language, 'ENDED', 'শেষ') : tr(language, 'LIVE', 'লাইভ')}
            </span>
            <h4 className="font-display mt-3 text-2xl font-extrabold">
              {tr(
                language,
                `${teacher} started a ${quizOrPoll}`,
                `${teacher} একটি ${quizOrPoll} শুরু করেছেন`,
              )}
            </h4>
            <p className="mt-1 font-semibold text-white/60">{poll.title}</p>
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
            <p className="font-display mt-7 text-xl font-extrabold leading-relaxed">
              {question.text || poll.title}
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {question.options.map((option) => {
                const mine = poll.userResponse?.selectedOptionIndex === option.index
                const selected = selectedOption === option.index
                const revealCorrect = voted && question.correctOptionIndex === option.index
                const revealWrong = voted && mine && !poll.userResponse?.isCorrect
                const percent =
                  question.totalVotes > 0
                    ? Math.round((option.votesCount / question.totalVotes) * 100)
                    : 0
                return (
                  <button
                    className={`relative overflow-hidden rounded-3xl p-5 text-left ring-2 transition ${
                      revealCorrect
                        ? 'bg-emerald-500/18 ring-emerald-400'
                        : revealWrong
                          ? 'bg-rose-500/18 ring-rose-400'
                          : selected || mine
                            ? 'bg-sky-500/18 ring-[#38BDF8]'
                            : 'bg-white/[.06] ring-transparent hover:bg-white/[.1]'
                    }`}
                    disabled={voted || isPollEnded(poll)}
                    key={option.index}
                    onClick={() => setSelectedOption(option.index)}
                    type="button"
                  >
                    {voted && question.totalVotes > 0 && (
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
                        {voted && question.totalVotes > 0 && (
                          <span className="mt-1 block text-sm font-bold text-white/55">
                            {option.votesCount} • {percent}%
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

            {!voted && isPollLive(poll) && (
              <button
                className="mt-6 w-full rounded-2xl bg-gradient-to-r from-[#0284C7] to-[#00B4D8] px-6 py-4 font-display text-lg font-extrabold transition disabled:opacity-50"
                disabled={selectedOption === null}
                onClick={() => {
                  if (selectedOption === null) return
                  onSubmit(
                    question.index,
                    selectedOption,
                    Math.max(0, Date.now() - openedAtRef.current),
                  )
                }}
                type="button"
              >
                {tr(language, 'Submit Answer', 'উত্তর দিন')}
              </button>
            )}

            {voted && (
              <div
                className={`mt-6 rounded-3xl p-5 text-center ring-1 ${
                  poll.userResponse?.isCorrect
                    ? 'bg-emerald-500/12 ring-emerald-300/30'
                    : 'bg-rose-500/12 ring-rose-300/30'
                }`}
              >
                <p className="font-display text-xl font-extrabold">
                  {poll.userResponse?.isCorrect
                    ? tr(language, 'Correct answer!', 'সঠিক উত্তর!')
                    : tr(language, 'Wrong answer', 'ভুল উত্তর')}
                </p>
                {!showResults && (
                  <button
                    className="mt-3 rounded-full bg-white/12 px-5 py-2 font-extrabold"
                    onClick={() => setShowResultsManually(true)}
                    type="button"
                  >
                    {tr(language, 'View Results', 'ফলাফল দেখুন')}
                  </button>
                )}
              </div>
            )}

            {showResults && (
              <div className="mt-7">
                <h5 className="font-display text-xl font-extrabold">
                  {tr(language, 'Participation Summary', 'অংশগ্রহণের সারসংক্ষেপ')}
                </h5>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    [
                      tr(language, 'YOUR RANK', 'আপনার র‍্যাঙ্ক'),
                      myLeaderboard ? `#${myLeaderboard.position}` : '—',
                    ],
                    [
                      tr(language, 'POINTS', 'পয়েন্ট'),
                      myLeaderboard ? `${myLeaderboard.score}/${myLeaderboard.totalScore}` : '—',
                    ],
                    [
                      tr(language, 'TIME TAKEN', 'ব্যয়িত সময়'),
                      poll.userResponse
                        ? `${(poll.userResponse.durationMs / 1000).toFixed(1)}s`
                        : '—',
                    ],
                    [
                      tr(language, 'CORRECT ANSWERS', 'সঠিক উত্তর'),
                      `${poll.correctUsers || question.correctVotes}`,
                    ],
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
                    {leaderboard.slice(0, 50).map((entry) => {
                      const mine =
                        poll.userResponse &&
                        ((poll.userResponse.userId && entry.userId === poll.userResponse.userId) ||
                          (poll.userResponse.peerId && entry.peerId === poll.userResponse.peerId))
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
                              {entry.userName ||
                                tr(
                                  language,
                                  `Student #${entry.position}`,
                                  `শিক্ষার্থী #${entry.position}`,
                                )}
                              {mine ? ` • ${tr(language, 'You', 'আপনি')}` : ''}
                            </span>
                            <span className="text-sm font-bold text-white/50">
                              {entry.durationSeconds.toFixed(1)}s • {entry.correctResponses}/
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
  )
}
