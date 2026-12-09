import { POST } from '@/app/api/auth/mfa/setup/route'
import { getAuthUser } from '@/lib/auth'
import { startMfaSetupService } from '@/modules/auth/service'
import { conflict } from '@/utils/api'

jest.mock('@/lib/auth', () => ({ getAuthUser: jest.fn() }))
jest.mock('@/modules/auth/service', () => ({ startMfaSetupService: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))
jest.mock('@/utils/api', () => ({
  conflict: jest.fn((message: string, code: string) => ({
    status: 409,
    body: { success: false, message, code },
  })),
  serverError: jest.fn((message: string, code?: string) => ({
    status: 500,
    body: { message, code },
  })),
  successResponse: jest.fn((data: unknown) => ({ status: 200, body: data })),
  unauthorized: jest.fn(() => ({ status: 401, body: {} })),
}))

describe('POST /api/auth/mfa/setup', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getAuthUser).mockResolvedValue({ sub: 'user-1', email: 'user@example.com' } as any)
  })

  it('returns 409 with a top-level MFA_ALREADY_ENABLED code', async () => {
    jest.mocked(startMfaSetupService).mockRejectedValue(new Error('MFA_ALREADY_ENABLED'))

    const response = await POST({} as any)

    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ code: 'MFA_ALREADY_ENABLED' })
    expect(conflict).toHaveBeenCalledWith('MFA is already enabled', 'MFA_ALREADY_ENABLED')
  })
})
