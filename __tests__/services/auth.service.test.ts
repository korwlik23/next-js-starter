import {
  IssueSessionService,
  LoginService,
  RefreshTokenService,
  RegisterService,
  ResetPasswordService,
  ResendEmailVerificationService,
  VerifyMfaChallengeService,
} from '@/modules/auth/service'
import { AuthRepository } from '@/modules/auth/repository'
import bcrypt from 'bcryptjs'
import prisma from '@/lib/prisma'
import { signAccessToken, signAuthTokens } from '@/lib/jwt'
import { verifyTotpCode } from '@/lib/totp'

// Mock dependencies
jest.mock('@/modules/auth/repository')
jest.mock('bcryptjs')
jest.mock('@/lib/prisma', () => ({
  user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
  refreshToken: { create: jest.fn() },
  resetPasswordToken: { findUnique: jest.fn(), deleteMany: jest.fn(), create: jest.fn() },
  role: { findFirst: jest.fn() },
  loginAttempt: {
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    deleteMany: jest.fn(),
  },
  emailVerificationToken: {
    deleteMany: jest.fn(),
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  userMfaSetting: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
    update: jest.fn(),
  },
  mfaChallenge: {
    create: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  mfaRecoveryCode: {
    deleteMany: jest.fn(),
    createMany: jest.fn(),
    findUnique: jest.fn(),
    update: jest.fn(),
  },
  $transaction: jest.fn((operations) => Promise.all(operations)),
}))
jest.mock('@/lib/jwt', () => ({
  signAuthTokens: jest.fn().mockResolvedValue({
    accessToken: 'mock-access-token',
    refreshToken: 'mock-refresh-token',
  }),
  verifyRefreshToken: jest.fn().mockResolvedValue('user-1'),
  signAccessToken: jest.fn().mockResolvedValue('mock-refreshed-access-token'),
}))
jest.mock('@/lib/totp', () => ({
  buildTotpUri: jest.fn(),
  decryptSecret: jest.fn().mockReturnValue('totp-secret'),
  encryptSecret: jest.fn(),
  generateRecoveryCodes: jest.fn(),
  generateTotpSecret: jest.fn(),
  hashRecoveryCode: jest.fn(),
  verifyTotpCode: jest.fn().mockReturnValue(true),
}))
jest.mock('@/lib/inngest', () => ({
  inngest: {
    send: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('@/services/email.service', () => ({
  EmailService: {
    SendEmailVerificationEmail: jest.fn().mockResolvedValue(undefined),
    SendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
    SendTeamInviteEmail: jest.fn().mockResolvedValue(undefined),
    SendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
  },
}))

describe('AuthService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('deleted and inactive account guards', () => {
    it.each([
      ['inactive', false, null],
      ['soft-deleted', true, new Date()],
    ])('does not issue a refresh session to a %s user', async (_state, isActive, deletedAt) => {
      const { AuthRepository } = await import('@/modules/auth/repository')
      ;(AuthRepository.findRefreshToken as jest.Mock).mockResolvedValue({ id: 'session-1' })
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'user@example.com',
        name: 'User',
        tenantId: null,
        isActive,
        deletedAt,
        roles: [],
      })

      await expect(RefreshTokenService('refresh-token')).rejects.toThrow(
        'Account is inactive or deleted'
      )
    })

    it.each([
      ['inactive', false, null],
      ['soft-deleted', true, new Date()],
    ])('does not reset the password of a %s user', async (_state, isActive, deletedAt) => {
      const { AuthRepository } = await import('@/modules/auth/repository')
      ;(prisma.resetPasswordToken.findUnique as jest.Mock).mockResolvedValue({
        email: 'user@example.com',
        expiresAt: new Date(Date.now() + 60_000),
      })
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'user@example.com',
        isActive,
        deletedAt,
      })

      await expect(
        ResetPasswordService({
          token: 'reset-token',
          password: 'new-password',
          confirmPassword: 'new-password',
        } as any)
      ).rejects.toThrow('Account is inactive or deleted')
      expect(bcrypt.hash).not.toHaveBeenCalled()
      expect(prisma.user.update).not.toHaveBeenCalled()
    })
  })

  describe('LoginService', () => {
    it('should throw error if user not found', async () => {
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue(null)
      ;(prisma.loginAttempt.findUnique as jest.Mock).mockResolvedValue(null)
      ;(prisma.userMfaSetting.findUnique as jest.Mock).mockResolvedValue(null)

      await expect(
        LoginService({ email: 'test@example.com', password: 'password' })
      ).rejects.toThrow('AUTH_INVALID_CREDENTIALS')
      expect(prisma.loginAttempt.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'test@example.com',
            failureCount: 1,
          }),
        })
      )
    })

    it('should throw error if password does not match', async () => {
      ;(prisma.loginAttempt.findUnique as jest.Mock).mockResolvedValue(null)
      ;(prisma.userMfaSetting.findUnique as jest.Mock).mockResolvedValue(null)
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        password: 'hashed-password',
        isActive: true,
      })
      ;(bcrypt.compare as jest.Mock).mockResolvedValue(false)

      await expect(
        LoginService({ email: 'test@example.com', password: 'wrong-password' })
      ).rejects.toThrow('AUTH_INVALID_CREDENTIALS')
    })

    it('should lock login when recent failures are over the threshold', async () => {
      ;(prisma.loginAttempt.findUnique as jest.Mock).mockResolvedValue({
        identifier: 'test@example.com:127.0.0.1',
        lockedUntil: new Date(Date.now() + 60_000),
        firstFailedAt: new Date(),
        failureCount: 5,
      })

      await expect(
        LoginService(
          { email: 'test@example.com', password: 'password' },
          { ipAddress: '127.0.0.1' }
        )
      ).rejects.toThrow('AUTH_LOGIN_LOCKED')
    })

    it('should return tokens and payload on successful login', async () => {
      ;(prisma.loginAttempt.findUnique as jest.Mock).mockResolvedValue(null)
      ;(prisma.userMfaSetting.findUnique as jest.Mock).mockResolvedValue(null)
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        password: 'hashed-password',
        isActive: true,
        tenantId: 'tenant-1',
      })
      ;(bcrypt.compare as jest.Mock).mockResolvedValue(true)
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        roles: [
          { tenantId: 'tenant-1', role: { name: 'admin', tenantId: 'tenant-1', permissions: [] } },
        ],
        permissions: [],
        tenantId: 'tenant-1',
      })

      const result = await LoginService({ email: 'test@example.com', password: 'correct-password' })

      expect(result.mfaRequired).not.toBe(true)
      if (result.mfaRequired) throw new Error('Expected token login result')
      expect(result.tokens).toBeDefined()
      expect(result.user).toBeDefined()
      expect(result.user.email).toBe('test@example.com')
      expect(result.user.roles).toContain('admin')
      expect(prisma.refreshToken.create).toHaveBeenCalled()
      expect(prisma.loginAttempt.deleteMany).toHaveBeenCalled()
    })

    it('should return an MFA challenge when MFA is enabled', async () => {
      ;(prisma.loginAttempt.findUnique as jest.Mock).mockResolvedValue(null)
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        password: 'hashed-password',
        isActive: true,
      })
      ;(bcrypt.compare as jest.Mock).mockResolvedValue(true)
      ;(prisma.userMfaSetting.findUnique as jest.Mock).mockResolvedValue({
        userId: 'user-1',
        enabled: true,
      })
      ;(prisma.mfaChallenge.create as jest.Mock).mockResolvedValue({
        id: 'challenge-1',
        expiresAt: new Date(Date.now() + 300_000),
      })

      const result = await LoginService({ email: 'test@example.com', password: 'correct-password' })

      expect(result).toMatchObject({ mfaRequired: true, challengeId: 'challenge-1' })
      expect(prisma.refreshToken.create).not.toHaveBeenCalled()
    })
  })

  describe('IssueSessionService', () => {
    it('stores a refresh session whose id is the access-token sid and preserves it on refresh', async () => {
      const user = {
        id: 'user-1',
        email: 'test@example.com',
        name: 'Test User',
        tenantId: 'tenant-1',
        isActive: true,
        deletedAt: null,
        roles: [
          {
            tenantId: 'tenant-1',
            role: {
              name: 'tenant-admin',
              tenantId: 'tenant-1',
              permissions: [{ permission: { name: 'tenant:read' } }],
            },
          },
          {
            tenantId: 'tenant-2',
            role: {
              name: 'other-tenant-admin',
              tenantId: 'tenant-2',
              permissions: [{ permission: { name: 'other:admin' } }],
            },
          },
        ],
      }
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue(user)
      ;(prisma.refreshToken.create as jest.Mock).mockResolvedValue({})

      const issued = await IssueSessionService('user-1')
      const storedSession = (prisma.refreshToken.create as jest.Mock).mock.calls[0][0].data
      const signedPayload = jest.mocked(signAuthTokens).mock.calls[0][0]

      expect(storedSession.id).toBe(signedPayload.sid)
      expect(storedSession.id).toBe(issued.user.sid)
      expect(storedSession.token).toBe(issued.tokens.refreshToken)
      expect(issued.user.roles).toEqual(['tenant-admin'])
      expect(issued.user.permissions).toEqual(['tenant:read'])
      ;(AuthRepository.findRefreshToken as jest.Mock).mockResolvedValue({ id: storedSession.id })
      const refreshed = await RefreshTokenService(issued.tokens.refreshToken)

      expect(refreshed.user.sid).toBe(storedSession.id)
      expect(jest.mocked(signAccessToken).mock.calls[0][0].sid).toBe(storedSession.id)
    })

    it.each([
      ['missing', null],
      ['inactive', { id: 'user-1', isActive: false, deletedAt: null, roles: [] }],
      ['deleted', { id: 'user-1', isActive: true, deletedAt: new Date(), roles: [] }],
    ])('refuses %s users without signing or storing a session', async (_state, user) => {
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue(user)

      await expect(IssueSessionService('user-1')).rejects.toThrow('Account is inactive or deleted')
      expect(signAuthTokens).not.toHaveBeenCalled()
      expect(prisma.refreshToken.create).not.toHaveBeenCalled()
    })
  })

  describe('VerifyMfaChallengeService', () => {
    const validChallenge = {
      id: 'challenge-1',
      userId: 'user-1',
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      user: {
        id: 'user-1',
        email: 'user@example.com',
        name: 'User',
        tenantId: null,
        isActive: true,
        deletedAt: null,
        roles: [],
        mfaSetting: { enabled: true, secretEncrypted: 'encrypted-secret' },
      },
    }

    it.each([
      ['inactive', false, null],
      ['deleted', true, new Date()],
    ])(
      'refuses an %s challenge user before checking the code',
      async (_state, isActive, deletedAt) => {
        ;(prisma.mfaChallenge.findUnique as jest.Mock).mockResolvedValue({
          ...validChallenge,
          user: { ...validChallenge.user, isActive, deletedAt },
        })

        await expect(VerifyMfaChallengeService('challenge-1', '123456')).rejects.toThrow(
          'MFA_CHALLENGE_INVALID'
        )
        expect(verifyTotpCode).not.toHaveBeenCalled()
        expect(prisma.$transaction).not.toHaveBeenCalled()
      }
    )

    it('does not create a refresh token when another request already claimed the challenge', async () => {
      ;(prisma.mfaChallenge.findUnique as jest.Mock).mockResolvedValue(validChallenge)
      const updateMany = prisma.mfaChallenge.updateMany as jest.Mock
      const createRefreshToken = prisma.refreshToken.create as jest.Mock
      updateMany.mockResolvedValue({ count: 0 })
      ;(prisma.$transaction as jest.Mock).mockImplementation(async (operation: any) => {
        const transactionClient = {
          mfaChallenge: prisma.mfaChallenge,
          refreshToken: prisma.refreshToken,
        }
        return typeof operation === 'function'
          ? operation(transactionClient)
          : Promise.all(operation)
      })

      await expect(VerifyMfaChallengeService('challenge-1', '123456')).rejects.toThrow(
        'MFA_CHALLENGE_INVALID'
      )

      expect(prisma.$transaction).toHaveBeenCalledTimes(1)
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'challenge-1',
            consumedAt: null,
            expiresAt: { gt: expect.any(Date) },
          },
          data: { consumedAt: expect.any(Date) },
        })
      )
      expect(createRefreshToken).not.toHaveBeenCalled()
    })
  })

  describe('RegisterService', () => {
    it('should throw error if email already exists', async () => {
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue({ id: 'existing-user' })

      await expect(
        RegisterService({
          email: 'test@example.com',
          password: 'password',
          confirmPassword: 'password',
          name: 'Test User',
        })
      ).rejects.toThrow('AUTH_EMAIL_IN_USE')
    })

    it('should register successfully and return tokens', async () => {
      ;(AuthRepository.findUserByEmail as jest.Mock).mockResolvedValue(null)
      ;(bcrypt.hash as jest.Mock).mockResolvedValue('hashed-password')
      ;(prisma.role.findFirst as jest.Mock).mockResolvedValue({ id: 'role-1', name: 'member' })
      ;(prisma.emailVerificationToken.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.emailVerificationToken.create as jest.Mock).mockResolvedValue({})
      ;(prisma.user.create as jest.Mock).mockResolvedValue({
        id: 'new-user',
        email: 'new@example.com',
        name: 'New User',
      })
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'new-user',
        email: 'new@example.com',
        name: 'New User',
        roles: [{ role: { name: 'member', tenantId: null, permissions: [] } }],
        permissions: [],
      })

      const result = await RegisterService({
        email: 'new@example.com',
        password: 'password',
        confirmPassword: 'password',
        name: 'New User',
      })

      expect(result.tokens).toBeDefined()
      expect(result.user.email).toBe('new@example.com')
      expect(prisma.user.create).toHaveBeenCalled()
      expect(prisma.emailVerificationToken.create).toHaveBeenCalled()
    })
  })

  describe('ResendEmailVerificationService', () => {
    it('should send a new verification email for an unverified user', async () => {
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        isActive: true,
        deletedAt: null,
        emailVerifiedAt: null,
      })
      ;(prisma.emailVerificationToken.deleteMany as jest.Mock).mockResolvedValue({ count: 0 })
      ;(prisma.emailVerificationToken.create as jest.Mock).mockResolvedValue({})

      const result = await ResendEmailVerificationService('user-1')

      expect(result).toEqual({ sent: true, alreadyVerified: false })
      expect(prisma.emailVerificationToken.create).toHaveBeenCalled()
    })

    it('should not resend when the email is already verified', async () => {
      ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: 'user-1',
        email: 'test@example.com',
        isActive: true,
        deletedAt: null,
        emailVerifiedAt: new Date(),
      })

      const result = await ResendEmailVerificationService('user-1')

      expect(result).toEqual({ sent: false, alreadyVerified: true })
      expect(prisma.emailVerificationToken.create).not.toHaveBeenCalled()
    })
  })
})
