import { NextRequest } from 'next/server'
import { verifyMfaChallengeService } from '@/modules/auth/service'
import { setAuthCookies } from '@/lib/auth'
import { badRequest, successResponse } from '@/utils/api'
import { logger } from '@/lib/logger'
import { describeError } from '@/utils/describe-error'
import { ClearMfaChallengeCookie, GetMfaChallengeCookieName } from '@/lib/mfa-challenge-cookie'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    // login ผ่าน Google/GitHub ไม่ส่ง challengeId มาใน body เพราะเก็บไว้ใน httpOnly cookie
    const challengeId =
      typeof body?.challengeId === 'string'
        ? body.challengeId
        : req.cookies.get(GetMfaChallengeCookieName())?.value
    const code = typeof body?.code === 'string' ? body.code : ''

    if (!challengeId || !code) {
      const response = badRequest('MFA challenge and code are required', 'MFA_CHALLENGE_INVALID')
      ClearMfaChallengeCookie(response)
      return response
    }

    const { tokens, user } = await verifyMfaChallengeService(challengeId, code)
    await setAuthCookies(tokens.accessToken, tokens.refreshToken)

    const response = successResponse(
      {
        user: {
          id: user.sub,
          name: user.name,
          email: user.email,
          roles: user.roles,
          permissions: user.permissions,
          tenantId: user.tenantId,
        },
      },
      'Signed in successfully'
    )
    ClearMfaChallengeCookie(response)
    return response
  } catch (error) {
    const invalidCode = error instanceof Error && error.message === 'MFA_INVALID_CODE'
    logger.warn('MFA verification failed', { error: describeError(error) })

    const response = badRequest(
      'MFA challenge or code is invalid',
      invalidCode ? 'MFA_INVALID_CODE' : 'MFA_CHALLENGE_INVALID'
    )
    if (!invalidCode) ClearMfaChallengeCookie(response)
    return response
  }
}
