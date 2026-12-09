import prisma from '@/lib/prisma'
import { nextInvoiceNumber } from '@/modules/billing/invoice-numbers'
import {
  getTenantInvoice,
  listTenantInvoices,
  upsertStripeInvoice,
} from '@/modules/billing/invoices'

jest.mock('@/lib/prisma', () => ({
  $transaction: jest.fn(),
  invoice: { findMany: jest.fn(), count: jest.fn(), findFirst: jest.fn() },
}))
jest.mock('@/modules/billing/invoice-numbers', () => ({ nextInvoiceNumber: jest.fn() }))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn(() => 'invoice-new') }))

const tx = { invoice: { findUnique: jest.fn(), upsert: jest.fn() } }

describe('tenant invoice queries', () => {
  beforeEach(() => jest.clearAllMocks())

  it('lists invoices only for the requested tenant with bounded pagination', async () => {
    ;(prisma.invoice.findMany as jest.Mock).mockResolvedValue([{ id: 'invoice-1', status: 'open' }])
    ;(prisma.invoice.count as jest.Mock).mockResolvedValue(1)

    const result = await listTenantInvoices('tenant-1', { page: 2, limit: 20 })

    expect(prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1' },
        orderBy: { createdAt: 'desc' },
        skip: 20,
        take: 20,
      })
    )
    expect(prisma.invoice.count).toHaveBeenCalledWith({ where: { tenantId: 'tenant-1' } })
    expect(result).toMatchObject({ page: 2, limit: 20, total: 1 })
  })

  it('returns printable detail only when the invoice belongs to the tenant', async () => {
    ;(prisma.invoice.findFirst as jest.Mock).mockResolvedValue({
      id: 'invoice-1',
      tenantId: 'tenant-1',
      number: 'INV-202612-000001',
      provider: 'manual',
      status: 'paid',
      plan: 'pro',
      currency: 'THB',
      subtotal: 49_000,
      discount: 0,
      total: 49_000,
      periodStart: new Date('2026-12-01T00:00:00.000Z'),
      periodEnd: new Date('2027-01-01T00:00:00.000Z'),
      paidAt: new Date('2026-12-01T01:00:00.000Z'),
      tenant: { name: 'Tenant One' },
      manualPayment: { status: 'approved', method: 'promptpay' },
    })

    const result = await getTenantInvoice('tenant-1', 'invoice-1')

    expect(prisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'invoice-1', tenantId: 'tenant-1' } })
    )
    expect(result).toMatchObject({
      number: 'INV-202612-000001',
      tenant: { name: 'Tenant One' },
      paymentMethod: 'promptpay',
      lines: [
        expect.objectContaining({
          description: 'pro subscription',
          unitAmount: 49_000,
          total: 49_000,
        }),
      ],
    })
  })
})

describe('Stripe invoice persistence', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma.$transaction as jest.Mock).mockImplementation((callback) => callback(tx))
    tx.invoice.findUnique.mockResolvedValue(null)
    ;(nextInvoiceNumber as jest.Mock).mockResolvedValue('INV-202612-000001')
    tx.invoice.upsert.mockResolvedValue({ id: 'invoice-stripe', number: 'INV-202612-000001' })
  })

  it('upserts paid Stripe invoice data idempotently by Stripe invoice ID', async () => {
    tx.invoice.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'invoice-stripe', number: 'INV-202612-000001' })
    const input = {
      stripeInvoiceId: 'in_123',
      tenantId: 'tenant-1',
      plan: 'pro',
      currency: 'usd',
      subtotal: 5_000,
      discount: 500,
      total: 4_500,
      periodStart: new Date('2026-12-01T00:00:00.000Z'),
      periodEnd: new Date('2027-01-01T00:00:00.000Z'),
      paidAt: new Date('2026-12-01T00:01:00.000Z'),
    }

    await upsertStripeInvoice(input)
    await upsertStripeInvoice(input)

    expect(tx.invoice.upsert).toHaveBeenCalledTimes(2)
    expect(tx.invoice.upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { stripeInvoiceId: 'in_123' },
        create: expect.objectContaining({
          provider: 'stripe',
          status: 'paid',
          currency: 'USD',
          subtotal: 5_000,
          discount: 500,
          total: 4_500,
          stripeInvoiceId: 'in_123',
        }),
      })
    )
    expect(tx.invoice.upsert.mock.calls[1][0].where).toEqual({ stripeInvoiceId: 'in_123' })
    expect(tx.invoice.upsert.mock.calls[1][0].update).not.toHaveProperty('number')
    expect(nextInvoiceNumber).toHaveBeenCalledTimes(1)
  })
})
