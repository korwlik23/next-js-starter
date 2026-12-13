import type { Prisma } from '@prisma/client'
import { GenerateId } from '@/lib/ulid'
import { BillingDomainError } from './domain-error'

type Transaction = Pick<
  Prisma.TransactionClient,
  'coupon' | 'couponRedemption' | 'invoice' | '$executeRaw'
>

export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase()
}

/** Discount in satang, rounded down and never above the subtotal. */
export function discountFor(
  coupon: { percentOff: number | null; amountOffSatang: number | null },
  subtotal: number
): number {
  const discount = coupon.percentOff
    ? Math.floor((subtotal * coupon.percentOff) / 100)
    : (coupon.amountOffSatang ?? 0)
  return Math.min(subtotal, Math.max(0, discount))
}

/**
 * Puts a coupon on an open invoice, replacing an earlier one. Nothing is counted here: the
 * use is recorded by redeemCoupon when the invoice is paid. The caller holds the tenant lock.
 */
export async function applyCoupon<
  Invoice extends {
    id: string
    tenantId: string
    plan: string
    subtotal: number
    manualPayment: { status: string } | null
  },
>(tx: Transaction, invoice: Invoice, rawCode: string, now: Date) {
  // The customer already transferred the amount shown on the slip under review.
  if (invoice.manualPayment?.status === 'pending') {
    throw new BillingDomainError('INVOICE_UNDER_REVIEW', 409)
  }

  const coupon = await tx.coupon.findUnique({ where: { code: normalizeCouponCode(rawCode) } })
  if (!coupon || !coupon.active) throw new BillingDomainError('COUPON_INVALID', 400)
  if (coupon.expiresAt && coupon.expiresAt <= now) {
    throw new BillingDomainError('COUPON_EXPIRED', 400)
  }
  if (coupon.maxRedemptions !== null && coupon.redemptionCount >= coupon.maxRedemptions) {
    throw new BillingDomainError('COUPON_EXHAUSTED', 400)
  }
  if (coupon.plan && coupon.plan !== invoice.plan) {
    throw new BillingDomainError('COUPON_NOT_APPLICABLE', 400)
  }
  await assertNotRedeemed(tx, coupon.id, invoice.tenantId, 400)

  const discount = discountFor(coupon, invoice.subtotal)
  const fields = { discount, couponCode: coupon.code, total: invoice.subtotal - discount }
  await tx.invoice.update({ where: { id: invoice.id }, data: fields })
  return { ...invoice, ...fields }
}

/**
 * Checks the coupon already on a reopened invoice again, so an unpaid invoice does not keep
 * a discount that has since expired, been used up or been stopped. An invoice whose slip is
 * under review keeps the amount the customer transferred.
 */
export async function refreshCoupon<
  Invoice extends Parameters<typeof applyCoupon>[1] & { couponCode: string | null },
>(tx: Transaction, invoice: Invoice, now: Date) {
  if (!invoice.couponCode || invoice.manualPayment?.status === 'pending') return invoice
  try {
    return await applyCoupon(tx, invoice, invoice.couponCode, now)
  } catch (error) {
    if (!(error instanceof BillingDomainError)) throw error
    const fields = { discount: 0, couponCode: null, total: invoice.subtotal }
    await tx.invoice.update({ where: { id: invoice.id }, data: fields })
    return { ...invoice, ...fields }
  }
}

/**
 * Records the use of the invoice's coupon in the transaction that marks it paid. The
 * conditional update keeps maxRedemptions exact when several tenants pay at once. Expiry is
 * not checked again: the customer already paid the discounted amount they were shown.
 */
export async function redeemCoupon(
  tx: Transaction,
  invoice: { id: string; tenantId: string; couponCode?: string | null }
): Promise<void> {
  if (!invoice.couponCode) return
  const coupon = await tx.coupon.findUnique({ where: { code: invoice.couponCode } })
  if (!coupon) throw new BillingDomainError('COUPON_INVALID', 409)
  await assertNotRedeemed(tx, coupon.id, invoice.tenantId, 409)

  const counted = await tx.$executeRaw`
    UPDATE \`coupons\` SET \`redemptionCount\` = \`redemptionCount\` + 1
    WHERE \`id\` = ${coupon.id}
      AND (\`maxRedemptions\` IS NULL OR \`redemptionCount\` < \`maxRedemptions\`)`
  if (counted !== 1) throw new BillingDomainError('COUPON_EXHAUSTED', 409)

  await tx.couponRedemption.create({
    data: {
      id: GenerateId(),
      couponId: coupon.id,
      tenantId: invoice.tenantId,
      invoiceId: invoice.id,
    },
  })
}

async function assertNotRedeemed(
  tx: Transaction,
  couponId: string,
  tenantId: string,
  status: number
) {
  const used = await tx.couponRedemption.findFirst({
    where: { couponId, tenantId },
    select: { id: true },
  })
  if (used) throw new BillingDomainError('COUPON_ALREADY_USED', status)
}
