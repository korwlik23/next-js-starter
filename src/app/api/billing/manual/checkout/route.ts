import { badRequest, successResponse, tooManyRequests } from '@/utils/api'
import { CreateRateLimiter } from '@/lib/rate-limit'
import { withBillingPermission } from '@/lib/with-billing-permission'
import { billingErrorResponse } from '@/modules/billing/errors'
import { createManualCheckout } from '@/modules/billing/manual-payments'
import { isPaidPlan } from '@/modules/billing/plans'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import type { NextRequest } from 'next/server'

/** Limits guessing of coupon codes, per tenant. */
const couponAttempts = CreateRateLimiter({
  interval: 60_000,
  unique_token_per_interval: 1_000,
  max_requests: 10,
})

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

    const coupon = (body as { coupon?: unknown }).coupon
    if (coupon !== undefined) {
      if (typeof coupon !== 'string' || !coupon.trim() || coupon.length > 64) {
        return badRequest(translate(locale, 'api.messages.couponInvalid'), 'COUPON_INVALID')
      }
      if (!couponAttempts.Check(context.user.tenantId).is_allowed) {
        return tooManyRequests(
          translate(locale, 'api.messages.couponRateLimited'),
          'COUPON_RATE_LIMITED'
        )
      }
    }

    try {
      const result = await createManualCheckout(context.user.tenantId, plan, coupon)
      return successResponse(result)
    } catch (error) {
      return billingErrorResponse(error, request)
    }
  }
)
