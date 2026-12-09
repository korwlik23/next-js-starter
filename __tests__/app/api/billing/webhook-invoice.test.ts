/** @jest-environment node */

import { headers } from 'next/headers'
import prisma from '@/lib/prisma'
import { BeginWebhookEvent, CompleteWebhookEvent } from '@/lib/webhook-events'
import Stripe from 'stripe'
import { POST } from '@/app/api/billing/webhook/route'

jest.mock('next/headers', () => ({ headers: jest.fn() }))
jest.mock('stripe', () => jest.fn())
jest.mock('@/lib/prisma', () => ({
  $transaction: jest.fn(),
  subscription: { findFirst: jest.fn(), update: jest.fn() },
}))
jest.mock('@/lib/webhook-events', () => ({
  BeginWebhookEvent: jest.fn(),
  CompleteWebhookEvent: jest.fn(),
  FailWebhookEvent: jest.fn(),
}))

const event = {
  id: 'evt_invoice_paid_1',
  type: 'invoice.paid',
  data: {
    object: {
      id: 'in_123',
      subscription: 'sub_123',
      customer: 'cus_123',
      currency: 'thb',
      subtotal: 49_000,
      total: 49_000,
      amount_paid: 49_000,
      total_discount_amounts: [],
      status_transitions: { paid_at: 1_796_788_800 },
      lines: { data: [{ period: { start: 1_796_745_600, end: 1_799_424_000 } }] },
    },
  },
} as any

const tx = {
  invoiceCounter: { upsert: jest.fn().mockResolvedValue({ sequence: 1 }) },
  invoice: {
    findUnique: jest.fn().mockResolvedValue(null),
    upsert: jest.fn().mockResolvedValue({ id: 'invoice-1' }),
  },
}

describe('Stripe invoice.paid webhook', () => {
  const previousSecret = process.env.STRIPE_SECRET_KEY
  const previousWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET

  beforeEach(() => {
    jest.clearAllMocks()
    process.env.STRIPE_SECRET_KEY = 'test-secret'
    process.env.STRIPE_WEBHOOK_SECRET = 'test-webhook-secret'
    ;(headers as jest.Mock).mockResolvedValue(new Headers({ 'stripe-signature': 'sig' }))
    ;(BeginWebhookEvent as jest.Mock).mockResolvedValue({ shouldProcess: true })
    ;(CompleteWebhookEvent as jest.Mock).mockResolvedValue(undefined)
    ;(prisma.subscription.findFirst as jest.Mock).mockResolvedValue({
      tenantId: 'tenant-1',
      plan: 'pro',
      currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
    })
    ;(prisma.subscription.update as jest.Mock).mockResolvedValue({})
    ;(prisma.$transaction as jest.Mock).mockImplementation((callback) => callback(tx))
    ;(Stripe as unknown as jest.Mock).mockImplementation(() => ({
      webhooks: { constructEvent: jest.fn(() => event) },
      subscriptions: {
        retrieve: jest.fn().mockResolvedValue({
          id: 'sub_123',
          status: 'active',
          metadata: { tenantId: 'tenant-1', plan: 'pro' },
          current_period_start: 1_796_745_600,
          current_period_end: 1_799_424_000,
        }),
      },
    }))
  })

  afterAll(() => {
    if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY
    else process.env.STRIPE_SECRET_KEY = previousSecret
    if (previousWebhookSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhookSecret
  })

  it('persists a paid THB invoice and does not repeat processing for a webhook retry', async () => {
    const request = { text: async () => 'stripe-payload' } as Request
    const firstResponse = await POST(request)

    expect(firstResponse.status).toBe(200)
    expect(tx.invoice.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { stripeInvoiceId: 'in_123' },
        create: expect.objectContaining({
          provider: 'stripe',
          status: 'paid',
          tenantId: 'tenant-1',
          currency: 'THB',
          subtotal: 49_000,
          total: 49_000,
        }),
      })
    )
    ;(BeginWebhookEvent as jest.Mock).mockResolvedValue({ shouldProcess: false })
    const retryResponse = await POST(request)

    expect(retryResponse.status).toBe(200)
    expect(tx.invoice.upsert).toHaveBeenCalledTimes(1)
  })

  it('uses Stripe subscription metadata when the local subscription webhook has not arrived yet', async () => {
    ;(prisma.subscription.findFirst as jest.Mock).mockResolvedValue(null)
    const request = { text: async () => 'stripe-payload' } as Request

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(prisma.subscription.update).not.toHaveBeenCalled()
    expect(tx.invoice.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ tenantId: 'tenant-1', plan: 'pro' }),
      })
    )
  })
})
