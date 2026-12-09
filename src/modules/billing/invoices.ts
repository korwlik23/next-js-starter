import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'
import { BillingDomainError } from './domain-error'
import { nextInvoiceNumber } from './invoice-numbers'

type InvoicePagination = { page?: number; limit?: number }

function normalizePagination(input: InvoicePagination) {
  const page = Number.isInteger(input.page) && (input.page ?? 0) > 0 ? input.page! : 1
  const limit =
    Number.isInteger(input.limit) && (input.limit ?? 0) > 0 ? Math.min(input.limit!, 100) : 20
  return { page, limit }
}

export async function listTenantInvoices(tenantId: string, pagination: InvoicePagination = {}) {
  const { page, limit } = normalizePagination(pagination)
  const where = { tenantId }
  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      include: { manualPayment: { select: { status: true, method: true, rejectReason: true } } },
    }),
    prisma.invoice.count({ where }),
  ])

  return { items: invoices, page, limit, total }
}

export async function getTenantInvoice(tenantId: string, invoiceId: string) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, tenantId },
    include: {
      tenant: { select: { id: true, name: true } },
      manualPayment: { select: { status: true, method: true, rejectReason: true } },
    },
  })
  if (!invoice) throw new BillingDomainError('INVOICE_NOT_FOUND', 404)

  return {
    ...invoice,
    paymentMethod: invoice.manualPayment?.method ?? (invoice.provider === 'stripe' ? 'card' : null),
    lines: [
      {
        description: `${invoice.plan} subscription`,
        quantity: 1,
        unitAmount: invoice.subtotal,
        total: invoice.subtotal,
      },
    ],
  }
}

export type StripeInvoiceInput = {
  stripeInvoiceId: string
  tenantId: string
  plan: string
  currency: string
  subtotal: number
  discount: number
  total: number
  periodStart: Date
  periodEnd: Date
  paidAt: Date
}

export async function upsertStripeInvoice(input: StripeInvoiceInput) {
  for (const amount of [input.subtotal, input.discount, input.total]) {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new BillingDomainError('INVALID_STRIPE_INVOICE_AMOUNT', 400)
    }
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({
      where: { stripeInvoiceId: input.stripeInvoiceId },
      select: { id: true, number: true },
    })
    const number = existing?.number ?? (await nextInvoiceNumber(tx as never, input.paidAt))
    const fields = {
      number,
      tenantId: input.tenantId,
      provider: 'stripe',
      status: 'paid',
      plan: input.plan,
      currency: input.currency.toUpperCase(),
      subtotal: input.subtotal,
      discount: input.discount,
      total: input.total,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      paidAt: input.paidAt,
    }
    const { number: _number, ...updateFields } = fields

    return tx.invoice.upsert({
      where: { stripeInvoiceId: input.stripeInvoiceId },
      create: { id: GenerateId(), stripeInvoiceId: input.stripeInvoiceId, ...fields },
      update: updateFields,
    })
  })
}
