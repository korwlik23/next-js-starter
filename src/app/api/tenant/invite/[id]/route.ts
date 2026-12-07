import { NextRequest } from 'next/server'
import { withAuth } from '@/lib/authorize'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import {
  InvitationServiceError,
  CancelInvitationService,
} from '@/modules/tenant/invitation.service'
import { errorResponse, serverError, successResponse } from '@/utils/api'
import { logger } from '@/lib/logger'

export const DELETE = withAuth(
  async (request: Request, context: any) => {
    const locale = getLocaleFromRequest(request as NextRequest)
    const t = (key: string) => translate(locale, key)

    try {
      const { id } = await context.params
      await CancelInvitationService(id, context.user.tenantId, context.user.userId)
      return successResponse(null, t('api.messages.invitationCancelled'))
    } catch (error) {
      if (error instanceof InvitationServiceError) {
        return errorResponse(
          t(
            error.code === 'INVITE_NOT_FOUND' ? 'api.messages.inviteNotFound' : 'api.errors.server'
          ),
          error.status,
          error.code,
          error.fieldErrors
        )
      }
      logger.error('Invitation cancellation failed')
      return serverError(t('api.errors.server'))
    }
  },
  { permission: 'team.invite' }
)
