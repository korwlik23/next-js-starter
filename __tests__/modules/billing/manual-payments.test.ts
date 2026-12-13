import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'
import { DeleteStorageObject, PutStorageObject } from '@/lib/storage'
import { nextInvoiceNumber } from '@/modules/billing/invoice-numbers'
import { toPromptPayQrDataUrl } from '@/modules/billing/promptpay'
import { createManualCheckout, submitPaymentSlip } from '@/modules/billing/manual-payments'
import { BillingDomainError } from '@/modules/billing/domain-error'

jest.mock('@/lib/prisma', () => ({
  $transaction: jest.fn(),
  subscription: { findUnique: jest.fn() },
  invoice: { findFirst: jest.fn() },
}))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn() }))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn() }))
jest.mock('@/lib/storage', () => ({ PutStorageObject: jest.fn(), DeleteStorageObject: jest.fn() }))
jest.mock('@/modules/billing/invoice-numbers', () => ({ nextInvoiceNumber: jest.fn() }))
jest.mock('@/modules/billing/promptpay', () => ({
  buildPromptPayPayload: jest.fn(() => 'promptpay-payload'),
  toPromptPayQrDataUrl: jest.fn(),
}))

const tx = {
  $queryRaw: jest.fn(),
  subscription: { findUnique: jest.fn() },
  invoice: { findFirst: jest.fn(), findMany: jest.fn(), upsert: jest.fn() },
  uploadedFile: { create: jest.fn() },
  manualPayment: { create: jest.fn(), updateMany: jest.fn() },
}

const invoice = {
  id: 'invoice-1',
  tenantId: 'tenant-1',
  number: 'INV-202612-000001',
  provider: 'manual',
  status: 'open',
  plan: 'pro',
  currency: 'THB',
  subtotal: 49_000,
  discount: 0,
  total: 49_000,
  periodStart: new Date('2026-12-09T00:00:00.000Z'),
  periodEnd: new Date('2027-01-09T00:00:00.000Z'),
  createdAt: new Date('2026-12-09T00:00:00.000Z'),
}

const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pngFile = {
  name: 'receipt.png',
  type: 'image/png',
  size: pngBytes.byteLength,
  arrayBuffer: async () => pngBytes.buffer,
} as File

describe('manual billing checkout', () => {
  const originalPromptPayId = process.env.PROMPTPAY_ID
  const originalAccountName = process.env.PROMPTPAY_ACCOUNT_NAME

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.PROMPTPAY_ID = '0812345678'
    process.env.PROMPTPAY_ACCOUNT_NAME = 'Starter Billing'
    ;(prisma.$transaction as jest.Mock).mockImplementation((callback) => callback(tx))
    tx.$queryRaw.mockResolvedValue([{ plan: 'free' }])
    tx.invoice.findMany.mockResolvedValue([])
    tx.subscription.findUnique.mockResolvedValue(null)
    tx.invoice.findFirst.mockResolvedValue(null)
    tx.invoice.upsert.mockResolvedValue(invoice)
    ;(nextInvoiceNumber as jest.Mock).mockResolvedValue('INV-202612-000001')
    ;(toPromptPayQrDataUrl as jest.Mock).mockResolvedValue('data:image/png;base64,qr')
  })

  afterAll(() => {
    if (originalPromptPayId === undefined) delete process.env.PROMPTPAY_ID
    else process.env.PROMPTPAY_ID = originalPromptPayId
    if (originalAccountName === undefined) delete process.env.PROMPTPAY_ACCOUNT_NAME
    else process.env.PROMPTPAY_ACCOUNT_NAME = originalAccountName
  })

  it('creates a single open manual invoice and reuses it for later checkout requests', async () => {
    tx.invoice.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(invoice)

    const first = await createManualCheckout('tenant-1', 'pro')
    const second = await createManualCheckout('tenant-1', 'pro')

    expect(tx.invoice.upsert).toHaveBeenCalledTimes(1)
    expect(tx.invoice.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { openManualKey: 'tenant-1:pro' },
        create: expect.objectContaining({
          tenantId: 'tenant-1',
          provider: 'manual',
          status: 'open',
          plan: 'pro',
          currency: 'THB',
          subtotal: 49_000,
          total: 49_000,
          number: 'INV-202612-000001',
        }),
        update: {},
      })
    )
    expect(first.invoice).toEqual(invoice)
    expect(second.invoice).toEqual(invoice)
    expect(first.promptpay).toEqual({
      payload: 'promptpay-payload',
      qrDataUrl: 'data:image/png;base64,qr',
      accountName: 'Starter Billing',
      amount: 49_000,
    })
  })

  it('rejects the free plan with a stable code', async () => {
    await expect(createManualCheckout('tenant-1', 'free')).rejects.toMatchObject({
      code: 'FREE_PLAN_NOT_BILLABLE',
      status: 400,
    })
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it('disables checkout when PROMPTPAY_ID is not configured', async () => {
    delete process.env.PROMPTPAY_ID

    await expect(createManualCheckout('tenant-1', 'pro')).rejects.toMatchObject({
      code: 'MANUAL_PAYMENT_DISABLED',
      status: 503,
    })
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it('refuses checkout while an active Stripe subscription manages the tenant', async () => {
    tx.subscription.findUnique.mockResolvedValue({
      provider: 'stripe',
      status: 'active',
      stripeSubscriptionId: 'sub_123',
    })

    await expect(createManualCheckout('tenant-1', 'pro')).rejects.toMatchObject({
      code: 'SUBSCRIPTION_MANAGED_BY_STRIPE',
      status: 409,
    })
    expect(tx.invoice.findFirst).not.toHaveBeenCalled()
  })

  it('allows PromptPay for a stripe-labelled row that has no Stripe subscription behind it', async () => {
    // Rows that existed before manual billing were defaulted to provider "stripe".
    tx.subscription.findUnique.mockResolvedValue({
      provider: 'stripe',
      status: 'active',
      stripeSubscriptionId: null,
    })

    await expect(createManualCheckout('tenant-1', 'pro')).resolves.toBeDefined()
    expect(tx.invoice.findFirst).toHaveBeenCalled()
  })

  it('starts the next period at the current paid period end', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-12-09T00:00:00.000Z') })
    tx.subscription.findUnique.mockResolvedValue({
      provider: 'manual',
      status: 'active',
      plan: 'pro',
      currentPeriodEnd: new Date('2027-01-31T00:00:00.000Z'),
    })
    tx.invoice.upsert.mockImplementation(async ({ create }) => create)

    await createManualCheckout('tenant-1', 'pro')

    const { create } = tx.invoice.upsert.mock.calls[0][0]
    expect(create.periodStart).toEqual(new Date('2027-01-31T00:00:00.000Z'))
    expect(create.periodEnd).toEqual(new Date('2027-02-28T00:00:00.000Z'))
    jest.useRealTimers()
  })
})

describe('manual payment slip submission', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    tx.$queryRaw.mockResolvedValue([{ plan: 'free' }])
    ;(GenerateId as jest.Mock).mockReturnValue('file-new')
    ;(PutStorageObject as jest.Mock).mockResolvedValue({
      disk: 'local',
      key: 'payment-slips/file-new.png',
      url: null,
      visibility: 'private',
      checksum: 'sha256',
    })
    ;(prisma.$transaction as jest.Mock).mockImplementation((callback) => callback(tx))
  })

  it('refuses an invoice owned by another tenant before storing the slip', async () => {
    ;(prisma.invoice.findFirst as jest.Mock).mockResolvedValue(null)

    await expect(
      submitPaymentSlip({
        tenantId: 'tenant-1',
        userId: 'user-1',
        invoiceId: 'invoice-2',
        file: pngFile,
      })
    ).rejects.toMatchObject({ code: 'INVOICE_NOT_FOUND', status: 404 })

    expect(prisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'invoice-2', tenantId: 'tenant-1' } })
    )
    expect(PutStorageObject).not.toHaveBeenCalled()
  })

  it('replaces the pending slip while keeping its payment pending', async () => {
    const openInvoice = {
      ...invoice,
      manualPayment: { id: 'payment-1', status: 'pending', slipFileId: 'file-old' },
    }
    ;(prisma.invoice.findFirst as jest.Mock).mockResolvedValue(openInvoice)
    tx.invoice.findFirst.mockResolvedValue(openInvoice)
    tx.uploadedFile.create.mockResolvedValue({
      id: 'file-new',
      storageKey: 'payment-slips/file-new.png',
    })
    tx.manualPayment.updateMany.mockResolvedValue({ count: 1 })

    await submitPaymentSlip({
      tenantId: 'tenant-1',
      userId: 'user-1',
      invoiceId: invoice.id,
      file: pngFile,
    })

    expect(PutStorageObject).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'payment-slips/file-new.png',
        visibility: 'private',
        contentType: 'image/png',
      })
    )
    expect(tx.manualPayment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { invoiceId: invoice.id, status: 'pending', slipFileId: 'file-old' },
        data: expect.objectContaining({
          amount: 49_000,
          status: 'pending',
          slipFileId: 'file-new',
          submittedById: 'user-1',
          reviewedById: null,
          reviewedAt: null,
          rejectReason: null,
        }),
      })
    )
  })

  it('creates the first pending payment after privately storing the slip', async () => {
    ;(prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoice)
    tx.invoice.findFirst.mockResolvedValue({ ...invoice, manualPayment: null })
    tx.uploadedFile.create.mockResolvedValue({ id: 'file-new' })
    tx.manualPayment.create.mockResolvedValue({ id: 'payment-new', status: 'pending' })

    await submitPaymentSlip({
      tenantId: 'tenant-1',
      userId: 'user-1',
      invoiceId: invoice.id,
      file: pngFile,
    })

    expect(tx.manualPayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenantId: 'tenant-1',
        invoiceId: invoice.id,
        slipFileId: 'file-new',
        status: 'pending',
      }),
    })
  })

  it('refuses an invoice that already has an approved payment', async () => {
    ;(prisma.invoice.findFirst as jest.Mock).mockResolvedValue({
      ...invoice,
      manualPayment: { id: 'payment-1', status: 'approved' },
    })

    await expect(
      submitPaymentSlip({
        tenantId: 'tenant-1',
        userId: 'user-1',
        invoiceId: invoice.id,
        file: pngFile,
      })
    ).rejects.toBeInstanceOf(BillingDomainError)
    expect(PutStorageObject).not.toHaveBeenCalled()
  })

  it('does not overwrite approval if review wins while a replacement upload is stored', async () => {
    const openInvoice = {
      ...invoice,
      manualPayment: { id: 'payment-1', status: 'pending', slipFileId: 'file-old' },
    }
    ;(prisma.invoice.findFirst as jest.Mock).mockResolvedValue(openInvoice)
    tx.invoice.findFirst.mockResolvedValue(openInvoice)
    tx.uploadedFile.create.mockResolvedValue({ id: 'file-new' })
    tx.manualPayment.updateMany.mockResolvedValue({ count: 0 })

    await expect(
      submitPaymentSlip({
        tenantId: 'tenant-1',
        userId: 'user-1',
        invoiceId: invoice.id,
        file: pngFile,
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_ALREADY_APPROVED', status: 409 })
    expect(DeleteStorageObject).toHaveBeenCalledWith('payment-slips/file-new.png', 'private')
  })
})
