import {
  ConfirmMfaSetupService,
  DisableMfaService,
  StartMfaSetupService,
} from '@/modules/auth/internal/mfa'
import prisma from '@/lib/prisma'
import { decryptSecret, hashRecoveryCode, verifyTotpCode } from '@/lib/totp'

jest.mock('@/lib/prisma', () => {
  const prismaMock = {
    userMfaSetting: {
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
    mfaRecoveryCode: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    $transaction: jest.fn(),
  }

  return { __esModule: true, default: prismaMock }
})
jest.mock('@/lib/totp', () => ({
  buildTotpUri: jest.fn().mockReturnValue('otpauth://test'),
  decryptSecret: jest.fn().mockReturnValue('totp-secret'),
  encryptSecret: jest.fn().mockReturnValue('encrypted-secret'),
  generateRecoveryCodes: jest.fn().mockReturnValue(['recovery-code']),
  generateTotpSecret: jest.fn().mockReturnValue('new-totp-secret'),
  hashRecoveryCode: jest.fn().mockReturnValue('hashed-recovery-code'),
  verifyTotpCode: jest.fn().mockReturnValue(true),
}))
jest.mock('@/lib/jwt', () => ({
  signAuthTokens: jest.fn(),
  verifyRefreshToken: jest.fn(),
  signAccessToken: jest.fn(),
}))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn().mockReturnValue('generated-id') }))

const db = prisma as any

describe('MFA setup and recovery protection', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    db.$transaction.mockImplementation(async (operation: any) =>
      typeof operation === 'function' ? operation(db) : Promise.all(operation)
    )
  })

  it('refuses setup for enabled MFA without writing anything', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({ userId: 'user-1', enabled: true })

    await expect(StartMfaSetupService('user-1', 'user@example.com')).rejects.toThrow(
      'MFA_ALREADY_ENABLED'
    )

    expect(db.userMfaSetting.create).not.toHaveBeenCalled()
    expect(db.userMfaSetting.updateMany).not.toHaveBeenCalled()
    expect(db.userMfaSetting.update).not.toHaveBeenCalled()
  })

  it('refuses setup when a conditional update loses a race to MFA confirmation', async () => {
    db.userMfaSetting.findUnique
      .mockResolvedValueOnce({ userId: 'user-1', enabled: false })
      .mockResolvedValueOnce({ userId: 'user-1', enabled: true })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 0 })

    await expect(StartMfaSetupService('user-1', 'user@example.com')).rejects.toThrow(
      'MFA_ALREADY_ENABLED'
    )

    expect(db.userMfaSetting.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', enabled: false },
      data: {
        secretEncrypted: 'encrypted-secret',
        enabled: false,
        confirmedAt: null,
      },
    })
    expect(db.userMfaSetting.update).not.toHaveBeenCalled()
  })

  it('creates the first MFA setup row', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue(null)
    db.userMfaSetting.create.mockResolvedValue({})

    await expect(StartMfaSetupService('user-1', 'user@example.com')).resolves.toMatchObject({
      secret: 'new-totp-secret',
      otpauthUrl: 'otpauth://test',
    })

    expect(db.userMfaSetting.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'user-1', enabled: false }),
    })
    expect(db.userMfaSetting.updateMany).not.toHaveBeenCalled()
  })

  it('restarts setup only through a conditional update of a disabled row', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({ userId: 'user-1', enabled: false })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 1 })

    await StartMfaSetupService('user-1', 'user@example.com')

    expect(db.userMfaSetting.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', enabled: false },
      data: {
        secretEncrypted: 'encrypted-secret',
        enabled: false,
        confirmedAt: null,
      },
    })
  })

  it('does not overwrite an enabled row when first-row creation loses a unique race', async () => {
    db.userMfaSetting.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ userId: 'user-1', enabled: true })
    db.userMfaSetting.create.mockRejectedValue({ code: 'P2002' })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 0 })

    await expect(StartMfaSetupService('user-1', 'user@example.com')).rejects.toThrow(
      'MFA_ALREADY_ENABLED'
    )

    expect(db.userMfaSetting.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1', enabled: false } })
    )
    expect(db.userMfaSetting.update).not.toHaveBeenCalled()
  })

  it('refuses to confirm setup when MFA is already enabled', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({
      userId: 'user-1',
      enabled: true,
      secretEncrypted: 'encrypted-secret',
    })

    await expect(ConfirmMfaSetupService('user-1', '123456')).rejects.toThrow('MFA_ALREADY_ENABLED')

    expect(verifyTotpCode).not.toHaveBeenCalled()
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('confirms only the disabled setup secret that was verified', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({
      userId: 'user-1',
      enabled: false,
      secretEncrypted: 'encrypted-secret',
    })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 1 })

    await expect(ConfirmMfaSetupService('user-1', '123456')).resolves.toEqual({
      enabled: true,
      recoveryCodes: ['recovery-code'],
    })

    expect(db.userMfaSetting.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', enabled: false, secretEncrypted: 'encrypted-secret' },
      data: { enabled: true, confirmedAt: expect.any(Date) },
    })
    expect(db.mfaRecoveryCode.createMany).toHaveBeenCalled()
  })

  it('does not confirm a setup whose secret changed after code verification', async () => {
    db.userMfaSetting.findUnique
      .mockResolvedValueOnce({
        userId: 'user-1',
        enabled: false,
        secretEncrypted: 'verified-secret',
      })
      .mockResolvedValueOnce({
        userId: 'user-1',
        enabled: false,
        secretEncrypted: 'newer-secret',
      })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 0 })

    await expect(ConfirmMfaSetupService('user-1', '123456')).rejects.toThrow('MFA_SETUP_CHANGED')

    expect(db.userMfaSetting.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', enabled: false, secretEncrypted: 'verified-secret' },
      data: { enabled: true, confirmedAt: expect.any(Date) },
    })
    expect(db.mfaRecoveryCode.createMany).not.toHaveBeenCalled()
  })

  it('disables MFA with a valid TOTP code', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({
      userId: 'user-1',
      enabled: true,
      secretEncrypted: 'encrypted-secret',
    })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 1 })

    await expect(DisableMfaService('user-1', '123456')).resolves.toEqual({ enabled: false })

    expect(decryptSecret).toHaveBeenCalledWith('encrypted-secret')
    expect(db.userMfaSetting.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', enabled: true, secretEncrypted: 'encrypted-secret' },
        data: { enabled: false, confirmedAt: null },
      })
    )
    expect(db.mfaRecoveryCode.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } })
  })

  it('disables MFA with and atomically consumes an unused recovery code', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({
      userId: 'user-1',
      enabled: true,
      secretEncrypted: 'encrypted-secret',
    })
    jest.mocked(verifyTotpCode).mockReturnValue(false)
    db.mfaRecoveryCode.findUnique.mockResolvedValue({
      id: 'recovery-1',
      userId: 'user-1',
      usedAt: null,
    })
    db.mfaRecoveryCode.updateMany.mockResolvedValue({ count: 1 })
    db.userMfaSetting.updateMany.mockResolvedValue({ count: 1 })

    await expect(DisableMfaService('user-1', 'recovery-code')).resolves.toEqual({
      enabled: false,
    })

    expect(hashRecoveryCode).toHaveBeenCalledWith('recovery-code')
    expect(db.mfaRecoveryCode.updateMany).toHaveBeenCalledWith({
      where: { id: 'recovery-1', userId: 'user-1', usedAt: null },
      data: { usedAt: expect.any(Date) },
    })
  })

  it('refuses an already used recovery code', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({
      userId: 'user-1',
      enabled: true,
      secretEncrypted: 'encrypted-secret',
    })
    jest.mocked(verifyTotpCode).mockReturnValue(false)
    db.mfaRecoveryCode.findUnique.mockResolvedValue({
      id: 'recovery-1',
      userId: 'user-1',
      usedAt: new Date(),
    })

    await expect(DisableMfaService('user-1', 'recovery-code')).rejects.toThrow('MFA_INVALID_CODE')

    expect(db.mfaRecoveryCode.updateMany).not.toHaveBeenCalled()
    expect(db.userMfaSetting.updateMany).not.toHaveBeenCalled()
  })

  it('refuses a recovery code that another request consumes first', async () => {
    db.userMfaSetting.findUnique.mockResolvedValue({
      userId: 'user-1',
      enabled: true,
      secretEncrypted: 'encrypted-secret',
    })
    jest.mocked(verifyTotpCode).mockReturnValue(false)
    db.mfaRecoveryCode.findUnique.mockResolvedValue({
      id: 'recovery-1',
      userId: 'user-1',
      usedAt: null,
    })
    db.mfaRecoveryCode.updateMany.mockResolvedValue({ count: 0 })

    await expect(DisableMfaService('user-1', 'recovery-code')).rejects.toThrow('MFA_INVALID_CODE')

    expect(db.mfaRecoveryCode.updateMany).toHaveBeenCalled()
    expect(db.userMfaSetting.updateMany).not.toHaveBeenCalled()
  })
})
