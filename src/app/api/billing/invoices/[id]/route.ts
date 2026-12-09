import { withBillingPermission } from '@/lib/with-billing-permission'
import { getTenantInvoice } from '@/modules/billing/invoices'
import { billingErrorResponse } from '@/modules/billing/errors'
import { successResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withBillingPermission(
  'billing.view',
  async (request: NextRequest, context: RouteContext & any) => {
    try {
      const { id } = await context.params
      const invoice = await getTenantInvoice(context.user.tenantId, id)
      return successResponse(invoice)
    } catch (error) {
      return billingErrorResponse(error, request)
    }
  }
)
