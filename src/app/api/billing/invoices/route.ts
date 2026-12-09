import { withBillingPermission } from '@/lib/with-billing-permission'
import { listTenantInvoices } from '@/modules/billing/invoices'
import { billingErrorResponse } from '@/modules/billing/errors'
import { paginatedResponse } from '@/utils/api'
import type { NextRequest } from 'next/server'

export const GET = withBillingPermission('billing.view', async (request: NextRequest, context) => {
  const params = new URL(request.url).searchParams
  const page = Number(params.get('page') ?? 1)
  const limit = Number(params.get('limit') ?? 20)
  try {
    const result = await listTenantInvoices(context.user.tenantId, { page, limit })
    return paginatedResponse(result.items, result)
  } catch (error) {
    return billingErrorResponse(error, request)
  }
})
