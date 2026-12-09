import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'
import { DeleteStorageObject, PutStorageObject } from '@/lib/storage'
import { describeError } from '@/utils/describe-error'
import { logger } from '@/lib/logger'
import { getMonthlyPriceSatang, isPaidPlan } from './plans'
import { buildPromptPayPayload, toPromptPayQrDataUrl } from './promptpay'
import {
  InvalidPaymentSlipError,
  MAX_PAYMENT_SLIP_BYTES,
  PaymentSlipTooLargeError,
  validatePaymentSlip,
} from './slips'
import { BillingDomainError } from './domain-error'
import { nextInvoiceNumber } from './invoice-numbers'
import { isManagedByStripe } from './stripe-managed'

function addOneMonthClamped(date: Date): Date {
  const result = new Date(date)
  const targetMonth = result.getUTCMonth() + 1
  const originalDay = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(targetMonth)
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate()
  result.setUTCDate(Math.min(originalDay, lastDay))
  return result
}

export async function createManualCheckout(tenantId: string, plan: string) {
  if (plan === 'free') {
    throw new BillingDomainError('FREE_PLAN_NOT_BILLABLE', 400)
  }
  if (!isPaidPlan(plan)) {
    throw new BillingDomainError('INVALID_PLAN', 400)
  }
  const amount = getMonthlyPriceSatang(plan)!

  const promptPayId = process.env.PROMPTPAY_ID
  if (!promptPayId) throw new BillingDomainError('MANUAL_PAYMENT_DISABLED', 503)

  let payload: string
  try {
    payload = buildPromptPayPayload(promptPayId, amount)
  } catch {
    throw new BillingDomainError('MANUAL_PAYMENT_DISABLED', 503)
  }

  const invoice = await prisma.$transaction(async (tx) => {
    const subscription = await tx.subscription.findUnique({
      where: { tenantId },
      select: { provider: true, status: true, currentPeriodEnd: true, stripeSubscriptionId: true },
    })

    if (isManagedByStripe(subscription)) {
      throw new BillingDomainError('SUBSCRIPTION_MANAGED_BY_STRIPE', 409)
    }

    const openInvoice = await tx.invoice.findFirst({
      where: { tenantId, provider: 'manual', plan, status: 'open' },
    })
    if (openInvoice) return openInvoice

    const now = new Date()
    const paidPeriodEnd =
      subscription?.status === 'active' && subscription.currentPeriodEnd
        ? subscription.currentPeriodEnd
        : null
    const periodStart = paidPeriodEnd && paidPeriodEnd > now ? paidPeriodEnd : now
    const periodEnd = addOneMonthClamped(periodStart)
    const number = await nextInvoiceNumber(tx as never, now)

    return tx.invoice.upsert({
      where: { openManualKey: `${tenantId}:${plan}` },
      create: {
        id: GenerateId(),
        tenantId,
        number,
        provider: 'manual',
        status: 'open',
        plan,
        currency: 'THB',
        subtotal: amount,
        discount: 0,
        total: amount,
        periodStart,
        periodEnd,
        openManualKey: `${tenantId}:${plan}`,
      },
      update: {},
    })
  })

  return {
    invoice,
    promptpay: {
      payload,
      qrDataUrl: await toPromptPayQrDataUrl(payload),
      accountName: process.env.PROMPTPAY_ACCOUNT_NAME || null,
      amount,
    },
  }
}

export async function submitPaymentSlip(input: {
  tenantId: string
  userId: string
  invoiceId: string
  file: File
}) {
  const invoice = await prisma.invoice.findFirst({
    where: { id: input.invoiceId, tenantId: input.tenantId },
    include: { manualPayment: { select: { status: true } } },
  })

  if (!invoice) throw new BillingDomainError('INVOICE_NOT_FOUND', 404)
  if (invoice.provider !== 'manual' || invoice.status !== 'open') {
    throw new BillingDomainError('INVOICE_NOT_OPEN', 409)
  }
  if (invoice.manualPayment?.status === 'approved') {
    throw new BillingDomainError('PAYMENT_ALREADY_APPROVED', 409)
  }

  // Refuse oversized uploads before buffering them.
  if (input.file.size > MAX_PAYMENT_SLIP_BYTES) {
    throw new BillingDomainError('PAYMENT_SLIP_TOO_LARGE', 413)
  }
  const bytes = new Uint8Array(await input.file.arrayBuffer())
  let validated
  try {
    validated = validatePaymentSlip({ mimeType: input.file.type, size: input.file.size, bytes })
  } catch (error) {
    if (error instanceof PaymentSlipTooLargeError) {
      throw new BillingDomainError('PAYMENT_SLIP_TOO_LARGE', 413)
    }
    if (error instanceof InvalidPaymentSlipError) {
      throw new BillingDomainError('PAYMENT_SLIP_INVALID', 400)
    }
    throw error
  }

  const fileId = GenerateId()
  const storageKey = `payment-slips/${fileId}.${validated.extension}`
  const storedFile = await PutStorageObject({
    key: storageKey,
    body: Buffer.from(bytes),
    contentType: validated.mimeType,
    visibility: 'private',
  })

  let previousStorageKey: string | null = null
  try {
    const payment = await prisma.$transaction(async (tx) => {
      const currentInvoice = await tx.invoice.findFirst({
        where: {
          id: input.invoiceId,
          tenantId: input.tenantId,
          provider: 'manual',
          status: 'open',
        },
        include: { manualPayment: { include: { slipFile: true } } },
      })
      if (!currentInvoice) throw new BillingDomainError('INVOICE_NOT_OPEN', 409)
      if (currentInvoice.manualPayment?.status === 'approved') {
        throw new BillingDomainError('PAYMENT_ALREADY_APPROVED', 409)
      }

      previousStorageKey = currentInvoice.manualPayment?.slipFile?.storageKey ?? null
      await tx.uploadedFile.create({
        data: {
          id: fileId,
          tenantId: input.tenantId,
          userId: input.userId,
          name: input.file.name,
          mimeType: validated.mimeType,
          size: bytes.byteLength,
          disk: storedFile.disk,
          visibility: 'private',
          storageKey: storedFile.key,
          url: null,
          checksum: storedFile.checksum,
        },
      })

      const paymentData = {
        amount: invoice.total,
        slipFileId: fileId,
        status: 'pending',
        submittedById: input.userId,
        reviewedById: null,
        reviewedAt: null,
        rejectReason: null,
      }
      if (currentInvoice.manualPayment) {
        const changed = await tx.manualPayment.updateMany({
          where: {
            invoiceId: input.invoiceId,
            status: currentInvoice.manualPayment.status,
            slipFileId: currentInvoice.manualPayment.slipFileId,
          },
          data: paymentData,
        })
        if (changed.count !== 1) {
          throw new BillingDomainError('PAYMENT_ALREADY_APPROVED', 409)
        }
        return { ...currentInvoice.manualPayment, ...paymentData }
      }

      return tx.manualPayment.create({
        data: {
          id: GenerateId(),
          tenantId: input.tenantId,
          invoiceId: input.invoiceId,
          method: 'promptpay',
          ...paymentData,
        },
      })
    })

    if (previousStorageKey && previousStorageKey !== storedFile.key) {
      try {
        await DeleteStorageObject(previousStorageKey, 'private')
      } catch (error) {
        logger.error('[Billing] Could not remove replaced payment slip', {
          error: describeError(error),
        })
      }
    }
    return payment
  } catch (error) {
    try {
      await DeleteStorageObject(storedFile.key, 'private')
    } catch (cleanupError) {
      logger.error('[Billing] Could not remove uncommitted payment slip', {
        error: describeError(cleanupError),
      })
    }
    throw error
  }
}
