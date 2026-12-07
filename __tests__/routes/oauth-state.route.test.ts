import { GET as callbackWithPath } from '@/app/api/auth/[provider]/callback/route'
import { GET as legacyCallback } from '@/app/api/auth/[provider]/route'
import { setAuthCookies } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { ExchangeCodeForToken, GetOAuthUserInfo, IsProviderConfigured } from '@/lib/sso'
import { signAccessToken, signAuthTokens, signRefreshToken } from '@/lib/jwt'

jest.mock('next/server', () => ({
  NextResponse: {
    redirect: jest.fn((url: URL | string) => ({
      status: 307,
      headers: new Headers({ location: String(url) }),
      cookies: { set: jest.fn() },
    })),
    json: jest.fn((body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      headers: new Headers(),
      json: async () => body,
    })),
  },
}))

jest.mock('@/utils/api', () => ({
  badRequest: jest.fn((message: string) => ({
    status: 400,
    headers: new Headers(),
    json: async () => ({ success: false, message }),
  })),
  serverError: jest.fn((message: string) => ({
    status: 500,
    headers: new Headers(),
    json: async () => ({ success: false, message }),
  })),
}))
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}))

jest.mock('@/lib/prisma', () => {
  const prisma = {
    account: {
      findUnique: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    userMfaSetting: { findUnique: jest.fn() },
    role: { findFirst: jest.fn() },
    userRole: { create: jest.fn(), findMany: jest.fn() },
    refreshToken: { create: jest.fn() },
  }

  return { __esModule: true, default: prisma, prisma }
})

jest.mock('@/lib/sso', () => ({
  ExchangeCodeForToken: jest.fn(),
  GetOAuthUserInfo: jest.fn(),
  IsProviderConfigured: jest.fn().mockReturnValue(true),
}))
jest.mock('@/lib/jwt', () => ({
  signAccessToken: jest.fn(),
  signRefreshToken: jest.fn(),
  signAuthTokens: jest.fn(),
}))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn() }))
jest.mock('@/lib/auth', () => ({ setAuthCookies: jest.fn() }))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn().mockReturnValue('generated-id') }))
jest.mock('@/lib/inngest', () => ({ inngest: { send: jest.fn().mockResolvedValue(undefined) } }))
jest.mock('@/services/email.service', () => ({
  EmailService: {
    SendEmailVerificationEmail: jest.fn().mockResolvedValue(undefined),
    SendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
    SendTeamInviteEmail: jest.fn().mockResolvedValue(undefined),
    SendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
  },
}))

const db = prisma as any
const exchangeMock = jest.mocked(ExchangeCodeForToken)
const userInfoMock = jest.mocked(GetOAuthUserInfo)

type RequestOptions = {
  callbackKind: 'current' | 'legacy'
  provider?: string
  code?: string | null
  state?: string | null
  cookies?: Record<string, string>
  providerError?: string
  providerErrorDescription?: string
}

const STATE = 'a'.repeat(64)

function makeRequest({
  callbackKind,
  provider = 'google',
  code = 'authorization-code',
  state = STATE,
  cookies = { [`oauth_state_${provider}`]: STATE },
  providerError,
  providerErrorDescription,
}: RequestOptions) {
  const path =
    callbackKind === 'legacy' ? `/api/auth/${provider}` : `/api/auth/${provider}/callback`
  const url = new URL(path, 'https://app.example')
  if (code !== null) url.searchParams.set('code', code)
  if (state !== null) url.searchParams.set('state', state)
  if (providerError) url.searchParams.set('error', providerError)
  if (providerErrorDescription) {
    url.searchParams.set('error_description', providerErrorDescription)
  }

  return {
    url: url.toString(),
    nextUrl: url,
    headers: new Headers(),
    cookies: {
      get: (name: string) => (cookies[name] ? { name, value: cookies[name] } : undefined),
    },
  } as any
}

function sessionUser(isActive = true) {
  return {
    id: 'user-1',
    name: 'Person',
    email: 'person@example.com',
    tenantId: 'tenant-1',
    isActive,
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
}

function configureSuccessfulCallback(callbackKind: 'current' | 'legacy') {
  const user = sessionUser()

  if (callbackKind === 'current') {
    db.account.findUnique.mockResolvedValue({
      id: 'account-1',
      userId: 'user-1',
      user: { id: 'user-1', isActive: true, deletedAt: null, roles: [] },
    })
    db.account.update.mockResolvedValue({})
    db.user.findUnique.mockResolvedValue(user)
  } else {
    db.user.findUnique.mockResolvedValue(user)
    db.account.upsert.mockResolvedValue({})
  }
}

function allDatabaseMocks(): jest.Mock[] {
  return Object.values(db).flatMap((model: any) => Object.values(model)) as jest.Mock[]
}

function expectNoDatabaseCalls() {
  for (const mock of allDatabaseMocks()) expect(mock).not.toHaveBeenCalled()
}

function expectStateCookieCleared(response: any, provider: string) {
  const clearCall = response.cookies.set.mock.calls.find(
    ([name]: [string]) => name === `oauth_state_${provider}`
  )

  expect(clearCall).toBeDefined()
  expect(clearCall[1]).toBe('')
  expect(clearCall[2]).toEqual(
    expect.objectContaining({ path: '/api/auth', maxAge: 0, httpOnly: true, sameSite: 'lax' })
  )
}

const callbacks = [
  ['callback route', callbackWithPath, 'current'],
  ['legacy route', legacyCallback, 'legacy'],
] as const

type StateFailureOptions = {
  provider?: string
  state?: string | null
  cookies?: Record<string, string>
}

const stateFailureCases: [string, StateFailureOptions][] = [
  ['missing query state', { state: null }],
  ['missing state cookie', { cookies: {} }],
  ['mismatched state', { state: 'different-state' }],
  ['different-length state', { state: 'short', cookies: { oauth_state_google: STATE } }],
  [
    "another provider's state",
    { provider: 'github', state: STATE, cookies: { oauth_state_google: STATE } },
  ],
]

describe.each(callbacks)('%s OAuth state validation', (_name, callback, callbackKind) => {
  beforeEach(() => {
    jest.clearAllMocks()
    exchangeMock.mockResolvedValue({ access_token: 'provider-access-token' } as any)
    userInfoMock.mockResolvedValue({
      provider_id: 'provider-user-1',
      email: 'person@example.com',
      name: 'Person',
      avatar: null,
    } as any)
    db.userMfaSetting.findUnique.mockResolvedValue(null)
    jest.mocked(IsProviderConfigured).mockReturnValue(true)
    jest.mocked(signAccessToken).mockResolvedValue('access-token' as any)
    jest.mocked(signRefreshToken).mockResolvedValue('refresh-token' as any)
    jest.mocked(signAuthTokens).mockResolvedValue({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
    } as any)
    jest.mocked(signAuthTokens).mockImplementation(async (payload: any) => ({
      accessToken: `access.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`,
      refreshToken: 'refresh-token',
    }))
    jest.mocked(setAuthCookies).mockResolvedValue(undefined)
    db.refreshToken.create.mockResolvedValue({})
  })

  it.each(stateFailureCases)(
    'refuses %s before token exchange or database access and clears the cookie',
    async (_case, options) => {
      const request = makeRequest({ callbackKind, ...options } as RequestOptions)
      const response = await callback(request, {
        params: Promise.resolve({ provider: options.provider ?? 'google' }),
      } as any)

      expect(response.status).toBe(307)
      expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
      expect(exchangeMock).not.toHaveBeenCalled()
      expect(userInfoMock).not.toHaveBeenCalled()
      expectNoDatabaseCalls()
      expectStateCookieCleared(response, options.provider ?? 'google')
    }
  )

  it('redirects provider cancellation to the generic login error and clears the cookie', async () => {
    const request = makeRequest({
      callbackKind,
      code: null,
      providerError: 'access_denied',
      providerErrorDescription: 'provider internal response text',
    })
    const response = await callback(request, {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(response.headers.get('location')).not.toContain('provider internal response text')
    expect(exchangeMock).not.toHaveBeenCalled()
    expectNoDatabaseCalls()
    expectStateCookieCleared(response, 'google')
  })

  it('redirects when the provider omits the authorization code and clears the cookie', async () => {
    const response = await callback(makeRequest({ callbackKind, code: null }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(exchangeMock).not.toHaveBeenCalled()
    expectNoDatabaseCalls()
    expectStateCookieCleared(response, 'google')
  })

  it('clears the state cookie after an exchange failure', async () => {
    exchangeMock.mockResolvedValue(null)
    const response = await callback(makeRequest({ callbackKind }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expectNoDatabaseCalls()
    expectStateCookieCleared(response, 'google')
  })

  it('does not put raw exception text in a failure redirect', async () => {
    const privateError = 'provider exception with secret response data'
    if (callbackKind === 'current') {
      db.account.findUnique.mockRejectedValue(new Error(privateError))
    } else {
      db.user.findUnique.mockRejectedValue(new Error(privateError))
    }

    const response = await callback(makeRequest({ callbackKind }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(response.headers.get('location')).not.toContain(privateError)
    expectStateCookieCleared(response, 'google')
  })

  it.each([
    ['inactive', { isActive: false, deletedAt: null }],
    ['soft-deleted', { isActive: true, deletedAt: new Date('2026-01-01T00:00:00.000Z') }],
  ])('refuses a %s existing user in the legacy callback', async (_status, eligibility) => {
    if (callbackKind !== 'legacy') return
    db.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'person@example.com',
      name: 'Person',
      avatar: 'https://images.example/person.png',
      ...eligibility,
    })

    const response = await callback(makeRequest({ callbackKind }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(db.account.upsert).not.toHaveBeenCalled()
    expect(signAuthTokens).not.toHaveBeenCalled()
    expect(setAuthCookies).not.toHaveBeenCalled()
    expectStateCookieCleared(response, 'google')
  })

  it('refuses an inactive user when the session is issued', async () => {
    if (callbackKind === 'current') {
      db.account.findUnique.mockResolvedValue({
        id: 'account-1',
        userId: 'user-1',
        user: { id: 'user-1', isActive: true, deletedAt: null, roles: [] },
      })
      db.account.update.mockResolvedValue({})
      db.user.findUnique.mockResolvedValue(sessionUser(false))
    } else {
      db.user.findUnique
        .mockResolvedValueOnce(sessionUser())
        .mockResolvedValueOnce(sessionUser(false))
      db.account.upsert.mockResolvedValue({})
    }

    const response = await callback(makeRequest({ callbackKind }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(db.refreshToken.create).not.toHaveBeenCalled()
    expect(setAuthCookies).not.toHaveBeenCalled()
    expectStateCookieCleared(response, 'google')
  })

  it('does not set auth cookies when refresh-session storage fails', async () => {
    configureSuccessfulCallback(callbackKind)
    db.refreshToken.create.mockRejectedValue(new Error('session storage failed'))

    const response = await callback(makeRequest({ callbackKind }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toBe('https://app.example/login?error=sso_failed')
    expect(setAuthCookies).not.toHaveBeenCalled()
    expectStateCookieCleared(response, 'google')
  })

  it('accepts a matching state and consumes the cookie on success', async () => {
    configureSuccessfulCallback(callbackKind)

    const response = await callback(makeRequest({ callbackKind }), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)

    expect(response.status).toBe(307)
    expect(response.headers.get('location')).toContain('/dashboard')
    expect(exchangeMock).toHaveBeenCalledWith(
      'google',
      'authorization-code',
      expect.stringContaining('/api/auth/google')
    )

    expect(db.refreshToken.create).toHaveBeenCalledTimes(1)
    const storedSession = db.refreshToken.create.mock.calls[0][0].data
    const [accessCookie, refreshCookie] = jest.mocked(setAuthCookies).mock.calls[0]
    const accessPayload = JSON.parse(
      Buffer.from(accessCookie.split('.')[1], 'base64url').toString()
    )

    expect(storedSession.id).toBe(accessPayload.sid)
    expect(storedSession.token).toBe(refreshCookie)
    expect(accessPayload.roles).toEqual(['tenant-admin'])
    expect(accessPayload.permissions).toEqual(['tenant:read'])
    expectStateCookieCleared(response, 'google')
  })
})
