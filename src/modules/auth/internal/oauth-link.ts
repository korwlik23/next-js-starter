import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { GenerateId } from '@/lib/ulid'

interface LinkOAuthAccountInput {
  userId: string
  provider: string
  providerAccountId: string
  accessToken?: string
}

/**
 * ผูก Google/GitHub เข้ากับผู้ใช้ที่มีอยู่แล้ว
 *
 * ถ้าบัญชีไม่เคยยืนยันอีเมล คนที่สมัครไว้อาจไม่ใช่เจ้าของอีเมล จึงล้างรหัสผ่าน
 * และ session เดิมทั้งหมดก่อนส่งบัญชีให้คนที่ผู้ให้บริการยืนยันแล้ว
 */
export async function LinkOAuthAccountService({
  userId,
  provider,
  providerAccountId,
  accessToken,
}: LinkOAuthAccountInput) {
  const securedUnverifiedUser = await prisma.$transaction(async (transaction) => {
    const user = await transaction.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerifiedAt: true },
    })

    if (!user) throw new Error('AUTH_USER_NOT_FOUND')

    const shouldSecureAccount = user.emailVerifiedAt === null
    if (shouldSecureAccount) {
      const securedAt = new Date()
      const updated = await transaction.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { password: '', emailVerifiedAt: securedAt },
      })

      if (updated.count !== 1) throw new Error('AUTH_OAUTH_LINK_CONFLICT')

      await transaction.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: securedAt },
      })
      await transaction.resetPasswordToken.deleteMany({ where: { email: user.email } })
      await transaction.emailVerificationToken.deleteMany({ where: { userId } })
      await transaction.mfaChallenge.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: securedAt },
      })
    }

    await transaction.account.create({
      data: {
        id: GenerateId(),
        userId,
        provider,
        providerAccountId,
        ...(accessToken ? { access_token: accessToken } : {}),
      },
    })

    return shouldSecureAccount
  })

  if (securedUnverifiedUser) {
    await CreateAuditLog({
      action: 'AUTH_OAUTH_ACCOUNT_SECURED',
      userId,
      entity: 'User',
      entityId: userId,
      metadata: { provider },
    })
  }
}
