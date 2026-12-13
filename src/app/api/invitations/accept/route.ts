import { NextRequest } from 'next/server'
import { ERROR_CODES } from '@/constants'
import { getAuthUser, setAuthCookies } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import {
  BuildTokenPayload,
  createSessionId,
  GetUserWithPermissions,
  issueRefreshToken,
} from '@/modules/auth/internal/principal'
import { signAuthTokens } from '@/lib/jwt'
import {
  AcceptInvitationService,
  InvitationServiceError,
} from '@/modules/tenant/invitation.service'
import { acceptInvitationSchema } from '@/modules/tenant/invitation.schema'
import { BillingDomainError, billingErrorResponse } from '@/modules/billing/errors'
import { badRequest, errorResponse, serverError, successResponse } from '@/utils/api'

export async function POST(request: NextRequest) {
  const locale = getLocaleFromRequest(request)
  const t = (key: string) => translate(locale, key)

  try {
    const parsed = acceptInvitationSchema.safeParse(await request.json())
    if (!parsed.success) {
      return badRequest(
        t('api.errors.validation'),
        ERROR_CODES.VALIDATION_ERROR,
        parsed.error.flatten().fieldErrors as Record<string, string[]>
      )
    }

    const accepted = await AcceptInvitationService(parsed.data, await getAuthUser())
    const user = await GetUserWithPermissions(accepted.userId)
    if (!user || !user.isActive || user.deletedAt) {
      throw new InvitationServiceError('INVITE_ACCOUNT_INELIGIBLE', 409)
    }

    const sessionId = createSessionId()
    const payload = { ...BuildTokenPayload(user), sid: sessionId }
    const tokens = await signAuthTokens(payload)
    await issueRefreshToken(accepted.userId, tokens.refreshToken, sessionId)
    await setAuthCookies(tokens.accessToken, tokens.refreshToken)

    return successResponse({ tenantId: accepted.tenantId }, t('api.messages.invitationAccepted'))
  } catch (error) {
    if (error instanceof BillingDomainError) return billingErrorResponse(error, request)
    if (error instanceof InvitationServiceError) {
      const messageKeys: Record<string, string> = {
        INVITE_INVALID: 'api.messages.inviteInvalid',
        INVITE_LOGIN_REQUIRED: 'api.messages.inviteLoginRequired',
        INVITE_EMAIL_MISMATCH: 'api.messages.inviteEmailMismatch',
        INVITE_ACCOUNT_INELIGIBLE: 'api.messages.inviteAccountIneligible',
        REQ_VALIDATION_ERROR: 'api.errors.validation',
      }
      return errorResponse(
        t(messageKeys[error.code] ?? 'api.errors.server'),
        error.status,
        error.code,
        error.fieldErrors
      )
    }
    logger.error('Invitation acceptance failed')
    return serverError(t('api.errors.server'))
  }
}
