import { withPlatformOperator } from '@/lib/with-platform-operator'
import { approvePayment } from '@/modules/billing/operator'
import { billingErrorResponse } from '@/modules/billing/errors'
import { successResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

type RouteContext = { params: Promise<{ id: string }> }

export const POST = withPlatformOperator(
  async (request: NextRequest, context: RouteContext & any) => {
    try {
      const { id } = await context.params
      return successResponse(await approvePayment(id, context.user))
    } catch (error) {
      return billingErrorResponse(error, request)
    }
  }
)
