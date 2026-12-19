// Student profile detail dialog, adapted from ReportCardScreen.kt
// StudentProfileDetailDialog. Rendered ONLY behind the server-verified
// can_view_profiles permission (checked by the caller and re-checked here).
// Shows real server profile fields when GetProfile returns them, otherwise
// the real leaderboard fields for that student — nothing inferred/invented.
import { useQuery } from '@tanstack/react-query'
import { Trophy, UserRound, X } from 'lucide-react'
import {
  effectiveLeaderboardAvatar,
  effectiveLeaderboardCollege,
  effectiveLeaderboardName,
  effectiveLeaderboardScore,
  effectiveLeaderboardUserId,
  fetchStudentFullProfile,
  type LeaderboardUserItem,
} from '../lib/report'
import { tr, usePreferences } from '../lib/preferences'

export default function StudentProfileDialog({
  item,
  canViewProfiles,
  onClose,
}: {
  item: LeaderboardUserItem
  /** Server-verified can_view_profiles only. Dialog refuses without it. */
  canViewProfiles: boolean
  onClose: () => void
}) {
  const { language } = usePreferences()
  const targetUserId = effectiveLeaderboardUserId(item)
  const profileQuery = useQuery({
    queryKey: ['student-full-profile', targetUserId],
    enabled: canViewProfiles && Boolean(targetUserId),
    queryFn: () => fetchStudentFullProfile(targetUserId),
  })
  if (!canViewProfiles) return null

  const profile = profileQuery.data
  const name =
    [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') ||
    effectiveLeaderboardName(item)
  const avatar = profile?.avatar || effectiveLeaderboardAvatar(item)
  const rows: Array<[string, string]> = []
  const add = (en: string, bn: string, value?: string | null) => {
    const clean = value?.trim()
    if (clean && clean.toLowerCase() !== 'null') rows.push([tr(language, en, bn), clean])
  }
  add('Full Name', 'পূর্ণ নাম', name)
  add('Phone', 'ফোন নম্বর', profile?.user?.phone || item.user?.phone || item.phone || item.mobile)
  add('Email', 'ইমেইল', profile?.user?.email)
  add('Gender', 'লিঙ্গ', profile?.gender)
  add('Date of Birth', 'জন্ম তারিখ', profile?.dob?.slice(0, 10))
  add('School / College', 'স্কুল / কলেজ', profile?.school?.name || effectiveLeaderboardCollege(item))
  add('District', 'জেলা', profile?.school?.address?.district?.display || item.user?.district || item.district)
  add('Division', 'বিভাগ', profile?.school?.address?.division?.display || item.user?.division || item.division)
  add('Class', 'শ্রেণি', profile?.class?.display || profile?.class?.code)
  add('Group', 'গ্রুপ', profile?.study_group || item.user?.study_group || item.study_group || item.group)
  add('Passing Year', 'পাসের বছর', profile?.passing_year || item.user?.passing_year || item.passing_year)
  add('Shift', 'শিফট', profile?.shift)
  add('SSC Board', 'এসএসসি বোর্ড', profile?.ssc_board_name)
  add('SSC Roll', 'এসএসসি রোল', profile?.board_roll_number || item.user?.roll_no || item.roll_no || item.roll)
  add('HSC Board', 'এইচএসসি বোর্ড', profile?.hsc_board_name)
  add('HSC Roll', 'এইচএসসি রোল', profile?.hsc_board_roll_number)
  add('Registration', 'রেজিস্ট্রেশন', profile?.board_reg_number)
  add('Guardian', 'অভিভাবক', profile?.guardian_name)
  add('Guardian Mobile', 'অভিভাবকের মোবাইল', profile?.guardian_mobile)

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/60 p-4" role="dialog" aria-modal="true">
      <div className="surface w-full max-w-lg rounded-[2rem] p-6 shadow-2xl sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <h4 className="font-display text-2xl font-extrabold">
            {tr(language, 'Student Profile', 'শিক্ষার্থীর প্রোফাইল')}
          </h4>
          <button aria-label={tr(language, 'Close', 'বন্ধ করুন')} className="ghost-btn !rounded-full !p-2" onClick={onClose} type="button">
            <X size={19} />
          </button>
        </div>
        <div className="mt-5 flex items-center gap-4">
          {avatar ? (
            <a href={avatar} rel="noreferrer" target="_blank">
              <img alt="" className="h-20 w-20 rounded-full object-cover" src={avatar} />
            </a>
          ) : (
            <span className="grid h-20 w-20 place-items-center rounded-full bg-sky-500/12 text-[#0284C7]">
              <UserRound size={34} />
            </span>
          )}
          <div className="min-w-0">
            <p className="font-display truncate text-xl font-extrabold">{name}</p>
            <p className="muted inline-flex flex-wrap items-center gap-2 font-bold">
              {item.rank != null && (
                <span className="inline-flex items-center gap-1">
                  <Trophy className="text-amber-500" size={16} />
                  {tr(language, `Rank: #${item.rank}`, `র‍্যাংক: #${item.rank}`)}
                </span>
              )}
              <span>
                {tr(language, 'Score', 'স্কোর')}: {effectiveLeaderboardScore(item)}
              </span>
            </p>
          </div>
        </div>
        {profileQuery.isLoading ? (
          <p className="muted mt-6 font-bold">{tr(language, 'Loading full profile...', 'সম্পূর্ণ প্রোফাইল লোড হচ্ছে...')}</p>
        ) : profileQuery.isError ? (
          <div className="mt-6">
            <p className="font-bold text-rose-500">
              {tr(language, 'Failed to load details', 'সম্পূর্ণ বিবরণ লোড করা যায়নি')}
            </p>
            <button className="ghost-btn mt-3" onClick={() => void profileQuery.refetch()} type="button">
              {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
            </button>
          </div>
        ) : !profile && (
          <p className="muted mt-6 font-semibold">
            {tr(
              language,
              'The server returned no full profile for this student; showing leaderboard details only.',
              'সার্ভার এই শিক্ষার্থীর সম্পূর্ণ প্রোফাইল দেয়নি; শুধু লিডারবোর্ডের তথ্য দেখানো হচ্ছে।',
            )}
          </p>
        )}
        <dl className="mt-6 space-y-2">
          {rows.map(([label, value]) => (
            <div className="surface-2 flex items-center justify-between gap-4 rounded-2xl px-4 py-3" key={label}>
              <dt className="muted shrink-0 text-sm font-bold">{label}</dt>
              <dd className="break-all text-right font-extrabold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
