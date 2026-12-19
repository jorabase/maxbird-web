// Round 2: ResponsiveDigitInputField.kt + SessionExpiredDialog.kt ports.
import { useEffect, useRef } from 'react'
import { LockKeyhole, LogOut } from 'lucide-react'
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
    <div className={`digit-boxes ${shakeKey ? 'auth-shake' : ''}`} key={shakeKey || undefined}>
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
    <div
      aria-describedby="session-expired-body"
      aria-labelledby="session-expired-title"
      aria-modal="true"
      className="fixed inset-0 z-[90] grid place-items-center bg-black/55 p-3 backdrop-blur-sm"
      role="alertdialog"
    >
      <div className="surface w-full max-w-md rounded-3xl p-6 text-center shadow-2xl">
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
          className="primary-btn mt-5 flex items-center justify-center gap-2"
          onClick={onLoginAgain}
          ref={buttonRef}
          type="button"
        >
          <LogOut size={18} />
          {tr(language, 'Log In Again', 'পুনরায় লগইন')}
        </button>
      </div>
    </div>
  )
}

export function toBengaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => '০১২৩৪৫৬৭৮৯'[Number(digit)])
}
