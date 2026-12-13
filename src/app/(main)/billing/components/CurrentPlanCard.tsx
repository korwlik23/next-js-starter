'use client'

import { useTranslations } from 'next-intl'
import { Skeleton } from '@/components/ui'
import type { SubscriptionInfo } from '../types'
import { useMoney } from '../use-money'

/** The tenant's current plan, its renewal date, and the Stripe portal button. */
export function CurrentPlanCard({
  subscription,
  isLoading,
  isPortalLoading,
  onManageBilling,
}: {
  subscription: SubscriptionInfo | null
  isLoading: boolean
  isPortalLoading: boolean
  onManageBilling: () => void
}) {
  const t = useTranslations('billingPage')
  const tStatus = useTranslations('status')
  const money = useMoney()

  if (isLoading) return <Skeleton width="100%" height="120px" border_radius="var(--radius-lg)" />

  const plan = subscription?.plan
  const displayPlan = plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : ''

  return (
    <div
      className="editorial-card-elevated p-4 sm:p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-5 shadow-sm border-[var(--color-primary)]/10"
      style={{ backgroundColor: 'var(--color-surface-low)' }}
    >
      <div className="flex items-center gap-6">
        <div className="w-14 h-14 rounded-2xl flex items-center justify-center bg-[var(--color-primary)] text-[var(--color-on-primary)] shadow-lg shadow-black/5">
          <span className="material-symbols-outlined text-2xl">workspace_premium</span>
        </div>
        <div>
          <p
            className="text-[10px] font-black uppercase tracking-widest mb-1"
            style={{ color: 'var(--color-text-faint)' }}
          >
            {t('currentStatus')}
          </p>
          <div className="flex items-center gap-3">
            <h2
              className="text-2xl font-black tracking-tight"
              style={{ color: 'var(--color-primary)' }}
            >
              {plan ? t('planLabel', { plan: displayPlan }) : t('billingUnavailable')}
            </h2>
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-tighter border ${subscription?.status === 'past_due' ? 'bg-[var(--color-warning)]/10 text-[var(--color-warning)] border-[var(--color-warning)]/20' : 'bg-[var(--color-success)]/10 text-[var(--color-success)] border-[var(--color-success)]/20'}`}
            >
              {subscription?.status?.toUpperCase() ?? tStatus('unavailable')}
            </span>
          </div>
          <p className="text-xs font-medium mt-1" style={{ color: 'var(--color-text-muted)' }}>
            {subscription?.current_period_end
              ? t('renewsOn', { date: money.date(subscription.current_period_end) })
              : subscription
                ? t('noActivePeriod')
                : t('apiUnavailable')}
          </p>
        </div>
      </div>
      {subscription?.stripe_customer_id && (
        <button
          type="button"
          onClick={onManageBilling}
          disabled={isPortalLoading}
          className="btn-secondary text-[10px] py-2.5 px-6 rounded-md uppercase font-black tracking-widest"
        >
          {isPortalLoading ? t('opening') : t('manageBilling')}
        </button>
      )}
    </div>
  )
}
