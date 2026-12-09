import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { GenerateId } from '@/lib/ulid'
import { NotificationService } from '@/modules/notification/service'
import { logger } from '@/lib/logger'
import { describeError } from '@/utils/describe-error'
import { BillingDomainError } from './domain-error'
import { isManagedByStripe } from './stripe-managed'

type OperatorPrincipal = { userId: string; tenantId: string | null }
type Pagination = { page?: number; limit?: number }
type PaymentStatus = 'pending' | 'approved' | 'rejected'

function normalizePagination(input: Pagination) {
  const page = Number.isInteger(input.page) && (input.page ?? 0) > 0 ? input.page! : 1
  const limit =
    Number.isInteger(input.limit) && (input.limit ?? 0) > 0 ? Math.min(input.limit!, 100) : 20
  return { page, limit }
}

export async function listPayments(status: PaymentStatus, pagination: Pagination = {}) {
  const { page, limit } = normalizePagination(pagination)
  const where = { status }
  const [items, total] = await Promise.all([
    prisma.manualPayment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: { tenant: true, invoice: true },
    }),
    prisma.manualPayment.count({ where }),
  ])

  return { items, page, limit, total }
}

async function loadPendingPayment(
  transaction: any,
  paymentId: string,
  operator: OperatorPrincipal
) {
  const payment = await transaction.manualPayment.findFirst({
    where: { id: paymentId },
    include: { invoice: true },
  })
  if (!payment) throw new BillingDomainError('PAYMENT_NOT_FOUND', 404)
  if (operator.tenantId && payment.tenantId === operator.tenantId) {
    throw new BillingDomainError('PLATFORM_OPERATOR_CANNOT_REVIEW_OWN_TENANT', 403)
  }
  if (payment.status !== 'pending') throw new BillingDomainError('PAYMENT_ALREADY_REVIEWED', 409)
  if (payment.invoice?.status !== 'open' || payment.invoice?.provider !== 'manual') {
    throw new BillingDomainError('PAYMENT_ALREADY_REVIEWED', 409)
  }
  return payment
}

async function recordReviewOutcome(
  payment: {
    id: string
    tenantId: string
    invoiceId: string
    invoice?: { number?: string; plan?: string }
  },
  operator: OperatorPrincipal,
  action: 'approved' | 'rejected'
) {
  try {
    await Promise.all([
      CreateAuditLog({
        action:
          action === 'approved'
            ? 'BILLING_MANUAL_PAYMENT_APPROVED'
            : 'BILLING_MANUAL_PAYMENT_REJECTED',
        userId: operator.userId,
        tenantId: payment.tenantId,
        entity: 'ManualPayment',
        entityId: payment.id,
        metadata: {
          invoiceId: payment.invoiceId,
          invoiceNumber: payment.invoice?.number,
          plan: payment.invoice?.plan,
        },
      }),
      NotificationService.notifyTenantBillingManage(payment.tenantId, {
        invoiceNumber: payment.invoice?.number ?? payment.invoiceId,
        plan: payment.invoice?.plan ?? 'subscription',
        status: action,
      }),
    ])
  } catch (error) {
    logger.error('[Billing] Post-review notification failed', { error: describeError(error) })
  }
}

export async function approvePayment(paymentId: string, operator: OperatorPrincipal) {
  const result = await prisma.$transaction(async (tx) => {
    const payment = await loadPendingPayment(tx, paymentId, operator)
    // The tenant may have subscribed through Stripe after opening this invoice.
    // Overwriting that row would orphan a subscription Stripe keeps charging.
    const current = await tx.subscription.findUnique({
      where: { tenantId: payment.tenantId },
      select: { provider: true, status: true, stripeSubscriptionId: true },
    })
    if (isManagedByStripe(current)) {
      throw new BillingDomainError('SUBSCRIPTION_MANAGED_BY_STRIPE', 409)
    }
    const reviewedAt = new Date()
    const changed = await tx.manualPayment.updateMany({
      where: { id: paymentId, status: 'pending' },
      data: {
        status: 'approved',
        reviewedById: operator.userId,
        reviewedAt,
        rejectReason: null,
      },
    })
    if (changed.count !== 1) throw new BillingDomainError('PAYMENT_ALREADY_REVIEWED', 409)

    await tx.invoice.update({
      where: { id: payment.invoiceId },
      data: { status: 'paid', paidAt: reviewedAt, openManualKey: null },
    })
    await tx.subscription.upsert({
      where: { tenantId: payment.tenantId },
      create: {
        id: GenerateId(),
        tenantId: payment.tenantId,
        provider: 'manual',
        plan: payment.invoice.plan,
        status: 'active',
        currentPeriodStart: payment.invoice.periodStart,
        currentPeriodEnd: payment.invoice.periodEnd,
        cancelAtPeriodEnd: false,
      },
      update: {
        provider: 'manual',
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        plan: payment.invoice.plan,
        status: 'active',
        currentPeriodStart: payment.invoice.periodStart,
        currentPeriodEnd: payment.invoice.periodEnd,
        cancelAtPeriodEnd: false,
      },
    })
    await tx.tenant.update({
      where: { id: payment.tenantId },
      data: { plan: payment.invoice.plan },
    })
    return payment
  })

  await recordReviewOutcome(result, operator, 'approved')
  return { id: paymentId, status: 'approved' as const }
}

export async function rejectPayment(
  paymentId: string,
  reason: string,
  operator: OperatorPrincipal
) {
  const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
  if (!trimmedReason || [...trimmedReason].length > 500) {
    throw new BillingDomainError('INVALID_REJECTION_REASON', 400)
  }

  const result = await prisma.$transaction(async (tx) => {
    const payment = await loadPendingPayment(tx, paymentId, operator)
    const changed = await tx.manualPayment.updateMany({
      where: { id: paymentId, status: 'pending' },
      data: {
        status: 'rejected',
        reviewedById: operator.userId,
        reviewedAt: new Date(),
        rejectReason: trimmedReason,
      },
    })
    if (changed.count !== 1) throw new BillingDomainError('PAYMENT_ALREADY_REVIEWED', 409)
    return payment
  })

  await recordReviewOutcome(result, operator, 'rejected')
  return { id: paymentId, status: 'rejected' as const, rejectReason: trimmedReason }
}
