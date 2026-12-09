import { getAuthUserFromRequest } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { PlatformOperatorRequiredError, requirePlatformOperator } from '@/lib/platform-operator'

jest.mock('@/lib/auth', () => ({ getAuthUserFromRequest: jest.fn() }))
jest.mock('@/lib/prisma', () => ({
  user: { findUnique: jest.fn() },
  refreshToken: { findFirst: jest.fn() },
}))

const request = {} as Request

describe('requirePlatformOperator', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(prisma.refreshToken.findFirst as jest.Mock).mockResolvedValue({ id: 'session-1' })
  })

  it('refuses a tenant owner even if the session has tenant owner permissions', async () => {
    ;(getAuthUserFromRequest as jest.Mock).mockResolvedValue({
      sub: 'tenant-owner',
      tenantId: 'tenant-1',
      sid: 'session-1',
      roles: ['owner'],
      permissions: ['billing.manage', 'admin.access'],
    })
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'tenant-owner',
      tenantId: 'tenant-1',
      isActive: true,
      deletedAt: null,
      isPlatformOperator: false,
    })

    await expect(requirePlatformOperator(request)).rejects.toBeInstanceOf(
      PlatformOperatorRequiredError
    )
  })

  it('refuses impersonated sessions even when the account is a platform operator', async () => {
    ;(getAuthUserFromRequest as jest.Mock).mockResolvedValue({
      sub: 'operator',
      impersonatorId: 'actor-1',
      sid: 'session-1',
    })

    await expect(requirePlatformOperator(request)).rejects.toBeInstanceOf(
      PlatformOperatorRequiredError
    )
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('accepts an active operator loaded from the database', async () => {
    ;(getAuthUserFromRequest as jest.Mock).mockResolvedValue({ sub: 'operator', sid: 'session-1' })
    ;(prisma.user.findUnique as jest.Mock).mockResolvedValue({
      id: 'operator',
      tenantId: null,
      isActive: true,
      deletedAt: null,
      isPlatformOperator: true,
    })

    await expect(requirePlatformOperator(request)).resolves.toMatchObject({
      userId: 'operator',
      tenantId: null,
    })
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'operator' } })
    )
  })
})
