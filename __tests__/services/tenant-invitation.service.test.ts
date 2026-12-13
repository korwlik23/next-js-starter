import { createHash } from 'node:crypto'
import { EmailService } from '@/services/email.service'
import { CreateAuditLog } from '@/lib/audit'
import prisma from '@/lib/prisma'
import { GetMembersAndInvitationsService, InviteUserService } from '@/modules/tenant/service'
import { createInvitationSchema } from '@/modules/tenant/invitation.schema'

jest.mock('@/lib/prisma', () => ({
  tenant: { findUnique: jest.fn(), findFirst: jest.fn() },
  user: { findUnique: jest.fn(), findFirst: jest.fn() },
  role: { findFirst: jest.fn() },
  invitation: {
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    updateMany: jest.fn(),
  },
  userRole: { findMany: jest.fn() },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
}))
jest.mock('@/lib/tenant-context', () => ({
  runUnscoped: (_reason: string, callback: () => unknown) => callback(),
}))
jest.mock('@/services/email.service', () => ({
  EmailService: { SendTeamInviteEmail: jest.fn().mockResolvedValue(undefined) },
}))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn().mockResolvedValue(undefined) }))

const db = prisma as any
const sendInvite = jest.mocked(EmailService.SendTeamInviteEmail)
const baseInvitation = {
  id: 'invite-1',
  email: 'team@example.com',
  tenantId: 'tenant-1',
  roleId: 'role-member',
  status: 'pending',
  expiresAt: new Date(Date.now() + 60_000),
  tenant: { id: 'tenant-1', name: 'Acme', isActive: true, deletedAt: null },
  role: { id: 'role-member', name: 'member', tenantId: null, isSystem: true },
}

describe('team invitation creation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    db.user.findFirst.mockImplementation(({ where }: any) =>
      Promise.resolve(
        where.id === 'inviter-1' ? { id: 'inviter-1', name: 'Inviter', tenantId: 'tenant-1' } : null
      )
    )
    db.user.findUnique.mockResolvedValue(null)
    db.tenant.findFirst.mockResolvedValue({
      id: 'tenant-1',
      name: 'Acme',
      isActive: true,
      deletedAt: null,
    })
    db.role.findFirst.mockResolvedValue({
      id: 'role-member',
      name: 'member',
      tenantId: null,
      isSystem: true,
    })
    db.invitation.updateMany.mockResolvedValue({ count: 0 })
    db.invitation.create.mockImplementation(({ data }: any) =>
      Promise.resolve({ ...data, createdAt: new Date() })
    )
    db.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(prisma))
    db.$queryRaw.mockReset().mockResolvedValue([{ plan: 'pro', members: 1 }])
  })

  it('refuses to invite anyone once the plan is full', async () => {
    db.$queryRaw.mockResolvedValue([{ plan: 'free', members: 3 }])

    await expect(
      InviteUserService('inviter-1', 'team@example.com', 'member', 'tenant-1')
    ).rejects.toMatchObject({ code: 'PLAN_USER_LIMIT_REACHED', status: 403 })
    expect(db.invitation.create).not.toHaveBeenCalled()
    expect(sendInvite).not.toHaveBeenCalled()
  })

  it('accepts surrounding email whitespace before service normalization', () => {
    const parsed = createInvitationSchema.safeParse({
      email: ' Team@Example.com ',
      roleId: 'member',
      tenantId: 'tenant-1',
    })

    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data.email).toBe('Team@Example.com')
  })

  it('normalizes email, stores only a SHA-256 token hash, and never returns the raw token', async () => {
    const invitation = await InviteUserService(
      'inviter-1',
      '  Team@Example.com ',
      'member',
      'tenant-1'
    )
    const rawToken = sendInvite.mock.calls[0][3]
    const storedToken = db.invitation.create.mock.calls[0][0].data.token

    expect(db.invitation.create.mock.calls[0][0].data.email).toBe('team@example.com')
    expect(rawToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(storedToken).toBe(createHash('sha256').update(rawToken).digest('hex'))
    expect(invitation).not.toHaveProperty('token')
    expect(JSON.stringify(invitation)).not.toContain(rawToken)
    expect(db.invitation.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', email: 'team@example.com', status: 'pending' },
      data: { status: 'rejected' },
    })
  })

  it('refuses a global admin role even when the role lookup returns it', async () => {
    db.role.findFirst.mockResolvedValue({
      id: 'global-admin',
      name: 'admin',
      tenantId: null,
      isSystem: true,
    })

    await expect(
      InviteUserService('inviter-1', 'user@example.com', 'global-admin', 'tenant-1')
    ).rejects.toThrow('INVITE_ROLE_INVALID')
  })

  it('refuses the global owner role', async () => {
    db.role.findFirst.mockResolvedValue({
      id: 'global-owner',
      name: 'owner',
      tenantId: null,
      isSystem: true,
    })

    await expect(
      InviteUserService('inviter-1', 'user@example.com', 'global-owner', 'tenant-1')
    ).rejects.toThrow('INVITE_ROLE_INVALID')
    expect(db.invitation.create).not.toHaveBeenCalled()
  })

  it('accepts a tenant-owned role by id', async () => {
    db.role.findFirst.mockResolvedValue({
      id: 'tenant-role-id',
      name: 'operator',
      tenantId: 'tenant-1',
      isSystem: false,
    })

    const invitation = await InviteUserService(
      'inviter-1',
      'operator@example.com',
      'tenant-role-id',
      'tenant-1'
    )

    expect(invitation.roleId).toBe('tenant-role-id')
    expect(db.role.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { OR: [{ id: 'tenant-role-id' }, { name: 'tenant-role-id' }] },
            { OR: [{ tenantId: 'tenant-1' }, { tenantId: null, isSystem: true, name: 'member' }] },
          ],
        },
      })
    )
  })

  it('refuses to create an invitation for an account already bound to another tenant', async () => {
    db.user.findFirst.mockImplementation(({ where }: any) =>
      Promise.resolve(
        where.id === 'inviter-1'
          ? { id: 'inviter-1', name: 'Inviter', tenantId: 'tenant-1' }
          : {
              id: 'other-tenant-user',
              email: 'user@example.com',
              tenantId: 'tenant-2',
              isActive: true,
              deletedAt: null,
            }
      )
    )

    await expect(
      InviteUserService('inviter-1', 'user@example.com', 'member', 'tenant-1')
    ).rejects.toMatchObject({ code: 'INVITE_ACCOUNT_INELIGIBLE', status: 409 })
    expect(db.invitation.create).not.toHaveBeenCalled()
  })

  it('does not select invitation tokens for the team member response', async () => {
    db.userRole.findMany.mockResolvedValue([])
    db.invitation.findMany.mockResolvedValue([])

    await GetMembersAndInvitationsService('tenant-1')

    expect(db.invitation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({ token: true }),
      })
    )
  })

  it('previews a valid invitation without exposing its token', async () => {
    const rawToken = 'invitation-preview-token'
    const expiresAt = new Date(Date.now() + 60_000)
    db.invitation.findFirst.mockResolvedValue({
      id: 'invite-1',
      email: 'team@example.com',
      tenantId: 'tenant-1',
      roleId: 'role-member',
      status: 'pending',
      expiresAt,
      tenant: { id: 'tenant-1', name: 'Acme', isActive: true, deletedAt: null },
      role: { id: 'role-member', name: 'member', tenantId: null, isSystem: true },
    })
    db.user.findFirst.mockResolvedValue(null)
    const { PreviewInvitationService } =
      (await import('@/modules/tenant/invitation.service')) as any
    const preview = PreviewInvitationService ? await PreviewInvitationService(rawToken) : null

    expect(preview).toEqual({
      email: 'team@example.com',
      tenantName: 'Acme',
      roleName: 'member',
      expiresAt,
      accountExists: false,
    })
    expect(JSON.stringify(preview)).not.toContain(rawToken)
    expect(db.invitation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.not.objectContaining({ token: true }),
      })
    )
    const userLookup = db.user.findFirst.mock.calls.at(-1)?.[0]
    expect(userLookup.select).not.toHaveProperty('password')
  })

  it.each([
    ['unknown', null, null],
    ['already used', { ...baseInvitation, status: 'accepted' }, baseInvitation.role],
    ['cancelled', { ...baseInvitation, status: 'rejected' }, baseInvitation.role],
    [
      'expired',
      { ...baseInvitation, expiresAt: new Date(Date.now() - 1_000) },
      baseInvitation.role,
    ],
    [
      'inactive tenant',
      { ...baseInvitation, tenant: { ...baseInvitation.tenant, isActive: false } },
      baseInvitation.role,
    ],
    [
      'unassignable role',
      baseInvitation,
      { id: 'global-admin', name: 'admin', tenantId: null, isSystem: true },
    ],
  ])('conceals the %s invitation state behind INVITE_INVALID', async (_state, row, role) => {
    db.invitation.findFirst.mockResolvedValue(row)
    db.role.findFirst.mockResolvedValue(role)
    const { PreviewInvitationService } =
      (await import('@/modules/tenant/invitation.service')) as any

    await expect(PreviewInvitationService('invalid-or-unavailable')).rejects.toMatchObject({
      code: 'INVITE_INVALID',
      status: 404,
    })
  })

  it('cancels only a pending invitation in the requested tenant and audits it', async () => {
    db.invitation.updateMany.mockResolvedValue({ count: 1 })
    const { CancelInvitationService } = (await import('@/modules/tenant/invitation.service')) as any
    const result = CancelInvitationService
      ? await CancelInvitationService('invite-1', 'tenant-1', 'admin-1')
      : null

    expect(result).toBeUndefined()
    expect(db.invitation.updateMany).toHaveBeenCalledWith({
      where: { id: 'invite-1', tenantId: 'tenant-1', status: 'pending' },
      data: { status: 'rejected' },
    })
    expect(jest.mocked(CreateAuditLog)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'TEAM_INVITATION_CANCELLED',
        userId: 'admin-1',
        tenantId: 'tenant-1',
        entityId: 'invite-1',
      })
    )
  })

  it('returns INVITE_NOT_FOUND when a cancellation cannot claim a pending tenant invite', async () => {
    db.invitation.updateMany.mockResolvedValue({ count: 0 })
    const { CancelInvitationService } = (await import('@/modules/tenant/invitation.service')) as any
    const result = CancelInvitationService
      ? CancelInvitationService('invite-1', 'tenant-1', 'admin-1')
      : Promise.reject(Object.assign(new Error('service missing'), { code: 'SERVICE_MISSING' }))

    await expect(result).rejects.toMatchObject({ code: 'INVITE_NOT_FOUND', status: 404 })
    expect(jest.mocked(CreateAuditLog)).not.toHaveBeenCalled()
  })
})
