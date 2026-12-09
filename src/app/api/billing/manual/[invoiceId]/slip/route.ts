import { NextResponse, type NextRequest } from 'next/server'
import { GetStorageObject } from '@/lib/storage'
import prisma from '@/lib/prisma'
import { authorize } from '@/lib/authorize'
import { getAuthUserFromRequest } from '@/lib/auth'
import {
  requirePlatformOperator,
  PlatformOperatorRequiredError,
  PlatformOperatorUnauthenticatedError,
} from '@/lib/platform-operator'
import { runUnscoped, runWithTenantContext } from '@/lib/tenant-context'
import { API_RATE_LIMITER, GetClientIp } from '@/lib/rate-limit'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import {
  badRequest,
  createdResponse,
  forbidden,
  notFound,
  tooManyRequests,
  unauthorized,
} from '@/utils/api'
import { billingErrorResponse } from '@/modules/billing/errors'
import { submitPaymentSlip } from '@/modules/billing/manual-payments'
import { withBillingPermission } from '@/lib/with-billing-permission'

type RouteContext = { params: Promise<{ invoiceId: string }> }

export const POST = withBillingPermission(
  'billing.manage',
  async (request: NextRequest, context) => {
    const locale = getLocaleFromRequest(request)
    try {
      const rate = API_RATE_LIMITER.Check(GetClientIp(request))
      if (!rate.is_allowed) {
        return tooManyRequests(
          translate(locale, 'api.messages.paymentSlipRateLimited'),
          'PAYMENT_SLIP_RATE_LIMITED'
        )
      }

      const formData = await request.formData()
      const file = formData.get('file')
      if (!file || typeof file !== 'object' || !('arrayBuffer' in file) || !('name' in file)) {
        return badRequest(
          translate(locale, 'api.messages.paymentSlipRequired'),
          'PAYMENT_SLIP_REQUIRED'
        )
      }
      const { invoiceId } = await context.params
      const payment = await submitPaymentSlip({
        tenantId: context.user.tenantId,
        userId: context.user.userId,
        invoiceId,
        file: file as File,
      })
      return createdResponse({ id: payment.id, status: payment.status, amount: payment.amount })
    } catch (error) {
      if (error instanceof Error && error.message === 'Unauthorized') {
        return unauthorized(translate(locale, 'api.errors.unauthorized'), 'UNAUTHORIZED')
      }
      if (error instanceof Error && error.message === 'Forbidden') {
        return forbidden(translate(locale, 'api.errors.forbidden'), 'FORBIDDEN')
      }
      return billingErrorResponse(error, request)
    }
  }
)

export const GET = async (request: NextRequest, context: RouteContext) => {
  const locale = getLocaleFromRequest(request)
  const session = await getAuthUserFromRequest(request)
  if (!session) return unauthorized(translate(locale, 'api.errors.unauthorized'), 'UNAUTHORIZED')

  let operator: { userId: string; tenantId: string | null } | null = null
  try {
    operator = await requirePlatformOperator(request)
  } catch (error) {
    if (error instanceof PlatformOperatorUnauthenticatedError) {
      return unauthorized(translate(locale, 'api.errors.unauthorized'), 'UNAUTHORIZED')
    }
    if (!(error instanceof PlatformOperatorRequiredError)) {
      return billingErrorResponse(error, request)
    }
  }

  let tenantId: string | null = null
  if (!operator) {
    try {
      const principal = await authorize('billing.view')
      tenantId = principal.tenantId
      if (!tenantId)
        return forbidden(translate(locale, 'api.messages.tenantRequired'), 'TENANT_REQUIRED')
    } catch (error) {
      if (error instanceof Error && error.message === 'Unauthorized') {
        return unauthorized(translate(locale, 'api.errors.unauthorized'), 'UNAUTHORIZED')
      }
      return forbidden(translate(locale, 'api.errors.forbidden'), 'FORBIDDEN')
    }
  }

  try {
    const { invoiceId } = await context.params
    const findPayment = () =>
      prisma.manualPayment.findFirst({
        where: { invoiceId, ...(tenantId ? { tenantId } : {}) },
        include: { slipFile: true },
      })
    const payment = operator
      ? await runUnscoped('platform operator payment slip download', findPayment)
      : await runWithTenantContext({ tenantId, userId: session.sub }, findPayment)
    if (!payment?.slipFile || payment.slipFile.visibility !== 'private') {
      return notFound(translate(locale, 'api.messages.invoiceNotFound'), 'INVOICE_NOT_FOUND')
    }

    const object = await GetStorageObject(payment.slipFile.storageKey)
    const extension =
      payment.slipFile.mimeType === 'application/pdf'
        ? 'pdf'
        : payment.slipFile.mimeType === 'image/png'
          ? 'png'
          : 'jpg'
    return new NextResponse(new Uint8Array(object.body), {
      headers: {
        'Content-Type': payment.slipFile.mimeType,
        'Content-Disposition': `inline; filename="payment-slip.${extension}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    return billingErrorResponse(error, request)
  }
}
