import { getAuthUserFromRequest } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { runUnscoped } from '@/lib/tenant-context'

export class PlatformOperatorRequiredError extends Error {
  readonly code = 'PLATFORM_OPERATOR_REQUIRED'

  constructor() {
    super('Platform operator access is required')
    this.name = 'PlatformOperatorRequiredError'
  }
}

export class PlatformOperatorUnauthenticatedError extends Error {
  constructor() {
    super('Authentication is required')
    this.name = 'PlatformOperatorUnauthenticatedError'
  }
}

export type PlatformOperatorPrincipal = {
  userId: string
  tenantId: string | null
}

export async function requirePlatformOperator(
  request: Request
): Promise<PlatformOperatorPrincipal> {
  const session = await getAuthUserFromRequest(request)
  if (!session) throw new PlatformOperatorUnauthenticatedError()
  if (session.impersonatorId) throw new PlatformOperatorRequiredError()

  if (session.sid) {
    const activeSession = await runUnscoped('verify platform operator session', () =>
      prisma.refreshToken.findFirst({
        where: {
          id: session.sid,
          userId: session.sub,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      })
    )
    if (!activeSession) throw new PlatformOperatorUnauthenticatedError()
  }

  const user = await runUnscoped('load platform operator from database', () =>
    prisma.user.findUnique({
      where: { id: session.sub },
      select: {
        id: true,
        tenantId: true,
        isActive: true,
        deletedAt: true,
        isPlatformOperator: true,
      },
    })
  )

  if (!user || !user.isActive || user.deletedAt || !user.isPlatformOperator) {
    throw new PlatformOperatorRequiredError()
  }

  return { userId: user.id, tenantId: user.tenantId ?? null }
}
