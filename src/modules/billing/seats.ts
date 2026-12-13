import { BillingDomainError } from './domain-error'
import { canInviteMoreUsers, PLAN_LIMITS, type PlanType } from './limits'

type RawQueryClient = {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<unknown>
}

function toPlanType(plan: string): PlanType {
  // An unrecognised plan gets the smallest allowance rather than no limit.
  return Object.hasOwn(PLAN_LIMITS, plan) ? (plan as PlanType) : 'free'
}

/**
 * Throws PLAN_USER_LIMIT_REACHED unless the tenant may take one more active member.
 * Call it inside the transaction that adds the member, before the write.
 *
 * Locking the tenant row makes concurrent joins take turns. The count must be a locking
 * read too: under REPEATABLE READ a plain SELECT would reuse this transaction's earlier
 * snapshot and miss the member the previous holder of the lock just added.
 */
export async function assertSeatAvailable(tx: RawQueryClient, tenantId: string): Promise<void> {
  const [tenant] = (await tx.$queryRaw`
    SELECT \`plan\` FROM \`tenants\` WHERE \`id\` = ${tenantId} FOR UPDATE`) as { plan: string }[]
  if (!tenant) throw new BillingDomainError('TENANT_NOT_FOUND', 404)

  const [usage] = (await tx.$queryRaw`
    SELECT COUNT(*) AS members FROM \`users\`
    WHERE \`tenantId\` = ${tenantId} AND \`isActive\` = 1 AND \`deletedAt\` IS NULL
    FOR UPDATE`) as { members: bigint | number }[]

  if (!canInviteMoreUsers(toPlanType(tenant.plan), Number(usage.members))) {
    throw new BillingDomainError('PLAN_USER_LIMIT_REACHED', 403)
  }
}
