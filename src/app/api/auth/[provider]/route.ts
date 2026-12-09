import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { ExchangeCodeForToken, GetOAuthUserInfo, IsProviderConfigured } from '@/lib/sso'
import { setAuthCookies } from '@/lib/auth'
import { IssueSessionOrMfaChallengeService, LinkOAuthAccountService } from '@/modules/auth/service'
import { BuildAppRedirectUrl } from '@/lib/app-url'
import { ClearOAuthStateCookie, GetOAuthStateCookieName, VerifyOAuthState } from '@/lib/oauth-state'
import { SetMfaChallengeCookie } from '@/lib/mfa-challenge-cookie'
import { CreateAuditLog } from '@/lib/audit'
import { describeError } from '@/utils/describe-error'
import { getRequestMetadata } from '@/utils/request'

// ─────────────────────────────────────────
// SSO / OAUTH PROVIDER CALLBACK
// ─────────────────────────────────────────
// GET /api/auth/[provider]

function OAuthFailureRedirect(request: NextRequest, provider: string) {
  const response = NextResponse.redirect(
    BuildAppRedirectUrl('/login?error=sso_failed', request.url)
  )
  ClearOAuthStateCookie(response, provider)
  return response
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  let provider = ''

  try {
    const resolvedParams = await params
    provider = resolvedParams.provider
    const { searchParams } = new URL(request.url)
    const state = searchParams.get('state')
    const stateCookie = request.cookies.get(GetOAuthStateCookieName(provider))?.value

    if (!VerifyOAuthState(state, stateCookie) || searchParams.has('error')) {
      return OAuthFailureRedirect(request, provider)
    }

    if (!IsProviderConfigured(provider)) return OAuthFailureRedirect(request, provider)

    const code = searchParams.get('code')
    if (!code) return OAuthFailureRedirect(request, provider)

    logger.info(`[SSO] Processing OAuth callback for provider: ${provider}`)
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
    const redirectUri = `${appUrl}/api/auth/${provider}`

    // ─────────────────────────────────────────
    // 1. แลก Code เป็น Token และดึงโปรไฟล์
    // ─────────────────────────────────────────
    const tokenRes = await ExchangeCodeForToken(provider, code, redirectUri)
    if (!tokenRes?.access_token) {
      return OAuthFailureRedirect(request, provider)
    }

    const userProfile = await GetOAuthUserInfo(provider, tokenRes.access_token)
    if (!userProfile?.email) {
      return OAuthFailureRedirect(request, provider)
    }

    // ─────────────────────────────────────────
    // 2. เช็คว่ามี User ในระบบหรือยัง? ถ้ายังให้สร้างอัตโนมัติ (Auto-register)
    // ─────────────────────────────────────────
    let user = await prisma.user.findUnique({
      where: { email: userProfile.email },
    })

    if (user && (!user.isActive || user.deletedAt)) {
      return OAuthFailureRedirect(request, provider)
    }

    const isExistingUser = Boolean(user)
    const linkedAccount = user
      ? await prisma.account.findUnique({
          where: {
            provider_providerAccountId: {
              provider,
              providerAccountId: userProfile.provider_id,
            },
          },
          select: { id: true, userId: true },
        })
      : null

    if (linkedAccount && linkedAccount.userId !== user?.id) {
      return OAuthFailureRedirect(request, provider)
    }

    if (!user) {
      const { ulid } = await import('ulid')
      user = await prisma.user.create({
        data: {
          id: ulid(),
          name: userProfile.name,
          email: userProfile.email,
          emailVerifiedAt: new Date(),
          password: '', // ไม่มีพาสเวิร์ดเนื่องจากมาจาก SSO
          avatar: userProfile.avatar,
        },
      })
      logger.info(`[SSO] Created new user via ${provider}`)
    } else if (!user.avatar && userProfile.avatar) {
      // Update avatar if not present
      user = await prisma.user.update({
        where: { id: user.id },
        data: { avatar: userProfile.avatar },
      })
    }

    // ─────────────────────────────────────────
    // 3. ผูก Account หรืออัปเดตข้อมูลของ SSO Provider
    // ─────────────────────────────────────────
    if (isExistingUser) {
      if (!linkedAccount) {
        await LinkOAuthAccountService({
          userId: user.id,
          provider,
          providerAccountId: userProfile.provider_id,
        })
      }
    } else {
      await prisma.account.upsert({
        where: {
          provider_providerAccountId: { provider, providerAccountId: userProfile.provider_id },
        },
        create: {
          id: (await import('ulid')).ulid(),
          userId: user.id,
          provider,
          providerAccountId: userProfile.provider_id,
        },
        update: {},
      })
    }

    // ─────────────────────────────────────────
    // 4. Issue auth session and set cookies
    // ─────────────────────────────────────────
    const loginResult = await IssueSessionOrMfaChallengeService(
      user.id,
      getRequestMetadata(request)
    )

    if (loginResult.mfaRequired) {
      await CreateAuditLog({
        action: 'AUTH_LOGIN_MFA_REQUIRED',
        userId: user.id,
        entity: 'User',
        entityId: user.id,
        metadata: { provider },
      })

      const response = NextResponse.redirect(
        BuildAppRedirectUrl('/login?mfa=required', request.url)
      )
      SetMfaChallengeCookie(response, loginResult.challengeId, new Date(loginResult.expiresAt))
      ClearOAuthStateCookie(response, provider)
      return response
    }

    const { tokens, user: sessionUser } = loginResult

    await CreateAuditLog({
      action: 'USER_SSO_LOGIN',
      userId: sessionUser.sub,
      entity: 'User',
      entityId: sessionUser.sub,
      metadata: { provider },
    })

    // Redirect ส่งกลับไปที่หน้าหลักระบบพร้อม set cookies
    const response = NextResponse.redirect(`${appUrl}/dashboard?sso_success=1`)
    await setAuthCookies(tokens.accessToken, tokens.refreshToken)
    ClearOAuthStateCookie(response, provider)

    return response
  } catch (error) {
    logger.error('SSO Callback error:', { provider, error: describeError(error) })
    return OAuthFailureRedirect(request, provider)
  }
}
