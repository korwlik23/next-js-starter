import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { NotificationService } from '@/modules/notification/service'
import { approvePayment, listPayments, rejectPayment } from '@/modules/billing/operator'

jest.mock('@/lib/prisma', () => ({
  $transaction: jest.fn(),
  manualPayment: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
}))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn(() => 'notification-1') }))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn() }))
jest.mock('@/modules/notification/service', () => ({
  NotificationService: { notifyTenantBillingManage: jest.fn() },
}))

const tx = {
  $queryRaw: jest.fn(),
  manualPayment: { findFirst: jest.fn(), updateMany: jest.fn() },
  invoice: { update: jest.fn() },
  subscription: { upsert: jest.fn(), findUnique: jest.fn() },
  tenant: { update: jest.fn() },
}

const pendingPayment = {
  id: 'payment-1',
  tenantId: 'tenant-1',
  invoiceId: 'invoice-1',
  amount: 49_000,
  status: 'pending',
  invoice: {
    id: 'invoice-1',
    tenantId: 'tenant-1',
    provider: 'manual',
    status: 'open',
    plan: 'pro',
    periodStart: new Date('2026-12-09T00:00:00.000Z'),
    periodEnd: new Date('2027-01-09T00:00:00.000Z'),
  },
}

describe('platform payment review', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers({ now: Date.parse('2026-12-09T00:00:00.000Z') })
    tx.$queryRaw.mockResolvedValue([{ plan: 'free' }])
    ;(prisma.manualPayment.findFirst as jest.Mock).mockResolvedValue({ tenantId: 'tenant-1' })
    ;(prisma.$transaction as jest.Mock).mockImplementation((callback) => callback(tx))
    tx.manualPayment.findFirst.mockResolvedValue(pendingPayment)
    tx.manualPayment.updateMany.mockResolvedValue({ count: 1 })
    tx.invoice.update.mockResolvedValue({})
    tx.subscription.upsert.mockResolvedValue({})
    tx.subscription.findUnique.mockResolvedValue(null)
    tx.tenant.update.mockResolvedValue({})
  })

  afterEach(() => jest.useRealTimers())

  it('approves atomically, activates manual subscription for invoice dates, and notifies after commit', async () => {
    await approvePayment('payment-1', { userId: 'operator-1', tenantId: null })

    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.manualPayment.findFirst.mock.invocationCallOrder[0]
    )
    expect(tx.manualPayment.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-1', status: 'pending' },
      data: expect.objectContaining({ status: 'approved', reviewedById: 'operator-1' }),
    })
    expect(tx.invoice.update).toHaveBeenCalledWith({
      where: { id: 'invoice-1' },
      data: expect.objectContaining({ status: 'paid', openManualKey: null }),
    })
    expect(tx.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1' },
        create: expect.objectContaining({
          provider: 'manual',
          plan: 'pro',
          status: 'active',
          currentPeriodStart: pendingPayment.invoice.periodStart,
          currentPeriodEnd: pendingPayment.invoice.periodEnd,
          cancelAtPeriodEnd: false,
        }),
        update: expect.objectContaining({ provider: 'manual', plan: 'pro', status: 'active' }),
      })
    )
    expect(tx.tenant.update).toHaveBeenCalledWith({
      where: { id: 'tenant-1' },
      data: { plan: 'pro' },
    })
    expect(CreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BILLING_MANUAL_PAYMENT_APPROVED', userId: 'operator-1' })
    )
    expect(NotificationService.notifyTenantBillingManage).toHaveBeenCalledWith(
      'tenant-1',
      expect.objectContaining({ status: 'approved' })
    )
  })

  it('allows only one concurrent approval and rejects a second review', async () => {
    tx.manualPayment.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })

    const results = await Promise.allSettled([
      approvePayment('payment-1', { userId: 'operator-1', tenantId: null }),
      approvePayment('payment-1', { userId: 'operator-2', tenantId: null }),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect(tx.invoice.update).toHaveBeenCalledTimes(1)
    expect(tx.subscription.upsert).toHaveBeenCalledTimes(1)
  })

  it('refuses to replace a live Stripe subscription and leaves everything pending', async () => {
    tx.subscription.findUnique.mockResolvedValue({
      provider: 'stripe',
      status: 'active',
      stripeSubscriptionId: 'sub_123',
    })

    await expect(
      approvePayment('payment-1', { userId: 'operator-1', tenantId: null })
    ).rejects.toMatchObject({ code: 'SUBSCRIPTION_MANAGED_BY_STRIPE', status: 409 })

    expect(tx.manualPayment.updateMany).not.toHaveBeenCalled()
    expect(tx.invoice.update).not.toHaveBeenCalled()
    expect(tx.subscription.upsert).not.toHaveBeenCalled()
  })

  it('does not approve the same payment a second time', async () => {
    tx.manualPayment.findFirst
      .mockResolvedValueOnce(pendingPayment)
      .mockResolvedValueOnce({ ...pendingPayment, status: 'approved' })

    await approvePayment('payment-1', { userId: 'operator-1', tenantId: null })
    await expect(
      approvePayment('payment-1', { userId: 'operator-2', tenantId: null })
    ).rejects.toMatchObject({ code: 'PAYMENT_ALREADY_REVIEWED', status: 409 })

    expect(tx.manualPayment.updateMany).toHaveBeenCalledTimes(1)
    expect(tx.invoice.update).toHaveBeenCalledTimes(1)
  })

  it('prevents a platform operator from approving a tenant payment for their own tenant', async () => {
    await expect(
      approvePayment('payment-1', { userId: 'tenant-operator', tenantId: 'tenant-1' })
    ).rejects.toMatchObject({ code: 'PLATFORM_OPERATOR_CANNOT_REVIEW_OWN_TENANT', status: 403 })
    expect(tx.manualPayment.updateMany).not.toHaveBeenCalled()
  })

  it('rejects a pending payment while leaving its invoice open', async () => {
    await rejectPayment('payment-1', 'Unreadable slip', { userId: 'operator-1', tenantId: null })

    expect(tx.manualPayment.updateMany).toHaveBeenCalledWith({
      where: { id: 'payment-1', status: 'pending' },
      data: expect.objectContaining({ status: 'rejected', rejectReason: 'Unreadable slip' }),
    })
    expect(tx.invoice.update).not.toHaveBeenCalled()
    expect(CreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BILLING_MANUAL_PAYMENT_REJECTED' })
    )
    expect(NotificationService.notifyTenantBillingManage).toHaveBeenCalledWith(
      'tenant-1',
      expect.objectContaining({ status: 'rejected' })
    )
  })

  it('validates rejection reasons from one to five hundred characters', async () => {
    await expect(
      rejectPayment('payment-1', '', { userId: 'operator-1', tenantId: null })
    ).rejects.toMatchObject({
      code: 'INVALID_REJECTION_REASON',
      status: 400,
    })
  })

  it('lists payments by status newest first with tenant and invoice display data', async () => {
    ;(prisma.manualPayment.findMany as jest.Mock).mockResolvedValue([{ id: 'payment-1' }])
    ;(prisma.manualPayment.count as jest.Mock).mockResolvedValue(1)

    const result = await listPayments('pending', { page: 1, limit: 20 })

    expect(prisma.manualPayment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'pending' },
        orderBy: { createdAt: 'desc' },
        include: expect.objectContaining({ tenant: true, invoice: true }),
      })
    )
    expect(result).toMatchObject({ total: 1, page: 1, limit: 20 })
  })
})
