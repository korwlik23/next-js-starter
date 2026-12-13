'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button, Input, Select } from '@/components/ui'
import type { NewCoupon } from '../types'

const EMPTY = { code: '', kind: 'percent', value: '', plan: '', limit: '', expires: '' }

/** Creates a coupon. `onCreate` resolves to an error message, or null when it was created. */
export function CouponForm({
  onCreate,
}: {
  onCreate: (coupon: NewCoupon) => Promise<string | null>
}) {
  const t = useTranslations('adminCoupons')
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const set =
    (field: keyof typeof EMPTY) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((current) => ({ ...current, [field]: event.target.value }))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setIsSaving(true)
    const value = Number(form.value)
    const message = await onCreate({
      code: form.code.trim().toUpperCase(),
      ...(form.kind === 'percent'
        ? { percentOff: value }
        : { amountOffSatang: Math.round(value * 100) }),
      plan: (form.plan || null) as NewCoupon['plan'],
      maxRedemptions: form.limit ? Number(form.limit) : null,
      // The coupon works through the whole chosen day.
      expiresAt: form.expires ? new Date(`${form.expires}T23:59:59`).toISOString() : null,
    })
    setIsSaving(false)
    setError(message ?? '')
    if (!message) setForm(EMPTY)
  }

  return (
    <form onSubmit={submit} className="editorial-card-elevated p-4 sm:p-5 grid gap-4">
      <h2 className="text-lg font-bold" style={{ color: 'var(--color-primary)' }}>
        {t('createTitle')}
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 items-start">
        <Input
          id="coupon-code"
          label={t('code')}
          hint={t('codeHint')}
          required
          minLength={3}
          maxLength={32}
          pattern="[A-Za-z0-9\-]+"
          autoComplete="off"
          value={form.code}
          onChange={set('code')}
        />
        <Select
          id="coupon-kind"
          label={t('kind')}
          value={form.kind}
          onChange={set('kind')}
          options={[
            { value: 'percent', label: t('kindPercent') },
            { value: 'amount', label: t('kindAmount') },
          ]}
        />
        <Input
          id="coupon-value"
          label={form.kind === 'percent' ? t('percentValue') : t('amountValue')}
          type="number"
          required
          min={form.kind === 'percent' ? 1 : 0.01}
          max={form.kind === 'percent' ? 100 : 1_000_000}
          step={form.kind === 'percent' ? 1 : 0.01}
          value={form.value}
          onChange={set('value')}
        />
        <Select
          id="coupon-plan"
          label={t('plan')}
          value={form.plan}
          onChange={set('plan')}
          options={[
            { value: '', label: t('anyPlan') },
            { value: 'pro', label: 'Pro' },
            { value: 'enterprise', label: 'Enterprise' },
          ]}
        />
        <Input
          id="coupon-limit"
          label={t('limit')}
          hint={t('optional')}
          type="number"
          min={1}
          max={1_000_000}
          step={1}
          value={form.limit}
          onChange={set('limit')}
        />
        <Input
          id="coupon-expires"
          label={t('expires')}
          hint={t('optional')}
          type="date"
          value={form.expires}
          onChange={set('expires')}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-[var(--color-error)]">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" isLoading={isSaving}>
          {t('create')}
        </Button>
      </div>
    </form>
  )
}
