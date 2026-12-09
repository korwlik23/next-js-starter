import { NextResponse, type NextRequest } from 'next/server'
import { authorize } from '@/lib/authorize'
import { runWithTenantContext } from '@/lib/tenant-context'
import { runWithAuthorizationCache } from '@/lib/authorization-cache'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import { billingErrorResponse } from '@/modules/billing/errors'
import { forbidden, unauthorized } from '@/utils/api'

export function withBillingPermission(
  permission: 'billing.manage' | 'billing.view',
  handler: (request: NextRequest, context: any) => Promise<NextResponse>
) {
  return async (request: NextRequest, context: any = {}) => {
    const locale = getLocaleFromRequest(request)
    try {
      return await runWithAuthorizationCache(async () => {
        let principal
        try {
          principal = await authorize(permission)
        } catch (error) {
          if (error instanceof Error && error.message === 'Unauthorized') {
            return unauthorized(translate(locale, 'api.errors.unauthorized'), 'UNAUTHORIZED')
          }
          if (error instanceof Error && error.message === 'Forbidden') {
            return forbidden(translate(locale, 'api.errors.forbidden'), 'FORBIDDEN')
          }
          throw error
        }

        if (!principal.tenantId) {
          return forbidden(translate(locale, 'api.messages.tenantRequired'), 'TENANT_REQUIRED')
        }

        return runWithTenantContext(
          { tenantId: principal.tenantId, userId: principal.userId },
          () => handler(request, { ...context, user: principal })
        )
      })
    } catch (error) {
      return billingErrorResponse(error, request)
    }
  }
}
