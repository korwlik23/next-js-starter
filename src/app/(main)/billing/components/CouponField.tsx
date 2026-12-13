'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button, Input } from '@/components/ui'

/** Coupon entry for an open invoice. `onApply` resolves to an error message, or null when applied. */
export function CouponField({
  appliedCode,
  onApply,
}: {
  appliedCode: string | null
  onApply: (code: string) => Promise<string | null>
}) {
  const t = useTranslations('billingPage.coupon')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [isApplying, setIsApplying] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!code.trim() || isApplying) return
    setIsApplying(true)
    const message = await onApply(code.trim())
    setIsApplying(false)
    setError(message ?? '')
    if (!message) setCode('')
  }

  return (
    <form onSubmit={submit} className="flex items-end gap-2 max-w-sm">
      <Input
        id="coupon-code"
        label={t('label')}
        value={code}
        maxLength={32}
        autoComplete="off"
        autoCapitalize="characters"
        error={error || undefined}
        hint={appliedCode ? t('applied', { code: appliedCode }) : undefined}
        onChange={(event) => {
          setCode(event.target.value)
          setError('')
        }}
      />
      <Button type="submit" variant="secondary" isLoading={isApplying} disabled={!code.trim()}>
        {t('apply')}
      </Button>
    </form>
  )
}
