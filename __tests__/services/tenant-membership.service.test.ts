import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { RemoveTeamMemberService } from '@/modules/tenant/membership.service'

jest.mock('@/lib/prisma', () => {
  const prisma = {
    user: { findFirst: jest.fn(), updateMany: jest.fn(), delete: jest.fn() },
    userRole: { findMany: jest.fn(), deleteMany: jest.fn(), upsert: jest.fn() },
    role: { findFirst: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  }

  return { __esModule: true, default: prisma, prisma }
})
jest.mock('@/lib/tenant-context', () => ({
  runUnscoped: (_reason: string, callback: () => unknown) => callback(),
}))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn().mockResolvedValue(undefined) }))

const db = prisma as any
const tx = {
  user: db.user,
  userRole: db.userRole,
  role: db.role,
  refreshToken: db.refreshToken,
}

function setUsers({
  actorTenantId = 'tenant-1',
  targetTenantId = 'tenant-1',
  targetDeletedAt = null,
}: {
  actorTenantId?: string | null
  targetTenantId?: string | null
  targetDeletedAt?: Date | null
} = {}) {
  db.user.findFirst.mockImplementation(({ where }: any) => {
    if (where.id === 'actor-1') {
      return Promise.resolve(actorTenantId ? { id: 'actor-1', tenantId: actorTenantId } : null)
    }
    if (where.id === 'target-1') {
      return Promise.resolve(
        targetTenantId === actorTenantId && targetDeletedAt === null
          ? { id: 'target-1', tenantId: targetTenantId, deletedAt: null }
          : null
      )
    }
    return Promise.resolve(null)
  })
}

function setRoles(actorRoles: string[], targetRoles: string[]) {
  db.userRole.findMany.mockImplementation(({ where }: any) =>
    Promise.resolve(
      (where.userId === 'actor-1' ? actorRoles : targetRoles).map((name) => ({ role: { name } }))
    )
  )
}

describe('RemoveTeamMemberService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    setUsers()
    setRoles(['admin'], ['member'])
    db.$transaction.mockImplementation((callback: (transaction: unknown) => unknown) =>
      callback(tx)
    )
    db.user.updateMany.mockResolvedValue({ count: 1 })
    db.userRole.deleteMany.mockResolvedValue({ count: 1 })
    db.userRole.upsert.mockResolvedValue({})
    db.role.findFirst.mockResolvedValue({ id: 'global-member-role' })
    db.refreshToken.updateMany.mockResolvedValue({ count: 2 })
  })

  it('returns TEAM_MEMBER_NOT_FOUND when the database caller has no tenant', async () => {
    setUsers({ actorTenantId: null })

    await expect(RemoveTeamMemberService('actor-1', 'target-1')).rejects.toMatchObject({
      code: 'TEAM_MEMBER_NOT_FOUND',
      status: 404,
    })
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it('conceals a target from another tenant as TEAM_MEMBER_NOT_FOUND', async () => {
    setUsers({ targetTenantId: 'tenant-2' })

    await expect(RemoveTeamMemberService('actor-1', 'target-1')).rejects.toMatchObject({
      code: 'TEAM_MEMBER_NOT_FOUND',
      status: 404,
    })
    expect(db.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'target-1', tenantId: 'tenant-1', deletedAt: null }),
      })
    )
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it('returns TEAM_MEMBER_NOT_FOUND for a soft-deleted target', async () => {
    setUsers({ targetDeletedAt: new Date() })

    await expect(RemoveTeamMemberService('actor-1', 'target-1')).rejects.toMatchObject({
      code: 'TEAM_MEMBER_NOT_FOUND',
      status: 404,
    })
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it('returns TEAM_CANNOT_REMOVE_SELF for the caller', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'actor-1', tenantId: 'tenant-1', deletedAt: null })

    await expect(RemoveTeamMemberService('actor-1', 'actor-1')).rejects.toMatchObject({
      code: 'TEAM_CANNOT_REMOVE_SELF',
      status: 400,
    })
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it('returns TEAM_REMOVE_FORBIDDEN for equal highest roles', async () => {
    setRoles(['admin'], ['admin'])

    await expect(RemoveTeamMemberService('actor-1', 'target-1')).rejects.toMatchObject({
      code: 'TEAM_REMOVE_FORBIDDEN',
      status: 403,
    })
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['no caller roles and no target roles', [], []],
    ['an unknown caller role and no target roles', ['custom-unknown'], []],
    ['no caller roles and an unknown target role', [], ['custom-unknown']],
  ])('treats %s as level zero and refuses removal', async (_case, actorRoles, targetRoles) => {
    setRoles(actorRoles, targetRoles)

    await expect(RemoveTeamMemberService('actor-1', 'target-1')).rejects.toMatchObject({
      code: 'TEAM_REMOVE_FORBIDDEN',
      status: 403,
    })
    expect(db.user.updateMany).not.toHaveBeenCalled()
  })

  it('detaches the account, replaces tenant roles with global member, revokes sessions, and audits', async () => {
    await RemoveTeamMemberService('actor-1', 'target-1')

    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'target-1', tenantId: 'tenant-1', deletedAt: null },
      data: { tenantId: null },
    })
    expect(db.userRole.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: 'target-1',
        OR: [{ tenantId: 'tenant-1' }, { role: { tenantId: 'tenant-1' } }],
      },
    })
    expect(db.role.findFirst).toHaveBeenCalledWith({
      where: { name: 'member', tenantId: null, isSystem: true },
      select: { id: true },
    })
    expect(db.userRole.upsert).toHaveBeenCalledWith({
      where: { userId_roleId: { userId: 'target-1', roleId: 'global-member-role' } },
      update: { tenantId: null },
      create: { userId: 'target-1', roleId: 'global-member-role', tenantId: null },
    })
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'target-1',
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      data: { revokedAt: expect.any(Date) },
    })
    expect(db.user.delete).not.toHaveBeenCalled()
    expect(jest.mocked(CreateAuditLog)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'TEAM_MEMBER_REMOVED',
        userId: 'actor-1',
        tenantId: 'tenant-1',
        entity: 'User',
        entityId: 'target-1',
      })
    )
  })

  it('returns TEAM_MEMBER_NOT_FOUND when the guarded update count is zero', async () => {
    db.user.updateMany.mockResolvedValue({ count: 0 })

    await expect(RemoveTeamMemberService('actor-1', 'target-1')).rejects.toMatchObject({
      code: 'TEAM_MEMBER_NOT_FOUND',
      status: 404,
    })
    expect(db.userRole.deleteMany).not.toHaveBeenCalled()
    expect(db.userRole.upsert).not.toHaveBeenCalled()
    expect(db.refreshToken.updateMany).not.toHaveBeenCalled()
    expect(jest.mocked(CreateAuditLog)).not.toHaveBeenCalled()
  })
})
