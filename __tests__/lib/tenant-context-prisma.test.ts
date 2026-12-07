/** @jest-environment node */
import { PrismaClient } from '@prisma/client'
import { getEnforcedTenantId, runUnscoped, runWithTenantContext } from '@/lib/tenant-context'

// ใช้ Prisma client จริง (ไม่ต่อฐานข้อมูล) เพราะ PrismaPromise เริ่มทำงานตอนถูก await
// ซึ่ง mock ที่คืน Promise ธรรมดาจำลองไม่ได้
describe('tenant context with lazy Prisma promises', () => {
  let enforced: string | null | undefined

  const db = new PrismaClient({
    datasources: { db: { url: 'mysql://user:pass@127.0.0.1:1/unused' } },
  }).$extends({
    query: {
      $allModels: {
        async $allOperations() {
          enforced = getEnforcedTenantId()
          return null
        },
      },
    },
  })

  beforeEach(() => {
    enforced = undefined
  })

  it('does not enforce the tenant on a query returned from runUnscoped', async () => {
    await runWithTenantContext({ tenantId: 'tenant_a', userId: 'user_1' }, async () => {
      await runUnscoped('test', () => db.role.findFirst({}))
      expect(enforced).toBeNull()

      await db.role.findFirst({})
      expect(enforced).toBe('tenant_a')
    })
  })

  it('enforces the tenant on a query returned from runWithTenantContext', async () => {
    await runWithTenantContext({ tenantId: 'tenant_a', userId: 'user_1' }, () =>
      db.role.findFirst({})
    )
    expect(enforced).toBe('tenant_a')
  })
})
