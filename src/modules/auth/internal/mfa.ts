import prisma from '@/lib/prisma'
import { signAuthTokens } from '@/lib/jwt'
import { GenerateId } from '@/lib/ulid'
import {
  buildTotpUri,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  verifyTotpCode,
} from '@/lib/totp'
import { appConfig } from '@/config'
import { MFA_CHALLENGE_EXPIRES_MS, REFRESH_TOKEN_EXPIRES_MS } from './constants'
import { BuildTokenPayload } from './principal'
import type { LoginContext } from './types'

/**
 * เปิด MFA challenge หลังจากรหัสผ่านถูกต้อง แต่ยังไม่ออก token จริง
 */
export async function createMfaChallenge(userId: string, context: LoginContext = {}) {
  const expiresAt = new Date(Date.now() + MFA_CHALLENGE_EXPIRES_MS)

  const challenge = await prisma.mfaChallenge.create({
    data: {
      id: GenerateId(),
      userId,
      expiresAt,
      ipAddress: context.ipAddress || null,
      userAgent: context.userAgent || null,
    },
  })

  return {
    mfaRequired: true as const,
    challengeId: challenge.id,
    expiresAt: challenge.expiresAt.toISOString(),
  }
}

/**
 * เริ่มตั้งค่า TOTP — เก็บ secret แบบเข้ารหัสและยังไม่เปิดใช้จนกว่าจะยืนยัน
 */
export async function StartMfaSetupService(userId: string, email: string) {
  const existingSetting = await prisma.userMfaSetting.findUnique({ where: { userId } })
  if (existingSetting?.enabled) throw new Error('MFA_ALREADY_ENABLED')

  const secret = generateTotpSecret()
  const encrypted = encryptSecret(secret)

  if (existingSetting) {
    await updateDisabledMfaSetup(userId, encrypted)
  } else {
    try {
      await prisma.userMfaSetting.create({
        data: {
          id: GenerateId(),
          userId,
          secretEncrypted: encrypted,
          enabled: false,
        },
      })
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error
      await updateDisabledMfaSetup(userId, encrypted)
    }
  }

  return {
    secret,
    otpauthUrl: buildTotpUri({
      issuer: appConfig.name,
      accountName: email,
      secret,
    }),
  }
}

async function updateDisabledMfaSetup(userId: string, secretEncrypted: string) {
  const update = await prisma.userMfaSetting.updateMany({
    where: { userId, enabled: false },
    data: { secretEncrypted, enabled: false, confirmedAt: null },
  })

  if (update.count === 1) return

  const currentSetting = await prisma.userMfaSetting.findUnique({ where: { userId } })
  if (currentSetting?.enabled) throw new Error('MFA_ALREADY_ENABLED')
  throw new Error('MFA_SETUP_CONFLICT')
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002'
}

/**
 * ยืนยันการตั้งค่า TOTP แล้วออกชุด recovery code ใหม่
 */
export async function ConfirmMfaSetupService(userId: string, code: string) {
  const setting = await prisma.userMfaSetting.findUnique({ where: { userId } })
  if (!setting) throw new Error('MFA_SETUP_NOT_STARTED')
  if (setting.enabled) throw new Error('MFA_ALREADY_ENABLED')

  const secret = decryptSecret(setting.secretEncrypted)
  if (!verifyTotpCode(secret, code)) {
    throw new Error('MFA_INVALID_CODE')
  }

  const recoveryCodes = generateRecoveryCodes()
  const now = new Date()

  await prisma.$transaction(async (transaction) => {
    const update = await transaction.userMfaSetting.updateMany({
      where: { userId, enabled: false, secretEncrypted: setting.secretEncrypted },
      data: { enabled: true, confirmedAt: now },
    })

    if (update.count !== 1) {
      const currentSetting = await transaction.userMfaSetting.findUnique({ where: { userId } })
      throw new Error(currentSetting?.enabled ? 'MFA_ALREADY_ENABLED' : 'MFA_SETUP_CHANGED')
    }

    await transaction.mfaRecoveryCode.deleteMany({ where: { userId } })
    await transaction.mfaRecoveryCode.createMany({
      data: recoveryCodes.map((recoveryCode) => ({
        id: GenerateId(),
        userId,
        codeHash: hashRecoveryCode(recoveryCode),
      })),
    })
  })

  return { enabled: true, recoveryCodes }
}

/**
 * ปิด MFA — ต้องยืนยันด้วยรหัสปัจจุบันก่อน และล้าง recovery code ทิ้ง
 */
export async function DisableMfaService(userId: string, code: string) {
  const setting = await prisma.userMfaSetting.findUnique({ where: { userId } })
  if (!setting?.enabled) throw new Error('MFA_NOT_ENABLED')

  const secret = decryptSecret(setting.secretEncrypted)
  const validTotpCode = verifyTotpCode(secret, code)

  await prisma.$transaction(async (transaction) => {
    if (!validTotpCode && !(await consumeRecoveryCode(userId, code, transaction))) {
      throw new Error('MFA_INVALID_CODE')
    }

    const update = await transaction.userMfaSetting.updateMany({
      where: { userId, enabled: true, secretEncrypted: setting.secretEncrypted },
      data: { enabled: false, confirmedAt: null },
    })
    if (update.count !== 1) throw new Error('MFA_DISABLE_CONFLICT')

    await transaction.mfaRecoveryCode.deleteMany({ where: { userId } })
  })

  return { enabled: false }
}

type RecoveryCodeClient = Pick<typeof prisma, 'mfaRecoveryCode'>

/** ใช้ recovery code หนึ่งใบ ใบเดิมใช้ซ้ำไม่ได้ */
async function consumeRecoveryCode(
  userId: string,
  code: string,
  client: RecoveryCodeClient = prisma
) {
  const codeHash = hashRecoveryCode(code)
  const recoveryCode = await client.mfaRecoveryCode.findUnique({ where: { codeHash } })

  if (!recoveryCode || recoveryCode.userId !== userId || recoveryCode.usedAt) {
    return false
  }

  const consume = await client.mfaRecoveryCode.updateMany({
    where: { id: recoveryCode.id, userId, usedAt: null },
    data: { usedAt: new Date() },
  })

  return consume.count === 1
}

/**
 * ตรวจ MFA challenge แล้วออก token จริง
 * รับได้ทั้งรหัส TOTP และ recovery code; challenge ใช้ได้ครั้งเดียว
 */
export async function VerifyMfaChallengeService(challengeId: string, code: string) {
  const challenge = await prisma.mfaChallenge.findUnique({
    where: { id: challengeId },
    include: {
      user: {
        include: {
          mfaSetting: true,
          roles: {
            include: {
              role: {
                include: {
                  permissions: {
                    include: { permission: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  })

  const now = new Date()
  if (!challenge || challenge.consumedAt || challenge.expiresAt <= now) {
    throw new Error('MFA_CHALLENGE_INVALID')
  }

  if (!challenge.user?.isActive || challenge.user.deletedAt) {
    throw new Error('MFA_CHALLENGE_INVALID')
  }

  const setting = challenge.user.mfaSetting
  if (!setting?.enabled) throw new Error('MFA_NOT_ENABLED')

  const secret = decryptSecret(setting.secretEncrypted)
  const codeValid =
    verifyTotpCode(secret, code) || (await consumeRecoveryCode(challenge.userId, code))

  if (!codeValid) throw new Error('MFA_INVALID_CODE')

  const sessionId = GenerateId()
  const payload = { ...BuildTokenPayload(challenge.user), sid: sessionId }
  const tokens = await signAuthTokens(payload)

  await prisma.$transaction(async (transaction) => {
    const claimedAt = new Date()
    const claim = await transaction.mfaChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        expiresAt: { gt: claimedAt },
      },
      data: { consumedAt: claimedAt },
    })

    if (claim.count !== 1) throw new Error('MFA_CHALLENGE_INVALID')

    await transaction.refreshToken.create({
      data: {
        id: sessionId,
        userId: challenge.userId,
        token: tokens.refreshToken,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_EXPIRES_MS),
      },
    })
  })

  return { tokens, user: payload }
}
