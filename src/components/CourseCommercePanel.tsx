import { useEffect, useMemo, useState } from 'react'
import { ModalPortal } from './ModalPortal'
import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Copy,
  Gift,
  KeyRound,
  LockKeyhole,
  Phone,
  ReceiptText,
  RefreshCw,
  WalletCards,
  X,
} from 'lucide-react'
import {
  courseCommerceDetail,
  formatTakaBn,
  remainingTrialTimeText,
  requestCoursePurchaseAccess,
  startCourseFreeTrial,
  submitCoursePaymentTransaction,
  toLocalizedDigits,
  trialDurationLabel,
  type CommerceSnapshot,
  type PaymentMethodOption,
} from '../lib/courses'
import { tr, usePreferences } from '../lib/preferences'

interface CourseCommercePanelProps {
  programId: string
  programTitle: string
  snapshot?: CommerceSnapshot
  phone?: string | null
  userId: string
  studentName: string
  classCode?: string | null
  group?: string | null
  isFreeCourse?: boolean
  onChanged: () => void
  onClose: () => void
}

// Android resolveMethodBrandColor (CourseCommerceDialogs.kt): admin colorHex
// first (with or without '#'), then brand by code/name, else #5648F9.
function methodBrandColor(method: PaymentMethodOption): string {
  const hex = method.colorHex.trim()
  if (hex) {
    const clean = hex.startsWith('#') ? hex : `#${hex}`
    if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(clean)) return clean
  }
  const key = `${method.code} ${method.nameBn}`.toLowerCase()
  if (key.includes('bkash') || key.includes('বিকাশ')) return '#E2136E'
  if (key.includes('nagad') || key.includes('নগদ')) return '#F7941D'
  if (key.includes('rocket') || key.includes('রকেট')) return '#8C3494'
  if (key.includes('upay') || key.includes('উপায়') || key.includes('উপায়'))
    return '#0066B3'
  if (key.includes('cellfin') || key.includes('সেলফিন')) return '#007A33'
  if (key.includes('bank') || key.includes('ব্যাংক')) return '#0F766E'
  return '#5648F9'
}

type BusyKind = 'request' | 'trial' | 'submit' | null

export default function CourseCommercePanel({
  programId,
  programTitle,
  snapshot,
  phone,
  userId,
  studentName,
  classCode,
  group,
  isFreeCourse,
  onChanged,
  onClose,
}: CourseCommercePanelProps) {
  const { language } = usePreferences()
  const detail = useMemo(
    () => courseCommerceDetail(snapshot, programId, programTitle, language),
    [language, programTitle, programId, snapshot],
  )
  const [busy, setBusy] = useState<BusyKind>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [validationError, setValidationError] = useState('')
  // Android flow: "Get Access" first opens CourseAccessRequestConfirmDialog;
  // confirming closes the dialog, then the request is sent.
  const [confirmAccess, setConfirmAccess] = useState(false)
  const [selectedPlanId, setSelectedPlanId] = useState(
    () =>
      detail.plans.find((plan) => plan.planId === detail.activePlanId)
        ?.planId ??
      detail.plans[0]?.planId ??
      '',
  )
  // Android selectedMethodOption identity is id+code (duplicate codes do
  // not collide).
  const [paymentMethodKey, setPaymentMethodKey] = useState(() =>
    detail.paymentMethods[0]
      ? `${detail.paymentMethods[0].id}\u0000${detail.paymentMethods[0].code}`
      : '',
  )
  // Android payment sheet: sender defaults to lastSenderMobile, else the
  // account phone.
  const [senderMobile, setSenderMobile] = useState(
    detail.lastSenderMobile || phone || '',
  )
  const [amount, setAmount] = useState(() => {
    const initialPlan =
      detail.plans.find((plan) => plan.planId === detail.activePlanId) ??
      detail.plans[0]
    const subsequent =
      detail.completedInstallments > 0 && detail.dueAmount > 0
    const suggested = subsequent
      ? detail.nextInstallmentAmount > 0
        ? Math.min(detail.nextInstallmentAmount, detail.dueAmount)
        : detail.dueAmount
      : (initialPlan?.firstAmount ?? 0)
    // Android amountInput: initialSuggestedAmount.toLong(), "" when <= 0.
    return suggested > 0 ? String(Math.trunc(suggested)) : ''
  })
  const [transactionId, setTransactionId] = useState('')
  const [copied, setCopied] = useState('')

  const selectedPlan =
    detail.plans.find((plan) => plan.planId === selectedPlanId) ?? detail.plans[0]
  const selectedMethod =
    detail.paymentMethods.find(
      (method) => `${method.id}\u0000${method.code}` === paymentMethodKey,
    ) ?? detail.paymentMethods[0]

  // Android CoursePurchasePaymentBottomSheet: a subsequent installment is
  // completedInstallments > 0 with a remaining due; the suggested amount is
  // the next installment capped at the due (or the whole due), and the
  // preselected plan is the enrollment's active plan.
  const isSubsequentInstallment =
    detail.completedInstallments > 0 && detail.dueAmount > 0
  const suggestedAmount = isSubsequentInstallment
    ? detail.nextInstallmentAmount > 0
      ? Math.min(detail.nextInstallmentAmount, detail.dueAmount)
      : detail.dueAmount
    : (selectedPlan?.firstAmount ?? 0)

  // Android remember(availablePlans, activePlanId) / remember(enabledMethods):
  // when the plan/method lists themselves change, selection resets to the
  // active/first plan and first method, and amountInput (remembered on
  // initialSuggestedAmount) resets to its truncated value. Clearing the
  // amount field does not refill it.
  const plansKey = detail.plans.map((plan) => plan.planId).join('\u0000')
  const methodsKey = detail.paymentMethods
    .map((method) => `${method.id}\u0000${method.code}`)
    .join('\u0001')
  const [seenPlansKey, setSeenPlansKey] = useState(plansKey)
  const [seenMethodsKey, setSeenMethodsKey] = useState(methodsKey)
  const [seenSuggested, setSeenSuggested] = useState(suggestedAmount)
  useEffect(() => {
    if (plansKey !== seenPlansKey) {
      setSeenPlansKey(plansKey)
      setSelectedPlanId(
        detail.plans.find((plan) => plan.planId === detail.activePlanId)
          ?.planId ??
          detail.plans[0]?.planId ??
          '',
      )
    }
    if (methodsKey !== seenMethodsKey) {
      setSeenMethodsKey(methodsKey)
      setPaymentMethodKey(
        detail.paymentMethods[0]
          ? `${detail.paymentMethods[0].id}\u0000${detail.paymentMethods[0].code}`
          : '',
      )
    }
  }, [
    detail.activePlanId,
    detail.paymentMethods,
    detail.plans,
    methodsKey,
    plansKey,
    seenMethodsKey,
    seenPlansKey,
  ])
  useEffect(() => {
    if (suggestedAmount !== seenSuggested) {
      setSeenSuggested(suggestedAmount)
      setAmount(suggestedAmount > 0 ? String(Math.trunc(suggestedAmount)) : '')
    }
  }, [seenSuggested, suggestedAmount])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(''), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Confirm dialog dismiss is blocked only while requesting (Android);
      // here confirming already closed it, so Escape closes the panel
      // unless the confirm dialog itself is open.
      if (confirmAccess) setConfirmAccess(false)
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmAccess, onClose])

  const run = async (kind: Exclude<BusyKind, null>, action: () => Promise<string>) => {
    setBusy(kind)
    setError('')
    setMessage('')
    try {
      const result = await action()
      setMessage(result)
      onChanged()
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : tr(language, 'Something went wrong', 'কিছু সমস্যা হয়েছে'),
      )
    } finally {
      setBusy(null)
    }
  }

  const canPay =
    detail.state === 'APPROVED_TO_BUY' ||
    detail.state === 'PAYMENT_REJECTED' ||
    detail.state === 'INSTALLMENT_OVERDUE' ||
    (detail.state === 'ACTIVE' && detail.dueAmount > 0) ||
    // Android enrolled banner: "Buy Full Course" during an active trial
    // opens this same payment sheet.
    (detail.isTrialCurrentlyActive && detail.totalPrice > 0)
  // Android hides the pay entry while an installment payment is verifying
  // (the overdue sheet entry stays available).
  const showPendingInstallmentNotice =
    detail.hasPendingInstallmentPayment && detail.state === 'ACTIVE'
  const trialLabel = trialDurationLabel(detail.trialDays, detail.trialHours, language)
  const remainingTrial = remainingTrialTimeText(detail.trialEndsAt, language)

  const headerLabel = canPay
    ? isSubsequentInstallment
      ? tr(language, 'Pay Next Installment', 'পরবর্তী কিস্তি দিন')
      : tr(language, 'Course Payment', 'কোর্স পেমেন্ট')
    : detail.state === 'LOCKED_BLURRED'
      ? tr(language, 'Get Access', 'এক্সেস নিন')
      : detail.state === 'ACCESS_REQUESTED'
        ? tr(language, 'Request Pending', 'রিকোয়েস্ট পেন্ডিং')
        : detail.state === 'PAYMENT_PENDING'
          ? tr(language, 'Verifying Payment', 'পেমেন্ট যাচাই চলছে')
          : detail.isTrialCurrentlyActive
            ? tr(language, 'Free Trial Active', 'ফ্রি ট্রায়াল চলমান')
            : tr(language, 'Active', 'সক্রিয়')

  return (
    <ModalPortal>
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-slate-950/60 p-0 backdrop-blur-sm sm:place-items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-label={programTitle}
        aria-modal="true"
        className="surface max-h-[92dvh] w-full min-w-0 max-w-2xl overflow-y-auto overscroll-contain rounded-t-[1.75rem] p-4 shadow-2xl sm:rounded-[1.75rem] sm:p-6"
        role="dialog"
      >
        {/* Payment-sheet header: icon, title, course title, close. */}
        <div className="flex items-center gap-3">
          <span className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-[#EDE9FE] text-[#5648F9] dark:bg-violet-500/20 dark:text-violet-300">
            <WalletCards size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display truncate text-lg font-extrabold leading-snug">
              {headerLabel}
            </h3>
            <p className="muted truncate text-[13px] font-medium">{programTitle}</p>
          </div>
          <button
            aria-label={tr(language, 'Close', 'বন্ধ করুন')}
            autoFocus
            className="ghost-btn shrink-0 !rounded-full !p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9]"
            onClick={onClose}
            type="button"
          >
            <X size={20} />
          </button>
        </div>

        {message && (
          <p aria-live="polite" className="mt-4 flex gap-2 break-words rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300" role="status">
            <CheckCircle2 className="shrink-0" /> <span className="min-w-0">{message}</span>
          </p>
        )}
        {error && (
          <p aria-live="assertive" className="mt-4 break-words rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300" role="alert">
            {error}
          </p>
        )}

        {detail.state === 'LOCKED_BLURRED' && (
          <div className="mt-5 text-center">
            <LockKeyhole className="mx-auto text-[#5648F9]" size={38} />
            <p className="mx-auto mt-3 max-w-md text-[13px] leading-relaxed">
              {tr(
                language,
                "Tap 'Get Access' below to view pricing, free trial, or installment plans.",
                "এই কোর্সটি কিনতে, ফ্রি ট্রায়াল নিতে বা কিস্তির দাম জানতে নিচের 'এক্সেস নিন' বাটনে ক্লিক করুন।",
              )}
            </p>
            <button
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-full bg-[#5648F9] px-5 py-3.5 font-extrabold text-white shadow-lg transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9] disabled:opacity-50"
              disabled={busy === 'request'}
              onClick={() => setConfirmAccess(true)}
              type="button"
            >
              {busy === 'request' ? (
                <>
                  <span className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  {tr(language, 'Sending request...', 'রিকোয়েস্ট পাঠানো হচ্ছে...')}
                </>
              ) : (
                <>
                  <KeyRound size={18} />
                  {tr(language, 'Get Access', 'কোর্সে এক্সেস নিন')}
                </>
              )}
            </button>
          </div>
        )}

        {detail.state === 'ACCESS_REQUESTED' && (
          <div className="mt-5">
            <p className="rounded-2xl border border-amber-400/50 bg-amber-500/10 p-3.5 text-[13px] leading-relaxed text-amber-800 dark:text-amber-100">
              {tr(
                language,
                'Your request has been sent to Admin. Once approved with pricing and trial/installment options, you can start learning.',
                'আপনার রিকোয়েস্ট অ্যাডমিনের কাছে পাঠানো হয়েছে। অ্যাডমিন দাম, কিস্তি ও ফ্রি ট্রায়াল অনুমোদন করলেই কোর্স শুরু করতে পারবেন।',
              )}
            </p>
            <button
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-full border border-slate-400/50 px-5 py-3 font-extrabold transition hover:border-[#5648F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9]"
              onClick={onChanged}
              type="button"
            >
              <RefreshCw size={18} />
              {tr(language, 'Check Approval', 'অনুমোদন চেক করুন')}
            </button>
          </div>
        )}

        {detail.state === 'PAYMENT_PENDING' && (
          <div className="mt-5">
            <div className="rounded-2xl border border-blue-400/50 bg-blue-500/10 p-3.5">
              <p className="text-sm font-extrabold text-blue-700 dark:text-blue-300">
                {tr(language, 'Payment verification in progress', 'আপনার পেমেন্ট যাচাই চলছে')}
              </p>
              <p className="mt-1 whitespace-pre-line break-words text-xs leading-relaxed">
                {tr(
                  language,
                  `Method: ${detail.lastPaymentMethod} • Paid: ${formatTakaBn(detail.lastPaymentAmount, language)} • TrxID: ${detail.lastTransactionId}\nCourse will unlock as soon as Admin approves.`,
                  `মাধ্যম: ${detail.lastPaymentMethod} • পাঠানো টাকা: ${formatTakaBn(detail.lastPaymentAmount, language)} • TrxID: ${detail.lastTransactionId}\nঅ্যাডমিন অনুমোদন করলেই কোর্স আনলক হয়ে যাবে।`,
                )}
              </p>
            </div>
            <button
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-full border border-slate-400/50 px-5 py-3 font-extrabold transition hover:border-[#5648F9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9]"
              onClick={onChanged}
              type="button"
            >
              <RefreshCw size={18} />
              {tr(language, 'Refresh Payment Status', 'পেমেন্ট স্ট্যাটাস দেখুন')}
            </button>
          </div>
        )}

        {detail.state === 'ACTIVE' && !canPay && (
          <p className="mt-5 flex items-center justify-center gap-2 rounded-2xl bg-emerald-500/10 p-4 text-center font-extrabold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="shrink-0" size={20} />
            {detail.isTrialCurrentlyActive
              ? remainingTrial
                ? tr(
                    language,
                    `Free trial unlocked • ${remainingTrial}`,
                    `ফ্রি ট্রায়ালে আনলক আছে • ${remainingTrial}`,
                  )
                : tr(language, 'Free trial unlocked', 'ফ্রি ট্রায়ালে আনলক আছে')
              : tr(language, 'Active', 'সক্রিয়')}
          </p>
        )}

        {showPendingInstallmentNotice && (
          <p className="mt-5 break-words rounded-2xl bg-amber-500/15 p-4 text-center font-extrabold text-amber-800 dark:text-amber-100">
            {tr(
              language,
              `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
              `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
            )}
          </p>
        )}

        {canPay && !showPendingInstallmentNotice && (
          <div className="mt-5">
            {/* Sheet order: rejection, overdue, trial, summary, steps 1-3. */}
            {(detail.rejectionReason || detail.state === 'PAYMENT_REJECTED') && (
              <div className="mb-3.5 flex gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-3.5 dark:border-rose-500/40 dark:bg-rose-500/10">
                <CircleAlert className="shrink-0 text-rose-600" size={22} />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-rose-700 dark:text-rose-300">
                    {tr(language, 'Previous Payment Rejected', 'পূর্ববর্তী পেমেন্ট রিজেক্ট হয়েছে')}
                  </p>
                  <p className="mt-0.5 break-words text-[13px] font-medium text-rose-900 dark:text-rose-200">
                    {tr(
                      language,
                      `Reason: ${detail.rejectionReason || 'Transaction ID or amount did not match.'}`,
                      `কারণ: ${detail.rejectionReason || 'প্রদত্ত ট্রানজেকশন আইডি বা টাকার পরিমাণ সঠিক নয়।'}`,
                    )}
                  </p>
                </div>
              </div>
            )}

            {detail.state === 'INSTALLMENT_OVERDUE' && (
              <div className="mb-3.5 flex gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-500/40 dark:bg-amber-500/10">
                <Clock3 className="shrink-0 text-amber-600" size={22} />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-amber-700 dark:text-amber-300">
                    {tr(language, 'Installment Overdue', 'কিস্তির সময়সীমা উত্তীর্ণ হয়েছে')}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-amber-900 dark:text-amber-200">
                    {tr(
                      language,
                      'Access is temporarily paused due to an overdue installment. Pay now to unlock immediately.',
                      'নির্ধারিত সময়ের মধ্যে কিস্তি পরিশোধ না করায় এক্সেস সাময়িক বন্ধ রয়েছে। এখন পরিশোধ করলে সাথে সাথে আনলক হয়ে যাবে।',
                    )}
                  </p>
                </div>
              </div>
            )}

            {detail.isTrialCurrentlyActive && (
              <div className="mb-3.5 rounded-2xl border border-violet-400/40 bg-violet-500/10 p-3.5">
                <p className="break-words text-sm font-extrabold text-violet-700 dark:text-violet-200">
                  {remainingTrial
                    ? tr(
                        language,
                        `Free trial unlocked • ${remainingTrial}`,
                        `ফ্রি ট্রায়ালে আনলক আছে • ${remainingTrial}`,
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
              </div>
            )}

            {detail.canStartFreeTrial ? (
              <div className="mb-3.5 rounded-2xl border-[1.5px] border-emerald-500/60 bg-emerald-50 p-3.5 dark:bg-emerald-500/10">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20">
                    <Gift size={20} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-extrabold text-emerald-800 dark:text-emerald-200">
                      {tr(
                        language,
                        `Try Free for ${trialLabel}`,
                        `কেনার আগে ${trialLabel} ফ্রি ট্রায়াল নিন`,
                      )}
                    </p>
                    <p className="text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                      {tr(
                        language,
                        'Admin enabled a free trial for this course. You can purchase anytime after trying.',
                        'অ্যাডমিন আপনাকে ফ্রিতে যাচাই করার সুযোগ দিয়েছেন। ট্রায়াল শেষে পছন্দ হলে কিনতে পারবেন।',
                      )}
                    </p>
                  </div>
                </div>
                <button
                  className="mt-2.5 flex h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-extrabold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 disabled:opacity-50"
                  disabled={busy === 'trial' || busy === 'submit'}
                  onClick={() =>
                    void run('trial', () =>
                      startCourseFreeTrial({
                        phone,
                        userId,
                        programId,
                        programTitle,
                        language,
                        isFreeCourse,
                      }),
                    )
                  }
                  type="button"
                >
                  {busy === 'trial' ? (
                    <>
                      <span className="h-[18px] w-[18px] animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      {tr(language, 'Starting trial...', 'ফ্রি ট্রায়াল চালু হচ্ছে...')}
                    </>
                  ) : (
                    <>
                      <Gift size={18} />
                      <span className="min-w-0 break-words">
                        {tr(
                          language,
                          `Start ${trialLabel} Free Trial`,
                          `${trialLabel} ফ্রি ট্রায়াল শুরু করুন`,
                        )}
                      </span>
                    </>
                  )}
                </button>
              </div>
            ) : detail.isTrialExpiredNow && !detail.isTrialCurrentlyActive ? (
              <div className="mb-3.5 flex gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-500/40 dark:bg-amber-500/10">
                <Clock3 className="shrink-0 text-amber-600" size={22} />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-amber-700 dark:text-amber-300">
                    {tr(language, 'Free Trial Ended', 'ফ্রি ট্রায়ালের মেয়াদ শেষ হয়েছে')}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-amber-900 dark:text-amber-200">
                    {tr(
                      language,
                      'Complete full payment or start an installment plan below to keep all classes unlocked.',
                      'সকল ক্লাস ও রিসোর্স আনলক রাখতে নিচে এককালীন অথবা কিস্তিতে ভর্তি সম্পন্ন করুন।',
                    )}
                  </p>
                </div>
              </div>
            ) : null}

            {/* Course price & installment summary */}
            <div className="rounded-2xl border border-slate-500/15 bg-slate-500/5 p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold">{tr(language, 'Course Fee', 'কোর্স ফি')}</span>
                <span className="font-display break-all text-right text-xl font-extrabold text-[#5648F9] dark:text-violet-300">
                  {formatTakaBn(detail.totalPrice, language)}
                </span>
              </div>
              {isSubsequentInstallment && (
                <>
                  <div className="my-2.5 border-t border-slate-500/15" />
                  <div className="grid grid-cols-3 gap-2">
                    <div className="min-w-0">
                      <p className="muted text-xs">{tr(language, 'Paid', 'পরিশোধিত')}</p>
                      <p className="break-all text-[15px] font-extrabold text-emerald-600 dark:text-emerald-300">
                        {formatTakaBn(detail.paidAmount, language)}
                      </p>
                    </div>
                    <div className="min-w-0 text-center">
                      <p className="muted text-xs">{tr(language, 'Due', 'বকেয়া')}</p>
                      <p className="break-all text-[15px] font-extrabold text-rose-600 dark:text-rose-300">
                        {formatTakaBn(detail.dueAmount, language)}
                      </p>
                    </div>
                    <div className="min-w-0 text-right">
                      <p className="muted break-words text-xs">
                        {tr(
                          language,
                          `Installment #${detail.completedInstallments + 1}`,
                          `কিস্তি (#${toLocalizedDigits(detail.completedInstallments + 1, language)})`,
                        )}
                      </p>
                      <p className="break-all text-[15px] font-extrabold text-[#5648F9] dark:text-violet-300">
                        {formatTakaBn(suggestedAmount, language)}
                      </p>
                    </div>
                  </div>
                </>
              )}
              {detail.state === 'APPROVED_TO_BUY' && detail.adminNote && (
                <p className="mt-2.5 break-words text-xs text-sky-700 dark:text-sky-300">
                  {tr(
                    language,
                    `Admin note: ${detail.adminNote}`,
                    `অ্যাডমিন নোট: ${detail.adminNote}`,
                  )}
                </p>
              )}
            </div>

            {!isSubsequentInstallment && detail.plans.length > 1 && (
              <div className="mt-4">
                <h4 className="text-sm font-extrabold">
                  {tr(language, '1. Select Payment Plan', '১. পেমেন্ট প্ল্যান নির্বাচন করুন')}
                </h4>
                <div
                  aria-label={tr(language, '1. Select Payment Plan', '১. পেমেন্ট প্ল্যান নির্বাচন করুন')}
                  className="mt-2 grid gap-2"
                  role="radiogroup"
                >
                  {detail.plans.map((plan, planIndex) => {
                    const isSelected = selectedPlan?.planId === plan.planId
                    return (
                      <button
                        aria-checked={isSelected}
                        className={`flex w-full min-w-0 items-center gap-2.5 rounded-2xl border-2 px-3.5 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9] ${
                          isSelected
                            ? 'border-[#5648F9] bg-violet-500/10'
                            : 'border-slate-500/15 hover:border-[#5648F9]/50'
                        }`}
                        key={`${plan.planId}\u0000${planIndex}`}
                        onClick={() => {
                          setSelectedPlanId(plan.planId)
                          setAmount(String(Math.trunc(plan.firstAmount)))
                        }}
                        role="radio"
                        type="button"
                      >
                        <span
                          aria-hidden="true"
                          className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${
                            isSelected ? 'border-[#5648F9]' : 'border-slate-400'
                          }`}
                        >
                          {isSelected && <span className="h-2.5 w-2.5 rounded-full bg-[#5648F9]" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-sm font-extrabold">{plan.titleBn}</span>
                          <span className="muted block break-words text-xs">
                            {plan.installmentsCount > 1
                              ? tr(
                                  language,
                                  `${plan.installmentsCount} installments • Every ${plan.intervalDays}d • 1st: ${formatTakaBn(plan.firstAmount, language)}`,
                                  `মোট ${toLocalizedDigits(plan.installmentsCount, language)} কিস্তি • প্রতি ${toLocalizedDigits(plan.intervalDays, language)} দিন • ১ম ${formatTakaBn(plan.firstAmount, language)}`,
                                )
                              : tr(
                                  language,
                                  'One-time full payment (no dues)',
                                  'একবারে সম্পূর্ণ পরিশোধ (বকেয়া নেই)',
                                )}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 break-all text-right text-[15px] font-extrabold ${
                            isSelected ? 'text-[#5648F9] dark:text-violet-300' : ''
                          }`}
                        >
                          {formatTakaBn(plan.firstAmount, language)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="mt-4">
              <h4 className="text-sm font-extrabold">
                {tr(language, '2. Payment Method & Send Money', '২. পেমেন্ট মাধ্যম ও টাকা পাঠান')}
              </h4>
              {detail.paymentMethods.length === 0 ? (
                <div className="mt-2 flex items-center gap-2.5 rounded-2xl border border-amber-300 bg-amber-50 p-3.5 dark:border-amber-500/40 dark:bg-amber-500/10">
                  <CircleAlert className="shrink-0 text-amber-600" size={22} />
                  <p className="min-w-0 text-[13px] font-medium text-amber-900 dark:text-amber-200">
                    {tr(
                      language,
                      "Admin hasn't enabled any payment numbers yet. Please contact support.",
                      'অ্যাডমিন এখনো কোনো পেমেন্ট নম্বর চালু করেননি। অনুগ্রহ করে যোগাযোগ করুন।',
                    )}
                  </p>
                </div>
              ) : (
                <>
                  <div
                    aria-label={tr(language, '2. Payment Method & Send Money', '২. পেমেন্ট মাধ্যম ও টাকা পাঠান')}
                    className="mt-2 grid grid-cols-2 gap-2.5"
                    role="radiogroup"
                  >
                    {detail.paymentMethods.map((method, methodIndex) => {
                      const brand = methodBrandColor(method)
                      const isSelected =
                        selectedMethod?.id === method.id &&
                        selectedMethod?.code === method.code
                      return (
                        <button
                          aria-checked={isSelected}
                          className="flex min-w-0 items-center justify-center gap-1.5 rounded-xl border-2 bg-slate-500/5 px-2.5 py-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9]"
                          key={`${method.id}\u0000${method.code}\u0000${methodIndex}`}
                          onClick={() =>
                            setPaymentMethodKey(`${method.id}\u0000${method.code}`)
                          }
                          role="radio"
                          style={
                            isSelected
                              ? {
                                  borderColor: brand,
                                  backgroundColor: `color-mix(in srgb, ${brand} 12%, transparent)`,
                                }
                              : { borderColor: 'rgb(100 116 139 / 0.25)' }
                          }
                          type="button"
                        >
                          <WalletCards className="shrink-0" size={18} style={{ color: brand }} />
                          <span
                            className="min-w-0 truncate text-sm font-extrabold"
                            style={isSelected ? { color: brand } : undefined}
                          >
                            {method.nameBn}
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  {selectedMethod && (
                    <div className="mt-2.5 rounded-2xl border border-emerald-300 bg-emerald-50 p-3.5 dark:border-emerald-500/40 dark:bg-emerald-500/10">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                            {tr(
                              language,
                              `${selectedMethod.nameBn} Number (${selectedMethod.accountType})`,
                              `${selectedMethod.nameBn} নম্বর (${selectedMethod.accountType})`,
                            )}
                          </p>
                          <p className="mt-0.5 break-all text-lg font-extrabold tracking-wide text-emerald-900 dark:text-emerald-100">
                            {selectedMethod.accountNumber}
                          </p>
                        </div>
                        <button
                          className="flex shrink-0 items-center gap-1 rounded-[10px] bg-emerald-100 px-3 py-1.5 text-xs font-extrabold text-emerald-700 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-200"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(selectedMethod.accountNumber)
                              setCopied(selectedMethod.accountNumber)
                            } catch {
                              setError(
                                tr(
                                  language,
                                  'Could not copy the number. Please type it manually.',
                                  'নম্বর কপি করা যায়নি। অনুগ্রহ করে নিজে লিখে নিন।',
                                ),
                              )
                            }
                          }}
                          type="button"
                        >
                          <Copy size={16} />
                          {tr(language, 'Copy', 'কপি')}
                        </button>
                      </div>
                      {(selectedMethod.instructionBn || detail.instructionBn) && (
                        <p className="mt-1.5 break-words text-xs leading-relaxed text-emerald-700 dark:text-emerald-300">
                          {selectedMethod.instructionBn || detail.instructionBn}
                        </p>
                      )}
                      {copied === selectedMethod.accountNumber && (
                        <p aria-live="polite" className="mt-1.5 break-all text-xs font-extrabold text-emerald-700 dark:text-emerald-300" role="status">
                          {tr(
                            language,
                            `Copied: ${selectedMethod.accountNumber}`,
                            `নম্বর কপি হয়েছে: ${selectedMethod.accountNumber}`,
                          )}
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="mt-4">
              <h4 className="text-sm font-extrabold">
                {tr(language, '3. Enter Payment Details', '৩. পেমেন্টের তথ্য দিন')}
              </h4>
              <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
                <label className="block min-w-0">
                  <span className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold">
                    <Phone className="shrink-0 text-[#5648F9]" size={17} />
                    <span className="min-w-0 break-words">
                      {tr(language, 'Sender Mobile Number', 'যে নম্বর থেকে টাকা পাঠিয়েছেন')}
                    </span>
                  </span>
                  <input
                    autoComplete="tel"
                    className="input w-full min-w-0"
                    inputMode="tel"
                    onChange={(event) => {
                      setSenderMobile(event.target.value)
                      setValidationError('')
                    }}
                    placeholder="017XXXXXXXX"
                    value={senderMobile}
                  />
                </label>
                <label className="block min-w-0">
                  <span className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold">
                    <span aria-hidden="true" className="shrink-0 text-lg font-extrabold leading-none text-[#5648F9]">৳</span>
                    <span className="min-w-0 break-words">
                      {tr(language, 'Amount Sent (BDT)', 'পাঠানো টাকার পরিমাণ')}
                    </span>
                  </span>
                  <input
                    className="input w-full min-w-0"
                    inputMode="numeric"
                    onChange={(event) => {
                      setAmount(event.target.value)
                      setValidationError('')
                    }}
                    placeholder={tr(language, 'e.g. 200, 500, 1000', 'যেমন: 200 বা 500 বা 1000')}
                    value={amount}
                  />
                </label>
                <label className="block min-w-0 sm:col-span-2">
                  <span className="mb-1.5 flex items-center gap-1.5 text-sm font-extrabold">
                    <ReceiptText className="shrink-0 text-[#5648F9]" size={17} />
                    {tr(language, 'Transaction ID (TrxID)', 'ট্রানজেকশন আইডি (TrxID)')}
                  </span>
                  <input
                    autoCapitalize="characters"
                    autoComplete="off"
                    className="input w-full min-w-0 uppercase"
                    onChange={(event) => {
                      setTransactionId(event.target.value)
                      setValidationError('')
                    }}
                    placeholder={tr(language, 'e.g. BKS84920X', 'যেমন: BKS84920X')}
                    spellCheck={false}
                    value={transactionId}
                  />
                </label>
              </div>

              {validationError && (
                <p aria-live="assertive" className="mt-2 break-words text-[13px] font-semibold text-rose-600 dark:text-rose-300" role="alert">
                  {validationError}
                </p>
              )}

              <button
                className="sticky bottom-0 mt-5 flex h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-[#5648F9] px-4 text-base font-extrabold text-white shadow-xl transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5648F9] disabled:opacity-50"
                disabled={busy === 'submit' || detail.paymentMethods.length === 0}
                onClick={() => {
                  // Android sheet validation order: no method, sender phone
                  // length < 10, amount <= 0 (Bengali digits converted,
                  // unparseable = 0), TrxID length < 4.
                  const parsedAmount =
                    Number(
                      amount
                        .replace(/[০-৯]/g, (digit) =>
                          String('০১২৩৪৫৬৭৮৯'.indexOf(digit)),
                        )
                        .trim(),
                    ) || 0
                  if (!selectedMethod) {
                    setValidationError(
                      tr(
                        language,
                        "Admin hasn't enabled any payment method yet.",
                        'অ্যাডমিন এখনো কোনো পেমেন্ট মাধ্যম চালু করেননি।',
                      ),
                    )
                    return
                  }
                  if (senderMobile.trim().length < 10) {
                    setValidationError(
                      tr(
                        language,
                        'Please enter a valid 11-digit mobile number.',
                        'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন।',
                      ),
                    )
                    return
                  }
                  if (parsedAmount <= 0) {
                    setValidationError(
                      tr(
                        language,
                        'Please enter the amount sent.',
                        'কত টাকা পাঠিয়েছেন তা লিখুন।',
                      ),
                    )
                    return
                  }
                  if (transactionId.trim().length < 4) {
                    setValidationError(
                      tr(
                        language,
                        'Please enter a valid Transaction ID (TrxID).',
                        'সঠিক ট্রানজেকশন আইডি (TrxID) লিখুন।',
                      ),
                    )
                    return
                  }
                  if (!selectedPlan) return
                  void run('submit', () =>
                    submitCoursePaymentTransaction({
                      phone,
                      userId,
                      studentName,
                      programId,
                      programTitle,
                      paymentMethod: selectedMethod.code,
                      senderMobile: senderMobile.trim(),
                      amount: parsedAmount,
                      transactionId: transactionId.trim(),
                      selectedPlan,
                      language,
                    }),
                  )
                }}
                type="button"
              >
                {busy === 'submit' ? (
                  <>
                    <span className="h-[22px] w-[22px] animate-spin rounded-full border-[2.5px] border-white/40 border-t-white" />
                    {tr(language, 'Submitting payment...', 'পেমেন্ট জমা হচ্ছে...')}
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={20} />
                    <span className="min-w-0 break-words">
                      {isSubsequentInstallment
                        ? tr(language, 'Submit Installment', 'কিস্তির পেমেন্ট জমা দিন')
                        : tr(language, 'Submit Payment', 'পেমেন্ট জমা দিন')}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </section>

      {confirmAccess && (
        <ModalPortal>
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/70 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmAccess(false)
          }}
        >
          <section
            aria-label={tr(language, 'Request Course Access', 'কোর্স এক্সেস রিকোয়েস্ট')}
            aria-modal="true"
            className="w-full min-w-0 max-w-md rounded-3xl border border-indigo-400/50 bg-[#0F172A] p-6 text-center shadow-2xl"
            role="alertdialog"
          >
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-indigo-500/25 text-indigo-300">
              <KeyRound size={30} />
            </span>
            <h3 className="mt-4 text-lg font-extrabold text-white">
              {tr(language, 'Request Course Access', 'কোর্স এক্সেস রিকোয়েস্ট')}
            </h3>
            <p className="mt-2.5 break-words rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2.5 text-[15px] font-extrabold text-sky-400">
              {programTitle}
            </p>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              {tr(
                language,
                'Send a request to Admin for pricing, installment plans, and free trial access?',
                'এই কোর্সের দাম, কিস্তির সুবিধা ও ফ্রি ট্রায়ালের জন্য অ্যাডমিনের কাছে রিকোয়েস্ট পাঠাতে চান?',
              )}
            </p>
            <button
              autoFocus
              className="mt-5 flex h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-indigo-600 px-4 text-[15px] font-extrabold text-white transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
              onClick={() => {
                // Android: confirm dialog closes first, then request sends.
                setConfirmAccess(false)
                void run('request', () =>
                  requestCoursePurchaseAccess({
                    phone,
                    userId,
                    studentName,
                    classCode,
                    group,
                    programId,
                    programTitle,
                    language,
                  }),
                )
              }}
              type="button"
            >
              <CheckCircle2 size={18} />
              {tr(language, 'Yes, Request Access', 'হ্যাঁ, এক্সেস চাই')}
            </button>
            <button
              className="mt-2.5 h-[46px] w-full rounded-2xl border border-slate-600 px-4 text-sm font-semibold text-slate-200 transition hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
              onClick={() => setConfirmAccess(false)}
              type="button"
            >
              {tr(language, 'Cancel', 'না, থাক')}
            </button>
          </section>
        </div>
        </ModalPortal>
      )}
    </div>
    </ModalPortal>
  )
}
