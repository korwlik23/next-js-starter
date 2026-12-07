import { NextRequest } from 'next/server'
import { ERROR_CODES } from '@/constants'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import {
  InvitationServiceError,
  PreviewInvitationService,
} from '@/modules/tenant/invitation.service'
import { previewInvitationSchema } from '@/modules/tenant/invitation.schema'
import { errorResponse, badRequest, serverError, successResponse } from '@/utils/api'
import { logger } from '@/lib/logger'

export async function POST(request: NextRequest) {
  const locale = getLocaleFromRequest(request)
  const t = (key: string) => translate(locale, key)

  try {
    const parsed = previewInvitationSchema.safeParse(await request.json())
    if (!parsed.success) {
      return badRequest(
        t('api.errors.validation'),
        ERROR_CODES.VALIDATION_ERROR,
        parsed.error.flatten().fieldErrors as Record<string, string[]>
      )
    }

    const preview = await PreviewInvitationService(parsed.data.token)
    return successResponse(preview)
  } catch (error) {
    if (error instanceof InvitationServiceError) {
      const messageKey =
        error.code === 'INVITE_INVALID' ? 'api.messages.inviteInvalid' : 'api.errors.validation'
      return errorResponse(t(messageKey), error.status, error.code, error.fieldErrors)
    }
    logger.error('Invitation preview failed')
    return serverError(t('api.errors.server'))
  }
}
