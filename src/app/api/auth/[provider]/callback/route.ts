import { NextRequest, NextResponse } from 'next/server'
import { ExchangeCodeForToken, GetOAuthUserInfo, IsProviderConfigured } from '@/lib/sso'
import { logger } from '@/lib/logger'
import { BuildAppRedirectUrl } from '@/lib/app-url'
import { ClearOAuthStateCookie, GetOAuthStateCookieName, VerifyOAuthState } from '@/lib/oauth-state'
import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'
import { setAuthCookies } from '@/lib/auth'
import { IssueSessionOrMfaChallengeService, LinkOAuthAccountService } from '@/modules/auth/service'
import { CreateAuditLog } from '@/lib/audit'
import { SetMfaChallengeCookie } from '@/lib/mfa-challenge-cookie'
import { describeError } from '@/utils/describe-error'
import { getRequestMetadata } from '@/utils/request'

// ────────────────────────────────────────
// OAuth Callback — /api/auth/[provider]/callback
// รับ authorization code จาก provider → สร้าง/login user
// ────────────────────────────────────────

interface RouteParams {
  params: Promise<{ provider: string }>
}

export async function GET(request: NextRequest, { params }: RouteParams) {
  let provider = ''
  const failureRedirect = () => {
    const response = NextResponse.redirect(
      BuildAppRedirectUrl('/login?error=sso_failed', request.url)
    )
    ClearOAuthStateCookie(response, provider)
    return response
  }

  try {
    provider = (await params).provider
    const state = request.nextUrl.searchParams.get('state')
    const stateCookie = request.cookies.get(GetOAuthStateCookieName(provider))?.value

    if (!VerifyOAuthState(state, stateCookie) || request.nextUrl.searchParams.has('error')) {
      return failureRedirect()
    }

    if (!IsProviderConfigured(provider)) return failureRedirect()

    const code = request.nextUrl.searchParams.get('code')
    if (!code) return failureRedirect()

    // สร้าง callback URL สำหรับ exchange
    const callback_url = `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/${provider}/callback`

    // 1. แลก code เป็น access token
    const token_data = await ExchangeCodeForToken(provider, code, callback_url)
    if (!token_data?.access_token) return failureRedirect()

    // 2. ดึงข้อมูลผู้ใช้จาก provider
    const user_info = await GetOAuthUserInfo(provider, token_data.access_token)
    if (!user_info?.provider_id) return failureRedirect()

    // 3. ค้นหา account ที่ผูกแล้ว
    const account = await prisma.account.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: user_info.provider_id,
        },
      },
      include: {
        user: {
          include: {
            roles: {
              include: { role: { include: { permissions: { include: { permission: true } } } } },
            },
          },
        },
      },
    })

    let user_id: string

    if (account) {
      if (!account.user?.isActive || account.user.deletedAt) {
        return failureRedirect()
      }

      // User exists — login
      user_id = account.userId

      // อัปเดต token ล่าสุด
      await prisma.account.update({
        where: { id: account.id },
        data: {
          access_token: token_data.access_token,
        },
      })
    } else {
      if (!user_info.email) return failureRedirect()

      // ค้นหาด้วย email ก่อน — อาจมี user อยู่แล้วจาก password login
      let existing_user = await prisma.user.findUnique({
        where: { email: user_info.email },
      })

      if (existing_user && (!existing_user.isActive || existing_user.deletedAt)) {
        return failureRedirect()
      }

      const isExistingUser = Boolean(existing_user)
      if (!existing_user) {
        // สร้าง user ใหม่
        existing_user = await prisma.user.create({
          data: {
            id: GenerateId(),
            name: user_info.name,
            email: user_info.email,
            emailVerifiedAt: new Date(),
            password: '', // SSO user ไม่มี password
            avatar: user_info.avatar,
          },
        })

        // Assign default 'member' role
        const member_role = await prisma.role.findFirst({
          where: { name: 'member', tenantId: null },
        })

        if (member_role) {
          await prisma.userRole.create({
            data: { userId: existing_user.id, roleId: member_role.id },
          })
        }
      }

      user_id = existing_user.id

      // ผูก account กับ user
      if (isExistingUser) {
        await LinkOAuthAccountService({
          userId: user_id,
          provider,
          providerAccountId: user_info.provider_id,
          accessToken: token_data.access_token,
        })
      } else {
        await prisma.account.create({
          data: {
            id: GenerateId(),
            userId: user_id,
            provider,
            providerAccountId: user_info.provider_id,
            access_token: token_data.access_token,
          },
        })
      }
    }

    // 4. ส่งผู้ใช้ไปยืนยัน MFA หรือออก session
    const loginResult = await IssueSessionOrMfaChallengeService(
      user_id,
      getRequestMetadata(request)
    )

    if (loginResult.mfaRequired) {
      await CreateAuditLog({
        action: 'AUTH_LOGIN_MFA_REQUIRED',
        userId: user_id,
        entity: 'User',
        entityId: user_id,
        metadata: { provider },
      })

      const response = NextResponse.redirect(
        BuildAppRedirectUrl('/login?mfa=required', request.url)
      )
      SetMfaChallengeCookie(response, loginResult.challengeId, new Date(loginResult.expiresAt))
      ClearOAuthStateCookie(response, provider)
      return response
    }

    const { tokens, user } = loginResult

    // บันทึก Audit Log
    await CreateAuditLog({
      action: 'USER_SSO_LOGIN',
      userId: user.sub,
      entity: 'User',
      entityId: user.sub,
      metadata: { provider },
    })

    // 5. Redirect ไป dashboard พร้อม set cookies
    const redirect_url = new URL('/dashboard', process.env.NEXT_PUBLIC_APP_URL)
    const response = NextResponse.redirect(redirect_url)

    await setAuthCookies(tokens.accessToken, tokens.refreshToken)

    ClearOAuthStateCookie(response, provider)
    return response
  } catch (error) {
    logger.error('SSO callback failed', { provider, error: describeError(error) })
    return failureRedirect()
  }
}
