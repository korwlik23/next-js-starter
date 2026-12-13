/**
 * Coupons, approval and dunning against a real database, because locks, conditional updates
 * and unique keys cannot be proven with mocks. Skipped unless BILLING_TEST_DATABASE_URL names
 * a throwaway, migrated database whose name contains "test":
 *
 *   DATABASE_URL=$BILLING_TEST_DATABASE_URL npx prisma migrate deploy
 *   BILLING_TEST_DATABASE_URL=mysql://… npx jest __tests__/integration/billing-database.test.ts
 *
 * @jest-environment node
 */
import { randomUUID } from 'node:crypto'

const url = process.env.BILLING_TEST_DATABASE_URL
if (url) {
  if (!new URL(url).pathname.includes('test')) throw new Error('Refusing a non-test database')
  process.env.DATABASE_URL = url
}
process.env.PROMPTPAY_ID = '0812345678'

const run = url ? describe : describe.skip

run('billing against a real database', () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const prisma = url ? require('@/lib/prisma').default : null
  const { createManualCheckout } = require('@/modules/billing/manual-payments')
  const { approvePayment } = require('@/modules/billing/operator')
  const { runBillingDunning } = require('@/modules/billing/dunning')
  const { runUnscoped } = require('@/lib/tenant-context')
  /* eslint-enable @typescript-eslint/no-require-imports */

  const operator = { userId: randomUUID(), tenantId: null }
  const day = 86_400_000
  const unscoped = <T>(work: () => Promise<T>): Promise<T> => runUnscoped('billing test', work)

  async function createTenant(subscription?: object) {
    const id = randomUUID()
    const roleId = randomUUID()
    const userId = randomUUID()
    await prisma.tenant.create({
      data: { id, name: id, slug: id, plan: subscription ? 'pro' : 'free' },
    })
    const permission = await prisma.permission.upsert({
      where: { name: 'billing.manage' },
      create: { id: randomUUID(), name: 'billing.manage', module: 'billing', action: 'manage' },
      update: {},
    })
    await prisma.role.create({ data: { id: roleId, name: roleId, tenantId: id } })
    await prisma.rolePermission.create({ data: { roleId, permissionId: permission.id } })
    await prisma.user.create({
      data: { id: userId, tenantId: id, email: `${id}@example.test`, name: 'Owner', password: 'x' },
    })
    await prisma.userRole.create({ data: { userId, roleId } })
    if (subscription) {
      await prisma.subscription.create({
        data: {
          id: randomUUID(),
          tenantId: id,
          provider: 'manual',
          plan: 'pro',
          status: 'active',
          ...subscription,
        },
      })
    }
    return { id, userId }
  }

  async function createCoupon(data: object) {
    return prisma.coupon.create({
      data: { id: randomUUID(), code: randomUUID().slice(0, 18).toUpperCase(), ...data },
    })
  }

  async function submitSlip(
    tenant: { id: string; userId: string },
    invoice: { id: string; total: number }
  ) {
    const fileId = randomUUID()
    await prisma.uploadedFile.create({
      data: {
        id: fileId,
        tenantId: tenant.id,
        userId: tenant.userId,
        name: 'slip.png',
        mimeType: 'image/png',
        size: 1,
        disk: 'local',
        visibility: 'private',
        storageKey: fileId,
      },
    })
    const payment = await prisma.manualPayment.create({
      data: {
        id: randomUUID(),
        tenantId: tenant.id,
        invoiceId: invoice.id,
        method: 'promptpay',
        amount: invoice.total,
        slipFileId: fileId,
        status: 'pending',
        submittedById: tenant.userId,
      },
    })
    return payment.id as string
  }

  const state = (tenantId: string) =>
    unscoped(async () => ({
      tenant: await prisma.tenant.findUnique({ where: { id: tenantId } }),
      subscription: await prisma.subscription.findUnique({ where: { tenantId } }),
      invoices: await prisma.invoice.findMany({ where: { tenantId }, orderBy: { number: 'asc' } }),
      notices: await prisma.notification.count({ where: { user: { tenantId } } }),
    }))

  beforeAll(() =>
    unscoped(() =>
      prisma.user.create({
        data: {
          id: operator.userId,
          email: `${operator.userId}@example.test`,
          name: 'Operator',
          password: 'x',
          isPlatformOperator: true,
        },
      })
    )
  )
  afterAll(() => prisma.$disconnect())

  it('counts a limited coupon exactly when two tenants are approved at once', () =>
    unscoped(async () => {
      const coupon = await createCoupon({ percentOff: 10, maxRedemptions: 1 })
      const payments: string[] = []
      for (let index = 0; index < 2; index++) {
        const tenant = await createTenant()
        const { invoice } = await createManualCheckout(tenant.id, 'pro', coupon.code.toLowerCase())
        expect(invoice.total).toBe(44_100)
        payments.push(await submitSlip(tenant, invoice))
      }

      const results = await Promise.allSettled(payments.map((id) => approvePayment(id, operator)))

      expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
      const refused = results.find(({ status }) => status === 'rejected') as PromiseRejectedResult
      expect(refused.reason).toMatchObject({ code: 'COUPON_EXHAUSTED', status: 409 })
      const after = await prisma.coupon.findUnique({ where: { id: coupon.id } })
      expect(after.redemptionCount).toBe(1)
      expect(await prisma.couponRedemption.count({ where: { couponId: coupon.id } })).toBe(1)
      // The refused approval changed nothing and can still be reviewed.
      expect(
        await prisma.manualPayment.count({ where: { id: { in: payments }, status: 'pending' } })
      ).toBe(1)
    }))

  it('activates the plan at once for a 100% coupon, and only once per tenant', () =>
    unscoped(async () => {
      const coupon = await createCoupon({ percentOff: 100 })
      const tenant = await createTenant()

      const checkouts = await Promise.allSettled([
        createManualCheckout(tenant.id, 'pro', coupon.code),
        createManualCheckout(tenant.id, 'pro', coupon.code),
      ])

      const done = checkouts.filter(({ status }) => status === 'fulfilled')
      expect(done).toHaveLength(1)
      expect((done[0] as PromiseFulfilledResult<any>).value).toMatchObject({
        promptpay: null,
        invoice: { status: 'paid', total: 0 },
      })
      const after = await state(tenant.id)
      expect(after.tenant.plan).toBe('pro')
      expect(after.subscription).toMatchObject({ provider: 'manual', status: 'active' })
    }))

  it('refuses coupons that cannot be used and keeps the list price', () =>
    unscoped(async () => {
      const tenant = await createTenant()
      const past = new Date(Date.now() - day)
      const cases: [object, string][] = [
        [{ percentOff: 10, active: false }, 'COUPON_INVALID'],
        [{ percentOff: 10, expiresAt: past }, 'COUPON_EXPIRED'],
        [{ percentOff: 10, maxRedemptions: 1, redemptionCount: 1 }, 'COUPON_EXHAUSTED'],
        [{ percentOff: 10, plan: 'enterprise' }, 'COUPON_NOT_APPLICABLE'],
      ]
      for (const [data, code] of cases) {
        const coupon = await createCoupon(data)
        await expect(createManualCheckout(tenant.id, 'pro', coupon.code)).rejects.toMatchObject({
          code,
          status: 400,
        })
      }
      const { invoice } = await createManualCheckout(tenant.id, 'pro')
      expect(invoice).toMatchObject({ total: 49_000, discount: 0 })
    }))

  it('drops a discount that stopped being valid when the checkout is reopened', () =>
    unscoped(async () => {
      const coupon = await createCoupon({ amountOffSatang: 9_000 })
      const tenant = await createTenant()
      expect((await createManualCheckout(tenant.id, 'pro', coupon.code)).promptpay.amount).toBe(
        40_000
      )
      expect((await createManualCheckout(tenant.id, 'pro')).promptpay.amount).toBe(40_000)

      await prisma.coupon.update({ where: { id: coupon.id }, data: { active: false } })
      const reopened = await createManualCheckout(tenant.id, 'pro')
      expect(reopened.promptpay.amount).toBe(49_000)
      expect(reopened.invoice.couponCode).toBeNull()
    }))

  it('voids the other plan, but not while its slip is under review', () =>
    unscoped(async () => {
      const tenant = await createTenant()
      const pro = await createManualCheckout(tenant.id, 'pro')
      const enterprise = await createManualCheckout(tenant.id, 'enterprise')
      const { invoices } = await state(tenant.id)
      expect(invoices.find((row: any) => row.id === pro.invoice.id).status).toBe('void')

      await submitSlip(tenant, enterprise.invoice)
      await expect(createManualCheckout(tenant.id, 'pro')).rejects.toMatchObject({
        code: 'INVOICE_UNDER_REVIEW',
        status: 409,
      })
      const coupon = await createCoupon({ percentOff: 10 })
      await expect(
        createManualCheckout(tenant.id, 'enterprise', coupon.code)
      ).rejects.toMatchObject({ code: 'INVOICE_UNDER_REVIEW' })
    }))

  it('walks an unpaid plan through reminder, grace and downgrade, each exactly once', async () => {
    const end = new Date(Date.now() + 5 * day)
    const tenant = await unscoped(() => createTenant({ currentPeriodEnd: end }))

    await runBillingDunning()
    await runBillingDunning()
    let now = await state(tenant.id)
    expect(now.invoices).toHaveLength(1)
    expect(now.invoices[0].periodStart).toEqual(end)
    expect(now.notices).toBe(1)

    const lapsed = new Date(end.getTime() + day)
    await runBillingDunning(lapsed)
    await runBillingDunning(new Date(lapsed.getTime() + 6 * day))
    now = await state(tenant.id)
    expect(now.subscription).toMatchObject({
      status: 'past_due',
      plan: 'pro',
      graceEndsAt: new Date(lapsed.getTime() + 7 * day),
    })
    expect(now.tenant.plan).toBe('pro')
    expect(now.notices).toBe(2)

    const over = new Date(lapsed.getTime() + 7 * day)
    await Promise.all([runBillingDunning(over), runBillingDunning(over)])
    now = await state(tenant.id)
    expect(now.subscription).toMatchObject({ status: 'canceled', plan: 'free', graceEndsAt: null })
    expect(now.tenant.plan).toBe('free')
    expect(now.notices).toBe(3)
    expect(now.invoices).toEqual([expect.objectContaining({ status: 'open' })])
    expect(await unscoped(() => prisma.user.count({ where: { tenantId: tenant.id } }))).toBe(1)
  })

  it('reminds once about an invoice left open by an earlier checkout', async () => {
    const tenant = await unscoped(() =>
      createTenant({ currentPeriodEnd: new Date(Date.now() + 5 * day) })
    )
    await unscoped(() => createManualCheckout(tenant.id, 'pro'))
    await runBillingDunning()
    await runBillingDunning()
    const after = await state(tenant.id)
    expect(after.invoices).toHaveLength(1)
    expect(after.notices).toBe(1)
  })

  it('never downgrades while a slip waits, then approval restores the plan', async () => {
    const end = new Date(Date.now() - 8 * day)
    const tenant = await unscoped(() =>
      createTenant({
        status: 'past_due',
        currentPeriodEnd: end,
        graceEndsAt: new Date(Date.now() - day),
      })
    )
    const paymentId = await unscoped(async () => {
      const { invoice } = await createManualCheckout(tenant.id, 'pro')
      return submitSlip(tenant, invoice)
    })

    await runBillingDunning()
    expect((await state(tenant.id)).tenant.plan).toBe('pro')

    await unscoped(() => approvePayment(paymentId, operator))
    const after = await state(tenant.id)
    expect(after.subscription).toMatchObject({
      status: 'active',
      graceEndsAt: null,
      currentPeriodStart: end,
    })
    expect(after.invoices[0]).toMatchObject({ status: 'paid', periodStart: end })
  })

  it('leaves Stripe subscriptions alone, and everyone when PromptPay is not configured', async () => {
    const ended = { currentPeriodEnd: new Date(Date.now() - day) }
    const stripe = await unscoped(() =>
      createTenant({ ...ended, provider: 'stripe', stripeSubscriptionId: randomUUID() })
    )
    await runBillingDunning()
    expect((await state(stripe.id)).subscription.status).toBe('active')

    const manual = await unscoped(() => createTenant(ended))
    const promptPayId = process.env.PROMPTPAY_ID
    delete process.env.PROMPTPAY_ID
    expect(await runBillingDunning()).toMatchObject({ skipped: true })
    process.env.PROMPTPAY_ID = promptPayId
    expect((await state(manual.id)).subscription.status).toBe('active')
  })
})
