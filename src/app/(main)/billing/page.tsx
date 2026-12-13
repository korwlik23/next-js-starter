'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import toast from 'react-hot-toast'
import { api } from '@/services/apiClient'
import { CurrentPlanCard } from './components/CurrentPlanCard'
import { InvoiceHistory } from './components/InvoiceHistory'
import { PastDueBanner } from './components/PastDueBanner'
import { PlanGrid } from './components/PlanGrid'
import { PromptPayCheckout } from './components/PromptPayCheckout'
import type { InvoiceSummary, ManualCheckout, Paginated, SubscriptionInfo } from './types'

/** Billing: current plan, plan choice (card or PromptPay), the open PromptPay payment, and invoices. */
export default function BillingPage() {
  const t = useTranslations('billingPage')
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null)
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [isPortalLoading, setIsPortalLoading] = useState(false)
  const [checkout, setCheckout] = useState<ManualCheckout | null>(null)

  const load = useCallback(async () => {
    const [billing, history] = await Promise.all([
      api.get<SubscriptionInfo>('/api/billing'),
      api.get<Paginated<InvoiceSummary>>('/api/billing/invoices?limit=50'),
    ])
    setSubscription(billing.data)
    setErrorMessage(billing.data ? '' : (billing.error ?? t('loadError')))
    setInvoices(history.data?.data ?? [])
  }, [t])

  useEffect(() => {
    load()
      .catch(() => setErrorMessage(t('loadError')))
      .finally(() => setIsLoading(false))
  }, [load, t])

  const payByCard = useCallback(
    async (plan: string) => {
      setBusyAction(`card:${plan}`)
      try {
        const result = await api.post<{ url?: string; checkout_url?: string }>('/api/billing', {
          action: 'checkout',
          plan,
        })
        if (result.error) return void toast.error(result.error)
        const url = result.data?.url ?? result.data?.checkout_url
        if (url) window.location.href = url
        else await load()
      } catch {
        toast.error(t('actionError'))
      } finally {
        setBusyAction(null)
      }
    },
    [load, t]
  )

  const payWithPromptPay = useCallback(
    async (plan: string) => {
      setBusyAction(`promptpay:${plan}`)
      try {
        const result = await api.post<ManualCheckout>('/api/billing/manual/checkout', { plan })
        if (result.error || !result.data) return void toast.error(result.error ?? t('actionError'))
        setCheckout(result.data)
        await load()
      } catch {
        toast.error(t('actionError'))
      } finally {
        setBusyAction(null)
      }
    },
    [load, t]
  )

  const applyCoupon = useCallback(
    async (plan: string, coupon: string): Promise<string | null> => {
      const result = await api.post<ManualCheckout>('/api/billing/manual/checkout', {
        plan,
        coupon,
      })
      if (result.error || !result.data) return result.error ?? t('actionError')
      if (result.data.promptpay) {
        setCheckout(result.data)
      } else {
        toast.success(t('coupon.activated'))
        setCheckout(null)
      }
      await load()
      return null
    },
    [load, t]
  )

  const manageBilling = useCallback(async () => {
    setIsPortalLoading(true)
    try {
      const result = await api.post<{ url?: string }>('/api/billing', { action: 'portal' })
      if (result.error) return void toast.error(result.error)
      if (result.data?.url) window.location.href = result.data.url
      else toast.error(t('portalUnavailable'))
    } catch {
      toast.error(t('portalError'))
    } finally {
      setIsPortalLoading(false)
    }
  }, [t])

  return (
    <div className="max-w-6xl mx-auto pb-20 grid gap-10">
      <header className="pt-4">
        <h1
          className="text-3xl md:text-4xl font-extrabold tracking-tighter mb-2"
          style={{ color: 'var(--color-primary)' }}
        >
          {t('title')}
        </h1>
        <p className="text-base font-medium max-w-2xl" style={{ color: 'var(--color-text-muted)' }}>
          {t('description')}
        </p>
      </header>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--color-error)]/20 bg-[var(--color-error)]/10 p-4 text-sm font-medium text-[var(--color-error)]"
        >
          {errorMessage}
        </div>
      )}

      <PastDueBanner
        subscription={subscription}
        slipInReview={invoices.some(
          (invoice) => invoice.status === 'open' && invoice.manualPayment?.status === 'pending'
        )}
        isPaying={busyAction !== null}
        onPay={payWithPromptPay}
      />

      <CurrentPlanCard
        subscription={subscription}
        isLoading={isLoading}
        isPortalLoading={isPortalLoading}
        onManageBilling={manageBilling}
      />

      {checkout?.promptpay && (
        <PromptPayCheckout
          key={checkout.invoice.id}
          invoice={checkout.invoice}
          promptpay={checkout.promptpay}
          onApplyCoupon={(code) => applyCoupon(checkout.invoice.plan, code)}
          onClose={() => setCheckout(null)}
          onSubmitted={() => {
            setCheckout(null)
            void load()
          }}
        />
      )}

      <PlanGrid
        currentPlan={subscription?.plan}
        disabled={!subscription}
        busyAction={busyAction}
        onCard={payByCard}
        onPromptPay={payWithPromptPay}
      />

      <InvoiceHistory invoices={invoices} onPay={(invoice) => payWithPromptPay(invoice.plan)} />
    </div>
  )
}
