import { z } from 'zod'
import { NextRequest } from 'next/server'
import { clearAuthCookies, getAuthUser } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { AccountDeletionError, DeleteAccountService } from '@/modules/auth/service'
import { ERROR_CODES } from '@/constants'
import { getRequestMetadata } from '@/utils/request'
import {
  badRequest,
  errorResponse,
  forbidden,
  serverError,
  successResponse,
  tooManyRequests,
  unauthorized,
} from '@/utils/api'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import { logger } from '@/lib/logger'

export async function GET() {
  const user = await getAuthUser()
  if (!user) return unauthorized()
  const dbUser = await prisma.user.findUnique({
    where: { id: user.sub },
    select: {
      emailVerifiedAt: true,
      mfaSetting: {
        select: {
          enabled: true,
          confirmedAt: true,
        },
      },
    },
  })

  return successResponse({
    id: user.sub,
    name: user.name,
    email: user.email,
    emailVerifiedAt: dbUser?.emailVerifiedAt?.toISOString() ?? null,
    mfaEnabled: Boolean(dbUser?.mfaSetting?.enabled),
    roles: user.roles,
    permissions: user.permissions,
    tenantId: user.tenantId,
  })
}

const deleteAccountSchema = z.object({ password: z.string() })

export async function DELETE(request: NextRequest) {
  const locale = getLocaleFromRequest(request)
  const t = (key: string) => translate(locale, key)

  try {
    const user = await getAuthUser()
    if (!user) return unauthorized(t('api.errors.unauthorized'), ERROR_CODES.UNAUTHORIZED)
    if (user.impersonatorId) {
      return forbidden(t('api.errors.forbidden'), 'ACCOUNT_IMPERSONATION_FORBIDDEN')
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return badRequest(t('api.errors.validation'), ERROR_CODES.VALIDATION_ERROR, {
        password: [t('api.errors.validation')],
      })
    }

    const parsed = deleteAccountSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(
        t('api.errors.validation'),
        ERROR_CODES.VALIDATION_ERROR,
        parsed.error.flatten().fieldErrors as Record<string, string[]>
      )
    }

    await DeleteAccountService(
      user.sub,
      parsed.data.password,
      getRequestMetadata(request).ipAddress
    )
    await clearAuthCookies()
    return successResponse(null, t('api.messages.accountDeleted'))
  } catch (error) {
    if (error instanceof Error && error.message === 'AUTH_LOGIN_LOCKED') {
      return tooManyRequests(t('api.messages.accountDeleteLocked'), 'REQ_RATE_LIMITED')
    }

    if (error instanceof AccountDeletionError) {
      const messageKey =
        error.code === 'ACCOUNT_PASSWORD_NOT_SET'
          ? 'api.messages.accountPasswordNotSet'
          : error.code === 'ACCOUNT_LAST_ADMIN'
            ? 'api.messages.accountLastAdmin'
            : error.code === ERROR_CODES.INVALID_CREDENTIALS
              ? 'api.messages.accountInvalidCredentials'
              : 'api.errors.notFound'
      return errorResponse(t(messageKey), error.status, error.code)
    }

    logger.error('Delete account API error', { error })
    return serverError(t('api.errors.server'))
  }
}
