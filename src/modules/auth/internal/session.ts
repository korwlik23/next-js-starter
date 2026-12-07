import bcrypt from 'bcryptjs'
import prisma from '@/lib/prisma'
import { signAccessToken, signAuthTokens, verifyRefreshToken } from '@/lib/jwt'
import { logger } from '@/lib/logger'
import { authConfig } from '@/config'
import type { LoginInput } from '../schema'
import type { TokenPayload } from '@/types'
import { AuthRepository } from '../repository'
import { assertLoginNotLocked, clearLoginFailures, recordLoginFailure } from './login-throttle'
import { createMfaChallenge } from './mfa'
import {
  BuildTokenPayload,
  createSessionId,
  GetUserWithPermissions,
  issueRefreshToken,
} from './principal'
import { normalizeEmail } from './tokens'
import type { LoginContext, LoginServiceResult } from './types'

/** ออก access/refresh token และบันทึก refresh-token record ของ session */
export async function IssueSessionService(userId: string) {
  const session_user = await GetUserWithPermissions(userId)
  if (!session_user || session_user.isActive === false || session_user.deletedAt) {
    throw new Error('Account is inactive or deleted')
  }

  const sessionId = createSessionId()
  const payload = { ...BuildTokenPayload(session_user), sid: sessionId }
  const tokens = await signAuthTokens(payload)

  await issueRefreshToken(userId, tokens.refreshToken, sessionId)

  return { tokens, user: payload }
}

/** ส่งผู้ใช้ไปยืนยัน MFA หรือออก session ตามการตั้งค่าของบัญชี */
export async function IssueSessionOrMfaChallengeService(
  userId: string,
  context: LoginContext = {}
): Promise<LoginServiceResult> {
  const mfaSetting = await prisma.userMfaSetting.findUnique({ where: { userId } })
  if (mfaSetting?.enabled) return createMfaChallenge(userId, context)

  return IssueSessionService(userId)
}

/**
 * ล็อกอินด้วยอีเมลและรหัสผ่าน
 *
 * ผู้ใช้ที่ไม่มีอยู่จริงและรหัสผ่านผิดคืน error เดียวกัน เพื่อไม่ให้ใช้ทดสอบว่า
 * อีเมลใดมีในระบบ ทุกความล้มเหลวถูกนับเข้าเกณฑ์การล็อก
 */
export async function LoginService(
  input_data: LoginInput,
  context: LoginContext = {}
): Promise<LoginServiceResult> {
  const email = normalizeEmail(input_data.email)
  await assertLoginNotLocked(email, context.ipAddress)

  const user = await AuthRepository.findUserByEmail(email)

  if (!user || !user.isActive || user.deletedAt) {
    await recordLoginFailure(email, context.ipAddress)
    throw new Error('AUTH_INVALID_CREDENTIALS')
  }

  const password_match = await bcrypt.compare(input_data.password, user.password)
  if (!password_match) {
    await recordLoginFailure(email, context.ipAddress)
    throw new Error('AUTH_INVALID_CREDENTIALS')
  }

  if (authConfig.requireEmailVerification && !user.emailVerifiedAt) {
    throw new Error('AUTH_EMAIL_NOT_VERIFIED')
  }

  const loginResult = await IssueSessionOrMfaChallengeService(user.id, context)

  await clearLoginFailures(email, context.ipAddress)
  if (loginResult.mfaRequired) return loginResult

  logger.info(`User logged in: ${user.email}`)
  return loginResult
}

/**
 * ออก access token ใหม่จาก refresh token ที่ยังไม่ถูกเพิกถอน
 *
 * สิทธิ์ถูกอ่านใหม่จากฐานข้อมูลทุกครั้ง การถอน role จึงมีผลกับ token รอบถัดไป
 */
export async function RefreshTokenService(
  refresh_token: string
): Promise<{ accessToken: string; user: TokenPayload }> {
  const user_id = await verifyRefreshToken(refresh_token)
  if (!user_id) throw new Error('Invalid refresh token')

  const stored_token = await AuthRepository.findRefreshToken(refresh_token, user_id)
  if (!stored_token) throw new Error('Refresh token expired or revoked')

  const user_with_perms = await GetUserWithPermissions(user_id)
  if (!user_with_perms || !user_with_perms.isActive || user_with_perms.deletedAt) {
    throw new Error('Account is inactive or deleted')
  }
  // access token ใบใหม่ต้องผูกกับ session เดิม ไม่งั้นการเพิกถอน session นั้นจะไม่มีผล
  const payload = { ...BuildTokenPayload(user_with_perms), sid: stored_token.id }
  const access_token = await signAccessToken(payload)

  return { accessToken: access_token, user: payload }
}

/**
 * เพิกถอน refresh token
 * ระบุ token เพื่อออกจากระบบเฉพาะเครื่องนั้น ไม่ระบุคือออกจากทุกเครื่อง
 */
export async function LogoutService(user_id: string, refresh_token?: string) {
  if (refresh_token) {
    await prisma.refreshToken.updateMany({
      where: { userId: user_id, token: refresh_token },
      data: { revokedAt: new Date() },
    })
  } else {
    await prisma.refreshToken.updateMany({
      where: { userId: user_id, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  }
  logger.info(`User logged out: ${user_id}`)
}
