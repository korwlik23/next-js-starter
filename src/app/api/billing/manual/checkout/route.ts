import { badRequest, successResponse } from '@/utils/api'
import { withBillingPermission } from '@/lib/with-billing-permission'
import { billingErrorResponse } from '@/modules/billing/errors'
import { createManualCheckout } from '@/modules/billing/manual-payments'
import { isPaidPlan } from '@/modules/billing/plans'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import type { NextRequest } from 'next/server'

export const POST = withBillingPermission(
  'billing.manage',
  async (request: NextRequest, context) => {
    const locale = getLocaleFromRequest(request)
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return badRequest(translate(locale, 'api.errors.badRequest'), 'INVALID_REQUEST_BODY')
    }

    const plan = body && typeof body === 'object' ? (body as { plan?: unknown }).plan : undefined
    if (plan === 'free') {
      return badRequest(
        translate(locale, 'api.messages.freePlanNotBillable'),
        'FREE_PLAN_NOT_BILLABLE'
      )
    }
    if (typeof plan !== 'string' || !isPaidPlan(plan)) {
      return badRequest(translate(locale, 'api.messages.invalidPlan'), 'INVALID_PLAN')
    }

    try {
      const result = await createManualCheckout(context.user.tenantId, plan)
      return successResponse(result)
    } catch (error) {
      return billingErrorResponse(error, request)
    }
  }
)
