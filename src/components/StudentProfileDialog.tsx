// Student profile detail dialog, adapted from ReportCardScreen.kt
import { ModalPortal } from './ModalPortal'
// StudentProfileDetailDialog. Rendered ONLY behind the server-verified
// can_view_profiles permission (checked by the caller and re-checked here).
// Shows real server profile fields when GetProfile returns them, otherwise
// the real leaderboard fields for that student. Android's inferred board
// name (division + "Education Board") and generated fallback profile are
// NOT copied: missing values show "Not provided" / "তথ্য দেওয়া নেই".
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy, Download, Phone, Share2, Trophy, X } from 'lucide-react'
import {
  effectiveLeaderboardAvatar,
  effectiveLeaderboardCollege,
  effectiveLeaderboardName,
  effectiveLeaderboardScore,
  effectiveLeaderboardUserId,
  fetchStudentFullProfile,
  type LeaderboardUserItem,
} from '../lib/report'
import { effectiveAcademicBatchId } from '../lib/syllabus'
import { formatAvatarUrl } from '../lib/avatar'
import { tr, usePreferences } from '../lib/preferences'

const clean = (value?: string | null): string | undefined => {
  const trimmed = value?.trim()
  return trimmed && trimmed !== 'null' ? trimmed : undefined
}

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
  const [showImage, setShowImage] = useState(false)
  const targetUserId = effectiveLeaderboardUserId(item)
  const profileQuery = useQuery({
    queryKey: ['student-full-profile', targetUserId],
    enabled: canViewProfiles && Boolean(targetUserId),
    queryFn: () => fetchStudentFullProfile(targetUserId),
  })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (showImage) setShowImage(false)
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, showImage])

  if (!canViewProfiles) return null

  const num = (value: number): string =>
    language === 'bn'
      ? String(value).replace(/[0-9]/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
      : String(value)
  const profile = profileQuery.data
  const name =
    clean([profile?.first_name, profile?.last_name].filter(Boolean).join(' ')) ??
    effectiveLeaderboardName(item, language)
  const rawAvatar = clean(profile?.avatar) ?? (effectiveLeaderboardAvatar(item) || undefined)
  const avatar = rawAvatar ? formatAvatarUrl(rawAvatar, profile?.first_name ?? item.name) : undefined
  const phone = clean(profile?.user?.phone) ?? clean(item.user?.phone) ?? clean(item.user?.mobile) ?? clean(item.phone) ?? clean(item.mobile)
  const email = clean(profile?.user?.email)
  const rawGender = clean(profile?.gender) ?? clean(item.gender) ?? clean(item.user?.gender)
  const gender =
    rawGender && ['female', 'f', 'নারী', 'মহিলা'].includes(rawGender.toLowerCase())
      ? tr(language, 'Female', 'মহিলা')
      : rawGender && ['male', 'm', 'পুরুষ'].includes(rawGender.toLowerCase())
        ? tr(language, 'Male', 'পুরুষ')
        : rawGender
  const rawDob = clean(profile?.dob) ?? clean(item.dob) ?? clean(item.user?.dob)
  const dob = (() => {
    if (!rawDob) return undefined
    const parsed = new Date(rawDob)
    if (Number.isNaN(parsed.getTime())) return rawDob
    return new Intl.DateTimeFormat(language === 'bn' ? 'bn-BD' : 'en-GB', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(parsed)
  })()
  const studyGroup =
    clean(profile?.study_group) ??
    clean(item.group) ??
    clean(item.study_group) ??
    clean(item.user?.group) ??
    clean(item.user?.study_group)
  const passingYear =
    clean(profile?.passing_year) ?? clean(item.passing_year) ?? clean(item.user?.passing_year)
  const className =
    clean(profile?.class?.display) ??
    clean(profile?.class?.code) ??
    clean(item.batch) ??
    clean(item.user?.batch)
  const classDisplay =
    className && studyGroup ? `${className} | ${studyGroup}` : (className ?? studyGroup)
  const rawShift = clean(profile?.shift)
  const shift =
    rawShift?.toLowerCase() === 'morning'
      ? tr(language, 'Morning', 'মর্নিং')
      : rawShift?.toLowerCase() === 'day'
        ? tr(language, 'Day', 'ডে')
        : rawShift
  const district =
    clean(profile?.school?.address?.district?.display) ?? clean(item.district) ?? clean(item.user?.district)
  const division =
    clean(profile?.school?.address?.division?.display) ?? clean(item.division) ?? clean(item.user?.division)
  const college = clean(profile?.school?.name) ?? clean(effectiveLeaderboardCollege(item))
  const sscRoll =
    clean(profile?.board_roll_number) ??
    clean(item.user?.roll_no) ??
    clean(item.user?.roll) ??
    clean(item.roll_no) ??
    clean(item.roll)
  const score = effectiveLeaderboardScore(item)
  const notProvided = tr(language, 'Not provided', 'তথ্য দেওয়া নেই')

  const formattedPhone = (() => {
    if (!phone) return ''
    const digits = phone.replace(/\D/g, '')
    if (digits.startsWith('880')) return digits
    if (digits.startsWith('0')) return `88${digits}`
    if (digits.length === 10) return `880${digits}`
    return digits
  })()

  const shareProfile = async () => {
    const text = tr(
      language,
      `🏆 Leaderboard achiever: ${name}!\n${college ? `🏛️ Institution: ${college}\n` : ''}📊 Score: ${score}% ${item.rank != null ? `(Rank #${item.rank})\n` : '\n'}${phone ? `📱 Phone: ${phone}` : ''}`.trim(),
      `🏆 লিডারবোর্ড স্থান অর্জন করেছেন ${name}!\n${college ? `🏛️ কলেজ: ${college}\n` : ''}📊 স্কোর: ${score}% ${item.rank != null ? `(র‍্যাংক #${item.rank})\n` : '\n'}${phone ? `📱 মোবাইল: ${phone}` : ''}`.trim(),
    )
    try {
      if (navigator.share) await navigator.share({ text })
      else await navigator.clipboard.writeText(text)
    } catch {
      // Share dismissed / clipboard unavailable.
    }
  }

  const section = (title: string, rows: Array<[string, string | undefined, string?]>) => (
    <div className="surface-2 rounded-[1.5rem] p-4">
      <h5 className="font-display mb-2 font-extrabold">{title}</h5>
      <dl className="divide-y divide-slate-500/10">
        {rows.map(([label, value, href]) => (
          <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4" key={label}>
            <dt className="muted shrink-0 text-sm font-bold">{label}</dt>
            <dd className={`break-all sm:text-right ${value ? 'font-extrabold' : 'muted font-semibold'}`}>
              {value && href ? (
                <a className="text-[#0284C7] hover:underline" href={href}>
                  {value}
                </a>
              ) : (
                (value ?? notProvided)
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )

  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-slate-950/60 p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="surface max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-[2rem] p-5 shadow-2xl sm:p-7"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h4 className="font-display text-2xl font-extrabold">
            {tr(language, 'Student Profile', 'শিক্ষার্থীর প্রোফাইল')}
          </h4>
          <button
            aria-label={tr(language, 'Close', 'বন্ধ করুন')}
            className="ghost-btn !rounded-full !p-2"
            onClick={onClose}
            type="button"
          >
            <X size={19} />
          </button>
        </div>

        {profileQuery.isLoading ? (
          <p className="muted mt-4 rounded-2xl bg-sky-500/10 px-4 py-3 font-bold">
            {tr(language, 'Loading full profile...', 'সম্পূর্ণ প্রোফাইল লোড হচ্ছে...')}
          </p>
        ) : profileQuery.isError ? (
          <div className="mt-4 rounded-2xl bg-amber-500/10 px-4 py-3">
            <p className="font-bold text-amber-600">
              {tr(language, 'Failed to load details', 'সম্পূর্ণ বিবরণ লোড করা যায়নি')}
            </p>
            <button
              className="mt-1 font-extrabold text-[#0284C7]"
              onClick={() => void profileQuery.refetch()}
              type="button"
            >
              {tr(language, 'Retry', 'পুনরায় চেষ্টা করুন')}
            </button>
          </div>
        ) : null}

        <div className="mt-5 text-center">
          {avatar ? (
            <button
              aria-label={tr(language, 'Zoom In', 'বড় করে দেখুন')}
              className="mx-auto block"
              onClick={() => setShowImage(true)}
              type="button"
            >
              <img decoding="async" alt="" className="h-24 w-24 rounded-full object-cover ring-4 ring-sky-500/20" src={avatar} />
            </button>
          ) : (
            <span className="mx-auto grid h-24 w-24 place-items-center rounded-full bg-sky-500/12 font-display text-3xl font-extrabold text-[#0284C7]">
              {name.slice(0, 1) || tr(language, 'S', 'শ')}
            </span>
          )}
          {avatar && (
            <p className="muted mt-2 text-xs font-semibold">
              {tr(language, '🔍 Tap photo to zoom & download', '🔍 ছবিতে চাপ দিয়ে বড় করুন ও ডাউনলোড করুন')}
            </p>
          )}
          <p className="font-display mt-2 break-words text-xl font-extrabold">{name}</p>
          <p className="mt-2 flex flex-wrap items-center justify-center gap-2">
            {item.rank != null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-3 py-1 font-extrabold text-amber-600">
                <Trophy size={15} />
                {tr(language, `Rank: #${item.rank}`, `র‍্যাংক: #${num(item.rank)}`)}
              </span>
            )}
            <span className="rounded-full bg-emerald-500/12 px-3 py-1 font-extrabold text-emerald-600">
              {tr(language, `📊 Score: ${score}%`, `📊 স্কোর: ${num(score)}%`)}
            </span>
          </p>
        </div>

        {phone && (
          <div className="mt-5">
            <p className="mb-2 flex items-center gap-2 font-extrabold">
              <Phone size={17} className="text-[#0284C7]" />
              {tr(language, 'Direct Contact', 'সরাসরি যোগাযোগ করুন')}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <a
                className="truncate rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-1 py-2.5 text-center text-[13px] font-extrabold sm:px-2 sm:text-base text-emerald-600 transition hover:-translate-y-0.5"
                href={`https://api.whatsapp.com/send?phone=${formattedPhone}`}
                rel="noopener noreferrer"
                target="_blank"
              >
                💬 WhatsApp
              </a>
              <a
                className="rounded-2xl border border-sky-500/40 bg-sky-500/10 px-2 py-2.5 text-center font-extrabold text-sky-600 transition hover:-translate-y-0.5"
                href={`https://t.me/+${formattedPhone}`}
                rel="noopener noreferrer"
                target="_blank"
              >
                ✈️ Telegram
              </a>
              <a
                className="rounded-2xl border border-violet-500/40 bg-violet-500/10 px-2 py-2.5 text-center font-extrabold text-violet-600 transition hover:-translate-y-0.5"
                href={`tel:${phone}`}
              >
                {tr(language, 'Call', 'কল করুন')}
              </a>
            </div>
          </div>
        )}

        <div className="mt-5 space-y-3">
          {section(tr(language, 'Personal Info', 'ব্যক্তিগত তথ্য'), [
            [tr(language, 'Full Name', 'পূর্ণ নাম'), name],
            [
              tr(language, 'Phone', 'ফোন নম্বর'),
              phone,
              phone ? `tel:${phone.replace(/[- ]/g, '')}` : undefined,
            ],
            [tr(language, 'Gender', 'লিঙ্গ'), gender],
            [tr(language, 'Date of Birth', 'জন্ম তারিখ'), dob],
            ...(email ? [[tr(language, 'Email', 'ইমেইল'), email] as [string, string]] : []),
          ])}
          {section(tr(language, 'Guardian Info', 'অভিভাবকের তথ্য'), [
            [tr(language, 'Guardian Name', 'অভিভাবকের নাম'), clean(profile?.guardian_name)],
            [
              tr(language, 'Guardian Mobile', 'অভিভাবকের মোবাইল নম্বর'),
              clean(profile?.guardian_mobile),
              clean(profile?.guardian_mobile)
                ? `tel:${clean(profile?.guardian_mobile)!.replace(/[- ]/g, '')}`
                : undefined,
            ],
          ])}
          {section(tr(language, 'Institution', 'শিক্ষা প্রতিষ্ঠান'), [
            [tr(language, 'Class & Group', 'শ্রেণী ও বিভাগ'), classDisplay],
            [tr(language, 'Shift', 'শিফট'), shift],
            [tr(language, 'Division', 'বিভাগ (Division)'), division],
            [tr(language, 'District', 'জেলা (District)'), district],
            [tr(language, 'School / College', 'প্রতিষ্ঠান (স্কুল / কলেজ)'), college],
            ...(passingYear
              ? [
                  [
                    tr(language, 'Batch', 'শিক্ষাবর্ষ / ব্যাচ'),
                    effectiveAcademicBatchId(className, passingYear) ?? passingYear,
                  ] as [string, string],
                ]
              : []),
          ])}
          {section(tr(language, 'Board Exam Info', 'বোর্ড পরীক্ষার তথ্য'), [
            [tr(language, 'SSC Board', 'এসএসসি বোর্ড'), clean(profile?.ssc_board_name)],
            [tr(language, 'SSC Roll', 'এসএসসি রোল নম্বর'), sscRoll],
            [tr(language, 'Registration No.', 'বোর্ড রেজিস্ট্রেশন নম্বর'), clean(profile?.board_reg_number)],
            [tr(language, 'HSC Board', 'এইচএসসি বোর্ড'), clean(profile?.hsc_board_name)],
            [tr(language, 'HSC Roll', 'এইচএসসি রোল নম্বর'), clean(profile?.hsc_board_roll_number)],
          ])}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <button className="ghost-btn flex items-center justify-center gap-2" onClick={() => void shareProfile()} type="button">
            <Share2 size={17} />
            {tr(language, 'Share', 'শেয়ার করুন')}
          </button>
          <button className="primary-btn" onClick={onClose} type="button">
            {tr(language, 'Close', 'বন্ধ করুন')}
          </button>
        </div>
      </div>

      {showImage && avatar && (
        <ModalPortal>
        <div
          className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/90 p-4"
          onClick={(event) => {
            event.stopPropagation()
            setShowImage(false)
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-full text-center" onClick={(event) => event.stopPropagation()}>
            <img decoding="async" alt={name} className="mx-auto max-h-[78dvh] max-w-full rounded-3xl object-contain" src={avatar} />
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <a
                className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 font-extrabold text-white transition hover:bg-white/25"
                download
                href={avatar}
                rel="noopener noreferrer"
                target="_blank"
              >
                <Download size={17} />
                {tr(language, 'Download', 'ছবি ডাউনলোড')}
              </a>
              <button
                className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 font-extrabold text-white transition hover:bg-white/25"
                onClick={() => void navigator.clipboard?.writeText(avatar).catch(() => undefined)}
                type="button"
              >
                <Copy size={17} />
                {tr(language, 'Copy Link', 'লিংক কপি')}
              </button>
              <button
                className="flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 font-extrabold text-white transition hover:bg-white/25"
                onClick={() => setShowImage(false)}
                type="button"
              >
                <X size={17} />
                {tr(language, 'Close', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
    </ModalPortal>
  )
}
