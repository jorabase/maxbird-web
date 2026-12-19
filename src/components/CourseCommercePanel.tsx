import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Copy, LockKeyhole, Sparkles, WalletCards, X } from 'lucide-react'
import {
  courseCommerceDetail,
  formatTaka,
  requestCoursePurchaseAccess,
  startCourseFreeTrial,
  submitCoursePaymentTransaction,
  type CommerceSnapshot,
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
  onChanged: () => void
  onClose: () => void
}

export default function CourseCommercePanel({
  programId,
  programTitle,
  snapshot,
  phone,
  userId,
  studentName,
  classCode,
  group,
  onChanged,
  onClose,
}: CourseCommercePanelProps) {
  const { language } = usePreferences()
  const detail = useMemo(
    () => courseCommerceDetail(snapshot, programId, programTitle),
    [programTitle, programId, snapshot],
  )
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [selectedPlanId, setSelectedPlanId] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('')
  // Android payment sheet: sender defaults to lastSenderMobile, else the
  // account phone.
  const [senderMobile, setSenderMobile] = useState(
    detail.lastSenderMobile || phone || '',
  )
  const [amount, setAmount] = useState('')
  const [transactionId, setTransactionId] = useState('')
  const [copied, setCopied] = useState('')

  const selectedPlan =
    detail.plans.find((plan) => plan.planId === selectedPlanId) ?? detail.plans[0]
  const selectedMethod =
    detail.paymentMethods.find((method) => method.code === paymentMethod) ??
    detail.paymentMethods[0]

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

  useEffect(() => {
    if (!selectedPlanId && detail.plans[0]) {
      setSelectedPlanId(
        detail.plans.find((plan) => plan.planId === detail.activePlanId)
          ?.planId ?? detail.plans[0].planId,
      )
    }
    if (!paymentMethod && detail.paymentMethods[0]) {
      setPaymentMethod(detail.paymentMethods[0].code)
    }
  }, [detail.activePlanId, detail.paymentMethods, detail.plans, paymentMethod, selectedPlanId])

  useEffect(() => {
    if (!amount && selectedPlan) {
      setAmount(String(Math.round(suggestedAmount || 0)))
    }
  }, [amount, selectedPlan, suggestedAmount])

  const run = async (action: () => Promise<string>) => {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await action()
      setMessage(result)
      onChanged()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tr(language, 'Something went wrong', 'কিছু সমস্যা হয়েছে'))
    } finally {
      setBusy(false)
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

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-slate-950/60 p-0 backdrop-blur-sm sm:place-items-center sm:p-6">
      <section className="surface max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-[2rem] p-6 shadow-2xl sm:rounded-[2rem] sm:p-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-extrabold uppercase tracking-wide text-[#0284C7]">
              {canPay
                ? isSubsequentInstallment
                  ? tr(language, 'Pay Next Installment', 'পরবর্তী কিস্তি দিন')
                  : tr(language, 'Course Payment', 'কোর্স পেমেন্ট')
                : tr(language, 'Course access', 'কোর্সে অ্যাক্সেস')}
            </p>
            <h3 className="font-display mt-1 text-2xl font-extrabold leading-snug">{programTitle}</h3>
          </div>
          <button aria-label="Close" className="ghost-btn !rounded-full !p-2" onClick={onClose} type="button">
            <X size={20} />
          </button>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-3xl bg-sky-500/10 p-4">
            <p className="muted text-xs font-extrabold uppercase">{tr(language, 'Total price', 'মোট মূল্য')}</p>
            <p className="font-display mt-1 text-2xl font-extrabold">
              {detail.totalPrice > 0 ? formatTaka(detail.totalPrice) : '—'}
            </p>
          </div>
          <div className="rounded-3xl bg-emerald-500/10 p-4">
            <p className="muted text-xs font-extrabold uppercase">{tr(language, 'Paid', 'পরিশোধিত')}</p>
            <p className="font-display mt-1 text-2xl font-extrabold">{formatTaka(detail.paidAmount)}</p>
          </div>
          <div className="rounded-3xl bg-amber-500/10 p-4">
            <p className="muted text-xs font-extrabold uppercase">{tr(language, 'Due', 'বাকি')}</p>
            <p className="font-display mt-1 text-2xl font-extrabold">{formatTaka(detail.dueAmount)}</p>
          </div>
        </div>

        {detail.adminNote && (
          <p className="mt-4 rounded-2xl bg-sky-500/10 p-4 font-semibold">{detail.adminNote}</p>
        )}
        {detail.rejectionReason && (
          <p className="mt-4 rounded-2xl bg-rose-500/10 p-4 font-semibold text-rose-600 dark:text-rose-300">
            {detail.rejectionReason}
          </p>
        )}
        {message && (
          <p className="mt-4 flex gap-2 rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="shrink-0" /> {message}
          </p>
        )}
        {error && <p className="mt-4 rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300">{error}</p>}

        {detail.state === 'LOCKED_BLURRED' && (
          <div className="mt-6 rounded-[1.5rem] border border-slate-500/15 p-5 text-center">
            <LockKeyhole className="mx-auto text-[#0284C7]" size={38} />
            <p className="mx-auto mt-3 max-w-md font-semibold">
              {tr(
                language,
                'Send an access request. Once admin approves, pricing, installments and trial options will appear here.',
                'অ্যাক্সেস রিকোয়েস্ট পাঠান। অ্যাডমিন অনুমোদন করলে দাম, কিস্তি ও ট্রায়ালের অপশন এখানে দেখা যাবে।',
              )}
            </p>
            <button
              className="primary-btn mt-5 disabled:opacity-50"
              disabled={busy}
              onClick={() =>
                void run(() =>
                  requestCoursePurchaseAccess({
                    phone,
                    userId,
                    studentName,
                    classCode,
                    group,
                    programId,
                    programTitle,
                  }),
                )
              }
              type="button"
            >
              {busy ? tr(language, 'Sending…', 'পাঠানো হচ্ছে…') : tr(language, 'Get course access', 'কোর্সে অ্যাক্সেস পান')}
            </button>
          </div>
        )}

        {detail.state === 'ACCESS_REQUESTED' && (
          <div className="mt-6 rounded-[1.5rem] bg-amber-500/10 p-5 text-center font-bold">
            {tr(
              language,
              'Your access request is waiting for admin approval.',
              'আপনার অ্যাক্সেস রিকোয়েস্ট অ্যাডমিনের অনুমোদনের অপেক্ষায় আছে।',
            )}
          </div>
        )}

        {detail.state === 'PAYMENT_PENDING' && (
          <div className="mt-6 rounded-[1.5rem] bg-amber-500/10 p-5 text-center font-bold">
            {tr(
              language,
              'Payment submitted. The course will unlock after admin verification.',
              'পেমেন্ট জমা হয়েছে। অ্যাডমিন যাচাই করলেই কোর্স আনলক হবে।',
            )}
          </div>
        )}

        {detail.canStartFreeTrial && (
          <button
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-[1.25rem] bg-gradient-to-r from-emerald-500 to-[#00B4D8] px-5 py-4 font-extrabold text-white shadow-lg shadow-emerald-500/20 transition hover:-translate-y-0.5 disabled:opacity-50"
            disabled={busy}
            onClick={() =>
              void run(() =>
                startCourseFreeTrial({ phone, userId, programId, programTitle }),
              )
            }
            type="button"
          >
            <Sparkles size={20} />
            {tr(
              language,
              `Start ${detail.trialDays ? `${detail.trialDays}-day` : `${detail.trialHours}-hour`} free trial`,
              `${detail.trialDays ? `${detail.trialDays} দিনের` : `${detail.trialHours} ঘণ্টার`} ফ্রি ট্রায়াল শুরু করুন`,
            )}
          </button>
        )}

        {showPendingInstallmentNotice && (
          <div className="mt-6 rounded-[1.5rem] bg-amber-500/15 p-5 text-center font-bold">
            {tr(
              language,
              `Verifying installment payment (TrxID: ${detail.pendingInstallmentTxId})`,
              `পরবর্তী কিস্তির পেমেন্ট যাচাই চলছে (TrxID: ${detail.pendingInstallmentTxId})`,
            )}
          </div>
        )}

        {canPay && !showPendingInstallmentNotice && (
          <div className="mt-7 space-y-6">
            <div>
              <h4 className="font-display text-lg font-extrabold">
                {tr(language, 'Choose payment plan', 'পেমেন্ট প্ল্যান বেছে নিন')}
              </h4>
              <div className="mt-3 grid gap-3">
                {detail.plans.map((plan) => (
                  <button
                    className={`rounded-[1.25rem] border-2 p-4 text-left transition ${
                      selectedPlan?.planId === plan.planId
                        ? 'border-[#0284C7] bg-sky-500/10'
                        : 'border-slate-500/10'
                    }`}
                    key={plan.planId}
                    onClick={() => {
                      setSelectedPlanId(plan.planId)
                      // Android initialSuggestedAmount: subsequent
                      // installments keep the due-based amount regardless
                      // of the selected plan.
                      setAmount(
                        String(
                          Math.round(
                            isSubsequentInstallment
                              ? suggestedAmount
                              : plan.firstAmount,
                          ),
                        ),
                      )
                    }}
                    type="button"
                  >
                    <span className="block font-extrabold">{plan.titleBn}</span>
                    <span className="muted text-sm">
                      {tr(language, 'Pay now', 'এখন পাঠান')}: {formatTaka(plan.firstAmount)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h4 className="font-display text-lg font-extrabold">
                {tr(language, 'Payment method', 'পেমেন্ট মাধ্যম')}
              </h4>
              {detail.paymentMethods.length ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {detail.paymentMethods.map((method) => (
                    <button
                      className={`rounded-[1.25rem] border-2 p-4 text-left transition ${
                        selectedMethod?.code === method.code
                          ? 'border-[#0284C7] bg-sky-500/10'
                          : 'border-slate-500/10'
                      }`}
                      key={method.id}
                      onClick={() => setPaymentMethod(method.code)}
                      type="button"
                    >
                      <span className="flex items-center gap-2 font-extrabold">
                        <WalletCards size={19} style={{ color: method.colorHex || '#0284C7' }} />
                        {method.nameBn}
                      </span>
                      <span className="muted mt-1 block text-sm">{method.accountType}</span>
                      <span className="mt-2 block font-display text-lg font-extrabold tracking-wide">
                        {method.accountNumber}
                      </span>
                      {method.instructionBn && (
                        <span className="muted mt-1 block text-sm">{method.instructionBn}</span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="mt-3 rounded-2xl bg-amber-500/10 p-4 font-bold">
                  {tr(
                    language,
                    'Admin has not set a payment number yet.',
                    'অ্যাডমিন এখনো পেমেন্ট নম্বর সেট করেননি।',
                  )}
                </p>
              )}
              {selectedMethod && (
                <button
                  className="ghost-btn mt-3 inline-flex items-center gap-2"
                  onClick={async () => {
                    await navigator.clipboard.writeText(selectedMethod.accountNumber)
                    setCopied(selectedMethod.accountNumber)
                  }}
                  type="button"
                >
                  <Copy size={17} />
                  {copied === selectedMethod.accountNumber
                    ? tr(language, 'Number copied', 'নম্বর কপি হয়েছে')
                    : tr(language, 'Copy payment number', 'পেমেন্ট নম্বর কপি করুন')}
                </button>
              )}
              <p className="muted mt-3 leading-relaxed">{detail.instructionBn}</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-2 block font-extrabold">
                  {tr(language, 'Sender mobile number', 'যে নম্বর থেকে টাকা পাঠিয়েছেন')}
                </span>
                <input
                  className="input"
                  inputMode="tel"
                  onChange={(event) => setSenderMobile(event.target.value)}
                  placeholder="01XXXXXXXXX"
                  value={senderMobile}
                />
              </label>
              <label className="block">
                <span className="mb-2 block font-extrabold">
                  {tr(language, 'Sent amount', 'পাঠানো টাকার পরিমাণ')}
                </span>
                <input
                  className="input"
                  inputMode="numeric"
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="1000"
                  value={amount}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="mb-2 block font-extrabold">Transaction ID (TrxID)</span>
                <input
                  className="input uppercase"
                  onChange={(event) => setTransactionId(event.target.value)}
                  placeholder="TrxID"
                  value={transactionId}
                />
              </label>
            </div>

            <button
              className="primary-btn w-full disabled:opacity-50"
              disabled={busy || !selectedPlan || !selectedMethod}
              onClick={() =>
                selectedPlan &&
                selectedMethod &&
                void run(() =>
                  submitCoursePaymentTransaction({
                    phone,
                    userId,
                    studentName,
                    programId,
                    programTitle,
                    paymentMethod: selectedMethod.code,
                    senderMobile,
                    amount: Number(amount),
                    transactionId,
                    selectedPlan,
                  }),
                )
              }
              type="button"
            >
              {busy
                ? tr(language, 'Submitting…', 'জমা হচ্ছে…')
                : tr(language, 'Submit payment information', 'পেমেন্ট তথ্য জমা দিন')}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
