'use client'

import { useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { PAID_PLANS } from '@/modules/billing/plans'
import { useMoney } from '../use-money'

type PlanSlug = 'free' | 'pro' | 'enterprise'

/** The three plans. Paid plans offer card (Stripe) or PromptPay; prices come from the billing module. */
export function PlanGrid({
  currentPlan,
  disabled,
  busyAction,
  onCard,
  onPromptPay,
}: {
  currentPlan: string | undefined
  disabled: boolean
  busyAction: string | null
  onCard: (plan: PlanSlug) => void
  onPromptPay: (plan: PlanSlug) => void
}) {
  const t = useTranslations('billingPage')
  const tStatus = useTranslations('status')
  const money = useMoney()

  const plans = useMemo(
    () => [
      {
        name: 'Free',
        slug: 'free' as const,
        price: money.satang(0),
        features: [t('features.freeUsers'), t('features.freeProjects'), t('features.freeUpload')],
      },
      {
        name: 'Pro',
        slug: 'pro' as const,
        price: money.satang(PAID_PLANS.pro.monthlyPriceSatang),
        isPopular: true,
        features: [
          t('features.proUsers'),
          t('features.proProjects'),
          t('features.customDomain'),
          t('features.apiAccess'),
          t('features.auditLog'),
          t('features.analytics'),
          t('features.webhook'),
          t('features.proUpload'),
        ],
      },
      {
        name: 'Enterprise',
        slug: 'enterprise' as const,
        price: money.satang(PAID_PLANS.enterprise.monthlyPriceSatang),
        features: [
          t('features.enterpriseUsers'),
          t('features.enterpriseProjects'),
          t('features.allPro'),
          t('features.sso'),
          t('features.prioritySupport'),
          t('features.enterpriseUpload'),
        ],
      },
    ],
    [money, t]
  )

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
      {plans.map((plan) => {
        const isCurrent = currentPlan === plan.slug
        const isPaid = plan.slug !== 'free'
        return (
          <div
            key={plan.slug}
            className={`relative editorial-card-elevated p-4 sm:p-5 flex flex-col ${plan.isPopular ? 'border-[var(--color-primary)]/40 shadow-md shadow-black/5' : 'shadow-sm'}`}
          >
            {plan.isPopular && (
              <span className="text-[9px] font-black uppercase tracking-widest text-center px-3 py-1 rounded-full bg-[var(--color-primary)] text-[var(--color-on-primary)] absolute -top-3 left-1/2 -translate-x-1/2">
                {t('recommended')}
              </span>
            )}
            <h3
              className="text-sm font-black uppercase tracking-widest mb-6"
              style={{ color: 'var(--color-text-subtle)' }}
            >
              {plan.name}
            </h3>
            <div className="flex items-baseline gap-1 mb-8">
              <span className="text-3xl font-black" style={{ color: 'var(--color-primary)' }}>
                {plan.price}
              </span>
              <span className="text-sm font-medium" style={{ color: 'var(--color-text-faint)' }}>
                {t('monthly')}
              </span>
            </div>
            <ul className="space-y-4 mb-10 flex-1">
              {plan.features.map((feature) => (
                <li
                  key={feature}
                  className="flex items-start gap-3 text-xs font-medium"
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  <span className="material-symbols-outlined text-sm text-[var(--color-success)] mt-0.5">
                    check_circle
                  </span>
                  {feature}
                </li>
              ))}
            </ul>
            {isCurrent || !isPaid ? (
              <button
                type="button"
                disabled
                className="w-full py-3.5 rounded-lg text-[10px] font-black uppercase tracking-widest bg-[var(--color-surface-mid)] text-[var(--color-text-faint)]"
              >
                {isCurrent ? t('currentPlan') : t('included')}
              </button>
            ) : (
              <div className="grid gap-2">
                <button
                  type="button"
                  onClick={() => onPromptPay(plan.slug)}
                  disabled={disabled || busyAction !== null}
                  className="btn-primary w-full py-3.5 rounded-lg text-[10px] font-black uppercase tracking-widest"
                >
                  {busyAction === `promptpay:${plan.slug}`
                    ? tStatus('processing')
                    : t('payWithPromptPay')}
                </button>
                <button
                  type="button"
                  onClick={() => onCard(plan.slug)}
                  disabled={disabled || busyAction !== null}
                  className="btn-secondary w-full py-3 rounded-lg text-[10px] font-black uppercase tracking-widest"
                >
                  {busyAction === `card:${plan.slug}` ? tStatus('processing') : t('payByCard')}
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
