import { Suspense, lazy, useMemo, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  LockKeyholeOpen,
  WalletCards,
} from 'lucide-react'
import {
  courseCommerceDetail,
  fetchCourseCommerceStatus,
  fetchEnrolledProgramsForEnrollmentDetails,
  fetchProgramPhasesForEnrollmentDetails,
  formatEnrollmentExpiryDate,
  formatNextDueDate,
  formatTakaBn,
  isCourseActivelyUnlocked,
  remainingDueTimeText,
  remainingTrialTimeText,
  type CommerceSnapshot,
  type EnrolledProgram,
} from '../lib/courses'
import { tr, usePreferences } from '../lib/preferences'

const CourseCommercePanel = lazy(() => import('./CourseCommercePanel'))

// Port of CourseEnrollmentDetailsScreen.kt (Android Settings -> "Course
// Catalog" / কোর্স ক্যাটালগ entry; on web it is opened from CoursesPage
// because SettingsPage is owned by a parallel step). Same data flow:
// commerce snapshot first, then GetEnrolledAcademicProgram, keep only
// commerce-unlocked programs, then ProgramPhasesByStudent per program with
// the "Full Course" fallback. The due/installment tracker under each card
// ports EnrolledCourseBannerCard (CourseSubjectsScreen.kt) and opens the
// same payment panel Android opens via onPayNextInstallment.

interface EnrollmentPhaseDisplay {
  title: string
  isEnrolled: boolean
}

interface EnrollmentProgramDisplay {
  program: EnrolledProgram
  title: string
  bannerUrl?: string
  expiryDate: string
  phases: EnrollmentPhaseDisplay[]
}

interface CourseEnrollmentDetailsPanelProps {
  batchId?: string | null
  className?: string | null
  group?: string | null
  vendor?: string | null
  phone?: string | null
  userId: string
  studentName: string
  onChanged?: () => void
  onClose: () => void
}

export default function CourseEnrollmentDetailsPanel({
  batchId,
  className,
  group,
  vendor,
  phone,
  userId,
  studentName,
  onChanged,
  onClose,
}: CourseEnrollmentDetailsPanelProps) {
  const { language } = usePreferences()
  const [payProgram, setPayProgram] = useState<EnrolledProgram | null>(null)

  const detailsQuery = useQuery({
    queryKey: [
      'course-enrollment-details',
      batchId,
      className,
      group,
      vendor,
      phone,
      userId,
      language,
    ],
    queryFn: async (): Promise<{
      snapshot: CommerceSnapshot
      programs: EnrollmentProgramDisplay[]
    }> => {
      // Android LaunchedEffect: commerce snapshot first (cached fallback
      // included), then the enrolled-programs query filtered by it.
      const snapshot = await fetchCourseCommerceStatus({ phone, userId })
      const rawEnrolled = await fetchEnrolledProgramsForEnrollmentDetails({
        batchId,
        className,
        group,
        vendor: vendor ?? 'BD',
      })
      const enrolled = rawEnrolled.filter((program) =>
        isCourseActivelyUnlocked(snapshot, program.id, program.title_bn),
      )
      const programs: EnrollmentProgramDisplay[] = []
      for (const program of enrolled) {
        let phases: EnrollmentPhaseDisplay[]
        try {
          const fetched = await fetchProgramPhasesForEnrollmentDetails(program.id)
          phases = fetched.length
            ? fetched.map((phase) => ({
                title: phase.title ?? tr(language, 'Quarter', 'কোয়ার্টার'),
                isEnrolled: phase.has_enrolment ?? false,
              }))
            : [
                {
                  title: tr(language, 'Full Course', 'ফুল কোর্স'),
                  isEnrolled: false,
                },
              ]
        } catch {
          phases = [
            { title: tr(language, 'Full Course', 'ফুল কোর্স'), isEnrolled: false },
          ]
        }
        programs.push({
          program,
          title: program.title_bn ?? tr(language, 'Course', 'কোর্স'),
          bannerUrl: program.banner_url,
          expiryDate: formatEnrollmentExpiryDate(
            program.enrollment_details?.expiry_date,
            language,
          ),
          phases,
        })
      }
      return { snapshot, programs }
    },
  })

  const programs = useMemo(
    () => detailsQuery.data?.programs ?? [],
    [detailsQuery.data],
  )
  const snapshot = detailsQuery.data?.snapshot

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--canvas)] text-[var(--text)]">
      <div className="mx-auto w-full min-w-0 max-w-3xl px-3 py-5 sm:px-6 sm:py-6">
        <div className="flex items-center gap-3">
          <button
            aria-label={tr(language, 'Back', 'পিছনে')}
            className="ghost-btn !rounded-full !p-2"
            onClick={onClose}
            type="button"
          >
            <ArrowLeft size={20} />
          </button>
          <h2 className="font-display min-w-0 break-words text-xl font-extrabold">
            {tr(language, 'Enrollments', 'কোর্স ভর্তি')}
          </h2>
        </div>

        {detailsQuery.isLoading ? (
          <div className="grid place-items-center py-24">
            <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-sky-500/25 border-t-[#0284C7]" />
          </div>
        ) : detailsQuery.isError ? (
          <div className="grid place-items-center px-6 py-24 text-center">
            <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-rose-500/15 text-rose-500">
              <GraduationCap size={36} />
            </span>
            <h3 className="font-display mt-4 text-base font-extrabold">
              {tr(
                language,
                'Could not load enrollments',
                'ভর্তির তথ্য লোড করা যায়নি',
              )}
            </h3>
            <p className="muted mt-2 text-sm">
              {tr(
                language,
                'Check your connection and try again.',
                'ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।',
              )}
            </p>
            <button
              className="primary-btn mt-5 disabled:opacity-50"
              disabled={detailsQuery.isFetching}
              onClick={() => void detailsQuery.refetch()}
              type="button"
            >
              {detailsQuery.isFetching
                ? tr(language, 'Retrying…', 'আবার চেষ্টা চলছে…')
                : tr(language, 'Try again', 'আবার চেষ্টা করুন')}
            </button>
          </div>
        ) : programs.length === 0 ? (
          <div className="grid place-items-center px-6 py-24 text-center">
            <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-sky-500/15 text-[#0284C7]">
              <GraduationCap size={36} />
            </span>
            <h3 className="font-display mt-4 text-base font-extrabold">
              {tr(
                language,
                'No Enrolled Courses Found',
                'কোনো এনরোল করা কোর্স পাওয়া যায়নি',
              )}
            </h3>
            <p className="muted mt-2 text-sm">
              {tr(
                language,
                'Your active courses will appear here.',
                'আপনার সক্রিয় কোর্সসমূহ এখানে প্রদর্শিত হবে।',
              )}
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {programs.map((item) => (
              <EnrollmentProgramCard
                item={item}
                key={item.program.id}
                onPayDue={() => setPayProgram(item.program)}
                snapshot={snapshot}
              />
            ))}
          </div>
        )}
      </div>

      {payProgram && (
        <Suspense fallback={null}>
          <CourseCommercePanel
            classCode={className}
            group={group}
            isFreeCourse={payProgram.is_free === true}
            onChanged={() => {
              void detailsQuery.refetch()
              onChanged?.()
            }}
            onClose={() => setPayProgram(null)}
            phone={phone}
            programId={payProgram.id}
            programTitle={
              payProgram.title_bn ?? tr(language, 'Course', 'কোর্স')
            }
            snapshot={snapshot}
            studentName={studentName}
            userId={userId}
          />
        </Suspense>
      )}
    </div>
    </ModalPortal>
  )
}

function EnrollmentProgramCard({
  item,
  snapshot,
  onPayDue,
}: {
  item: EnrollmentProgramDisplay
  snapshot?: CommerceSnapshot
  onPayDue: () => void
}) {
  const { language } = usePreferences()
  const [isExpanded, setIsExpanded] = useState(true)
  const detail = courseCommerceDetail(snapshot, item.program.id, item.title, language)
  const isTrialActive = detail.isTrialCurrentlyActive
  // EnrolledCourseBannerCard: hasActiveInstallmentDue
  const hasActiveInstallmentDue = !isTrialActive && detail.dueAmount > 0
  const nextAmount =
    detail.nextInstallmentAmount > 0
      ? detail.nextInstallmentAmount
      : detail.dueAmount
  const dueDateText = formatNextDueDate(detail.nextDueDate, language)
  const remainingTimeText = remainingDueTimeText(detail.nextDueDate, language)
  const remainingTrialText = remainingTrialTimeText(detail.trialEndsAt, language)
  const progress =
    detail.totalPrice > 0
      ? Math.min(1, Math.max(0.04, detail.paidAmount / detail.totalPrice))
      : 0.5
  const badgeJoined = item.title.split(' ').slice(0, 2).join(' ')
  const badgeLabel = badgeJoined.trim()
    ? badgeJoined
    : tr(language, 'Course', 'কোর্স')

  return (
    <section className="surface min-w-0 rounded-[20px] p-4 shadow-sm sm:p-[18px]">
      <button
        aria-expanded={isExpanded}
        className="flex w-full items-center gap-3.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]"
        onClick={() => setIsExpanded((value) => !value)}
        type="button"
      >
        <span className="relative grid h-[52px] w-[92px] shrink-0 sm:h-[62px] sm:w-[110px] place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-[#500F1F] to-[#8B1A2F] px-1 text-center text-xs font-extrabold text-white">
          {item.bannerUrl ? (
            <img
              alt={item.title}
              className="absolute inset-0 h-full w-full object-cover"
              src={item.bannerUrl}
            />
          ) : (
            <span className="line-clamp-2">{badgeLabel}</span>
          )}
        </span>
        <span className="font-display line-clamp-2 min-w-0 flex-1 break-words text-base font-extrabold leading-[22px]">
          {item.title}
        </span>
        {isExpanded ? (
          <ChevronUp className="shrink-0 text-[#0284C7] dark:text-[#38BDF8]" size={26} />
        ) : (
          <ChevronDown className="shrink-0 text-[#0284C7] dark:text-[#38BDF8]" size={26} />
        )}
      </button>

      {isExpanded && (
        <div>
          <div className="mt-3.5 border-t border-dashed border-slate-500/30" />
          <div className="mt-1">
            {item.phases.map((phase, index) => (
              <div
                className={`flex items-center gap-3 py-3 ${
                  index < item.phases.length - 1
                    ? 'border-b border-slate-500/15'
                    : ''
                }`}
                key={`${phase.title}-${index}`}
              >
                <span className="min-w-0 flex-1 break-words text-[15px] font-semibold">
                  {phase.title}
                </span>
                {/* Android EnrollmentProgramCard always shows this capsule
                    for every listed phase of an unlocked program. */}
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[#16A34A] px-2.5 py-1 text-xs font-extrabold text-white">
                  <LockKeyholeOpen size={13} />
                  {tr(language, 'Enrolled', 'ভর্তি হয়েছো')}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-1.5 border-t border-slate-500/25" />
          <div className="mt-3.5 flex items-center justify-between gap-3">
            <span className="muted min-w-0 break-words text-[15px] font-extrabold">
              {tr(language, 'Valid Until', 'ভর্তির মেয়াদ')}
            </span>
            <span className="min-w-0 break-words text-right text-sm font-extrabold text-[#16A34A] dark:text-[#4ADE80]">
              {item.expiryDate}
            </span>
          </div>

          {isTrialActive && (
            <div className="mt-4 rounded-2xl border border-violet-400/40 bg-violet-500/10 p-3.5">
              <p className="text-sm font-extrabold text-violet-700 dark:text-violet-200">
                {remainingTrialText
                  ? tr(
                      language,
                      `Free trial unlocked • ${remainingTrialText}`,
                      `ফ্রি ট্রায়ালে আনলক আছে • ${remainingTrialText}`,
                    )
                  : tr(language, 'Free trial unlocked', 'ফ্রি ট্রায়ালে আনলক আছে')}
              </p>
              <p className="muted mt-1 text-xs leading-relaxed">
                {tr(
                  language,
                  'Upgrade to full access anytime before or after the trial ends.',
                  'ট্রায়াল শেষ হওয়ার আগে বা পরে যেকোনো সময় পূর্ণ মেয়াদে কিনতে পারবেন।',
                )}
              </p>
              {detail.totalPrice > 0 && (
                <button
                  className="mt-2.5 flex w-full min-w-0 items-center justify-center gap-1.5 rounded-xl bg-[#4ADE80] px-3 py-2.5 text-center text-sm font-extrabold text-[#064E3B] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  onClick={onPayDue}
                  type="button"
                >
                  <WalletCards className="shrink-0" size={16} />
                  {tr(
                    language,
                    `Buy Full Course (${formatTakaBn(detail.totalPrice, language)})`,
                    `পূর্ণ মেয়াদে কিনুন (${formatTakaBn(detail.totalPrice, language)})`,
                  )}
                </button>
              )}
            </div>
          )}

          {hasActiveInstallmentDue && (
            <div className="mt-4 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3.5">
              <div className="flex items-center justify-between gap-2 text-sm font-extrabold">
                <span className="min-w-0 truncate text-emerald-600 dark:text-emerald-300">
                  {tr(
                    language,
                    `Paid: ${formatTakaBn(detail.paidAmount, language)} / ${formatTakaBn(detail.totalPrice, language)}`,
                    `পরিশোধিত: ${formatTakaBn(detail.paidAmount, language)} / ${formatTakaBn(detail.totalPrice, language)}`,
                  )}
                </span>
                <span className="shrink-0 text-rose-500 dark:text-rose-300">
                  {tr(
                    language,
                    `Due: ${formatTakaBn(detail.dueAmount, language)}`,
                    `বকেয়া: ${formatTakaBn(detail.dueAmount, language)}`,
                  )}
                </span>
              </div>
              <div
                aria-label={tr(language, 'Paid progress', 'পরিশোধের অগ্রগতি')}
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={Math.round(progress * 100)}
                className="mt-2 h-[7px] overflow-hidden rounded-full bg-slate-500/20"
                role="progressbar"
              >
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#10B981] to-[#34D399]"
                  style={{ width: `${progress * 100}%` }}
                />
              </div>
              <p className="mt-2.5 break-words text-xs font-semibold leading-relaxed text-amber-700 dark:text-amber-200">
                {tr(
                  language,
                  `Next installment: ${formatTakaBn(nextAmount, language)}`,
                  `পরবর্তী কিস্তি: ${formatTakaBn(nextAmount, language)}`,
                )}
                {dueDateText &&
                  tr(
                    language,
                    ` • Due: ${dueDateText}`,
                    ` • শেষ তারিখ: ${dueDateText}`,
                  )}
              </p>
              {remainingTimeText && (
                <span className="mt-1.5 inline-block max-w-full break-words rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-1 text-xs font-extrabold text-amber-700 dark:text-amber-200">
                  {tr(
                    language,
                    `Time left: ${remainingTimeText}`,
                    `সময় বাকি: ${remainingTimeText}`,
                  )}
                </span>
              )}
              {detail.rejectionReason && (
                <p className="mt-1.5 break-words text-xs font-extrabold text-rose-500 dark:text-rose-300">
                  {tr(
                    language,
                    `Installment rejected: ${detail.rejectionReason}`,
                    `কিস্তি পেমেন্ট রিজেক্ট হয়েছে: ${detail.rejectionReason}`,
                  )}
                </p>
              )}
              {detail.hasPendingInstallmentPayment ? (
                <p className="mt-2.5 break-words rounded-[10px] bg-amber-500/25 px-2.5 py-2 text-center text-xs font-extrabold text-amber-800 dark:text-amber-100">
                  {tr(
                    language,
                    `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
                    `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
                  )}
                </p>
              ) : (
                <button
                  className="mt-2.5 flex w-full min-w-0 items-center justify-center gap-1.5 rounded-xl bg-[#FBBF24] px-3 py-2.5 text-center text-sm font-extrabold text-[#0F172A] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                  onClick={onPayDue}
                  type="button"
                >
                  <WalletCards className="shrink-0" size={16} />
                  {tr(
                    language,
                    `Pay Next Installment (${formatTakaBn(nextAmount, language)})`,
                    `পরবর্তী কিস্তি দিন (${formatTakaBn(nextAmount, language)})`,
                  )}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
