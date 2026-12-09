'use client'

import { useMemo } from 'react'
import { useLocale } from 'next-intl'

const FORMAT_LOCALES: Record<string, string> = { th: 'th-TH', ja: 'ja-JP' }

/** Formats satang (the API's integer unit) as Thai baht, plus dates, in the active locale. */
export function useMoney() {
  const locale = FORMAT_LOCALES[useLocale()] ?? 'en-US'
  return useMemo(() => {
    const money = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: 'THB',
      maximumFractionDigits: 2,
    })
    return {
      locale,
      satang: (amount: number) => money.format(amount / 100),
      date: (value: string | Date) =>
        new Date(value).toLocaleDateString(locale, { dateStyle: 'medium' }),
    }
  }, [locale])
}

/** "enterprise" -> "Enterprise", for plan slugs shown in sentences. */
export function planName(slug: string): string {
  return slug.charAt(0).toUpperCase() + slug.slice(1)
}
