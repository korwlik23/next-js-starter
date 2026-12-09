import { applyTenantScope } from '@/lib/tenant-scope'

describe('billing tenant isolation', () => {
  it.each(['Invoice', 'ManualPayment'])('scopes %s unique reads and writes', (model) => {
    expect(
      applyTenantScope({
        model,
        operation: 'findUnique',
        args: { where: { id: 'record-1' } },
        tenantId: 'tenant-1',
      })
    ).toMatchObject({ where: { id: 'record-1', tenantId: 'tenant-1' } })

    expect(
      applyTenantScope({
        model,
        operation: 'create',
        args: { data: { id: 'record-2' } },
        tenantId: 'tenant-1',
      })
    ).toMatchObject({ data: { id: 'record-2', tenantId: 'tenant-1' } })
  })
})
