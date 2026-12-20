// Round 2: ResponsiveDigitInputField.kt + SessionExpiredDialog.kt ports.
import { ModalPortal } from './ModalPortal'
// Round 3A: SetPinScreen.kt / ResetSuccessScreen.kt support (emerald digit
// accent, labelled fields, success badge). QrSessionUtils.kt raw-token QR
// import/export is intentionally NOT ported.
import { useEffect, useRef } from 'react'
import { Check, LockKeyhole, LogOut } from 'lucide-react'
import { normalizeDigits } from '../lib/api'
import { tr, type AppLanguage } from '../lib/preferences'

export function DigitBoxes({
  value,
  length,
  password = false,
  autoFocus = true,
  autoComplete,
  name,
  label,
  describedBy,
  invalid,
  shakeKey = 0,
  id,
  accent,
  onChange,
  onComplete,
  onEnter,
}: {
  value: string
  length: number
  password?: boolean
  autoFocus?: boolean
  autoComplete: string
  name: string
  label: string
  describedBy?: string
  invalid?: boolean
  shakeKey?: number
  id?: string
  accent?: 'emerald'
  onChange: (next: string) => void
  onComplete?: (next: string) => void
  onEnter?: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!autoFocus) return
    // Android LaunchedEffect delay(150) before requesting focus.
    const timer = window.setTimeout(() => inputRef.current?.focus(), 150)
    return () => window.clearTimeout(timer)
  }, [autoFocus])

  return (
    <div
      className={`mb3-digit-boxes digit-boxes ${accent === 'emerald' ? 'digit-boxes-emerald' : ''} ${shakeKey ? 'auth-shake' : ''}`}
      key={shakeKey || undefined}
    >
      {Array.from({ length }, (_, index) => {
        const char = value[index]
        const isNext = index === value.length
        return (
          <div
            aria-hidden="true"
            className={`digit-box ${isNext ? 'is-next' : ''} ${char ? 'is-filled' : ''}`}
            key={index}
          >
            {char ? (
              password ? (
                <span className="digit-bullet">•</span>
              ) : (
                char
              )
            ) : (
              ''
            )}
          </div>
        )
      })}
      <input
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-label={label}
        autoComplete={autoComplete}
        className="digit-hidden-input"
        enterKeyHint="done"
        id={id}
        inputMode="numeric"
        maxLength={length}
        name={name}
        onChange={(event) => {
          const next = normalizeDigits(event.target.value).replace(/\D/g, '').slice(0, length)
          onChange(next)
          if (next.length === length) onComplete?.(next)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && value.length === length) onEnter?.()
        }}
        ref={inputRef}
        type={password ? 'password' : 'text'}
        value={value}
      />
    </div>
  )
}

export function SessionExpiredDialog({
  language,
  onLoginAgain,
}: {
  language: AppLanguage
  onLoginAgain: () => void
}) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    buttonRef.current?.focus()
  }, [])
  return (
    <ModalPortal>
    <div
      aria-describedby="session-expired-body"
      aria-labelledby="session-expired-title"
      aria-modal="true"
      className="fixed inset-0 z-[90] grid place-items-center bg-black/55 p-3 backdrop-blur-sm"
      role="alertdialog"
    >
      <div className="mb3-card mb3-auth-card surface w-full max-w-md rounded-3xl p-6 text-center shadow-2xl">
        <div
          className="mx-auto grid h-16 w-16 place-items-center rounded-full"
          style={{ background: 'color-mix(in srgb, var(--error-container) 60%, transparent)', color: 'var(--error)' }}
        >
          <LockKeyhole size={34} />
        </div>
        <h2 className="type-title-lg mt-4" id="session-expired-title">
          {tr(language, 'Session Expired', 'সেশনের মেয়াদ শেষ')}
        </h2>
        <p className="muted type-body-md mt-2" id="session-expired-body">
          {tr(
            language,
            'Your account was signed in on another device or your session expired. Please log in again to continue.',
            'আপনার অ্যাকাউন্ট অন্য ডিভাইসে লগইন হয়েছে বা বর্তমান সেশনের মেয়াদ শেষ হয়েছে। চালিয়ে যেতে পুনরায় লগইন করুন।',
          )}
        </p>
        <button
          className="mb3-btn primary-btn mt-5 flex items-center justify-center gap-2"
          onClick={onLoginAgain}
          ref={buttonRef}
          type="button"
        >
          <LogOut size={18} />
          {tr(language, 'Log In Again', 'পুনরায় লগইন')}
        </button>
      </div>
    </div>
    </ModalPortal>
  )
}

// ResetSuccessScreen.kt: 84dp emerald-15% halo + 60dp solid #10B981 circle
// + 36dp white check. Pulse rings / pop-in are web-only polish; the global
// prefers-reduced-motion rule in index.css stills them.
export function AuthSuccessBadge({ label }: { label: string }) {
  return (
    <div aria-label={label} className="auth-success-badge" role="img">
      <span aria-hidden="true" className="auth-success-ring auth-success-ring-a" />
      <span aria-hidden="true" className="auth-success-ring auth-success-ring-b" />
      <span aria-hidden="true" className="auth-success-core">
        <Check size={36} strokeWidth={3} />
      </span>
    </div>
  )
}

export function toBengaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => '০১২৩৪৫৬৭৮৯'[Number(digit)])
}
