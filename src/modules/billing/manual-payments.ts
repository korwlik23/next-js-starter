import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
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
import { loadManualSubscription, settleInvoice } from './activation'
import { applyCoupon, refreshCoupon } from './coupons'
import { ensureOpenInvoice, voidOtherPlanInvoices } from './manual-invoices'
import { lockTenant } from './tenant-lock'

/**
 * Opens (or reuses) the tenant's invoice for a plan and returns its PromptPay QR. A coupon
 * that covers the whole price activates the plan at once, with nothing left to transfer.
 */
export async function createManualCheckout(tenantId: string, plan: string, couponCode?: string) {
  if (plan === 'free') {
    throw new BillingDomainError('FREE_PLAN_NOT_BILLABLE', 400)
  }
  if (!isPaidPlan(plan)) {
    throw new BillingDomainError('INVALID_PLAN', 400)
  }
  // Check the PromptPay setup before writing anything.
  promptPayPayload(getMonthlyPriceSatang(plan)!)

  const invoice = await prisma.$transaction(async (tx) => {
    await lockTenant(tx, tenantId)
    const now = new Date()
    const subscription = await loadManualSubscription(tx as never, tenantId)
    await voidOtherPlanInvoices(tx as never, tenantId, plan)
    const { invoice: open } = await ensureOpenInvoice(tx as never, {
      tenantId,
      plan,
      subscription,
      now,
    })
    const discounted = couponCode
      ? await applyCoupon(tx as never, open, couponCode, now)
      : await refreshCoupon(tx as never, open, now)
    return discounted.total === 0
      ? settleInvoice(tx as never, discounted, subscription, now)
      : discounted
  })

  if (invoice.total === 0) {
    await CreateAuditLog({
      action: 'BILLING_COUPON_ACTIVATED',
      tenantId,
      entity: 'Invoice',
      entityId: invoice.id,
      metadata: { plan, couponCode: invoice.couponCode },
    })
    return { invoice, promptpay: null }
  }

  const payload = promptPayPayload(invoice.total)
  return {
    invoice,
    promptpay: {
      payload,
      qrDataUrl: await toPromptPayQrDataUrl(payload),
      accountName: process.env.PROMPTPAY_ACCOUNT_NAME || null,
      amount: invoice.total,
    },
  }
}

function promptPayPayload(amount: number): string {
  const promptPayId = process.env.PROMPTPAY_ID
  if (!promptPayId) throw new BillingDomainError('MANUAL_PAYMENT_DISABLED', 503)
  try {
    return buildPromptPayPayload(promptPayId, amount)
  } catch {
    throw new BillingDomainError('MANUAL_PAYMENT_DISABLED', 503)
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
      await lockTenant(tx, input.tenantId)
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
        amount: currentInvoice.total,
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
