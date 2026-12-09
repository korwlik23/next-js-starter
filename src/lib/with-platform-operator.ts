import { NextResponse, type NextRequest } from 'next/server'
import { runUnscoped, runWithTenantContext } from '@/lib/tenant-context'
import { logger } from '@/lib/logger'
import { describeError } from '@/utils/describe-error'
import { forbidden, serverError, unauthorized } from '@/utils/api'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import { billingErrorResponse } from '@/modules/billing/errors'
import {
  PlatformOperatorRequiredError,
  PlatformOperatorUnauthenticatedError,
  requirePlatformOperator,
} from '@/lib/platform-operator'

export function withPlatformOperator(
  handler: (request: NextRequest, context: any) => Promise<NextResponse>
) {
  return async (request: NextRequest, context: any = {}) => {
    const locale = getLocaleFromRequest(request)
    let operator

    try {
      operator = await requirePlatformOperator(request)
    } catch (error) {
      if (error instanceof PlatformOperatorUnauthenticatedError) {
        return unauthorized(translate(locale, 'api.errors.unauthorized'))
      }
      if (error instanceof PlatformOperatorRequiredError) {
        return forbidden(translate(locale, 'api.messages.platformOperatorRequired'), error.code)
      }

      logger.error('Platform operator guard failed', { error: describeError(error) })
      return serverError(translate(locale, 'api.errors.server'))
    }

    return runWithTenantContext({ tenantId: null, userId: operator.userId }, () =>
      runUnscoped('platform operator route', async () => {
        try {
          return await handler(request, { ...context, user: operator })
        } catch (error) {
          return billingErrorResponse(error, request)
        }
      })
    )
  }
}
