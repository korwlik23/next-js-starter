import { getLocaleFromRequest, translate } from '@/i18n/server'
import { withPlatformOperator } from '@/lib/with-platform-operator'
import { createCoupon, listCoupons } from '@/modules/billing/coupon-admin'
import { createCouponSchema } from '@/modules/billing/coupon.schema'
import { badRequest, createdResponse, paginatedResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

export const GET = withPlatformOperator(async (request: NextRequest) => {
  const params = new URL(request.url).searchParams
  const result = await listCoupons({
    page: Number(params.get('page') ?? 1),
    limit: Number(params.get('limit') ?? 20),
  })
  return paginatedResponse(result.items, result)
})

export const POST = withPlatformOperator(async (request: NextRequest, context) => {
  const parsed = createCouponSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return badRequest(
      translate(getLocaleFromRequest(request), 'api.messages.couponInputInvalid'),
      'COUPON_INPUT_INVALID',
      parsed.error.flatten().fieldErrors as Record<string, string[]>
    )
  }
  return createdResponse(await createCoupon(parsed.data, context.user))
})
