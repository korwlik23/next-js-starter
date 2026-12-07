import type { NextRequest } from 'next/server'
import { withAuth } from '@/lib/authorize'
import { logger } from '@/lib/logger'
import {
  RemoveTeamMemberService,
  type TeamMemberRemovalErrorCode,
} from '@/modules/tenant/membership.service'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import { errorResponse, noContentResponse, serverError } from '@/utils/api'

const REMOVAL_ERRORS: Record<TeamMemberRemovalErrorCode, { status: number; messageKey: string }> = {
  TEAM_MEMBER_NOT_FOUND: { status: 404, messageKey: 'teamMemberNotFound' },
  TEAM_CANNOT_REMOVE_SELF: { status: 400, messageKey: 'teamCannotRemoveSelf' },
  TEAM_REMOVE_FORBIDDEN: { status: 403, messageKey: 'teamRemoveForbidden' },
}

function GetRemovalErrorCode(error: unknown): TeamMemberRemovalErrorCode | null {
  if (!error || typeof error !== 'object' || !('code' in error)) return null

  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && Object.hasOwn(REMOVAL_ERRORS, code)
    ? (code as TeamMemberRemovalErrorCode)
    : null
}

export const DELETE = withAuth(
  async (request: Request, context: any) => {
    const locale = getLocaleFromRequest(request as NextRequest)

    try {
      const { id } = await context.params
      await RemoveTeamMemberService(context.user.userId, id)
      return noContentResponse()
    } catch (error) {
      const code = GetRemovalErrorCode(error)
      if (code) {
        const { status, messageKey } = REMOVAL_ERRORS[code]
        return errorResponse(translate(locale, `api.messages.${messageKey}`), status, code)
      }

      logger.error('Remove tenant member error', { error })
      return serverError(translate(locale, 'api.messages.teamMemberRemoveError'))
    }
  },
  { permission: 'user.update' }
)
