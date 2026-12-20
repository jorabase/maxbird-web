import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, Home, RefreshCw } from 'lucide-react'

interface ErrorBoundaryProps {
  children: ReactNode
  scopeLabel?: string
  onReset?: () => void
  onGoHome?: () => void
  compact?: boolean
}

interface ErrorBoundaryState {
  hasError: boolean
  error: Error | null
}

function getLanguage(): 'bn' | 'en' {
  try {
    return localStorage.getItem('app_language') === 'en' ? 'en' : 'bn'
  } catch {
    return 'bn'
  }
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[MaxBird ErrorBoundary${this.props.scopeLabel ? `: ${this.props.scopeLabel}` : ''}]`, error, info)
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null })
    this.props.onReset?.()
  }

  private handleReload = () => {
    window.location.reload()
  }

  render() {
    if (!this.state.hasError) return this.props.children

    const lang = getLanguage()
    const isBn = lang === 'bn'
    const title = isBn
      ? 'এই অংশটি লোড করতে সমস্যা হয়েছে'
      : 'Something went wrong in this section'
    const body = isBn
      ? 'চিন্তার কিছু নেই—আপনার ডেটা সুরক্ষিত আছে। আবার চেষ্টা করুন অথবা পেজটি রিলোড করুন।'
      : 'No worries—your data is safe. Try recovering this view or reloading the page.'

    return (
      <div
        className={`surface mx-auto flex w-full max-w-2xl flex-col items-center justify-center rounded-[28px] text-center shadow-xl ${
          this.props.compact ? 'my-6 p-6' : 'my-12 p-8 sm:p-10'
        }`}
        role="alert"
      >
        <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-500">
          <AlertTriangle size={30} />
        </div>
        {this.props.scopeLabel && (
          <span className="mb-2 inline-flex items-center rounded-full border border-sky-400/30 bg-sky-400/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-300">
            {this.props.scopeLabel}
          </span>
        )}
        <h2 className="font-display text-xl font-extrabold sm:text-2xl">{title}</h2>
        <p className="muted mt-2 max-w-md text-sm leading-6">{body}</p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            className="primary-btn !w-auto inline-flex items-center justify-center gap-2 !px-5 !py-3 text-sm"
            onClick={this.handleRetry}
            type="button"
          >
            <RefreshCw size={16} />
            {isBn ? 'আবার চেষ্টা করুন' : 'Try again'}
          </button>
          {this.props.onGoHome && (
            <button
              className="ghost-btn inline-flex items-center justify-center gap-2 text-sm"
              onClick={() => {
                this.setState({ hasError: false, error: null })
                this.props.onGoHome?.()
              }}
              type="button"
            >
              <Home size={16} />
              {isBn ? 'হোমে যান' : 'Go home'}
            </button>
          )}
          <button
            className="ghost-btn text-sm"
            onClick={this.handleReload}
            type="button"
          >
            {isBn ? 'রিলোড' : 'Reload page'}
          </button>
        </div>

        {this.state.error?.message && (
          <details className="surface-2 mt-6 w-full rounded-2xl p-3 text-left text-xs">
            <summary className="muted cursor-pointer font-semibold">
              {isBn ? 'কারিগরি তথ্য' : 'Technical details'}
            </summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words font-mono text-[11px] text-rose-600 dark:text-rose-400">
              {this.state.error.message}
            </pre>
          </details>
        )}
      </div>
    )
  }
}
