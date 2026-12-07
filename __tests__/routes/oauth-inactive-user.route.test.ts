import { GET } from '@/app/api/auth/[provider]/callback/route'
import prisma from '@/lib/prisma'
import { ExchangeCodeForToken, GetOAuthUserInfo } from '@/lib/sso'
import { signAccessToken, signRefreshToken } from '@/lib/jwt'
import { CreateAuditLog } from '@/lib/audit'

jest.mock('@/lib/prisma', () => ({
  account: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
  user: { findUnique: jest.fn(), create: jest.fn() },
  role: { findFirst: jest.fn() },
  userRole: { create: jest.fn() },
  refreshToken: { create: jest.fn() },
}))
jest.mock('@/lib/sso', () => ({
  ExchangeCodeForToken: jest.fn().mockResolvedValue({ access_token: 'provider-token' }),
  GetOAuthUserInfo: jest.fn().mockResolvedValue({
    provider_id: 'provider-user-1',
    email: 'user@example.com',
    name: 'User',
    avatar: null,
  }),
}))
jest.mock('@/lib/jwt', () => ({
  signAccessToken: jest.fn().mockResolvedValue('access-token'),
  signRefreshToken: jest.fn().mockResolvedValue('refresh-token'),
}))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/lib/ulid', () => ({ GenerateId: jest.fn().mockReturnValue('generated-id') }))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      headers: new Headers(),
      json: async () => body,
    }),
    redirect: jest.fn(),
  },
}))

const db = prisma as any
const exchangeMock = jest.mocked(ExchangeCodeForToken)
const oauthUserMock = jest.mocked(GetOAuthUserInfo)
const signAccessMock = jest.mocked(signAccessToken)
const signRefreshMock = jest.mocked(signRefreshToken)

function request() {
  return { nextUrl: new URL('https://app.example/api/auth/google/callback?code=valid') } as any
}

describe('OAuth callback user eligibility', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    exchangeMock.mockResolvedValue({ access_token: 'provider-token' } as any)
    oauthUserMock.mockResolvedValue({
      provider_id: 'provider-user-1',
      email: 'user@example.com',
      name: 'User',
      avatar: null,
    } as any)
  })

  it('refuses a deleted linked account before updating its provider token or issuing JWTs', async () => {
    db.account.findUnique.mockResolvedValue({
      id: 'account-1',
      userId: 'user-1',
      user: { id: 'user-1', isActive: true, deletedAt: new Date(), roles: [] },
    })

    const response = await GET(request(), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.success).toBe(false)
    expect(db.account.update).not.toHaveBeenCalled()
    expect(db.account.create).not.toHaveBeenCalled()
    expect(signAccessMock).not.toHaveBeenCalled()
    expect(signRefreshMock).not.toHaveBeenCalled()
    expect(CreateAuditLog).not.toHaveBeenCalled()
  })

  it('refuses an inactive email-matched account before linking the provider account', async () => {
    db.account.findUnique.mockResolvedValue(null)
    db.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      isActive: false,
      deletedAt: null,
    })

    const response = await GET(request(), {
      params: Promise.resolve({ provider: 'google' }),
    } as any)
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body.success).toBe(false)
    expect(db.account.create).not.toHaveBeenCalled()
    expect(db.user.create).not.toHaveBeenCalled()
    expect(signAccessMock).not.toHaveBeenCalled()
    expect(signRefreshMock).not.toHaveBeenCalled()
  })
})
