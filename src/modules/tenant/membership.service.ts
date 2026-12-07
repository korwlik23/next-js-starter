import prisma from '@/lib/prisma'
import { runUnscoped } from '@/lib/tenant-context'
import { GetHighestRole, GetRoleLevel } from '@/lib/role-hierarchy'
import { CreateAuditLog } from '@/lib/audit'

export type TeamMemberRemovalErrorCode =
  | 'TEAM_MEMBER_NOT_FOUND'
  | 'TEAM_CANNOT_REMOVE_SELF'
  | 'TEAM_REMOVE_FORBIDDEN'

const ERROR_STATUS: Record<TeamMemberRemovalErrorCode, number> = {
  TEAM_MEMBER_NOT_FOUND: 404,
  TEAM_CANNOT_REMOVE_SELF: 400,
  TEAM_REMOVE_FORBIDDEN: 403,
}

export class TeamMemberRemovalError extends Error {
  readonly code: TeamMemberRemovalErrorCode
  readonly status: number

  constructor(code: TeamMemberRemovalErrorCode) {
    super(code)
    this.name = 'TeamMemberRemovalError'
    this.code = code
    this.status = ERROR_STATUS[code]
  }
}

async function GetTenantRoleNames(
  transaction: { userRole: { findMany: typeof prisma.userRole.findMany } },
  userId: string,
  tenantId: string
): Promise<string[]> {
  const assignments = await transaction.userRole.findMany({
    where: {
      userId,
      OR: [{ tenantId }, { role: { tenantId } }],
    },
    select: { role: { select: { name: true } } },
  })

  return assignments.map(({ role }) => role.name)
}

/** Detach one member from the caller's database-confirmed tenant. */
export async function RemoveTeamMemberService(actorId: string, targetId: string): Promise<void> {
  const tenantId = await runUnscoped('Detach a member using explicit tenant conditions', () =>
    prisma.$transaction(async (transaction) => {
      const actor = await transaction.user.findFirst({
        where: { id: actorId, tenantId: { not: null } },
        select: { id: true, tenantId: true },
      })

      if (!actor?.tenantId) throw new TeamMemberRemovalError('TEAM_MEMBER_NOT_FOUND')

      const target = await transaction.user.findFirst({
        where: { id: targetId, tenantId: actor.tenantId, deletedAt: null },
        select: { id: true },
      })

      if (!target) throw new TeamMemberRemovalError('TEAM_MEMBER_NOT_FOUND')
      if (actorId === targetId) throw new TeamMemberRemovalError('TEAM_CANNOT_REMOVE_SELF')

      const actorRoles = await GetTenantRoleNames(transaction, actorId, actor.tenantId)
      const targetRoles = await GetTenantRoleNames(transaction, targetId, actor.tenantId)
      const actorHighestRole = GetHighestRole(actorRoles)
      const targetHighestRole = GetHighestRole(targetRoles)
      const actorLevel = actorHighestRole ? GetRoleLevel(actorHighestRole) : 0
      const targetLevel = targetHighestRole ? GetRoleLevel(targetHighestRole) : 0

      if (actorLevel <= targetLevel) {
        throw new TeamMemberRemovalError('TEAM_REMOVE_FORBIDDEN')
      }

      const update = await transaction.user.updateMany({
        where: { id: targetId, tenantId: actor.tenantId, deletedAt: null },
        data: { tenantId: null },
      })

      if (update.count !== 1) throw new TeamMemberRemovalError('TEAM_MEMBER_NOT_FOUND')

      await transaction.userRole.deleteMany({
        where: {
          userId: targetId,
          OR: [{ tenantId: actor.tenantId }, { role: { tenantId: actor.tenantId } }],
        },
      })

      const memberRole = await transaction.role.findFirst({
        where: { name: 'member', tenantId: null, isSystem: true },
        select: { id: true },
      })

      if (memberRole) {
        await transaction.userRole.upsert({
          where: { userId_roleId: { userId: targetId, roleId: memberRole.id } },
          update: { tenantId: null },
          create: { userId: targetId, roleId: memberRole.id, tenantId: null },
        })
      }

      const now = new Date()
      await transaction.refreshToken.updateMany({
        where: { userId: targetId, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      })

      return actor.tenantId
    })
  )

  await CreateAuditLog({
    action: 'TEAM_MEMBER_REMOVED',
    userId: actorId,
    tenantId,
    entity: 'User',
    entityId: targetId,
  })
}
