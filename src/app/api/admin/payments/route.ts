import { getLocaleFromRequest, translate } from '@/i18n/server'
import { withPlatformOperator } from '@/lib/with-platform-operator'
import { listPayments } from '@/modules/billing/operator'
import { billingErrorResponse } from '@/modules/billing/errors'
import { badRequest, paginatedResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

const paymentStatuses = ['pending', 'approved', 'rejected'] as const

export const GET = withPlatformOperator(async (request: NextRequest) => {
  const params = new URL(request.url).searchParams
  const status = params.get('status')
  const locale = getLocaleFromRequest(request)
  if (!status || !paymentStatuses.includes(status as (typeof paymentStatuses)[number])) {
    return badRequest(
      translate(locale, 'api.messages.invalidPaymentStatus'),
      'INVALID_PAYMENT_STATUS'
    )
  }

  const page = Number(params.get('page') ?? 1)
  const limit = Number(params.get('limit') ?? 20)
  try {
    const result = await listPayments(status as (typeof paymentStatuses)[number], { page, limit })
    return paginatedResponse(result.items, result)
  } catch (error) {
    return billingErrorResponse(error, request)
  }
})
