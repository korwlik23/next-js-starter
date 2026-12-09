import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { LinkOAuthAccountService } from '@/modules/auth/internal/oauth-link'

jest.mock('@/lib/prisma', () => {
  const prismaMock = {
    user: { findUnique: jest.fn(), updateMany: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    resetPasswordToken: { deleteMany: jest.fn() },
    emailVerificationToken: { deleteMany: jest.fn() },
    mfaChallenge: { updateMany: jest.fn() },
    userMfaSetting: { updateMany: jest.fn() },
    mfaRecoveryCode: { deleteMany: jest.fn() },
    userRole: { create: jest.fn() },
    account: { create: jest.fn() },
    $transaction: jest.fn(),
  }

  return { __esModule: true, default: prismaMock }
})
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn() }))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn().mockReturnValue('account-id') }))

const db = prisma as any
let state: Record<string, any>
let events: string[]

function setTransactionMock() {
  db.$transaction.mockImplementation(async (operation: any) => {
    const before = { ...state }
    events.push('transaction:start')
    try {
      const result = await operation(db)
      events.push('transaction:commit')
      return result
    } catch (error) {
      state = before
      events.push('transaction:rollback')
      throw error
    }
  })
}

describe('LinkOAuthAccountService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    state = {
      email: 'user@example.com',
      password: 'attacker-chosen-password',
      emailVerifiedAt: null,
      sessionsRevoked: false,
      resetTokensDeleted: false,
      verificationTokensDeleted: false,
      challengesConsumed: false,
      account: null,
    }
    events = []

    db.user.findUnique.mockImplementation(async () => ({
      email: state.email,
      emailVerifiedAt: state.emailVerifiedAt,
    }))
    db.user.updateMany.mockImplementation(async ({ data }: any) => {
      if (state.emailVerifiedAt !== null) return { count: 0 }
      Object.assign(state, data)
      return { count: 1 }
    })
    db.refreshToken.updateMany.mockImplementation(async () => {
      state.sessionsRevoked = true
      return { count: 1 }
    })
    db.resetPasswordToken.deleteMany.mockImplementation(async () => {
      state.resetTokensDeleted = true
      return { count: 1 }
    })
    db.emailVerificationToken.deleteMany.mockImplementation(async () => {
      state.verificationTokensDeleted = true
      return { count: 1 }
    })
    db.mfaChallenge.updateMany.mockImplementation(async () => {
      state.challengesConsumed = true
      return { count: 1 }
    })
    db.account.create.mockImplementation(async ({ data }: any) => {
      state.account = data
      return data
    })
    jest.mocked(CreateAuditLog).mockImplementation(async () => {
      events.push('audit')
    })
    setTransactionMock()
  })

  it('secures an unverified user and audits only after the transaction commits', async () => {
    await LinkOAuthAccountService({
      userId: 'user-1',
      provider: 'google',
      providerAccountId: 'provider-user-1',
      accessToken: 'provider-token',
    })

    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', emailVerifiedAt: null },
      data: { password: '', emailVerifiedAt: expect.any(Date) },
    })
    expect(db.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
    expect(db.resetPasswordToken.deleteMany).toHaveBeenCalledWith({
      where: { email: 'user@example.com' },
    })
    expect(db.emailVerificationToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    })
    expect(db.mfaChallenge.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', consumedAt: null },
      data: { consumedAt: expect.any(Date) },
    })
    expect(db.account.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: 'account-id',
        userId: 'user-1',
        provider: 'google',
        providerAccountId: 'provider-user-1',
        access_token: 'provider-token',
      }),
    })
    expect(events).toEqual(['transaction:start', 'transaction:commit', 'audit'])
    expect(CreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUTH_OAUTH_ACCOUNT_SECURED',
        userId: 'user-1',
        metadata: { provider: 'google' },
      })
    )
    expect(state).toMatchObject({
      password: '',
      emailVerifiedAt: expect.any(Date),
      sessionsRevoked: true,
      resetTokensDeleted: true,
      verificationTokensDeleted: true,
      challengesConsumed: true,
      account: expect.objectContaining({ provider: 'google', userId: 'user-1' }),
    })
    expect(db.userMfaSetting.updateMany).not.toHaveBeenCalled()
    expect(db.mfaRecoveryCode.deleteMany).not.toHaveBeenCalled()
    expect(db.userRole.create).not.toHaveBeenCalled()
  })

  it('creates an account for a verified user without revoking or deleting anything', async () => {
    state.emailVerifiedAt = new Date('2026-01-01T00:00:00.000Z')

    await LinkOAuthAccountService({
      userId: 'user-1',
      provider: 'github',
      providerAccountId: 'provider-user-2',
    })

    expect(db.user.updateMany).not.toHaveBeenCalled()
    expect(db.refreshToken.updateMany).not.toHaveBeenCalled()
    expect(db.resetPasswordToken.deleteMany).not.toHaveBeenCalled()
    expect(db.emailVerificationToken.deleteMany).not.toHaveBeenCalled()
    expect(db.mfaChallenge.updateMany).not.toHaveBeenCalled()
    expect(db.account.create).toHaveBeenCalled()
    expect(state).toMatchObject({
      password: 'attacker-chosen-password',
      sessionsRevoked: false,
      resetTokensDeleted: false,
      verificationTokensDeleted: false,
      challengesConsumed: false,
    })
    expect(CreateAuditLog).not.toHaveBeenCalled()
  })

  it('rolls back the security changes and account link when a transaction step fails', async () => {
    db.mfaChallenge.updateMany.mockRejectedValue(new Error('challenge write failed'))

    await expect(
      LinkOAuthAccountService({
        userId: 'user-1',
        provider: 'google',
        providerAccountId: 'provider-user-1',
      })
    ).rejects.toThrow('challenge write failed')

    expect(state).toMatchObject({
      password: 'attacker-chosen-password',
      emailVerifiedAt: null,
      sessionsRevoked: false,
      resetTokensDeleted: false,
      verificationTokensDeleted: false,
      challengesConsumed: false,
      account: null,
    })
    expect(events).toEqual(['transaction:start', 'transaction:rollback'])
    expect(CreateAuditLog).not.toHaveBeenCalled()
  })

  it('rolls back the security changes if creating the provider link fails', async () => {
    db.account.create.mockRejectedValue(new Error('account create failed'))

    await expect(
      LinkOAuthAccountService({
        userId: 'user-1',
        provider: 'google',
        providerAccountId: 'provider-user-1',
      })
    ).rejects.toThrow('account create failed')

    expect(state).toMatchObject({
      password: 'attacker-chosen-password',
      emailVerifiedAt: null,
      sessionsRevoked: false,
      resetTokensDeleted: false,
      verificationTokensDeleted: false,
      challengesConsumed: false,
      account: null,
    })
    expect(events).toEqual(['transaction:start', 'transaction:rollback'])
    expect(CreateAuditLog).not.toHaveBeenCalled()
  })

  it('aborts linking if the unverified user update loses a race', async () => {
    db.user.updateMany.mockResolvedValue({ count: 0 })

    await expect(
      LinkOAuthAccountService({
        userId: 'user-1',
        provider: 'google',
        providerAccountId: 'provider-user-1',
      })
    ).rejects.toThrow('AUTH_OAUTH_LINK_CONFLICT')

    expect(db.refreshToken.updateMany).not.toHaveBeenCalled()
    expect(db.account.create).not.toHaveBeenCalled()
    expect(CreateAuditLog).not.toHaveBeenCalled()
  })
})
