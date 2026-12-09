import { PATCH } from '@/app/api/user/[id]/route'
import { getAuthUser } from '@/lib/auth'
import { getUserByIdService, updateUserService } from '@/modules/user/service'
import { forbidden } from '@/utils/api'

jest.mock('@/lib/auth', () => ({ getAuthUser: jest.fn() }))
jest.mock('@/modules/user/service', () => ({
  getUserByIdService: jest.fn(),
  updateUserService: jest.fn(),
  deleteUserService: jest.fn(),
  updatePasswordService: jest.fn(),
}))
jest.mock('@/modules/auth/service', () => ({ ResendEmailVerificationService: jest.fn() }))
jest.mock('@/modules/audit/service', () => ({ AuditService: { record: jest.fn() } }))
jest.mock('@/utils/request', () => ({
  getRequestMetadata: jest.fn(() => ({ ipAddress: null, userAgent: null })),
}))
jest.mock('@/i18n/server', () => ({
  getLocaleFromRequest: jest.fn(() => 'en'),
  translate: jest.fn((_locale: string, key: string) => key),
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn() } }))
jest.mock('@/utils/api', () => ({
  successResponse: jest.fn((data: unknown) => ({ status: 200, body: { data } })),
  badRequest: jest.fn((message: string) => ({ status: 400, body: { message } })),
  unauthorized: jest.fn((message: string) => ({ status: 401, body: { message } })),
  forbidden: jest.fn((message: string, code: string) => ({ status: 403, body: { message, code } })),
  notFound: jest.fn((message: string) => ({ status: 404, body: { message } })),
  serverError: jest.fn((message: string) => ({ status: 500, body: { message } })),
}))

const authUser = jest.mocked(getAuthUser)
const getUser = jest.mocked(getUserByIdService)
const updateUser = jest.mocked(updateUserService)

const existing = { id: 'self-1', email: 'editor@example.com', name: 'Editor' }

function invokePatch(id: string, body: Record<string, unknown>) {
  return PATCH({ headers: new Headers(), json: async () => body } as any, {
    params: Promise.resolve({ id }),
  })
}

function signIn(permissions: string[]) {
  authUser.mockResolvedValue({ sub: 'self-1', tenantId: 'tenant-1', permissions } as any)
}

describe('PATCH /api/user/[id] access fields', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    getUser.mockResolvedValue(existing as any)
    updateUser.mockImplementation(async (_id, data) => ({ ...existing, ...data }) as any)
  })

  it.each([
    ['roleIds', { roleIds: ['tenant-admin-role'] }],
    ['isActive', { isActive: true }],
    ['both alongside a name change', { name: 'Editor 2', roleIds: [], isActive: false }],
  ])('refuses %s on your own account without user.update', async (_label, body) => {
    signIn(['user.read'])

    const response = await invokePatch('self-1', body)

    expect(response.status).toBe(403)
    expect(forbidden).toHaveBeenCalledWith(
      'api.messages.userAccessChangeForbidden',
      'AUTH_FORBIDDEN'
    )
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('still lets you change your own profile fields without user.update', async () => {
    signIn([])

    const response = await invokePatch('self-1', { name: 'Editor 2' })

    expect(response.status).toBe(200)
    expect(updateUser).toHaveBeenCalledWith('self-1', { name: 'Editor 2' }, 'tenant-1')
  })

  it('lets a user.update holder change roles and status', async () => {
    signIn(['user.update'])

    const response = await invokePatch('other-1', { roleIds: ['role-1'], isActive: false })

    expect(response.status).toBe(200)
    expect(updateUser).toHaveBeenCalledWith(
      'other-1',
      { roleIds: ['role-1'], isActive: false },
      'tenant-1'
    )
  })
})
