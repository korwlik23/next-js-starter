import { createCouponSchema, updateCouponSchema } from '@/modules/billing/coupon.schema'
import { discountFor } from '@/modules/billing/coupons'

describe('coupon input', () => {
  it('normalises the code and defaults to no restrictions', () => {
    expect(createCouponSchema.parse({ code: ' new-year ', percentOff: 20 })).toEqual({
      code: 'NEW-YEAR',
      percentOff: 20,
      plan: null,
      maxRedemptions: null,
      expiresAt: null,
    })
  })

  it.each([
    ['both discounts', { code: 'ABC', percentOff: 10, amountOffSatang: 100 }],
    ['no discount', { code: 'ABC' }],
    ['more than 100 percent', { code: 'ABC', percentOff: 101 }],
    ['zero percent', { code: 'ABC', percentOff: 0 }],
    ['fractional satang', { code: 'ABC', amountOffSatang: 1.5 }],
    ['unsafe characters', { code: 'A B_C', percentOff: 10 }],
    ['an unknown field', { code: 'ABC', percentOff: 10, redemptionCount: 0 }],
  ])('refuses %s', (_name, input) => {
    expect(createCouponSchema.safeParse(input).success).toBe(false)
  })

  it('refuses an update that changes nothing or touches the discount', () => {
    expect(updateCouponSchema.safeParse({}).success).toBe(false)
    expect(updateCouponSchema.safeParse({ percentOff: 100 }).success).toBe(false)
  })
})

describe('discountFor', () => {
  it('rounds down to whole satang and never exceeds the price', () => {
    expect(discountFor({ percentOff: 33, amountOffSatang: null }, 49_001)).toBe(16_170)
    expect(discountFor({ percentOff: null, amountOffSatang: 60_000 }, 49_000)).toBe(49_000)
    expect(discountFor({ percentOff: 100, amountOffSatang: null }, 49_000)).toBe(49_000)
  })
})
