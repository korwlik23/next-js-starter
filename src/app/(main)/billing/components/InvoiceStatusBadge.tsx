'use client'

import { useTranslations } from 'next-intl'
import type { InvoiceSummary } from '../types'

const TONES = {
  success:
    'bg-[var(--color-success)]/10 text-[var(--color-success)] border-[var(--color-success)]/20',
  warning:
    'bg-[var(--color-warning)]/10 text-[var(--color-warning)] border-[var(--color-warning)]/20',
  error: 'bg-[var(--color-error)]/10 text-[var(--color-error)] border-[var(--color-error)]/20',
  muted:
    'bg-[var(--color-surface-low)] text-[var(--color-text-faint)] border-[var(--color-border)]',
}

/** One label for an invoice: paid, awaiting payment, slip under review, or slip rejected. */
export function InvoiceStatusBadge({
  invoice,
}: {
  invoice: Pick<InvoiceSummary, 'status' | 'manualPayment'>
}) {
  const t = useTranslations('billingPage.invoiceStatus')
  const [key, tone] =
    invoice.status === 'paid'
      ? (['paid', 'success'] as const)
      : invoice.status === 'void'
        ? (['void', 'muted'] as const)
        : invoice.manualPayment?.status === 'pending'
          ? (['reviewing', 'warning'] as const)
          : invoice.manualPayment?.status === 'rejected'
            ? (['rejected', 'error'] as const)
            : (['awaitingPayment', 'warning'] as const)

  return (
    <span
      className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-tighter border ${TONES[tone]}`}
    >
      {t(key)}
    </span>
  )
}
