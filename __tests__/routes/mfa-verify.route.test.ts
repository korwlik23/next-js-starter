import { POST } from '@/app/api/auth/mfa/verify/route'
import { setAuthCookies } from '@/lib/auth'
import { verifyMfaChallengeService } from '@/modules/auth/service'

jest.mock('@/lib/auth', () => ({ setAuthCookies: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/modules/auth/service', () => ({ verifyMfaChallengeService: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn() } }))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      headers: new Headers(),
      json: async () => body,
      cookies: { set: jest.fn() },
    }),
  },
}))

const verifyMock = jest.mocked(verifyMfaChallengeService)
const authCookiesMock = jest.mocked(setAuthCookies)
const successResult = {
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

function request(body: unknown, cookieChallengeId?: string) {
  return {
    json: async () => body,
    cookies: {
      get: (name: string) =>
        name === 'mfa_challenge' && cookieChallengeId ? { value: cookieChallengeId } : undefined,
    },
  } as any
}

describe('POST /api/auth/mfa/verify', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    verifyMock.mockResolvedValue(successResult)
  })

  it('prefers the body challenge id and clears the scoped cookie on success', async () => {
    const response = await POST(
      request({ challengeId: 'body-challenge', code: '123456' }, 'cookie-challenge')
    )
    const body = await response.json()

    expect(verifyMock).toHaveBeenCalledWith('body-challenge', '123456')
    expect(authCookiesMock).toHaveBeenCalledWith('access-token', 'refresh-token')
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ success: true })
    expect(response.cookies.set).toHaveBeenCalledWith(
      'mfa_challenge',
      '',
      expect.objectContaining({ path: '/api/auth/mfa', maxAge: 0, expires: new Date(0) })
    )
  })

  it('uses the challenge cookie when the body challenge id is absent', async () => {
    await POST(request({ code: '123456' }, 'cookie-challenge'))

    expect(verifyMock).toHaveBeenCalledWith('cookie-challenge', '123456')
  })

  it('keeps the cookie on an invalid code so the user can retry', async () => {
    verifyMock.mockRejectedValue(new Error('MFA_INVALID_CODE'))

    const response = await POST(request({ code: '000000' }, 'cookie-challenge'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toMatchObject({
      success: false,
      message: 'MFA challenge or code is invalid',
      code: 'MFA_INVALID_CODE',
    })
    expect(response.cookies.set).not.toHaveBeenCalled()
    expect(authCookiesMock).not.toHaveBeenCalled()
  })

  it('clears the cookie for every challenge failure other than a wrong code', async () => {
    verifyMock.mockRejectedValue(new Error('MFA_CHALLENGE_INVALID'))

    const response = await POST(request({ code: '123456' }, 'expired-challenge'))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toMatchObject({
      success: false,
      message: 'MFA challenge or code is invalid',
      code: 'MFA_CHALLENGE_INVALID',
    })
    expect(response.cookies.set).toHaveBeenCalledWith(
      'mfa_challenge',
      '',
      expect.objectContaining({ path: '/api/auth/mfa', maxAge: 0, expires: new Date(0) })
    )
  })

  it('returns a top-level invalid challenge code and clears the cookie when the id is missing', async () => {
    const response = await POST(request({ code: '123456' }))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toMatchObject({
      success: false,
      message: 'MFA challenge and code are required',
      code: 'MFA_CHALLENGE_INVALID',
    })
    expect(response.cookies.set).toHaveBeenCalledWith(
      'mfa_challenge',
      '',
      expect.objectContaining({ path: '/api/auth/mfa', maxAge: 0, expires: new Date(0) })
    )
    expect(verifyMock).not.toHaveBeenCalled()
  })
})
