import { getMonthlyPriceSatang } from '@/modules/billing/plans'
import { PLAN_LIMITS } from '@/modules/billing/limits'

describe('billing plan catalog', () => {
  it('returns monthly THB prices as integer satang for paid plans', () => {
    expect(getMonthlyPriceSatang('pro')).toBe(49_000)
    expect(getMonthlyPriceSatang('enterprise')).toBe(199_000)
  })

  it('does not assign a price to the free plan', () => {
    expect(getMonthlyPriceSatang('free')).toBeNull()
  })

  it('keeps the existing plan limits as the catalog limits', () => {
    expect(PLAN_LIMITS.pro.maxUsers).toBe(10)
    expect(PLAN_LIMITS.enterprise.maxProjects).toBe(-1)
  })
})
