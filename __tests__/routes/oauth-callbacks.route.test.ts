import { GET as CallbackGET } from '@/app/api/auth/[provider]/callback/route'
import { GET as LegacyCallbackGET } from '@/app/api/auth/[provider]/route'
import { setAuthCookies } from '@/lib/auth'
import { CreateAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { ExchangeCodeForToken, GetOAuthUserInfo, IsProviderConfigured } from '@/lib/sso'
import * as authService from '@/modules/auth/service'

jest.mock('@/lib/prisma', () => {
  const prismaMock = {
    account: {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    role: { findFirst: jest.fn() },
    userRole: { create: jest.fn() },
    refreshToken: { create: jest.fn() },
  }
  return { __esModule: true, default: prismaMock, prisma: prismaMock }
})
jest.mock('@/lib/auth', () => ({ setAuthCookies: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/sso', () => ({
  ExchangeCodeForToken: jest.fn().mockResolvedValue({ access_token: 'provider-token' }),
  GetOAuthUserInfo: jest.fn(),
  IsProviderConfigured: jest.fn().mockReturnValue(true),
}))
jest.mock('@/modules/auth/service', () => ({
  IssueSessionOrMfaChallengeService: jest.fn(),
  LinkOAuthAccountService: jest.fn(),
}))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn().mockReturnValue('generated-id') }))
jest.mock('ulid', () => ({ ulid: jest.fn().mockReturnValue('generated-id') }))
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))
jest.mock('next/server', () => ({
  NextResponse: {
    redirect: jest.fn((url: URL | string) => ({
      status: 307,
      headers: new Headers({ location: String(url) }),
      cookies: { set: jest.fn() },
    })),
  },
}))

const db = prisma as any
const profileMock = jest.mocked(GetOAuthUserInfo)
const configuredMock = jest.mocked(IsProviderConfigured)
const exchangeMock = jest.mocked(ExchangeCodeForToken)
const sessionMock = jest.mocked((authService as any).IssueSessionOrMfaChallengeService)
const linkMock = jest.mocked((authService as any).LinkOAuthAccountService)
const authCookiesMock = jest.mocked(setAuthCookies)
const auditMock = jest.mocked(CreateAuditLog)
const STATE = 'a'.repeat(64)
let restoreEnv: (() => void) | undefined

const linkedUser = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  avatar: 'avatar.png',
  isActive: true,
  deletedAt: null,
  emailVerifiedAt: null,
  roles: [],
}

const sessionResult = {
  tokens: { accessToken: 'access-token', refreshToken: 'refresh-token' },
  user: {
    sub: 'user-1',
    email: 'user@example.com',
    name: 'User',
    roles: [],
    permissions: [],
    tenantId: null,
  },
} as any

function request(provider = 'google', legacy = false) {
  const nextUrl = new URL(`https://app.example/api/auth/${provider}${legacy ? '' : '/callback'}`)
  nextUrl.searchParams.set('code', 'valid-code')
  nextUrl.searchParams.set('state', STATE)

  return {
    url: nextUrl.toString(),
    nextUrl,
    headers: new Headers({ 'user-agent': 'test-agent', 'x-forwarded-for': '203.0.113.2' }),
    cookies: {
      get: (name: string) => (name === `oauth_state_${provider}` ? { value: STATE } : undefined),
    },
  } as any
}

function mfaResult() {
  return {
    mfaRequired: true as const,
    challengeId: 'mfa-challenge-1',
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  }
}

function setCookieCalls(response: any) {
  return (response.cookies.set as jest.Mock).mock.calls as Array<
    [string, string, Record<string, any>]
  >
}

describe('OAuth callback routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    const envProperty = jest.replaceProperty(process, 'env', {
      ...process.env,
      NEXT_PUBLIC_APP_URL: 'https://app.example',
      NODE_ENV: 'test',
    })
    restoreEnv = () => envProperty.restore()
    configuredMock.mockReturnValue(true)
    exchangeMock.mockResolvedValue({ access_token: 'provider-token' } as any)
    profileMock.mockResolvedValue({
      provider_id: 'provider-user-1',
      email: 'user@example.com',
      name: 'User',
      avatar: 'avatar.png',
    })
    sessionMock.mockResolvedValue(sessionResult)
    linkMock.mockResolvedValue(undefined)
    db.account.findUnique.mockResolvedValue(null)
    db.account.update.mockResolvedValue(undefined)
    db.account.create.mockResolvedValue(undefined)
    db.account.upsert.mockResolvedValue(undefined)
    db.user.findUnique.mockResolvedValue(null)
    db.user.create.mockResolvedValue({ ...linkedUser, id: 'new-user' })
    db.user.update.mockResolvedValue(linkedUser)
    db.role.findFirst.mockResolvedValue(null)
    db.userRole.create.mockResolvedValue(undefined)
  })

  afterEach(() => {
    restoreEnv?.()
    restoreEnv = undefined
  })

  it('signs in a linked account when the provider email is null', async () => {
    profileMock.mockResolvedValue({
      provider_id: 'provider-user-1',
      email: null,
      name: 'User',
    } as any)
    db.account.findUnique.mockResolvedValue({ id: 'account-1', userId: 'user-1', user: linkedUser })

    const response = await CallbackGET(request(), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.headers.get('location')).toBe('https://app.example/dashboard')
    expect(db.account.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider_providerAccountId: { provider: 'google', providerAccountId: 'provider-user-1' },
        },
      })
    )
    expect(db.user.findUnique).not.toHaveBeenCalled()
    expect(linkMock).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
    expect(sessionMock).toHaveBeenCalledWith('user-1', expect.any(Object))
    expect(authCookiesMock).toHaveBeenCalledWith('access-token', 'refresh-token')
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_SSO_LOGIN', metadata: { provider: 'google' } })
    )
  })

  it('does not write or issue a session when email is null and no linked account exists', async () => {
    profileMock.mockResolvedValue({
      provider_id: 'provider-user-1',
      email: null,
      name: 'User',
    } as any)

    const response = await CallbackGET(request(), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(db.user.findUnique).not.toHaveBeenCalled()
    expect(db.user.create).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
    expect(db.account.create).not.toHaveBeenCalled()
    expect(db.account.update).not.toHaveBeenCalled()
    expect(sessionMock).not.toHaveBeenCalled()
    expect(auditMock).not.toHaveBeenCalled()
  })

  it('sets emailVerifiedAt when the callback creates a new account-linked user', async () => {
    db.user.create.mockImplementation(async ({ data }: any) => ({ ...data, id: 'new-user' }))

    await CallbackGET(request(), { params: Promise.resolve({ provider: 'google' }) } as any)

    expect(db.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: 'user@example.com',
        emailVerifiedAt: expect.any(Date),
      }),
    })
    expect(linkMock).not.toHaveBeenCalled()
  })

  it('links an existing email-matched user through the account-link service', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)

    await CallbackGET(request(), { params: Promise.resolve({ provider: 'google' }) } as any)

    expect(db.user.create).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
    expect(linkMock).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'google',
      providerAccountId: 'provider-user-1',
      accessToken: 'provider-token',
    })
    expect(db.account.create).not.toHaveBeenCalled()
  })

  it('secures an existing user before issuing the callback session', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)
    const events: string[] = []
    linkMock.mockImplementation(async () => {
      events.push('link')
    })
    sessionMock.mockImplementation(async () => {
      events.push('session')
      return sessionResult
    })

    await CallbackGET(request(), { params: Promise.resolve({ provider: 'google' }) } as any)

    expect(events).toEqual(['link', 'session'])
  })

  it('redirects to failure without issuing cookies or a session when linking fails', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)
    linkMock.mockRejectedValue(new Error('link transaction failed'))

    const response = await CallbackGET(request(), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(sessionMock).not.toHaveBeenCalled()
    expect(authCookiesMock).not.toHaveBeenCalled()
  })

  it('does not issue auth cookies and sets an expiring challenge cookie when MFA is enabled', async () => {
    const challenge = mfaResult()
    sessionMock.mockResolvedValue(challenge)
    db.account.findUnique.mockResolvedValue({ id: 'account-1', userId: 'user-1', user: linkedUser })
    const envProperty = jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'production',
    })

    let response: any
    try {
      response = await CallbackGET(request(), {
        params: Promise.resolve({ provider: 'google' }),
      } as any)
    } finally {
      envProperty.restore()
    }
    const calls = setCookieCalls(response)
    const location = new URL(response.headers.get('location')!)

    expect(`${location.pathname}${location.search}`).toBe('/login?mfa=required')
    expect(location.search).not.toContain(challenge.challengeId)
    expect(calls).toContainEqual([
      'mfa_challenge',
      challenge.challengeId,
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/api/auth/mfa',
        expires: new Date(challenge.expiresAt),
      }),
    ])
    expect(calls).toContainEqual([
      'oauth_state_google',
      '',
      expect.objectContaining({ path: '/api/auth', maxAge: 0, expires: new Date(0) }),
    ])
    expect(authCookiesMock).not.toHaveBeenCalled()
    expect(db.refreshToken.create).not.toHaveBeenCalled()
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUTH_LOGIN_MFA_REQUIRED',
        metadata: { provider: 'google' },
      })
    )
    expect(auditMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_SSO_LOGIN' })
    )
  })

  it('sets MFA on the legacy callback without issuing auth cookies', async () => {
    const challenge = mfaResult()
    sessionMock.mockResolvedValue(challenge)
    db.user.findUnique.mockResolvedValue(linkedUser)

    const response = await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)
    const calls = setCookieCalls(response)

    expect(response.headers.get('location')).toBe('https://app.example/login?mfa=required')
    expect(response.headers.get('location')).not.toContain(challenge.challengeId)
    expect(calls).toContainEqual([
      'mfa_challenge',
      challenge.challengeId,
      expect.objectContaining({
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/api/auth/mfa',
        expires: new Date(challenge.expiresAt),
      }),
    ])
    expect(calls).toContainEqual([
      'oauth_state_google',
      '',
      expect.objectContaining({ path: '/api/auth', maxAge: 0, expires: new Date(0) }),
    ])
    expect(authCookiesMock).not.toHaveBeenCalled()
    expect(db.refreshToken.create).not.toHaveBeenCalled()
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'AUTH_LOGIN_MFA_REQUIRED',
        metadata: { provider: 'google' },
      })
    )
    expect(auditMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_SSO_LOGIN' })
    )
  })

  it('sets emailVerifiedAt when the legacy callback creates a user and does not log the email', async () => {
    db.user.create.mockImplementation(async ({ data }: any) => ({ ...data, id: 'new-user' }))

    await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(db.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: 'user@example.com',
        emailVerifiedAt: expect.any(Date),
      }),
    })
    expect(db.account.upsert).toHaveBeenCalled()
    expect(JSON.stringify(jest.mocked(logger.info).mock.calls)).not.toContain('user@example.com')
  })

  it('links an existing legacy user through the account-link service', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)

    await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(db.user.create).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
    expect(linkMock).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'google',
      providerAccountId: 'provider-user-1',
    })
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_SSO_LOGIN', metadata: { provider: 'google' } })
    )
  })

  it('secures an existing legacy user before issuing a session', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)
    const events: string[] = []
    linkMock.mockImplementation(async () => {
      events.push('link')
    })
    sessionMock.mockImplementation(async () => {
      events.push('session')
      return sessionResult
    })

    await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(events).toEqual(['link', 'session'])
  })

  it('redirects to failure without cookies when legacy account linking fails', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)
    linkMock.mockRejectedValue(new Error('link transaction failed'))

    const response = await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(sessionMock).not.toHaveBeenCalled()
    expect(authCookiesMock).not.toHaveBeenCalled()
  })

  it('refuses a legacy provider account linked to a different email-matched user', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)
    db.account.findUnique.mockResolvedValue({ id: 'account-1', userId: 'different-user' })

    const response = await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(linkMock).not.toHaveBeenCalled()
    expect(sessionMock).not.toHaveBeenCalled()
    expect(authCookiesMock).not.toHaveBeenCalled()
    expect(db.account.upsert).not.toHaveBeenCalled()
  })

  it('does not relink or change the password for an already linked legacy account', async () => {
    db.user.findUnique.mockResolvedValue(linkedUser)
    db.account.findUnique.mockResolvedValue({ id: 'account-1', userId: 'user-1' })

    await LegacyCallbackGET(request('google', true), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(linkMock).not.toHaveBeenCalled()
    expect(db.user.update).not.toHaveBeenCalled()
    expect(db.account.upsert).not.toHaveBeenCalled()
    expect(sessionMock).toHaveBeenCalledWith('user-1', expect.any(Object))
  })
})
