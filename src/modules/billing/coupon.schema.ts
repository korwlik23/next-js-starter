import { z } from 'zod'

const maxRedemptions = z.number().int().min(1).max(1_000_000).nullable()
const expiresAt = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .nullable()

export const createCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{3,32}$/),
    percentOff: z.number().int().min(1).max(100).optional(),
    amountOffSatang: z.number().int().min(1).max(100_000_000).optional(),
    /** Restricts the coupon to one paid plan; null allows every paid plan. */
    plan: z.enum(['pro', 'enterprise']).nullable().default(null),
    maxRedemptions: maxRedemptions.default(null),
    expiresAt: expiresAt.default(null),
  })
  .strict()
  .refine(
    (coupon) => (coupon.percentOff === undefined) !== (coupon.amountOffSatang === undefined),
    { message: 'Set either percentOff or amountOffSatang', path: ['percentOff'] }
  )

export const updateCouponSchema = z
  .object({
    active: z.boolean().optional(),
    maxRedemptions: maxRedemptions.optional(),
    expiresAt: expiresAt.optional(),
  })
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, { message: 'Nothing to change' })

export type CreateCouponInput = z.infer<typeof createCouponSchema>
export type UpdateCouponInput = z.infer<typeof updateCouponSchema>
