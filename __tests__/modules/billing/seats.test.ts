import { assertSeatAvailable } from '@/modules/billing/seats'
import { PLAN_LIMITS } from '@/modules/billing/limits'
import { PLAN_LIMITS as GATE_LIMITS } from '@/lib/feature-gate'

const queryRaw = jest.fn()
const tx = { $queryRaw: queryRaw }

/** First query locks the tenant row, second counts its active members. */
function given(plan: string, members: number | bigint) {
  queryRaw.mockResolvedValueOnce([{ plan }]).mockResolvedValueOnce([{ members }])
}

const sqlOf = (call: number) => (queryRaw.mock.calls[call][0] as string[]).join('?')

describe('plan seat limit', () => {
  beforeEach(() => queryRaw.mockReset())

  it('allows a member while the plan still has a free seat', async () => {
    given('pro', BigInt(PLAN_LIMITS.pro.maxUsers - 1))
    await expect(assertSeatAvailable(tx, 'tenant-1')).resolves.toBeUndefined()
  })

  it('refuses a member once the plan is full', async () => {
    given('free', BigInt(PLAN_LIMITS.free.maxUsers))
    await expect(assertSeatAvailable(tx, 'tenant-1')).rejects.toMatchObject({
      code: 'PLAN_USER_LIMIT_REACHED',
      status: 403,
    })
  })

  it('never limits an unlimited plan', async () => {
    given('enterprise', BigInt(5_000))
    await expect(assertSeatAvailable(tx, 'tenant-1')).resolves.toBeUndefined()
  })

  it('holds an unknown plan to the free limit', async () => {
    given('legacy-gold', BigInt(PLAN_LIMITS.free.maxUsers))
    await expect(assertSeatAvailable(tx, 'tenant-1')).rejects.toMatchObject({
      code: 'PLAN_USER_LIMIT_REACHED',
    })
  })

  it('fails closed when usage cannot be read', async () => {
    queryRaw.mockRejectedValueOnce(new Error('connection lost'))
    await expect(assertSeatAvailable(tx, 'tenant-1')).rejects.toThrow('connection lost')
  })

  it('refuses a tenant that does not exist', async () => {
    queryRaw.mockResolvedValueOnce([])
    await expect(assertSeatAvailable(tx, 'missing')).rejects.toMatchObject({
      code: 'TENANT_NOT_FOUND',
    })
  })

  it('locks the tenant, then counts with a locking read so a waiting request sees the latest members', async () => {
    given('pro', BigInt(1))
    await assertSeatAvailable(tx, 'tenant-1')

    expect(sqlOf(0)).toMatch(/FROM `tenants`[\s\S]*FOR UPDATE/)
    expect(sqlOf(1)).toMatch(/FROM `users`[\s\S]*FOR UPDATE/)
    expect(queryRaw.mock.calls[0][1]).toBe('tenant-1')
    expect(queryRaw.mock.calls[1][1]).toBe('tenant-1')
  })
})

describe('plan limits have one source', () => {
  it.each(['free', 'pro', 'enterprise'] as const)(
    '%s gate numbers follow the billing limits',
    (plan) => {
      const asGate = (limit: number) => (limit === -1 ? Infinity : limit)
      expect(GATE_LIMITS[plan].max_users).toBe(asGate(PLAN_LIMITS[plan].maxUsers))
      expect(GATE_LIMITS[plan].max_projects).toBe(asGate(PLAN_LIMITS[plan].maxProjects))
    }
  )

  it.each(['en', 'th', 'ja'])('the %s billing page advertises the real limits', (locale) => {
    const { features } = jest.requireActual(`../../../messages/${locale}.json`).billingPage
    expect(features.freeUsers).toMatch(new RegExp(`(^|\\D)${PLAN_LIMITS.free.maxUsers}(\\D|$)`))
    expect(features.proUsers).toMatch(new RegExp(`(^|\\D)${PLAN_LIMITS.pro.maxUsers}(\\D|$)`))
    expect(features.freeProjects).toMatch(
      new RegExp(`(^|\\D)${PLAN_LIMITS.free.maxProjects}(\\D|$)`)
    )
    expect(features.proProjects).toMatch(new RegExp(`(^|\\D)${PLAN_LIMITS.pro.maxProjects}(\\D|$)`))
  })
})
