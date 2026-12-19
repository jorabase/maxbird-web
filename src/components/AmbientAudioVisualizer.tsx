// Web port of MaxBirdN ui/components/AmbientAudioVisualizerOverlay.kt.
// Android animates five fake equalizer bars; on web the bars are driven by a
// real WebAudio AnalyserNode when LessonPlayer could safely attach one
// (same-origin / HLS-MSE media only, after a user play gesture). When no
// analyser is available — e.g. a cross-origin file whose audio would be
// silenced by CORS tainting — it falls back to the Android-style ambient
// animation and never touches the audio path.
import { useEffect, useRef } from 'react'
import { Headphones, Pause, Play, Video, Volume2, VolumeX } from 'lucide-react'
import { tr, usePreferences } from '../lib/preferences'

const BAR_COUNT = 24
const MIN_HEIGHT = 10
const MAX_HEIGHT = 56

interface AmbientAudioVisualizerProps {
  title: string
  subjectName: string
  isPlaying: boolean
  isMuted: boolean
  analyser: AnalyserNode | null
  onTogglePlayPause: () => void
  onToggleMute: () => void
  onExitAudioMode: () => void
}

export default function AmbientAudioVisualizer({
  title,
  subjectName,
  isPlaying,
  isMuted,
  analyser,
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
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const frequencyData = analyser ? new Uint8Array(analyser.frequencyBinCount) : null
    let frame = 0
    const startedAt = performance.now()

    const tick = (now: number) => {
      const bars = barRefs.current
      if (!playingRef.current || reducedMotion) {
        bars.forEach((bar) => {
          if (bar) bar.style.height = `${MIN_HEIGHT}px`
        })
      } else if (analyser && frequencyData) {
        analyser.getByteFrequencyData(frequencyData)
        // Skip the sub-bass bins; spread the rest log-ish across the bars.
        const usable = Math.floor(frequencyData.length * 0.72)
        bars.forEach((bar, index) => {
          if (!bar) return
          const start = 2 + Math.floor(Math.pow(index / BAR_COUNT, 1.6) * usable)
          const end = Math.max(start + 1, 2 + Math.floor(Math.pow((index + 1) / BAR_COUNT, 1.6) * usable))
          let peak = 0
          for (let bin = start; bin < Math.min(end, frequencyData.length); bin += 1) {
            peak = Math.max(peak, frequencyData[bin])
          }
          const level = Math.min(peak / 255, 1)
          bar.style.height = `${MIN_HEIGHT + level * (MAX_HEIGHT - MIN_HEIGHT)}px`
        })
      } else {
        // Android fallback: five-period ambient wave, widened to all bars.
        const elapsed = (now - startedAt) / 1000
        bars.forEach((bar, index) => {
          if (!bar) return
          const wave =
            0.5 +
            0.5 * Math.sin(elapsed * (2.2 + (index % 5) * 0.55) + index * 0.9) *
              Math.sin(elapsed * 1.3 + index * 0.35)
          bar.style.height = `${MIN_HEIGHT + wave * (MAX_HEIGHT - MIN_HEIGHT) * 0.85}px`
        })
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [analyser])

  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-[#030712] p-6 pb-28 text-center text-white">
      <div className="flex max-w-md flex-col items-center">
        <span className="grid h-[76px] w-[76px] place-items-center rounded-full border-[1.5px] border-[#38BDF8] bg-[#0284C7]/20 shadow-lg shadow-sky-500/30">
          <Headphones className="text-[#38BDF8]" size={40} />
        </span>

        <div
          aria-hidden="true"
          className="mt-5 flex h-14 items-end gap-1.5"
        >
          {Array.from({ length: BAR_COUNT }, (_, index) => (
            <span
              className="w-1.5 rounded-full bg-gradient-to-t from-[#0284C7] to-[#38BDF8] transition-[height] duration-75"
              key={index}
              ref={(element) => {
                barRefs.current[index] = element
              }}
              style={{ height: MIN_HEIGHT }}
            />
          ))}
        </div>

        {subjectName && (
          <span className="mt-4 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-[#38BDF8]">
            {subjectName}
          </span>
        )}
        <p className="mt-2 line-clamp-2 text-[15px] font-bold">
          {title || tr(language, 'Class Lecture', 'ক্লাস লেকচার')}
        </p>
        <p className="mt-2.5 whitespace-pre-line rounded-2xl bg-white/5 px-3.5 py-2 text-[11px] leading-relaxed text-slate-400">
          {tr(
            language,
            '🎧 Screen-Off Listening Active\nYou can lock your screen and listen with headphones to save battery.',
            '🎧 স্ক্রিন অফ লিসেনিং অন রয়েছে\nফোনের পাওয়ার বাটন চেপে স্ক্রিন বন্ধ করে হেডফোনে শুনতে পারেন (ব্যাটারি সাশ্রয়ী)।',
          )}
        </p>

        <div className="mt-5 flex items-center gap-4">
          <button
            aria-label={tr(language, 'Mute/Unmute', 'সাউন্ড অফ/অন')}
            className={`grid h-[46px] w-[46px] place-items-center rounded-full ${isMuted ? 'bg-red-500/80' : 'bg-white/15'}`}
            onClick={onToggleMute}
            type="button"
          >
            {isMuted ? <VolumeX size={22} /> : <Volume2 size={22} />}
          </button>
          <button
            aria-label={isPlaying ? tr(language, 'Pause', 'পজ') : tr(language, 'Play', 'প্লে')}
            className="grid h-[58px] w-[58px] place-items-center rounded-full bg-white text-slate-900 shadow-lg"
            onClick={onTogglePlayPause}
            type="button"
          >
            {isPlaying ? <Pause size={30} /> : <Play className="ml-1" size={30} />}
          </button>
          <button
            className="inline-flex h-[46px] items-center gap-1.5 rounded-full border border-[#38BDF8] bg-[#0284C7]/35 px-4 text-xs font-bold"
            onClick={onExitAudioMode}
            type="button"
          >
            <Video size={18} />
            {tr(language, 'Back to Video', 'ভিডিওতে ফিরুন')}
          </button>
        </div>
      </div>
    </div>
  )
}
