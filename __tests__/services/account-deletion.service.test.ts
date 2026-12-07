import bcrypt from 'bcryptjs'
import prisma from '@/lib/prisma'
import { CreateAuditLog } from '@/lib/audit'
import { ERROR_CODES } from '@/constants'
import { DeleteAccountService } from '@/modules/auth/internal/account-deletion'
import { assertLoginNotLocked, recordLoginFailure } from '@/modules/auth/internal/login-throttle'

jest.mock('@/lib/prisma', () => ({
  user: { findUnique: jest.fn() },
  $transaction: jest.fn(),
}))
jest.mock('bcryptjs', () => ({ compare: jest.fn(), hash: jest.fn() }))
jest.mock('@/lib/audit', () => ({ CreateAuditLog: jest.fn().mockResolvedValue(undefined) }))
jest.mock('@/modules/auth/internal/login-throttle', () => ({
  assertLoginNotLocked: jest.fn().mockResolvedValue(undefined),
  recordLoginFailure: jest.fn().mockResolvedValue(undefined),
}))

const db = prisma as any
const user = {
  id: 'user-1',
  email: 'user@example.com',
  password: 'password-hash',
  tenantId: 'tenant-1',
  isActive: true,
  deletedAt: null,
  roles: [{ tenantId: 'tenant-1', role: { name: 'admin', tenantId: 'tenant-1' } }],
}
const tx = {
  user: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn(), updateMany: jest.fn() },
  refreshToken: { updateMany: jest.fn() },
  resetPasswordToken: { deleteMany: jest.fn() },
  emailVerificationToken: { deleteMany: jest.fn() },
}

function getService() {
  return DeleteAccountService
}

describe('DeleteAccountService', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    db.user.findUnique.mockResolvedValue(user)
    db.$transaction.mockImplementation(
      async (callback: (value: unknown) => unknown, _options: unknown) => {
        return callback(tx)
      }
    )
    tx.user.findUnique.mockResolvedValue(user)
    tx.user.findMany.mockResolvedValue([])
    tx.user.count.mockResolvedValue(0)
    tx.user.updateMany.mockResolvedValue({ count: 1 })
    tx.refreshToken.updateMany.mockResolvedValue({ count: 2 })
    tx.resetPasswordToken.deleteMany.mockResolvedValue({ count: 1 })
    tx.emailVerificationToken.deleteMany.mockResolvedValue({ count: 1 })
    jest.mocked(bcrypt.compare).mockResolvedValue(true as never)
  })

  it('refuses an SSO account with no password before opening a delete transaction', async () => {
    db.user.findUnique.mockResolvedValue({ ...user, password: '' })
    const service = getService()

    if (service)
      await expect(service('user-1', '', '127.0.0.1')).rejects.toMatchObject({
        code: 'ACCOUNT_PASSWORD_NOT_SET',
        status: 400,
      })
    else expect(service).toBeDefined()

    expect(bcrypt.compare).not.toHaveBeenCalled()
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('uses login throttling and returns INVALID_CREDENTIALS for a wrong password', async () => {
    jest.mocked(bcrypt.compare).mockResolvedValue(false as never)
    const service = getService()

    if (service)
      await expect(service('user-1', 'wrong-password', '127.0.0.1')).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_CREDENTIALS,
        status: 400,
      })
    else expect(service).toBeDefined()

    expect(assertLoginNotLocked).toHaveBeenCalledWith(user.email, '127.0.0.1')
    expect(recordLoginFailure).toHaveBeenCalledWith(user.email, '127.0.0.1')
    expect(db.$transaction).not.toHaveBeenCalled()
  })

  it('stops password verification when the login throttle is locked', async () => {
    jest.mocked(assertLoginNotLocked).mockRejectedValueOnce(new Error('AUTH_LOGIN_LOCKED'))
    const service = getService()

    if (service)
      await expect(service('user-1', 'guess', '127.0.0.1')).rejects.toThrow('AUTH_LOGIN_LOCKED')
    else expect(service).toBeDefined()

    expect(bcrypt.compare).not.toHaveBeenCalled()
    expect(recordLoginFailure).not.toHaveBeenCalled()
  })

  it('soft deletes the account and clears sessions and outstanding auth tokens atomically', async () => {
    const service = getService()
    if (service) await service('user-1', 'correct-password', '127.0.0.1')
    else expect(service).toBeDefined()

    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    })
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', password: user.password, isActive: true, deletedAt: null },
      data: { isActive: false, deletedAt: expect.any(Date) },
    })
    expect(tx.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      data: { revokedAt: expect.any(Date) },
    })
    expect(tx.resetPasswordToken.deleteMany).toHaveBeenCalledWith({ where: { email: user.email } })
    expect(tx.emailVerificationToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    })
    expect(CreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ACCOUNT_DELETE' })
    )
  })

  it('blocks the last active tenant owner when other active members remain', async () => {
    tx.user.count.mockResolvedValue(2)
    tx.user.findMany.mockResolvedValue([])
    const service = getService()

    if (service)
      await expect(service('user-1', 'correct-password')).rejects.toMatchObject({
        code: 'ACCOUNT_LAST_ADMIN',
        status: 409,
      })
    else expect(service).toBeDefined()

    expect(tx.user.updateMany).not.toHaveBeenCalled()
    expect(tx.refreshToken.updateMany).not.toHaveBeenCalled()
  })

  it('allows deleting a last tenant admin when no other active members remain', async () => {
    tx.user.count.mockResolvedValue(0)
    const service = getService()
    if (service) await service('user-1', 'correct-password')
    else expect(service).toBeDefined()

    expect(tx.user.updateMany).toHaveBeenCalled()
  })

  it('allows a tenant admin to leave when another active tenant admin remains', async () => {
    tx.user.count.mockResolvedValue(2)
    tx.user.findMany.mockResolvedValue([
      {
        id: 'admin-2',
        roles: [{ tenantId: 'tenant-1', role: { name: 'admin', tenantId: 'tenant-1' } }],
      },
    ])
    const service = getService()
    if (service) await service('user-1', 'correct-password')
    else expect(service).toBeDefined()

    expect(tx.user.updateMany).toHaveBeenCalled()
  })

  it('blocks the last active platform owner', async () => {
    db.user.findUnique.mockResolvedValue({
      ...user,
      tenantId: null,
      roles: [{ tenantId: null, role: { name: 'owner', tenantId: null } }],
    })
    tx.user.findUnique.mockResolvedValue({
      ...user,
      tenantId: null,
      roles: [{ tenantId: null, role: { name: 'owner', tenantId: null } }],
    })
    tx.user.findMany.mockResolvedValue([])
    const service = getService()

    if (service)
      await expect(service('user-1', 'correct-password')).rejects.toMatchObject({
        code: 'ACCOUNT_LAST_ADMIN',
        status: 409,
      })
    else expect(service).toBeDefined()

    expect(tx.user.updateMany).not.toHaveBeenCalled()
  })
})
