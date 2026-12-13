export interface Coupon {
  id: string
  code: string
  percentOff: number | null
  amountOffSatang: number | null
  plan: 'pro' | 'enterprise' | null
  maxRedemptions: number | null
  redemptionCount: number
  expiresAt: string | null
  active: boolean
}

export interface NewCoupon {
  code: string
  percentOff?: number
  amountOffSatang?: number
  plan: 'pro' | 'enterprise' | null
  maxRedemptions: number | null
  expiresAt: string | null
}
