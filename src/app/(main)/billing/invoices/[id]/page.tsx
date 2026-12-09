'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Skeleton } from '@/components/ui'
import { api } from '@/services/apiClient'
import { InvoiceStatusBadge } from '../../components/InvoiceStatusBadge'
import type { InvoiceDetail } from '../../types'
import { planName, useMoney } from '../../use-money'

const SELLER = process.env.NEXT_PUBLIC_APP_NAME || 'Next.js Starter'

/** One invoice, laid out to print or save as PDF from the browser. */
export default function InvoicePage() {
  const { id } = useParams<{ id: string }>()
  const t = useTranslations('billingPage.invoice')
  const money = useMoney()
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get<InvoiceDetail>(`/api/billing/invoices/${encodeURIComponent(id)}`).then((result) => {
      if (result.data) setInvoice(result.data)
      else setError(result.error ?? t('notFound'))
    })
  }, [id, t])

  if (error) {
    return (
      <div className="max-w-3xl mx-auto py-10 grid gap-4">
        <p role="alert" className="text-sm font-medium text-[var(--color-error)]">
          {error}
        </p>
        <Link
          href="/billing"
          className="text-sm font-bold text-[var(--color-primary)] hover:underline"
        >
          {t('back')}
        </Link>
      </div>
    )
  }
  if (!invoice) return <Skeleton width="100%" height="480px" border_radius="var(--radius-lg)" />

  return (
    <div className="max-w-3xl mx-auto pb-20 grid gap-6">
      <div className="flex items-center justify-between print:hidden pt-4">
        <Link
          href="/billing"
          className="text-sm font-bold text-[var(--color-primary)] hover:underline"
        >
          {t('back')}
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="btn-primary py-2.5 px-6 rounded-md text-[10px] font-black uppercase tracking-widest"
        >
          {t('print')}
        </button>
      </div>

      <article
        className="editorial-card-elevated p-6 sm:p-10 grid gap-8 print:border-0 print:shadow-none print:p-0"
        aria-labelledby="invoice-title"
      >
        <header className="flex flex-wrap justify-between gap-6">
          <div>
            <p
              className="text-xs font-black uppercase tracking-widest"
              style={{ color: 'var(--color-text-faint)' }}
            >
              {SELLER}
            </p>
            <h1
              id="invoice-title"
              className="text-2xl font-black mt-1"
              style={{ color: 'var(--color-primary)' }}
            >
              {invoice.status === 'paid' ? t('receiptTitle') : t('title')}
            </h1>
            <p className="font-mono text-sm mt-1">{invoice.number}</p>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-sm self-start">
            <dt style={{ color: 'var(--color-text-faint)' }}>{t('issued')}</dt>
            <dd>{money.date(invoice.createdAt)}</dd>
            {invoice.paidAt && (
              <>
                <dt style={{ color: 'var(--color-text-faint)' }}>{t('paid')}</dt>
                <dd>{money.date(invoice.paidAt)}</dd>
              </>
            )}
            <dt style={{ color: 'var(--color-text-faint)' }}>{t('status')}</dt>
            <dd>
              <InvoiceStatusBadge invoice={invoice} />
            </dd>
          </dl>
        </header>

        <section>
          <h2
            className="text-xs font-black uppercase tracking-widest mb-1"
            style={{ color: 'var(--color-text-faint)' }}
          >
            {t('billedTo')}
          </h2>
          <p className="font-bold">{invoice.tenant.name}</p>
        </section>

        <table className="w-full text-sm">
          <thead>
            <tr
              className="border-b border-[var(--color-border)] text-left text-[10px] font-black uppercase"
              style={{ color: 'var(--color-text-faint)' }}
            >
              <th className="py-2">{t('item')}</th>
              <th className="py-2 text-right">{t('quantity')}</th>
              <th className="py-2 text-right">{t('unitPrice')}</th>
              <th className="py-2 text-right">{t('lineTotal')}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr key={line.description} className="border-b border-[var(--color-border)]">
                <td className="py-3">
                  {t('lineDescription', { plan: planName(invoice.plan) })}
                  <p className="text-xs" style={{ color: 'var(--color-text-faint)' }}>
                    {money.date(invoice.periodStart)} – {money.date(invoice.periodEnd)}
                  </p>
                </td>
                <td className="py-3 text-right">{line.quantity}</td>
                <td className="py-3 text-right">{money.satang(line.unitAmount)}</td>
                <td className="py-3 text-right">{money.satang(line.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm justify-self-end min-w-[240px]">
          <dt>{t('subtotal')}</dt>
          <dd className="text-right">{money.satang(invoice.subtotal)}</dd>
          {invoice.discount > 0 && (
            <>
              <dt>
                {invoice.couponCode
                  ? t('discountCode', { code: invoice.couponCode })
                  : t('discount')}
              </dt>
              <dd className="text-right">−{money.satang(invoice.discount)}</dd>
            </>
          )}
          <dt className="font-black pt-2 border-t border-[var(--color-border)]">{t('total')}</dt>
          <dd className="font-black text-right pt-2 border-t border-[var(--color-border)]">
            {money.satang(invoice.total)}
          </dd>
        </dl>

        {invoice.paymentMethod && (
          <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
            {t('paymentMethod', {
              method: invoice.paymentMethod === 'card' ? t('methodCard') : t('methodPromptPay'),
            })}
          </p>
        )}
      </article>
    </div>
  )
}
