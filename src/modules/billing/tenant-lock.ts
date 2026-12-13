import { BillingDomainError } from './domain-error'

export type RawQueryClient = {
  $queryRaw(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<unknown>
}

/**
 * Serialises billing and membership changes of one tenant. Make it the first statement of
 * the transaction: every caller then locks in the same order, and later plain reads take
 * their snapshot only after the previous holder has committed.
 */
export async function lockTenant(tx: RawQueryClient, tenantId: string): Promise<{ plan: string }> {
  const [tenant] = (await tx.$queryRaw`
    SELECT \`plan\` FROM \`tenants\` WHERE \`id\` = ${tenantId} FOR UPDATE`) as { plan: string }[]
  if (!tenant) throw new BillingDomainError('TENANT_NOT_FOUND', 404)
  return tenant
}
