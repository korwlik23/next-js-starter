import bcrypt from 'bcryptjs'
import { ERROR_CODES } from '@/constants'
import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { assertLoginNotLocked, recordLoginFailure } from './login-throttle'

export class AccountDeletionError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number
  ) {
    super(message)
    this.name = 'AccountDeletionError'
  }
}

const ADMIN_ROLE_NAMES = ['admin', 'owner']

function isTenantAdmin(user: {
  tenantId: string | null
  roles: Array<{
    tenantId: string | null
    role: { name: string; tenantId: string | null }
  }>
}) {
  if (!user.tenantId) return false

  return user.roles.some(
    (assignment) =>
      ADMIN_ROLE_NAMES.includes(assignment.role.name) &&
      (assignment.tenantId === user.tenantId || assignment.role.tenantId === user.tenantId)
  )
}

function isPlatformOwner(user: {
  tenantId: string | null
  roles: Array<{
    tenantId: string | null
    role: { name: string; tenantId: string | null }
  }>
}) {
  return (
    user.tenantId === null &&
    user.roles.some(
      (assignment) =>
        assignment.role.name === 'owner' &&
        assignment.tenantId === null &&
        assignment.role.tenantId === null
    )
  )
}

const userWithRoles = {
  id: true,
  email: true,
  password: true,
  tenantId: true,
  isActive: true,
  deletedAt: true,
  roles: {
    select: {
      tenantId: true,
      role: { select: { name: true, tenantId: true } },
    },
  },
} as const

/** Verify the current password and atomically remove the account's access. */
export async function DeleteAccountService(
  userId: string,
  password: string,
  ipAddress?: string | null
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: userWithRoles,
  })

  if (!user || !user.isActive || user.deletedAt) {
    throw new AccountDeletionError('Account is unavailable', 'ACCOUNT_NOT_FOUND', 404)
  }

  if (!user.password) {
    throw new AccountDeletionError(
      'Set a password before deleting this account',
      'ACCOUNT_PASSWORD_NOT_SET',
      400
    )
  }

  await assertLoginNotLocked(user.email, ipAddress)
  const passwordMatches = await bcrypt.compare(password, user.password)
  if (!passwordMatches) {
    await recordLoginFailure(user.email, ipAddress)
    throw new AccountDeletionError('Invalid credentials', ERROR_CODES.INVALID_CREDENTIALS, 400)
  }

  const now = new Date()
  try {
    await prisma.$transaction(
      async (tx) => {
        const currentUser = await tx.user.findUnique({
          where: { id: userId },
          select: userWithRoles,
        })
        if (!currentUser || !currentUser.isActive || currentUser.deletedAt) {
          throw new AccountDeletionError('Account is unavailable', 'ACCOUNT_NOT_FOUND', 404)
        }

        if (isTenantAdmin(currentUser)) {
          const otherActiveMembers = await tx.user.count({
            where: {
              tenantId: currentUser.tenantId,
              isActive: true,
              deletedAt: null,
              id: { not: userId },
            },
          })

          if (otherActiveMembers > 0) {
            const otherAdmins = await tx.user.findMany({
              where: {
                id: { not: userId },
                tenantId: currentUser.tenantId,
                isActive: true,
                deletedAt: null,
                roles: { some: { role: { name: { in: ADMIN_ROLE_NAMES } } } },
              },
              select: {
                id: true,
                roles: {
                  select: {
                    tenantId: true,
                    role: { select: { name: true, tenantId: true } },
                  },
                },
              },
            })
            const hasOtherTenantAdmin = otherAdmins.some((candidate) =>
              candidate.roles.some(
                (assignment) =>
                  ADMIN_ROLE_NAMES.includes(assignment.role.name) &&
                  (assignment.tenantId === currentUser.tenantId ||
                    assignment.role.tenantId === currentUser.tenantId)
              )
            )

            if (!hasOtherTenantAdmin) {
              throw new AccountDeletionError(
                'Transfer tenant administration before deleting this account',
                'ACCOUNT_LAST_ADMIN',
                409
              )
            }
          }
        }

        if (isPlatformOwner(currentUser)) {
          const otherOwners = await tx.user.findMany({
            where: {
              id: { not: userId },
              tenantId: null,
              isActive: true,
              deletedAt: null,
              roles: {
                some: {
                  tenantId: null,
                  role: { name: 'owner', tenantId: null },
                },
              },
            },
            select: { id: true },
          })

          if (otherOwners.length === 0) {
            throw new AccountDeletionError(
              'Transfer platform ownership before deleting this account',
              'ACCOUNT_LAST_ADMIN',
              409
            )
          }
        }

        const deleted = await tx.user.updateMany({
          where: {
            id: userId,
            password: user.password,
            isActive: true,
            deletedAt: null,
          },
          data: { isActive: false, deletedAt: now },
        })
        if (deleted.count !== 1) {
          throw new AccountDeletionError('Account is unavailable', 'ACCOUNT_NOT_FOUND', 404)
        }

        await tx.refreshToken.updateMany({
          where: { userId },
          data: { revokedAt: now },
        })
        await tx.resetPasswordToken.deleteMany({ where: { email: user.email } })
        await tx.emailVerificationToken.deleteMany({ where: { userId } })
      },
      { isolationLevel: 'Serializable' }
    )
  } catch (error) {
    if (error instanceof AccountDeletionError) throw error
    if ((error as { code?: string })?.code === 'P2034') {
      throw new AccountDeletionError(
        'Account administration changed; retry the request',
        'ACCOUNT_LAST_ADMIN',
        409
      )
    }
    throw error
  }

  await CreateAuditLog({
    action: 'ACCOUNT_DELETE',
    userId,
    tenantId: user.tenantId ?? undefined,
    entity: 'User',
    entityId: userId,
  })
}
