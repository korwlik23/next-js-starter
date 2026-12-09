import prisma from '@/lib/prisma'
import { upsertStripeInvoice } from './invoices'

function stripeId(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return value.id
  }
  return null
}

function dateFromStripeSeconds(seconds: unknown, fallback: Date): Date {
  return typeof seconds === 'number' && Number.isFinite(seconds)
    ? new Date(seconds * 1000)
    : fallback
}

export async function upsertPaidStripeInvoiceEvent(
  invoice: Record<string, any>,
  stripeSubscription?: Record<string, any>
) {
  const subscriptionId = stripeId(invoice.subscription)
  const customerId = stripeId(invoice.customer)
  const subscription = subscriptionId
    ? await prisma.subscription.findFirst({
        where: { stripeSubscriptionId: subscriptionId, provider: 'stripe' },
        select: {
          tenantId: true,
          plan: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
        },
      })
    : customerId
      ? await prisma.subscription.findFirst({
          where: { stripeCustomerId: customerId, provider: 'stripe' },
          select: {
            tenantId: true,
            plan: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
          },
        })
      : null

  if (typeof invoice.id !== 'string') return null
  const tenantId =
    subscription?.tenantId ?? stripeSubscription?.metadata?.tenantId ?? invoice.metadata?.tenantId
  const plan = subscription?.plan ?? stripeSubscription?.metadata?.plan ?? invoice.metadata?.plan
  if (!tenantId || !plan) return null

  const linePeriod = invoice.lines?.data?.find((line: any) => line?.period)?.period
  const fallbackStart =
    subscription?.currentPeriodStart ??
    dateFromStripeSeconds(stripeSubscription?.current_period_start, new Date())
  const fallbackEnd =
    subscription?.currentPeriodEnd ??
    dateFromStripeSeconds(
      stripeSubscription?.current_period_end,
      new Date(fallbackStart.getTime() + 30 * 86400000)
    )
  const periodStart = dateFromStripeSeconds(
    linePeriod?.start ?? invoice.period_start,
    fallbackStart
  )
  const periodEnd = dateFromStripeSeconds(linePeriod?.end ?? invoice.period_end, fallbackEnd)
  const subtotal = Number.isSafeInteger(invoice.subtotal)
    ? invoice.subtotal
    : Number.isSafeInteger(invoice.amount_due)
      ? invoice.amount_due
      : Number.isSafeInteger(invoice.amount_paid)
        ? invoice.amount_paid
        : null
  const total = Number.isSafeInteger(invoice.amount_paid)
    ? invoice.amount_paid
    : Number.isSafeInteger(invoice.total)
      ? invoice.total
      : null
  if (subtotal === null || total === null) return null

  // Stripe amounts are integers in the currency's minor unit (satang for THB).

  const discountAmounts = Array.isArray(invoice.total_discount_amounts)
    ? invoice.total_discount_amounts.reduce(
        (sum: number, item: any) => sum + (Number.isSafeInteger(item?.amount) ? item.amount : 0),
        0
      )
    : 0
  const paidAt = dateFromStripeSeconds(invoice.status_transitions?.paid_at, new Date())

  return upsertStripeInvoice({
    stripeInvoiceId: invoice.id,
    tenantId,
    plan,
    currency: typeof invoice.currency === 'string' ? invoice.currency : 'USD',
    subtotal,
    discount: discountAmounts,
    total,
    periodStart,
    periodEnd,
    paidAt,
  })
}
