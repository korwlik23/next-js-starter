import { getLocaleFromRequest, translate } from '@/i18n/server'
import { withPlatformOperator } from '@/lib/with-platform-operator'
import { rejectPayment } from '@/modules/billing/operator'
import { billingErrorResponse } from '@/modules/billing/errors'
import { badRequest, successResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withPlatformOperator(
  async (request: NextRequest, context: RouteContext & any) => {
    const locale = getLocaleFromRequest(request)
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return badRequest(translate(locale, 'api.errors.badRequest'), 'INVALID_REQUEST_BODY')
    }
    const reason =
      body && typeof body === 'object' ? (body as { reason?: unknown }).reason : undefined
    if (typeof reason !== 'string' || !reason.trim() || [...reason.trim()].length > 500) {
      return badRequest(
        translate(locale, 'api.messages.invalidRejectionReason'),
        'INVALID_REJECTION_REASON'
      )
    }

    try {
      const { id } = await context.params
      return successResponse(await rejectPayment(id, reason, context.user))
    } catch (error) {
      return billingErrorResponse(error, request)
    }
  }
)
