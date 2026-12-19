import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Copy, LockKeyhole, Sparkles, WalletCards, X } from 'lucide-react'
import {
  courseCommerceDetail,
  formatTakaBn,
  requestCoursePurchaseAccess,
  startCourseFreeTrial,
  submitCoursePaymentTransaction,
  trialDurationLabel,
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
  isFreeCourse?: boolean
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
  isFreeCourse,
  onChanged,
  onClose,
}: CourseCommercePanelProps) {
  const { language } = usePreferences()
  const detail = useMemo(
    () => courseCommerceDetail(snapshot, programId, programTitle, language),
    [language, programTitle, programId, snapshot],
  )
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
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
      if (event.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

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
    <div
      className="fixed inset-0 z-50 grid place-items-end bg-slate-950/60 p-0 backdrop-blur-sm sm:place-items-center sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <section
        aria-label={programTitle}
        aria-modal="true"
        className="surface max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-[2rem] p-6 shadow-2xl sm:rounded-[2rem] sm:p-8"
        role="dialog"
      >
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
          <button aria-label={tr(language, 'Close', 'বন্ধ করুন')} autoFocus className="ghost-btn !rounded-full !p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]" disabled={busy} onClick={onClose} type="button">
            <X size={20} />
          </button>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-3">
          <div className="rounded-3xl bg-sky-500/10 p-4">
            <p className="muted text-xs font-extrabold uppercase">{tr(language, 'Total price', 'মোট মূল্য')}</p>
            <p className="font-display mt-1 text-2xl font-extrabold">
              {detail.totalPrice > 0 ? formatTakaBn(detail.totalPrice, language) : '—'}
            </p>
          </div>
          <div className="rounded-3xl bg-emerald-500/10 p-4">
            <p className="muted text-xs font-extrabold uppercase">{tr(language, 'Paid', 'পরিশোধিত')}</p>
            <p className="font-display mt-1 text-2xl font-extrabold">{formatTakaBn(detail.paidAmount, language)}</p>
          </div>
          <div className="rounded-3xl bg-amber-500/10 p-4">
            <p className="muted text-xs font-extrabold uppercase">{tr(language, 'Due', 'বাকি')}</p>
            <p className="font-display mt-1 text-2xl font-extrabold">{formatTakaBn(detail.dueAmount, language)}</p>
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
          <p aria-live="polite" className="mt-4 flex gap-2 rounded-2xl bg-emerald-500/10 p-4 font-bold text-emerald-700 dark:text-emerald-300" role="status">
            <CheckCircle2 className="shrink-0" /> {message}
          </p>
        )}
        {error && <p aria-live="assertive" className="mt-4 rounded-2xl bg-rose-500/10 p-4 font-bold text-rose-600 dark:text-rose-300" role="alert">{error}</p>}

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
                    language,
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
                startCourseFreeTrial({ phone, userId, programId, programTitle, language, isFreeCourse }),
              )
            }
            type="button"
          >
            <Sparkles size={20} />
            {tr(
              language,
              `Start ${trialDurationLabel(detail.trialDays, detail.trialHours, language)} Free Trial`,
              `${trialDurationLabel(detail.trialDays, detail.trialHours, language)} ফ্রি ট্রায়াল শুরু করুন`,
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
            {!isSubsequentInstallment && detail.plans.length > 1 && (
            <div>
              <h4 className="font-display text-lg font-extrabold">
                {tr(language, 'Choose payment plan', 'পেমেন্ট প্ল্যান বেছে নিন')}
              </h4>
              <div aria-label={tr(language, 'Choose payment plan', 'পেমেন্ট প্ল্যান বেছে নিন')} className="mt-3 grid gap-3" role="radiogroup">
                {detail.plans.map((plan, planIndex) => (
                  <button
                    aria-checked={selectedPlan?.planId === plan.planId}
                    className={`rounded-[1.25rem] border-2 p-4 text-left transition hover:border-[#0284C7]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] ${
                      selectedPlan?.planId === plan.planId
                        ? 'border-[#0284C7] bg-sky-500/10 shadow-sm'
                        : 'border-slate-500/10'
                    }`}
                    key={`${plan.planId}\u0000${planIndex}`}
                    role="radio"
                    onClick={() => {
                      setSelectedPlanId(plan.planId)
                      // Android initialSuggestedAmount: subsequent
                      // installments keep the due-based amount regardless
                      // of the selected plan.
                      setAmount(String(Math.trunc(plan.firstAmount)))
                    }}
                    type="button"
                  >
                    <span className="block font-extrabold">{plan.titleBn}</span>
                    <span className="muted text-sm">
                      {tr(language, 'Pay now', 'এখন পাঠান')}: {formatTakaBn(plan.firstAmount, language)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            )}

            <div>
              <h4 className="font-display text-lg font-extrabold">
                {tr(language, 'Payment method', 'পেমেন্ট মাধ্যম')}
              </h4>
              {detail.paymentMethods.length ? (
                <div aria-label={tr(language, 'Payment method', 'পেমেন্ট মাধ্যম')} className="mt-3 grid gap-3 sm:grid-cols-2" role="radiogroup">
                  {detail.paymentMethods.map((method, methodIndex) => (
                    <button
                      aria-checked={
                        selectedMethod?.id === method.id &&
                        selectedMethod?.code === method.code
                      }
                      className={`rounded-[1.25rem] border-2 p-4 text-left transition hover:border-[#0284C7]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7] ${
                        selectedMethod?.id === method.id &&
                        selectedMethod?.code === method.code
                          ? 'border-[#0284C7] bg-sky-500/10 shadow-sm'
                          : 'border-slate-500/10'
                      }`}
                      key={`${method.id}\u0000${method.code}\u0000${methodIndex}`}
                      role="radio"
                      onClick={() => setPaymentMethodKey(`${method.id}\u0000${method.code}`)}
                      type="button"
                    >
                      <span className="flex items-center gap-2 font-extrabold">
                        <WalletCards size={19} style={{ color: /^#[0-9a-fA-F]{3,8}$/.test(method.colorHex) ? method.colorHex : '#0284C7' }} />
                        {method.nameBn}
                      </span>
                      <span className="muted mt-1 block text-sm">{method.accountType}</span>
                      <span className="mt-2 block font-display text-lg font-extrabold tracking-wide">
                        {method.accountNumber}
                      </span>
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
                  <Copy size={17} />
                  {copied === selectedMethod.accountNumber
                    ? tr(language, 'Number copied', 'নম্বর কপি হয়েছে')
                    : tr(language, 'Copy payment number', 'পেমেন্ট নম্বর কপি করুন')}
                </button>
              )}
              {(selectedMethod?.instructionBn || detail.instructionBn) && (
                <p className="muted mt-3 leading-relaxed">
                  {selectedMethod?.instructionBn || detail.instructionBn}
                </p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-2 block font-extrabold">
                  {tr(language, 'Sender mobile number', 'যে নম্বর থেকে টাকা পাঠিয়েছেন')}
                </span>
                <input
                  autoComplete="tel"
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
                  autoCapitalize="characters"
                  autoComplete="off"
                  className="input uppercase"
                  onChange={(event) => setTransactionId(event.target.value)}
                  spellCheck={false}
                  placeholder="TrxID"
                  value={transactionId}
                />
              </label>
            </div>

            {suggestedAmount > 0 &&
              amount !== String(Math.trunc(suggestedAmount)) && (
                <button
                  className="ghost-btn inline-flex items-center gap-2 text-sm"
                  onClick={() => setAmount(String(Math.trunc(suggestedAmount)))}
                  type="button"
                >
                  {tr(
                    language,
                    `Use suggested amount ${formatTakaBn(suggestedAmount, language)}`,
                    `প্রস্তাবিত পরিমাণ ${formatTakaBn(suggestedAmount, language)} ব্যবহার করুন`,
                  )}
                </button>
              )}

            <button
              className="primary-btn sticky bottom-0 w-full shadow-xl disabled:opacity-50"
              disabled={busy || !selectedPlan || detail.paymentMethods.length === 0}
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
                  setError(
                    tr(
                      language,
                      "Admin hasn't enabled any payment method yet.",
                      'অ্যাডমিন এখনো কোনো পেমেন্ট মাধ্যম চালু করেননি।',
                    ),
                  )
                  return
                }
                if (senderMobile.trim().length < 10) {
                  setError(
                    tr(
                      language,
                      'Please enter a valid 11-digit mobile number.',
                      'সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন।',
                    ),
                  )
                  return
                }
                if (parsedAmount <= 0) {
                  setError(
                    tr(
                      language,
                      'Please enter the amount sent.',
                      'কত টাকা পাঠিয়েছেন তা লিখুন।',
                    ),
                  )
                  return
                }
                if (transactionId.trim().length < 4) {
                  setError(
                    tr(
                      language,
                      'Please enter a valid Transaction ID (TrxID).',
                      'সঠিক ট্রানজেকশন আইডি (TrxID) লিখুন।',
                    ),
                  )
                  return
                }
                if (!selectedPlan) return
                void run(() =>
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
