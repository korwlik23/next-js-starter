import bcrypt from 'bcryptjs'
import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'

jest.mock('@/lib/prisma', () => ({
  invitation: { findFirst: jest.fn(), updateMany: jest.fn() },
  tenant: { findFirst: jest.fn() },
  role: { findFirst: jest.fn() },
  user: { findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
  userRole: { findMany: jest.fn(), deleteMany: jest.fn(), upsert: jest.fn() },
  $transaction: jest.fn(),
  $queryRaw: jest.fn(),
}))
jest.mock('@/lib/tenant-context', () => ({
  runUnscoped: (_reason: string, callback: () => unknown) => callback(),
}))
jest.mock('bcryptjs', () => ({ hash: jest.fn().mockResolvedValue('hashed-password') }))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/services/email.service', () => ({ EmailService: {} }))

const db = prisma as any
const rawToken = 'raw-invitation-token'
const invitation = {
  id: 'invite-1',
  email: 'new@example.com',
  tenantId: 'tenant-1',
  roleId: 'role-1',
  status: 'pending',
  expiresAt: new Date(Date.now() + 60_000),
  tenant: { id: 'tenant-1', name: 'Acme', isActive: true, deletedAt: null },
  role: { id: 'role-1', name: 'editor', tenantId: 'tenant-1', isSystem: false },
}

async function getAcceptService() {
  const invitationModule = (await import('@/modules/tenant/invitation.service')) as any
  return invitationModule.AcceptInvitationService as
    | ((input: any, authUser: any) => Promise<{ tenantId: string; userId: string }>)
    | undefined
}

describe('AcceptInvitationService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    db.invitation.findFirst.mockResolvedValue(invitation)
    db.invitation.updateMany.mockResolvedValue({ count: 1 })
    db.tenant.findFirst.mockResolvedValue({ id: 'tenant-1' })
    db.role.findFirst.mockResolvedValue(invitation.role)
    db.user.findFirst.mockResolvedValue(null)
    db.user.create.mockResolvedValue({ id: 'new-user' })
    db.user.updateMany.mockResolvedValue({ count: 1 })
    db.userRole.findMany.mockResolvedValue([])
    db.userRole.deleteMany.mockResolvedValue({ count: 0 })
    db.userRole.upsert.mockResolvedValue({})
    db.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(prisma))
    db.$queryRaw.mockReset().mockResolvedValue([{ plan: 'pro', members: 1 }])
  })

  it('refuses to join a full workspace and writes no user', async () => {
    db.$queryRaw.mockResolvedValue([{ plan: 'free', members: 3 }])
    const accept = await getAcceptService()

    await expect(
      accept?.(
        {
          token: rawToken,
          name: 'New Person',
          password: 'strong-pass-1',
          confirmPassword: 'strong-pass-1',
        },
        null
      )
    ).rejects.toMatchObject({ code: 'PLAN_USER_LIMIT_REACHED', status: 403 })
    expect(db.user.create).not.toHaveBeenCalled()
  })

  it('creates a verified account with the invited tenant role and claims the invitation first', async () => {
    const accept = await getAcceptService()
    const result = accept
      ? await accept(
          {
            token: rawToken,
            name: 'New Person',
            password: 'strong-pass-1',
            confirmPassword: 'strong-pass-1',
          },
          null
        )
      : null

    expect(result).toEqual({ tenantId: 'tenant-1', userId: 'new-user' })
    const claimOrder = db.invitation.updateMany.mock.invocationCallOrder[0]
    const createOrder = db.user.create.mock.invocationCallOrder[0]
    expect(claimOrder).toBeLessThan(createOrder)
    // The tenant lock comes first, otherwise concurrent joins deadlock.
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(claimOrder)
    expect(db.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'new@example.com',
          name: 'New Person',
          password: 'hashed-password',
          tenantId: 'tenant-1',
          emailVerifiedAt: expect.any(Date),
          roles: { create: { roleId: 'role-1', tenantId: 'tenant-1' } },
        }),
      })
    )
    expect(bcrypt.hash).toHaveBeenCalledWith('strong-pass-1', 12)
    expect(JSON.stringify(jest.mocked(CreateAuditLog).mock.calls)).not.toContain(rawToken)
  })

  it('requires a signed-in matching account and never accepts an existing account from token alone', async () => {
    db.invitation.findFirst.mockResolvedValue({ ...invitation, email: 'existing@example.com' })
    db.user.findFirst.mockResolvedValue({
      id: 'existing-user',
      email: 'existing@example.com',
      tenantId: null,
      isActive: true,
      deletedAt: null,
    })
    const accept = await getAcceptService()
    const result = accept
      ? accept({ token: rawToken }, null)
      : Promise.reject(Object.assign(new Error('service missing'), { code: 'SERVICE_MISSING' }))

    await expect(result).rejects.toMatchObject({ code: 'INVITE_LOGIN_REQUIRED', status: 401 })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('does not let a signed-in user accept an invitation for a different email', async () => {
    db.invitation.findFirst.mockResolvedValue({ ...invitation, email: 'target@example.com' })
    db.user.findFirst.mockResolvedValue({
      id: 'target-user',
      email: 'target@example.com',
      tenantId: null,
      isActive: true,
      deletedAt: null,
    })
    const accept = await getAcceptService()
    const result = accept
      ? accept({ token: rawToken }, { sub: 'other-user', email: 'other@example.com' })
      : Promise.reject(Object.assign(new Error('service missing'), { code: 'SERVICE_MISSING' }))

    await expect(result).rejects.toMatchObject({ code: 'INVITE_EMAIL_MISMATCH', status: 403 })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('does not let a stale session join an account with the same email but a different subject', async () => {
    db.invitation.findFirst.mockResolvedValue({ ...invitation, email: 'target@example.com' })
    db.user.findFirst.mockResolvedValue({
      id: 'target-user',
      email: 'target@example.com',
      tenantId: null,
      isActive: true,
      deletedAt: null,
    })
    const accept = await getAcceptService()

    await expect(
      accept?.({ token: rawToken }, { sub: 'stale-user', email: 'target@example.com' })
    ).rejects.toMatchObject({ code: 'INVITE_EMAIL_MISMATCH', status: 403 })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it.each([
    ['another tenant', { tenantId: 'tenant-2', isActive: true, deletedAt: null }],
    ['inactive', { tenantId: null, isActive: false, deletedAt: null }],
    ['soft-deleted', { tenantId: null, isActive: true, deletedAt: new Date() }],
  ])('refuses an existing account that is %s', async (_case, userState) => {
    db.invitation.findFirst.mockResolvedValue({ ...invitation, email: 'existing@example.com' })
    db.user.findFirst.mockResolvedValue({
      id: 'existing-user',
      email: 'existing@example.com',
      ...userState,
    })
    const accept = await getAcceptService()

    await expect(
      accept?.({ token: rawToken }, { sub: 'existing-user', email: 'existing@example.com' })
    ).rejects.toMatchObject({ code: 'INVITE_ACCOUNT_INELIGIBLE', status: 409 })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('refuses a platform account holding any global role other than member', async () => {
    db.invitation.findFirst.mockResolvedValue({ ...invitation, email: 'staff@example.com' })
    db.user.findFirst.mockResolvedValue({
      id: 'staff-user',
      email: 'staff@example.com',
      tenantId: null,
      isActive: true,
      deletedAt: null,
    })
    db.userRole.findMany.mockResolvedValue([
      { tenantId: null, role: { name: 'admin', tenantId: null, isSystem: true } },
    ])
    const accept = await getAcceptService()

    await expect(
      accept?.({ token: rawToken }, { sub: 'staff-user', email: 'staff@example.com' })
    ).rejects.toMatchObject({ code: 'INVITE_ACCOUNT_INELIGIBLE', status: 409 })
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('moves an eligible global member into the tenant with only the invited role', async () => {
    db.invitation.findFirst.mockResolvedValue({ ...invitation, email: 'member@example.com' })
    db.user.findFirst.mockResolvedValue({
      id: 'member-user',
      email: 'member@example.com',
      tenantId: null,
      isActive: true,
      deletedAt: null,
    })
    db.userRole.findMany.mockResolvedValue([
      { tenantId: null, role: { name: 'member', tenantId: null, isSystem: true } },
    ])
    const accept = await getAcceptService()

    const result = await accept?.(
      { token: rawToken },
      { sub: 'member-user', email: 'member@example.com' }
    )

    expect(result).toEqual({ tenantId: 'tenant-1', userId: 'member-user' })
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'member-user', tenantId: null, isActive: true, deletedAt: null },
      data: { tenantId: 'tenant-1' },
    })
    expect(db.userRole.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'member-user', roleId: { not: 'role-1' } },
    })
    expect(db.userRole.upsert).toHaveBeenCalledWith({
      where: { userId_roleId: { userId: 'member-user', roleId: 'role-1' } },
      update: { tenantId: 'tenant-1' },
      create: { userId: 'member-user', roleId: 'role-1', tenantId: 'tenant-1' },
    })
  })

  it('returns INVITE_INVALID when the conditional claim affects no row and performs no user write', async () => {
    db.invitation.updateMany.mockResolvedValue({ count: 0 })
    const accept = await getAcceptService()

    await expect(
      accept?.(
        {
          token: rawToken,
          name: 'New Person',
          password: 'strong-pass-1',
          confirmPassword: 'strong-pass-1',
        },
        null
      )
    ).rejects.toMatchObject({ code: 'INVITE_INVALID', status: 404 })
    expect(db.user.create).not.toHaveBeenCalled()
    expect(db.tenant.findFirst).not.toHaveBeenCalled()
  })

  it('maps the email unique-constraint race to an account conflict', async () => {
    db.user.create.mockRejectedValue(
      Object.assign(new Error('unique'), {
        code: 'P2002',
        meta: { target: ['email'] },
      })
    )
    const accept = await getAcceptService()

    await expect(
      accept?.(
        {
          token: rawToken,
          name: 'New Person',
          password: 'strong-pass-1',
          confirmPassword: 'strong-pass-1',
        },
        null
      )
    ).rejects.toMatchObject({ code: 'INVITE_ACCOUNT_INELIGIBLE', status: 409 })
  })

  it('returns validation field errors when a new account has incomplete credentials', async () => {
    const accept = await getAcceptService()

    await expect(
      accept?.({ token: rawToken, name: 'A', password: 'short', confirmPassword: 'no' }, null)
    ).rejects.toMatchObject({
      code: 'REQ_VALIDATION_ERROR',
      status: 400,
      fieldErrors: expect.objectContaining({
        name: expect.any(Array),
        password: expect.any(Array),
        confirmPassword: expect.any(Array),
      }),
    })
    expect(db.$transaction).not.toHaveBeenCalled()
  })
})
