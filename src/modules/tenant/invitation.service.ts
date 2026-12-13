import { randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { InvitationStatus } from '@/constants/enums'
import { CreateAuditLog } from '@/lib/audit'
import prisma from '@/lib/prisma'
import { runUnscoped } from '@/lib/tenant-context'
import { GenerateId } from '@/lib/ulid'
import { EmailService } from '@/services/email.service'
import { hashToken, normalizeEmail } from '@/modules/auth/internal/tokens'
import { assertSeatAvailable } from '@/modules/billing/seats'
import type { AcceptInvitationInput } from './invitation.schema'

type InviteErrorCode =
  | 'INVITE_ACCOUNT_INELIGIBLE'
  | 'INVITE_EMAIL_MISMATCH'
  | 'INVITE_INVALID'
  | 'INVITE_LOGIN_REQUIRED'
  | 'INVITE_NOT_FOUND'
  | 'INVITE_ROLE_INVALID'
  | 'AUTH_FORBIDDEN'
  | 'REQ_VALIDATION_ERROR'

export class InvitationServiceError extends Error {
  constructor(
    public readonly code: InviteErrorCode,
    public readonly status: number,
    public readonly fieldErrors?: Record<string, string[]>
  ) {
    super(code)
    this.name = 'InvitationServiceError'
  }
}

type RoleRow = { id: string; name: string; tenantId: string | null; isSystem: boolean }
type InvitationRow = {
  id: string
  email: string
  tenantId: string
  roleId: string
  status: string
  expiresAt: Date
  tenant: { id: string; name: string; isActive: boolean; deletedAt: Date | null } | null
  role: RoleRow | null
}
type InvitationDb = Pick<typeof prisma, 'invitation' | 'tenant' | 'role' | 'user' | 'userRole'>

const SAFE_INVITATION_SELECT = {
  id: true,
  email: true,
  tenantId: true,
  roleId: true,
  status: true,
  expiresAt: true,
  createdAt: true,
} as const

function isRoleAssignable(role: RoleRow | null, tenantId: string) {
  return Boolean(
    role &&
    (role.tenantId === tenantId ||
      (role.tenantId === null && role.isSystem && role.name === 'member'))
  )
}

async function findAssignableRole(
  roleIdOrName: string,
  tenantId: string,
  db: InvitationDb = prisma
): Promise<RoleRow | null> {
  return runUnscoped('Resolve invitation role within its explicit tenant', () =>
    db.role.findFirst({
      where: {
        AND: [
          { OR: [{ id: roleIdOrName }, { name: roleIdOrName }] },
          { OR: [{ tenantId }, { tenantId: null, isSystem: true, name: 'member' }] },
        ],
      },
      select: { id: true, name: true, tenantId: true, isSystem: true },
    })
  )
}

async function findUserByEmail(email: string, tenantId: string, db: InvitationDb = prisma) {
  return runUnscoped('Resolve invitation email across explicit tenant boundaries', () =>
    db.user.findFirst({
      where: {
        email,
        OR: [{ tenantId }, { tenantId: { not: tenantId } }, { tenantId: null }],
      },
      select: {
        id: true,
        email: true,
        tenantId: true,
        isActive: true,
        deletedAt: true,
      },
    })
  )
}

async function findInvitationByToken(
  token: string,
  db: InvitationDb = prisma
): Promise<InvitationRow | null> {
  const invitation = await runUnscoped('Resolve invitation token hash', () =>
    db.invitation.findFirst({
      where: { token: hashToken(token) },
      select: {
        id: true,
        email: true,
        tenantId: true,
        roleId: true,
        status: true,
        expiresAt: true,
        tenant: { select: { id: true, name: true, isActive: true, deletedAt: true } },
      },
    })
  )
  if (!invitation) return null

  const role = await findAssignableRole(invitation.roleId, invitation.tenantId, db)
  return { ...invitation, role }
}

function isInvitationUsable(invitation: InvitationRow | null, now = new Date()) {
  return Boolean(
    invitation &&
    invitation.status === InvitationStatus.PENDING &&
    invitation.expiresAt > now &&
    invitation.tenant?.isActive &&
    !invitation.tenant.deletedAt &&
    isRoleAssignable(invitation.role, invitation.tenantId)
  )
}

function invalidInvitation(): never {
  throw new InvitationServiceError('INVITE_INVALID', 404)
}

function ineligibleAccount(): never {
  throw new InvitationServiceError('INVITE_ACCOUNT_INELIGIBLE', 409)
}

function validateNewAccountInput(input: AcceptInvitationInput) {
  const errors: Record<string, string[]> = {}
  const name = input.name?.trim()

  if (!name || name.length < 2 || name.length > 100) {
    errors.name = ['Name must be between 2 and 100 characters']
  }
  if (!input.password || input.password.length < 8) {
    errors.password = ['Password must be at least 8 characters']
  }
  if (!input.confirmPassword || input.password !== input.confirmPassword) {
    errors.confirmPassword = ['Passwords do not match']
  }

  if (Object.keys(errors).length > 0) {
    throw new InvitationServiceError('REQ_VALIDATION_ERROR', 400, errors)
  }

  return { name: name!, password: input.password! }
}

async function assertExistingAccountCanJoin(
  user: { id: string; tenantId: string | null; isActive: boolean; deletedAt: Date | null },
  db: InvitationDb = prisma
) {
  if (!user.isActive || user.deletedAt || user.tenantId !== null) ineligibleAccount()

  const userRoles = await runUnscoped('Check global roles before tenant join', () =>
    db.userRole.findMany({
      where: { userId: user.id },
      select: {
        tenantId: true,
        role: { select: { name: true, tenantId: true, isSystem: true } },
      },
    })
  )

  if (
    userRoles.some(
      ({ tenantId, role }) =>
        tenantId !== null || !(role.tenantId === null && role.isSystem && role.name === 'member')
    )
  ) {
    ineligibleAccount()
  }
}

function isUniqueEmailViolation(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2002') {
    return false
  }

  const target = (error as { meta?: { target?: unknown } }).meta?.target
  return (
    target === undefined ||
    (Array.isArray(target) &&
      target.some((field) => String(field).toLowerCase().includes('email'))) ||
    (typeof target === 'string' && target.toLowerCase().includes('email'))
  )
}

export async function InviteUserService(
  inviterId: string,
  email: string,
  roleIdOrName: string,
  tenantId: string
) {
  const normalizedEmail = normalizeEmail(email)
  const inviter = await prisma.user.findFirst({
    where: { id: inviterId, tenantId },
    select: { id: true, name: true, tenantId: true },
  })
  if (!inviter || inviter.tenantId !== tenantId) {
    throw new InvitationServiceError('AUTH_FORBIDDEN', 403)
  }

  const tenant = (await prisma.tenant.findFirst({
    where: { id: tenantId, isActive: true, deletedAt: null },
    select: { id: true, name: true },
  })) as { id: string; name: string } | null
  if (!tenant) throw new InvitationServiceError('INVITE_ROLE_INVALID', 400)

  const role = (await findAssignableRole(roleIdOrName, tenantId)) as RoleRow | null
  if (!role || !isRoleAssignable(role, tenantId)) {
    throw new InvitationServiceError('INVITE_ROLE_INVALID', 400)
  }

  const existingUser = await findUserByEmail(normalizedEmail, tenantId)
  if (existingUser?.tenantId) {
    throw new InvitationServiceError('INVITE_ACCOUNT_INELIGIBLE', 409)
  }

  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const invitation = await prisma.$transaction(async (tx) => {
    await assertSeatAvailable(tx, tenantId)
    await tx.invitation.updateMany({
      where: { tenantId, email: normalizedEmail, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.REJECTED },
    })

    return tx.invitation.create({
      data: {
        id: GenerateId(),
        email: normalizedEmail,
        tenantId,
        roleId: role.id,
        token: hashToken(token),
        status: InvitationStatus.PENDING,
        expiresAt,
      },
      select: SAFE_INVITATION_SELECT,
    })
  })

  await EmailService.SendTeamInviteEmail(normalizedEmail, inviter.name, tenant.name, token)
  await CreateAuditLog({
    action: 'TEAM_INVITATION_CREATED',
    userId: inviterId,
    tenantId,
    entity: 'Invitation',
    entityId: invitation.id,
    metadata: { email: normalizedEmail, roleId: role.id },
  })

  return {
    id: invitation.id,
    email: invitation.email,
    tenantId: invitation.tenantId,
    roleId: invitation.roleId,
    status: invitation.status,
    expiresAt: invitation.expiresAt,
    createdAt: invitation.createdAt,
  }
}

export async function PreviewInvitationService(token: string) {
  const invitation = await findInvitationByToken(token)
  if (!isInvitationUsable(invitation)) invalidInvitation()

  const account = await findUserByEmail(normalizeEmail(invitation!.email), invitation!.tenantId)
  return {
    email: invitation!.email,
    tenantName: invitation!.tenant!.name,
    roleName: invitation!.role!.name,
    expiresAt: invitation!.expiresAt,
    accountExists: Boolean(account),
  }
}

export async function AcceptInvitationService(
  input: AcceptInvitationInput,
  authUser: { sub: string; email: string } | null
) {
  const invitation = await findInvitationByToken(input.token)
  if (!isInvitationUsable(invitation)) invalidInvitation()

  const invitedEmail = normalizeEmail(invitation!.email)
  const existingUser = await findUserByEmail(invitedEmail, invitation!.tenantId)

  if (existingUser) {
    if (!authUser) throw new InvitationServiceError('INVITE_LOGIN_REQUIRED', 401)
    if (normalizeEmail(authUser.email) !== invitedEmail || authUser.sub !== existingUser.id) {
      throw new InvitationServiceError('INVITE_EMAIL_MISMATCH', 403)
    }
    await assertExistingAccountCanJoin(existingUser)
  }

  const newAccount = existingUser ? null : validateNewAccountInput(input)
  const passwordHash = newAccount ? await bcrypt.hash(newAccount.password, 12) : null
  const now = new Date()

  let userId: string
  try {
    userId = await prisma.$transaction(async (tx) => {
      // Lock the tenant before any other row: concurrent joins that claim their
      // invitation first end up waiting on each other and deadlock.
      await assertSeatAvailable(tx, invitation!.tenantId)

      const claim = await runUnscoped('Claim invitation once before writes', () =>
        tx.invitation.updateMany({
          where: {
            id: invitation!.id,
            status: InvitationStatus.PENDING,
            expiresAt: { gt: now },
          },
          data: { status: InvitationStatus.ACCEPTED },
        })
      )
      if (claim.count !== 1) invalidInvitation()

      const tenant = await tx.tenant.findFirst({
        where: { id: invitation!.tenantId, isActive: true, deletedAt: null },
        select: { id: true },
      })
      const role = await findAssignableRole(invitation!.roleId, invitation!.tenantId, tx)
      if (!tenant || !role || !isRoleAssignable(role, invitation!.tenantId)) invalidInvitation()

      const currentUser = await findUserByEmail(invitedEmail, invitation!.tenantId, tx)
      if (!currentUser) {
        if (!newAccount || !passwordHash) ineligibleAccount()
        const created = await tx.user.create({
          data: {
            id: GenerateId(),
            name: newAccount.name,
            email: invitedEmail,
            password: passwordHash,
            tenantId: invitation!.tenantId,
            isActive: true,
            emailVerifiedAt: now,
            roles: { create: { roleId: role!.id, tenantId: invitation!.tenantId } },
          },
          select: { id: true },
        })
        return created.id
      }

      if (!authUser) throw new InvitationServiceError('INVITE_LOGIN_REQUIRED', 401)
      if (normalizeEmail(authUser.email) !== invitedEmail || authUser.sub !== currentUser.id) {
        throw new InvitationServiceError('INVITE_EMAIL_MISMATCH', 403)
      }
      await assertExistingAccountCanJoin(currentUser, tx)

      const updated = await runUnscoped('Join user only while it has no tenant', () =>
        tx.user.updateMany({
          where: {
            id: currentUser.id,
            tenantId: null,
            isActive: true,
            deletedAt: null,
          },
          data: { tenantId: invitation!.tenantId },
        })
      )
      if (updated.count !== 1) ineligibleAccount()

      await runUnscoped('Replace roles with the invited tenant role', async () => {
        await tx.userRole.deleteMany({
          where: { userId: currentUser.id, roleId: { not: role!.id } },
        })
        await tx.userRole.upsert({
          where: { userId_roleId: { userId: currentUser.id, roleId: role!.id } },
          update: { tenantId: invitation!.tenantId },
          create: { userId: currentUser.id, roleId: role!.id, tenantId: invitation!.tenantId },
        })
      })

      return currentUser.id
    })
  } catch (error) {
    if (isUniqueEmailViolation(error)) ineligibleAccount()
    throw error
  }

  await CreateAuditLog({
    action: 'TEAM_INVITATION_ACCEPTED',
    userId,
    tenantId: invitation!.tenantId,
    entity: 'Invitation',
    entityId: invitation!.id,
    metadata: { email: invitedEmail, roleId: invitation!.roleId },
  })

  return { tenantId: invitation!.tenantId, userId }
}

export async function CancelInvitationService(
  invitationId: string,
  tenantId: string | null,
  actorId: string
) {
  if (!tenantId) throw new InvitationServiceError('INVITE_NOT_FOUND', 404)

  const result = await prisma.invitation.updateMany({
    where: { id: invitationId, tenantId, status: InvitationStatus.PENDING },
    data: { status: InvitationStatus.REJECTED },
  })

  if (result.count !== 1) throw new InvitationServiceError('INVITE_NOT_FOUND', 404)

  await CreateAuditLog({
    action: 'TEAM_INVITATION_CANCELLED',
    userId: actorId,
    tenantId,
    entity: 'Invitation',
    entityId: invitationId,
  })
}
