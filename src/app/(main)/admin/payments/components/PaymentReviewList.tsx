'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { planName, useMoney } from '@/app/(main)/billing/use-money'
import type { PaymentReviewStatus } from '@/app/(main)/billing/types'

export interface PaymentForReview {
  id: string
  invoiceId: string
  amount: number
  status: PaymentReviewStatus
  rejectReason: string | null
  createdAt: string
  reviewedAt: string | null
  tenant: { id: string; name: string }
  invoice: { number: string; plan: string; total: number }
}

/** Transfer slips to check: open the slip, then approve it or reject it with a reason. */
export function PaymentReviewList({
  payments,
  busyId,
  onApprove,
  onReject,
}: {
  payments: PaymentForReview[]
  busyId: string | null
  onApprove: (payment: PaymentForReview) => void
  onReject: (payment: PaymentForReview, reason: string) => void
}) {
  const t = useTranslations('adminPayments')
  const money = useMoney()
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')

  if (payments.length === 0) {
    return (
      <p className="text-sm font-bold text-[var(--color-text-faint)] py-12 text-center">
        {t('empty')}
      </p>
    )
  }

  return (
    <ul className="grid gap-3">
      {payments.map((payment) => {
        const mismatch = payment.amount !== payment.invoice.total
        return (
          <li key={payment.id} className="editorial-card-elevated p-4 sm:p-5 grid gap-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-bold">{payment.tenant.name}</p>
                <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {t('invoiceLine', {
                    number: payment.invoice.number,
                    plan: planName(payment.invoice.plan),
                    date: money.date(payment.createdAt),
                  })}
                </p>
                {mismatch && (
                  <p className="text-xs font-bold mt-1 text-[var(--color-error)]">
                    {t('amountMismatch', { invoice: money.satang(payment.invoice.total) })}
                  </p>
                )}
              </div>
              <p className="text-xl font-black" style={{ color: 'var(--color-primary)' }}>
                {money.satang(payment.amount)}
              </p>
            </div>

            {payment.status === 'rejected' && payment.rejectReason && (
              <p className="text-xs text-[var(--color-error)]">
                {t('rejectedBecause', { reason: payment.rejectReason })}
              </p>
            )}

            <div className="flex flex-wrap gap-2 items-center">
              <a
                href={`/api/billing/manual/${encodeURIComponent(payment.invoiceId)}/slip`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary py-2 px-4 rounded-md text-[10px] font-black uppercase tracking-widest"
              >
                {t('openSlip')}
              </a>
              {payment.status === 'pending' && rejecting !== payment.id && (
                <>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => onApprove(payment)}
                    className="btn-primary py-2 px-4 rounded-md text-[10px] font-black uppercase tracking-widest"
                  >
                    {busyId === payment.id ? t('working') : t('approve')}
                  </button>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => {
                      setRejecting(payment.id)
                      setReason('')
                    }}
                    className="btn-secondary py-2 px-4 rounded-md text-[10px] font-black uppercase tracking-widest text-[var(--color-error)]"
                  >
                    {t('reject')}
                  </button>
                </>
              )}
            </div>

            {rejecting === payment.id && (
              <form
                className="grid gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!reason.trim()) return
                  onReject(payment, reason.trim())
                  setRejecting(null)
                }}
              >
                <label htmlFor={`reason-${payment.id}`} className="text-xs font-bold">
                  {t('reasonLabel')}
                </label>
                <textarea
                  id={`reason-${payment.id}`}
                  value={reason}
                  maxLength={500}
                  required
                  rows={2}
                  onChange={(event) => setReason(event.target.value)}
                  className="editorial-input text-sm"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={!reason.trim() || busyId !== null}
                    className="btn-primary py-2 px-4 rounded-md text-[10px] font-black uppercase tracking-widest"
                  >
                    {t('confirmReject')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRejecting(null)}
                    className="btn-secondary py-2 px-4 rounded-md text-[10px] font-black uppercase tracking-widest"
                  >
                    {t('cancel')}
                  </button>
                </div>
              </form>
            )}
          </li>
        )
      })}
    </ul>
  )
}
