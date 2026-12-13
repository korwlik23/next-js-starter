import { getLocaleFromRequest, translate } from '@/i18n/server'
import { withPlatformOperator } from '@/lib/with-platform-operator'
import { updateCoupon } from '@/modules/billing/coupon-admin'
import { updateCouponSchema } from '@/modules/billing/coupon.schema'
import { badRequest, successResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

export const PATCH = withPlatformOperator(async (request: NextRequest, context) => {
  const parsed = updateCouponSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return badRequest(
      translate(getLocaleFromRequest(request), 'api.messages.couponInputInvalid'),
      'COUPON_INPUT_INVALID',
      parsed.error.flatten().fieldErrors as Record<string, string[]>
    )
  }
  const { id } = await context.params
  return successResponse(await updateCoupon(id, parsed.data, context.user))
})
