// Web port of MaxBirdN ui/components/AmbientAudioVisualizerOverlay.kt.
//
// This is intentionally only a visual overlay. Android animates ambient
// bars without tapping the audio path, and the web version does the same:
// no WebAudio graph, no equalizer controls, and therefore no possibility
// that CORS-tainted media is silenced by routing it through an analyser.
import { useEffect, useRef } from 'react'
import { Headphones, Pause, Play, Video, Volume2, VolumeX } from 'lucide-react'
import { tr, usePreferences } from '../lib/preferences'

const BAR_COUNT = 5
const MIN_HEIGHT = 10
const MAX_HEIGHT = 56

interface AmbientAudioVisualizerProps {
  title: string
  subjectName: string
  isPlaying: boolean
  isMuted: boolean
  onTogglePlayPause: () => void
  onToggleMute: () => void
  onExitAudioMode: () => void
}

export default function AmbientAudioVisualizer({
  title,
  subjectName,
  isPlaying,
  isMuted,
  onTogglePlayPause,
  onToggleMute,
  onExitAudioMode,
}: AmbientAudioVisualizerProps) {
  const { language } = usePreferences()
  const barRefs = useRef<Array<HTMLSpanElement | null>>([])
  const playingRef = useRef(isPlaying)

  useEffect(() => {
    playingRef.current = isPlaying
  }, [isPlaying])

  useEffect(() => {
    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    let frame = 0
    const startedAt = performance.now()

    const tick = (now: number) => {
      const bars = barRefs.current
      if (!playingRef.current || reducedMotion) {
        bars.forEach((bar) => {
          if (bar) bar.style.height = `${MIN_HEIGHT}px`
        })
      } else {
        // Android-style five-period ambient wave, widened across the bars.
        const elapsed = (now - startedAt) / 1000
        bars.forEach((bar, index) => {
          if (!bar) return
          const wave =
            0.5 +
            0.5 *
              Math.sin(elapsed * (2.2 + (index % 5) * 0.55) + index * 0.9) *
              Math.sin(elapsed * 1.3 + index * 0.35)
          bar.style.height = `${MIN_HEIGHT + wave * (MAX_HEIGHT - MIN_HEIGHT) * 0.85}px`
        })
      }
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return (
    <div className="absolute inset-0 z-10 grid place-items-center overflow-hidden bg-[#030712] px-4 pb-32 pt-20 text-center text-white sm:px-6 sm:pb-28">
      <div className="flex w-full max-w-md flex-col items-center">
        <span className="grid h-[76px] w-[76px] place-items-center rounded-full border-[1.5px] border-[#38BDF8] bg-[#0284C7]/20 shadow-lg shadow-sky-500/30 sm:h-[76px] sm:w-[76px]">
          <Headphones className="text-[#38BDF8]" size={40} />
        </span>

        <div
          aria-hidden="true"
          className="mt-5 flex h-14 max-w-full items-end justify-center gap-1.5 overflow-hidden"
        >
          {Array.from({ length: BAR_COUNT }, (_, index) => (
            <span
              className="w-1.5 shrink-0 rounded-full bg-gradient-to-t from-[#0284C7] to-[#38BDF8] transition-[height] duration-75 sm:w-1.5"
              key={index}
              ref={(element) => {
                barRefs.current[index] = element
              }}
              style={{ height: MIN_HEIGHT }}
            />
          ))}
        </div>

        {subjectName?.trim() && (
          <span className="mt-4 max-w-full truncate rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-[#38BDF8]">
            {subjectName}
          </span>
        )}
        <p className="mt-2 line-clamp-2 max-w-full text-[15px] font-bold leading-snug">
          {title?.trim() || tr(language, 'Class Lecture', 'ক্লাস লেকচার')}
        </p>
        <p className="mt-2.5 max-w-full whitespace-pre-line rounded-2xl border border-white/15 bg-white/10 px-3.5 py-2 text-[11px] leading-relaxed text-slate-400">
          {tr(
            language,
            '🎧 Screen-Off Listening Active\nYou can lock your screen and listen with headphones to save battery.',
            '🎧 স্ক্রিন অফ লিসেনিং অন রয়েছে\nফোনের পাওয়ার বাটন চেপে স্ক্রিন বন্ধ করে হেডফোনে শুনতে পারেন (ব্যাটারি সাশ্রয়ী)।',
          )}
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 sm:gap-4">
          <button
            aria-label={tr(language, 'Mute/Unmute', 'সাউন্ড অফ/অন')}
            aria-pressed={isMuted}
            className={`grid h-[46px] w-[46px] place-items-center rounded-full transition hover:bg-white/25 ${isMuted ? 'border border-red-400 bg-red-500/80' : 'border border-white/25 bg-white/15'}`}
            onClick={onToggleMute}
            type="button"
          >
            {isMuted ? <VolumeX size={22} /> : <Volume2 size={22} />}
          </button>
          <button
            aria-label={
              isPlaying
                ? tr(language, 'Pause', 'পজ')
                : tr(language, 'Play', 'প্লে')
            }
            className="grid h-[58px] w-[58px] place-items-center rounded-full bg-white text-slate-900 shadow-lg transition hover:scale-[1.03]"
            onClick={onTogglePlayPause}
            type="button"
          >
            {isPlaying ? (
              <Pause size={34} />
            ) : (
              <Play className="ml-1" size={34} />
            )}
          </button>
          <button
            className="inline-flex h-[46px] items-center gap-1.5 rounded-full border border-[#38BDF8] bg-[#0284C7]/35 px-4 text-xs font-bold transition hover:bg-[#0284C7]/50"
            onClick={onExitAudioMode}
            type="button"
          >
            <Video className="text-[#38BDF8]" size={18} />
            {tr(language, 'Back to Video', 'ভিডিওতে ফিরুন')}
          </button>
        </div>
      </div>
    </div>
  )
}
