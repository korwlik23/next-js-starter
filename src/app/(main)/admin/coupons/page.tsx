'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import toast from 'react-hot-toast'
import { Alert, PageHeader } from '@/components/ui'
import { api } from '@/services/apiClient'
import type { Paginated } from '@/app/(main)/billing/types'
import { CouponForm } from './components/CouponForm'
import { CouponList } from './components/CouponList'
import type { Coupon, NewCoupon } from './types'

/** Platform operators create coupons for PromptPay invoices and switch them on or off. */
export default function AdminCouponsPage() {
  const t = useTranslations('adminCoupons')
  const [coupons, setCoupons] = useState<Coupon[] | null>(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const result = await api.get<Paginated<Coupon>>('/api/admin/coupons?limit=100')
    setCoupons(result.data?.data ?? [])
    setError(
      result.data
        ? ''
        : result.status === 403
          ? t('operatorsOnly')
          : (result.error ?? t('loadError'))
    )
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  async function create(coupon: NewCoupon) {
    const result = await api.post('/api/admin/coupons', coupon)
    if (result.error) return result.error
    toast.success(t('created'))
    await load()
    return null
  }

  async function toggle(coupon: Coupon) {
    setBusyId(coupon.id)
    const result = await api.patch(`/api/admin/coupons/${encodeURIComponent(coupon.id)}`, {
      active: !coupon.active,
    })
    setBusyId(null)
    if (result.error) return void toast.error(result.error)
    await load()
  }

  return (
    <div className="max-w-4xl mx-auto pb-20 pt-4 grid gap-6">
      <PageHeader title={t('title')} description={t('description')} />
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : coupons === null ? null : (
        <>
          <CouponForm onCreate={create} />
          <CouponList coupons={coupons} busyId={busyId} onToggle={toggle} />
        </>
      )}
    </div>
  )
}
