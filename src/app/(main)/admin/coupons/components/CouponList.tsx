'use client'

import { useTranslations } from 'next-intl'
import { Badge, Button } from '@/components/ui'
import { planName, useMoney } from '@/app/(main)/billing/use-money'
import type { Coupon } from '../types'

/** Existing coupons with their use so far, and a switch to stop or resume each one. */
export function CouponList({
  coupons,
  busyId,
  onToggle,
}: {
  coupons: Coupon[]
  busyId: string | null
  onToggle: (coupon: Coupon) => void
}) {
  const t = useTranslations('adminCoupons')
  const money = useMoney()

  if (coupons.length === 0) {
    return (
      <p className="text-sm font-bold text-[var(--color-text-faint)] py-12 text-center">
        {t('empty')}
      </p>
    )
  }

  return (
    <ul className="grid gap-3">
      {coupons.map((coupon) => (
        <li
          key={coupon.id}
          className="editorial-card-elevated p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 font-mono font-bold break-all">
              {coupon.code}
              <Badge variant={coupon.active ? 'success' : 'neutral'} size="sm">
                {coupon.active ? t('active') : t('inactive')}
              </Badge>
            </p>
            <p className="text-sm mt-1">
              {coupon.percentOff
                ? t('percentOff', { percent: coupon.percentOff })
                : t('amountOff', { amount: money.satang(coupon.amountOffSatang ?? 0) })}
              {' · '}
              {coupon.plan ? planName(coupon.plan) : t('anyPlan')}
            </p>
            <p className="text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>
              {coupon.maxRedemptions
                ? t('usedOf', { used: coupon.redemptionCount, limit: coupon.maxRedemptions })
                : t('used', { used: coupon.redemptionCount })}
              {' · '}
              {coupon.expiresAt
                ? t('expiresOn', { date: money.date(coupon.expiresAt) })
                : t('noExpiry')}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            isLoading={busyId === coupon.id}
            disabled={busyId !== null}
            onClick={() => onToggle(coupon)}
          >
            {coupon.active ? t('deactivate') : t('activate')}
          </Button>
        </li>
      ))}
    </ul>
  )
}
