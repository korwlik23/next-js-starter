import { POST as preview } from '@/app/api/invitations/preview/route'
import { POST as accept } from '@/app/api/invitations/accept/route'
import { getAuthUser, setAuthCookies } from '@/lib/auth'
import { signAuthTokens } from '@/lib/jwt'
import {
  AcceptInvitationService,
  PreviewInvitationService,
} from '@/modules/tenant/invitation.service'
import {
  BuildTokenPayload,
  createSessionId,
  GetUserWithPermissions,
  issueRefreshToken,
} from '@/modules/auth/internal/principal'

jest.mock('@/lib/auth', () => ({ getAuthUser: jest.fn(), setAuthCookies: jest.fn() }))
jest.mock('@/lib/jwt', () => ({ signAuthTokens: jest.fn() }))
jest.mock('@/modules/tenant/invitation.service', () => ({
  PreviewInvitationService: jest.fn(),
  AcceptInvitationService: jest.fn(),
  InvitationServiceError: class InvitationServiceError extends Error {
    constructor(
      public readonly code: string,
      public readonly status: number,
      public readonly fieldErrors?: Record<string, string[]>
    ) {
      super(code)
    }
  },
}))
jest.mock('@/modules/auth/internal/principal', () => ({
  BuildTokenPayload: jest.fn(),
  createSessionId: jest.fn().mockReturnValue('session-1'),
  GetUserWithPermissions: jest.fn(),
  issueRefreshToken: jest.fn().mockResolvedValue(undefined),
}))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      headers: new Headers(),
      json: async () => JSON.parse(JSON.stringify(body)),
    }),
  },
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))
jest.mock('@/i18n/server', () => ({
  getLocaleFromRequest: () => 'en',
  translate: (_locale: string, key: string) => key,
}))

const previewMock = jest.mocked(PreviewInvitationService)
const acceptMock = jest.mocked(AcceptInvitationService)
const getAuthUserMock = jest.mocked(getAuthUser)
const setCookiesMock = jest.mocked(setAuthCookies)
const getUserMock = jest.mocked(GetUserWithPermissions)
const payloadMock = jest.mocked(BuildTokenPayload)
const tokensMock = jest.mocked(signAuthTokens)
const refreshMock = jest.mocked(issueRefreshToken)

function request(body: unknown) {
  return { headers: new Headers(), json: async () => body } as any
}

describe('public invitation routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getAuthUserMock.mockResolvedValue(null)
  })

  it('previews only the invitation summary fields', async () => {
    const expiresAt = new Date('2026-12-08T00:00:00.000Z')
    previewMock.mockResolvedValue({
      email: 'invitee@example.com',
      tenantName: 'Acme',
      roleName: 'member',
      expiresAt,
      accountExists: false,
    } as any)

    const response = await preview(request({ token: 'raw-secret-token' }))
    const body = await response.json()

    expect(body).toMatchObject({
      success: true,
      data: {
        email: 'invitee@example.com',
        tenantName: 'Acme',
        roleName: 'member',
        expiresAt: expiresAt.toISOString(),
        accountExists: false,
      },
    })
    expect(JSON.stringify(body)).not.toContain('raw-secret-token')
  })

  it('returns a unified 404 for an invalid preview token', async () => {
    const ErrorType = ((await import('@/modules/tenant/invitation.service')) as any)
      .InvitationServiceError
    previewMock.mockRejectedValue(new ErrorType('INVITE_INVALID', 404))

    const response = await preview(request({ token: 'raw-secret-token' }))
    const body = await response.json()

    expect(response.status).toBe(404)
    expect(body).toMatchObject({ success: false, code: 'INVITE_INVALID' })
  })

  it.each([
    ['INVITE_INVALID', 404],
    ['INVITE_LOGIN_REQUIRED', 401],
    ['INVITE_EMAIL_MISMATCH', 403],
    ['INVITE_ACCOUNT_INELIGIBLE', 409],
  ])('returns the contract error %s', async (code, status) => {
    const ErrorType = ((await import('@/modules/tenant/invitation.service')) as any)
      .InvitationServiceError
    acceptMock.mockRejectedValue(new ErrorType(code, status))

    const response = await accept(request({ token: 'raw-secret-token' }))
    const body = await response.json()

    expect(response.status).toBe(status)
    expect(body).toMatchObject({ success: false, code })
    expect(setCookiesMock).not.toHaveBeenCalled()
  })

  it('returns validation field errors with the standard validation code', async () => {
    const response = await accept(request({ token: '' }))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toMatchObject({
      success: false,
      code: 'REQ_VALIDATION_ERROR',
      errors: { token: expect.any(Array) },
    })
  })

  it('issues a new tenant session after acceptance and returns only the tenant id', async () => {
    acceptMock.mockResolvedValue({ tenantId: 'tenant-1', userId: 'user-1' } as any)
    getUserMock.mockResolvedValue({
      id: 'user-1',
      email: 'invitee@example.com',
      name: 'Invitee',
      tenantId: 'tenant-1',
      isActive: true,
      deletedAt: null,
      roles: [],
    } as any)
    payloadMock.mockReturnValue({ sub: 'user-1', tenantId: 'tenant-1' } as any)
    tokensMock.mockResolvedValue({
      accessToken: 'access-secret',
      refreshToken: 'refresh-secret',
    } as any)

    const response = await accept(
      request({ token: 'raw-secret-token', name: 'Invitee', password: 'password-123' })
    )
    const body = await response.json()

    expect(acceptMock).toHaveBeenCalledWith(
      { token: 'raw-secret-token', name: 'Invitee', password: 'password-123' },
      null
    )
    expect(payloadMock).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-1' }))
    expect(createSessionId).toHaveBeenCalledTimes(1)
    expect(refreshMock).toHaveBeenCalledWith('user-1', 'refresh-secret', 'session-1')
    expect(setCookiesMock).toHaveBeenCalledWith('access-secret', 'refresh-secret')
    expect(body).toMatchObject({ success: true, data: { tenantId: 'tenant-1' } })
    expect(body.data).not.toHaveProperty('userId')
    expect(JSON.stringify(body)).not.toContain('raw-secret-token')
    expect(JSON.stringify(body)).not.toContain('refresh-secret')
  })
})
