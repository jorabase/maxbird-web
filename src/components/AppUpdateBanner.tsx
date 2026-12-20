// Android app download / update notice from app_updates, adapted for web:
// version notices are dismissible and never block the website; the kill
// switch shows as a persistent maintenance banner (not Android's lock screen).
// Re-checks on Android's 12-minute interval.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, TriangleAlert, X } from 'lucide-react'
import { fetchLatestAppUpdate, safeDownloadUrl } from '../lib/appUpdate'
import { tr, usePreferences } from '../lib/preferences'

const DISMISSED_KEY = 'maxbird_web_dismissed_app_update'

export default function AppUpdateBanner() {
  const { language } = usePreferences()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) ?? '')
  const updateQuery = useQuery({
    queryKey: ['app-update', language],
    queryFn: () => fetchLatestAppUpdate(language),
    refetchInterval: 12 * 60_000,
    staleTime: 12 * 60_000,
    refetchOnWindowFocus: true,
  })
  const info = updateQuery.data
  if (!info) return null

  if (info.isKillSwitchActive) {
    return (
      <div className="mb-6 rounded-[1.5rem] border border-amber-500/40 bg-amber-500/12 p-5" role="alert">
        <p className="mb-2 inline-flex rounded-full bg-amber-500/20 px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-amber-700 dark:text-amber-300">
          {tr(language, 'System Maintenance', 'সিস্টেম মেইনটেন্যান্স চলছে')}
        </p>
        <p className="font-display flex items-center gap-2 text-lg font-extrabold text-amber-700 dark:text-amber-300">
          <TriangleAlert size={20} /> {info.killSwitchTitle}
        </p>
        <p className="mt-1 font-semibold">{info.killSwitchMessage}</p>
        {info.estimatedBackTime && (
          <p className="mt-2 text-sm font-bold">
            {tr(language, `Estimated return: ${info.estimatedBackTime}`, `সম্ভাব্য চালুর সময়: ${info.estimatedBackTime}`)}
          </p>
        )}
        <button
          className="ghost-btn mt-4 !w-auto px-5"
          disabled={updateQuery.isFetching}
          onClick={() => void updateQuery.refetch()}
          type="button"
        >
          {updateQuery.isFetching
            ? tr(language, 'Checking server...', 'সার্ভার চেক করা হচ্ছে...')
            : tr(language, 'Try Again', 'পুনরায় চেষ্টা')}
        </button>
      </div>
    )
  }

  const downloadUrl = safeDownloadUrl(info.downloadUrl)
  const versionKey = `${info.versionCode}:${info.versionName}:${info.title}:${info.changelog}:${info.downloadUrl}:${info.buttonText}`
  if (!downloadUrl || dismissed === versionKey) return null

  return (
    <div className="surface relative mb-6 rounded-[1.5rem] p-5 shadow-sm">
      <button
        aria-label={tr(language, 'Dismiss', 'বন্ধ করুন')}
        className="ghost-btn absolute right-3 top-3 !rounded-full !p-2"
        onClick={() => {
          localStorage.setItem(DISMISSED_KEY, versionKey)
          setDismissed(versionKey)
        }}
        type="button"
      >
        <X size={18} />
      </button>
      <div className="flex min-w-0 items-start gap-4 pr-10">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#00B4D8] text-white">
          <Download size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg font-extrabold leading-snug">
            {info.title}
            {info.versionName && (
              <span className="ml-2 inline-block max-w-full truncate whitespace-nowrap rounded-full bg-sky-500/12 px-2 py-1 align-middle text-xs font-extrabold text-[#0284C7]">
                v{info.versionName.replace(/^v/i, '')}
                {info.versionCode ? ` (${info.versionCode})` : ''}{info.fileSizeMb ? ` • ${Number(info.fileSizeMb.toFixed(1))} MB` : ''}
              </span>
            )}
          </p>
          <p className="muted mt-1 text-sm font-semibold leading-relaxed">
            {tr(
              language,
              'Get the MaxBird Android app for the full mobile experience. You can keep using the website.',
              'সম্পূর্ণ মোবাইল অভিজ্ঞতার জন্য MaxBird Android অ্যাপটি নিন। ওয়েবসাইটও ব্যবহার চালিয়ে যেতে পারবেন।',
            )}
          </p>
          <p className="muted mt-2 text-sm font-semibold leading-relaxed">
            <span className="font-extrabold">{tr(language, "What's New:", 'নতুন পরিবর্তনসমূহ:')}</span>{' '}
            {info.changelog}
          </p>
        </div>
      </div>
      <a
        className="primary-btn mt-4 block w-full px-6 text-center sm:ml-16 sm:w-auto sm:max-w-max"
        href={downloadUrl}
        rel="noopener noreferrer"
        target="_blank"
      >
        {info.buttonText}
      </a>
    </div>
  )
}
