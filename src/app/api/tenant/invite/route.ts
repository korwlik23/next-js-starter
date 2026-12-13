import { NextRequest } from 'next/server'
import { withAuth } from '@/lib/authorize'
import { InviteUserService, InvitationServiceError } from '@/modules/tenant/invitation.service'
import { createInvitationSchema } from '@/modules/tenant/invitation.schema'
import { BillingDomainError, billingErrorResponse } from '@/modules/billing/errors'
import { successResponse, badRequest, errorResponse, serverError } from '@/utils/api'
import { ERROR_CODES } from '@/constants'
import { getLocaleFromRequest, translate } from '@/i18n/server'

export const POST = withAuth(
  async (req: Request, { user }: any) => {
    const locale = getLocaleFromRequest(req as NextRequest)
    const t = (key: string) => translate(locale, key)

    try {
      const body = await req.json()
      const parsed = createInvitationSchema.safeParse(body)
      if (!parsed.success) {
        return badRequest(
          t('api.errors.validation'),
          ERROR_CODES.VALIDATION_ERROR,
          parsed.error.flatten().fieldErrors as Record<string, string[]>
        )
      }
      const { email, roleId, tenantId } = parsed.data

      const invite = await InviteUserService(user.userId, email, roleId, tenantId)
      return successResponse(invite, t('api.messages.invitationSent'))
    } catch (error: any) {
      if (error instanceof BillingDomainError)
        return billingErrorResponse(error, req as NextRequest)
      if (error instanceof InvitationServiceError) {
        const messageKey =
          error.code === 'INVITE_ACCOUNT_INELIGIBLE'
            ? 'api.messages.inviteAccountIneligible'
            : 'api.messages.inviteInvalid'
        return errorResponse(t(messageKey), error.status, error.code, error.fieldErrors)
      }
      return serverError(t('api.errors.server'))
    }
  },
  { permission: 'team.invite' }
)
