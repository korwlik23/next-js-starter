import { PLAN_LIMITS } from './limits'

export type BillingPlan = 'free' | 'pro' | 'enterprise'
export type PaidPlan = Exclude<BillingPlan, 'free'>

export const PAID_PLANS = {
  pro: { currency: 'THB', monthlyPriceSatang: 49_000, limits: PLAN_LIMITS.pro },
  enterprise: { currency: 'THB', monthlyPriceSatang: 199_000, limits: PLAN_LIMITS.enterprise },
} as const

export function getMonthlyPriceSatang(plan: BillingPlan): number | null {
  return plan === 'free' ? null : PAID_PLANS[plan].monthlyPriceSatang
}

export function isPaidPlan(plan: string): plan is PaidPlan {
  return plan === 'pro' || plan === 'enterprise'
}
