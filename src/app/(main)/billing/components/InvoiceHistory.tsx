'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import type { InvoiceSummary } from '../types'
import { planName, useMoney } from '../use-money'
import { InvoiceStatusBadge } from './InvoiceStatusBadge'

/** The tenant's invoices, newest first, with a link to each printable invoice and to pay open ones. */
export function InvoiceHistory({
  invoices,
  onPay,
}: {
  invoices: InvoiceSummary[]
  onPay: (invoice: InvoiceSummary) => void
}) {
  const t = useTranslations('billingPage')
  const money = useMoney()
  const head =
    'text-left px-4 sm:px-5 py-3 text-[10px] font-black uppercase text-[var(--color-text-faint)] border-b border-[var(--color-border)]'

  return (
    <section className="editorial-card-elevated overflow-hidden shadow-sm">
      <div className="p-4 sm:p-5 border-b border-[var(--color-border)] bg-[var(--color-surface-low)]/30">
        <h2 className="text-lg font-bold mb-1" style={{ color: 'var(--color-primary)' }}>
          {t('billingHistory')}
        </h2>
        <p className="text-xs font-medium" style={{ color: 'var(--color-text-subtle)' }}>
          {t('historyDescription')}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="bg-[var(--color-surface-low)]/50">
              <th className={head}>{t('invoiceNumber')}</th>
              <th className={head}>{t('date')}</th>
              <th className={head}>{t('descriptionColumn')}</th>
              <th className={head}>{t('amount')}</th>
              <th className={head}>{t('status')}</th>
              <th className={`${head} text-right`}>{t('action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {invoices.length === 0 ? (
              <tr>
                <td colSpan={6} className="text-center py-16">
                  <p className="text-sm font-bold text-[var(--color-text-faint)]">
                    {t('noHistory')}
                  </p>
                </td>
              </tr>
            ) : (
              invoices.map((invoice) => (
                <tr key={invoice.id} className="hover:bg-[var(--color-surface-low)]">
                  <td className="px-4 sm:px-5 py-4 font-mono text-xs whitespace-nowrap">
                    {invoice.number}
                  </td>
                  <td className="px-4 sm:px-5 py-4 whitespace-nowrap">
                    {money.date(invoice.createdAt)}
                  </td>
                  <td className="px-4 sm:px-5 py-4">
                    {t('planPeriod', {
                      plan: planName(invoice.plan),
                      start: money.date(invoice.periodStart),
                      end: money.date(invoice.periodEnd),
                    })}
                    {invoice.manualPayment?.status === 'rejected' &&
                      invoice.manualPayment.rejectReason && (
                        <p className="text-xs mt-1 text-[var(--color-error)]">
                          {t('rejectedBecause', { reason: invoice.manualPayment.rejectReason })}
                        </p>
                      )}
                  </td>
                  <td
                    className="px-4 sm:px-5 py-4 font-bold"
                    style={{ color: 'var(--color-primary)' }}
                  >
                    {money.satang(invoice.total)}
                  </td>
                  <td className="px-4 sm:px-5 py-4">
                    <InvoiceStatusBadge invoice={invoice} />
                  </td>
                  <td className="px-4 sm:px-5 py-4 text-right whitespace-nowrap">
                    {invoice.status === 'open' &&
                      invoice.provider === 'manual' &&
                      invoice.manualPayment?.status !== 'pending' && (
                        <button
                          type="button"
                          onClick={() => onPay(invoice)}
                          className="text-xs font-bold text-[var(--color-primary)] hover:underline mr-4"
                        >
                          {t('payNow')}
                        </button>
                      )}
                    <Link
                      href={`/billing/invoices/${encodeURIComponent(invoice.id)}`}
                      className="text-xs font-bold text-[var(--color-primary)] hover:underline"
                    >
                      {t('viewInvoice')}
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
