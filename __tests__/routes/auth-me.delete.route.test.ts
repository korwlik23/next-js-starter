import { DELETE } from '@/app/api/auth/me/route'
import { getAuthUser, clearAuthCookies } from '@/lib/auth'
import { DeleteAccountService } from '@/modules/auth/service'

jest.mock('@/lib/auth', () => ({ getAuthUser: jest.fn(), clearAuthCookies: jest.fn() }))
jest.mock('@/modules/auth/service', () => ({
  DeleteAccountService: jest.fn(),
  AccountDeletionError: class AccountDeletionError extends Error {
    constructor(
      public readonly code: string,
      public readonly status: number
    ) {
      super(code)
    }
  },
}))
jest.mock('@/utils/request', () => ({ getRequestMetadata: () => ({ ipAddress: '127.0.0.1' }) }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      headers: new Headers(),
      json: async () => body,
    }),
  },
}))
jest.mock('@/i18n/server', () => ({
  getLocaleFromRequest: () => 'en',
  translate: (_locale: string, key: string) => key,
}))

const getAuthUserMock = jest.mocked(getAuthUser)
const deleteAccountMock = jest.mocked(DeleteAccountService)
const clearCookiesMock = jest.mocked(clearAuthCookies)

function request(body: unknown) {
  return { headers: new Headers(), json: async () => body } as any
}

describe('DELETE /api/auth/me', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('requires a signed-in user', async () => {
    getAuthUserMock.mockResolvedValue(null)
    const response = await DELETE(request({ password: 'secret' }))
    const body = await response.json()

    expect(response.status).toBe(401)
    expect(body).toMatchObject({ success: false, code: 'AUTH_UNAUTHORIZED' })
    expect(deleteAccountMock).not.toHaveBeenCalled()
  })

  it('refuses deletion while impersonating', async () => {
    getAuthUserMock.mockResolvedValue({ sub: 'user-1', impersonatorId: 'admin-1' } as any)
    const response = await DELETE(request({ password: 'secret' }))
    const body = await response.json()

    expect(response.status).toBe(403)
    expect(body).toMatchObject({ success: false, code: 'ACCOUNT_IMPERSONATION_FORBIDDEN' })
    expect(deleteAccountMock).not.toHaveBeenCalled()
  })

  it('validates the request body with the standard validation code and field errors', async () => {
    getAuthUserMock.mockResolvedValue({ sub: 'user-1', email: 'user@example.com' } as any)
    const response = await DELETE(request({ password: 12 }))
    const body = await response.json()

    expect(response.status).toBe(400)
    expect(body).toMatchObject({
      success: false,
      code: 'REQ_VALIDATION_ERROR',
      errors: { password: expect.any(Array) },
    })
  })

  it('deletes with the signed-in subject, clears cookies, and returns no user or token data', async () => {
    getAuthUserMock.mockResolvedValue({ sub: 'user-1', email: 'user@example.com' } as any)
    deleteAccountMock.mockResolvedValue(undefined)
    const response = await DELETE(request({ password: 'secret' }))
    const body = await response.json()

    expect(deleteAccountMock).toHaveBeenCalledWith('user-1', 'secret', '127.0.0.1')
    expect(clearCookiesMock).toHaveBeenCalledTimes(1)
    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      success: true,
      data: null,
      message: 'api.messages.accountDeleted',
    })
    expect(JSON.stringify(body)).not.toContain('user-1')
  })

  it.each([
    ['ACCOUNT_PASSWORD_NOT_SET', 400],
    ['AUTH_INVALID_CREDENTIALS', 400],
    ['ACCOUNT_LAST_ADMIN', 409],
  ])('preserves %s errors from the deletion service', async (code, status) => {
    getAuthUserMock.mockResolvedValue({ sub: 'user-1', email: 'user@example.com' } as any)
    const ErrorType = ((await import('@/modules/auth/service')) as any).AccountDeletionError
    deleteAccountMock.mockRejectedValue(new ErrorType(code, status))
    const response = await DELETE(request({ password: 'secret' }))
    const body = await response.json()

    expect(response.status).toBe(status)
    expect(body).toMatchObject({ success: false, code })
    expect(clearCookiesMock).not.toHaveBeenCalled()
  })
})
