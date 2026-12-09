'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import toast from 'react-hot-toast'
import { api } from '@/services/apiClient'
import type { Paginated, PaymentReviewStatus } from '@/app/(main)/billing/types'
import { PaymentReviewList, type PaymentForReview } from './components/PaymentReviewList'

const TABS: PaymentReviewStatus[] = ['pending', 'approved', 'rejected']

/** Platform operators review PromptPay transfer slips from every tenant. */
export default function AdminPaymentsPage() {
  const t = useTranslations('adminPayments')
  const [status, setStatus] = useState<PaymentReviewStatus>('pending')
  const [payments, setPayments] = useState<PaymentForReview[] | null>(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(
    async (tab: PaymentReviewStatus) => {
      const result = await api.get<Paginated<PaymentForReview>>(
        `/api/admin/payments?status=${tab}&limit=100`
      )
      setPayments(result.data?.data ?? [])
      setError(
        result.data
          ? ''
          : result.status === 403
            ? t('operatorsOnly')
            : (result.error ?? t('loadError'))
      )
    },
    [t]
  )

  useEffect(() => {
    void load(status)
  }, [load, status])

  async function review(payment: PaymentForReview, action: 'approve' | 'reject', reason?: string) {
    setBusyId(payment.id)
    const result = await api.post(
      `/api/admin/payments/${encodeURIComponent(payment.id)}/${action}`,
      action === 'reject' ? { reason } : {}
    )
    setBusyId(null)
    if (result.error) return void toast.error(result.error)
    toast.success(action === 'approve' ? t('approved') : t('rejected'))
    await load(status)
  }

  return (
    <div className="max-w-4xl mx-auto pb-20 grid gap-6">
      <header className="pt-4">
        <h1
          className="text-3xl font-extrabold tracking-tighter mb-2"
          style={{ color: 'var(--color-primary)' }}
        >
          {t('title')}
        </h1>
        <p className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>
          {t('description')}
        </p>
      </header>

      <div role="tablist" aria-label={t('title')} className="flex gap-2">
        {TABS.map((tab) => (
          <button
            key={tab}
            role="tab"
            type="button"
            aria-selected={status === tab}
            onClick={() => setStatus(tab)}
            className={`${status === tab ? 'btn-primary' : 'btn-secondary'} py-2 px-4 rounded-md text-[10px] font-black uppercase tracking-widest`}
          >
            {t(`tabs.${tab}`)}
          </button>
        ))}
      </div>

      {error ? (
        <p role="alert" className="text-sm font-medium text-[var(--color-error)]">
          {error}
        </p>
      ) : payments === null ? null : (
        <PaymentReviewList
          payments={payments}
          busyId={busyId}
          onApprove={(payment) => review(payment, 'approve')}
          onReject={(payment, reason) => review(payment, 'reject', reason)}
        />
      )}
    </div>
  )
}
