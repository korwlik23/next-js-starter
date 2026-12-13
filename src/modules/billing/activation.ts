import type { Prisma } from '@prisma/client'
import { GenerateId } from '@/lib/ulid'
import { nextPeriod, type ManualSubscription } from './billing-dates'
import { redeemCoupon } from './coupons'
import { BillingDomainError } from './domain-error'
import { isManagedByStripe } from './stripe-managed'

type Transaction = Prisma.TransactionClient

/**
 * The tenant's subscription, refusing one that Stripe bills: overwriting that row would
 * orphan a subscription Stripe keeps charging. The caller holds the tenant lock.
 */
export async function loadManualSubscription(
  tx: Pick<Transaction, 'subscription'>,
  tenantId: string
) {
  const subscription = await tx.subscription.findUnique({
    where: { tenantId },
    select: { provider: true, status: true, currentPeriodEnd: true, stripeSubscriptionId: true },
  })
  if (isManagedByStripe(subscription)) {
    throw new BillingDomainError('SUBSCRIPTION_MANAGED_BY_STRIPE', 409)
  }
  return subscription
}

/**
 * Marks a manual invoice paid and activates its plan, in the caller's transaction.
 * The period is worked out here rather than taken from the invoice, which may be old or
 * may overlap another invoice paid in the meantime.
 */
export async function settleInvoice(
  tx: Transaction,
  invoice: { id: string; tenantId: string; plan: string; couponCode?: string | null },
  subscription: Pick<ManualSubscription, 'status' | 'currentPeriodEnd'> | null,
  paidAt: Date
) {
  await redeemCoupon(tx, invoice)

  const { periodStart, periodEnd } = nextPeriod(subscription, paidAt)
  const paidInvoice = await tx.invoice.update({
    where: { id: invoice.id },
    data: { status: 'paid', paidAt, openManualKey: null, periodStart, periodEnd },
  })

  const fields = {
    provider: 'manual',
    plan: invoice.plan,
    status: 'active',
    currentPeriodStart: periodStart,
    currentPeriodEnd: periodEnd,
    graceEndsAt: null,
    cancelAtPeriodEnd: false,
  }
  await tx.subscription.upsert({
    where: { tenantId: invoice.tenantId },
    create: { id: GenerateId(), tenantId: invoice.tenantId, ...fields },
    update: { ...fields, stripeCustomerId: null, stripeSubscriptionId: null },
  })
  await tx.tenant.update({ where: { id: invoice.tenantId }, data: { plan: invoice.plan } })
  return paidInvoice
}
