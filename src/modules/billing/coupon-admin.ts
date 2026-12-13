import { CreateAuditLog } from '@/lib/audit'
import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'
import type { CreateCouponInput, UpdateCouponInput } from './coupon.schema'
import { BillingDomainError } from './domain-error'

type Operator = { userId: string }

export async function listCoupons(pagination: { page: number; limit: number }) {
  const page = Number.isInteger(pagination.page) ? Math.max(1, pagination.page) : 1
  const limit = Number.isInteger(pagination.limit)
    ? Math.min(100, Math.max(1, pagination.limit))
    : 20
  const [items, total] = await Promise.all([
    prisma.coupon.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.coupon.count(),
  ])
  return { items, page, limit, total }
}

export async function createCoupon(input: CreateCouponInput, operator: Operator) {
  let coupon
  try {
    coupon = await prisma.coupon.create({ data: { id: GenerateId(), ...input } })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      throw new BillingDomainError('COUPON_CODE_TAKEN', 409)
    }
    throw error
  }
  await CreateAuditLog({
    action: 'BILLING_COUPON_CREATED',
    userId: operator.userId,
    entity: 'Coupon',
    entityId: coupon.id,
    metadata: input,
  })
  return coupon
}

export async function updateCoupon(id: string, changes: UpdateCouponInput, operator: Operator) {
  const newLimit = changes.maxRedemptions
  const updated = await prisma.coupon.updateMany({
    // The limit can never drop below what has already been used.
    where: { id, ...(newLimit != null ? { redemptionCount: { lte: newLimit } } : {}) },
    data: changes,
  })
  const coupon = await prisma.coupon.findUnique({ where: { id } })
  if (!coupon) throw new BillingDomainError('COUPON_NOT_FOUND', 404)
  if (updated.count !== 1) throw new BillingDomainError('COUPON_LIMIT_BELOW_USAGE', 409)

  await CreateAuditLog({
    action: 'BILLING_COUPON_UPDATED',
    userId: operator.userId,
    entity: 'Coupon',
    entityId: id,
    metadata: { code: coupon.code, changes },
  })
  return coupon
}
