import type { Prisma } from '@prisma/client'
import { GenerateId } from '@/lib/ulid'
import { nextPeriod, type ManualSubscription } from './billing-dates'
import { BillingDomainError } from './domain-error'
import { nextInvoiceNumber } from './invoice-numbers'
import { getMonthlyPriceSatang, type PaidPlan } from './plans'

type Transaction = Pick<Prisma.TransactionClient, 'invoice' | 'invoiceCounter'>

/**
 * The tenant's open PromptPay invoice for a plan, created at list price when missing.
 * The caller holds the tenant lock.
 */
export async function ensureOpenInvoice(
  tx: Transaction,
  input: {
    tenantId: string
    plan: PaidPlan
    subscription: Pick<ManualSubscription, 'status' | 'currentPeriodEnd'> | null
    now: Date
  }
) {
  const { tenantId, plan, now } = input
  const existing = await tx.invoice.findFirst({
    where: { tenantId, provider: 'manual', plan, status: 'open' },
    include: { manualPayment: { select: { status: true } } },
  })
  if (existing) return { invoice: existing, created: false }

  const amount = getMonthlyPriceSatang(plan)!
  const openManualKey = `${tenantId}:${plan}`
  const invoice = await tx.invoice.upsert({
    where: { openManualKey },
    create: {
      id: GenerateId(),
      tenantId,
      number: await nextInvoiceNumber(tx as never, now),
      provider: 'manual',
      status: 'open',
      plan,
      currency: 'THB',
      subtotal: amount,
      discount: 0,
      total: amount,
      ...nextPeriod(input.subscription, now),
      openManualKey,
    },
    update: {},
    include: { manualPayment: { select: { status: true } } },
  })
  return { invoice, created: true }
}

/**
 * Voids the tenant's open invoices for other plans, so one billing period is never charged
 * for two plans. Refuses while one of them has a transfer slip waiting for review.
 */
export async function voidOtherPlanInvoices(tx: Transaction, tenantId: string, plan: PaidPlan) {
  const others = await tx.invoice.findMany({
    where: { tenantId, provider: 'manual', status: 'open', plan: { not: plan } },
    select: { id: true, manualPayment: { select: { status: true } } },
  })
  if (others.length === 0) return
  if (others.some((invoice) => invoice.manualPayment?.status === 'pending')) {
    throw new BillingDomainError('INVOICE_UNDER_REVIEW', 409)
  }
  await tx.invoice.updateMany({
    where: { id: { in: others.map(({ id }) => id) }, tenantId, status: 'open' },
    data: { status: 'void', openManualKey: null },
  })
}
