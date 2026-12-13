'use client'

import { useTranslations } from 'next-intl'
import { Alert, Button } from '@/components/ui'
import type { SubscriptionInfo } from '../types'
import { planName, useMoney } from '../use-money'

/** Warns that a PromptPay plan is overdue, until when it keeps working, and how to pay. */
export function PastDueBanner({
  subscription,
  slipInReview,
  isPaying,
  onPay,
}: {
  subscription: SubscriptionInfo | null
  slipInReview: boolean
  isPaying: boolean
  onPay: (plan: string) => void
}) {
  const t = useTranslations('billingPage.pastDue')
  const money = useMoney()
  if (subscription?.status !== 'past_due' || subscription.provider !== 'manual') return null

  const plan = planName(subscription.plan)
  return (
    <Alert variant="warning" title={t('title', { plan })}>
      <p>
        {slipInReview
          ? t('inReview')
          : t('message', {
              plan,
              date: subscription.grace_ends_at ? money.date(subscription.grace_ends_at) : '-',
            })}
      </p>
      {!slipInReview && (
        <Button
          size="sm"
          className="mt-3"
          isLoading={isPaying}
          onClick={() => onPay(subscription.plan)}
        >
          {t('payNow')}
        </Button>
      )}
    </Alert>
  )
}
