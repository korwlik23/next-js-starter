import { CancelInvitationService } from '@/modules/tenant/invitation.service'
import { DELETE } from '@/app/api/tenant/invite/[id]/route'

jest.mock('@/lib/authorize', () => ({ withAuth: jest.fn((handler: unknown) => handler) }))
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: ResponseInit) => ({
      status: init?.status ?? 200,
      headers: new Headers(),
      json: async () => body,
    }),
  },
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))
jest.mock('@/modules/tenant/invitation.service', () => ({
  CancelInvitationService: jest.fn(),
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
jest.mock('@/i18n/server', () => ({
  getLocaleFromRequest: () => 'en',
  translate: (_locale: string, key: string) => key,
}))

const cancelMock = jest.mocked(CancelInvitationService)

function request() {
  return { headers: new Headers(), json: async () => ({}) } as any
}

describe('DELETE /api/tenant/invite/[id]', () => {
  beforeEach(() => cancelMock.mockClear())

  it('cancels for the authenticated tenant and returns success', async () => {
    cancelMock.mockResolvedValue(undefined)
    const response = await DELETE(request(), {
      params: Promise.resolve({ id: 'invite-1' }),
      user: { userId: 'admin-1', tenantId: 'tenant-1' },
    } as any)

    expect(response?.status).toBe(200)
    expect(cancelMock).toHaveBeenCalledWith('invite-1', 'tenant-1', 'admin-1')
  })

  it('returns INVITE_NOT_FOUND when no pending invitation belongs to the caller tenant', async () => {
    const ErrorType = ((await import('@/modules/tenant/invitation.service')) as any)
      .InvitationServiceError
    cancelMock.mockRejectedValue(new ErrorType('INVITE_NOT_FOUND', 404))
    const response = await DELETE(request(), {
      params: Promise.resolve({ id: 'other' }),
      user: { userId: 'admin-1', tenantId: 'tenant-1' },
    } as any)
    const body = await response.json()

    expect(response?.status).toBe(404)
    expect(body).toMatchObject({ success: false, code: 'INVITE_NOT_FOUND' })
  })

  it('requires the team.invite permission', async () => {
    jest.resetModules()
    const authorizeModule = await import('@/lib/authorize')
    await import('@/app/api/tenant/invite/[id]/route')

    expect(jest.mocked(authorizeModule.withAuth)).toHaveBeenCalledWith(expect.any(Function), {
      permission: 'team.invite',
    })
  })
})
