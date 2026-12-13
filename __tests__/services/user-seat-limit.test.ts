import prisma from '@/lib/prisma'
import { createUserService, updateUserService } from '@/modules/user/service'

jest.mock('bcryptjs', () => ({ hash: jest.fn().mockResolvedValue('hashed') }))
jest.mock('@/lib/prisma', () => {
  const db: any = {
    user: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
  }
  db.$transaction = jest.fn((operation: any) => operation(db))
  return { __esModule: true, default: db }
})

const db = prisma as any
const newUser = { name: 'New', email: 'new@example.com', password: 'password-1' }
const full = [{ plan: 'free', members: 3 }]

describe('seat limit on user management', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    db.$queryRaw.mockResolvedValue(full)
    db.user.findUnique.mockResolvedValue(null)
  })

  it('refuses to create a member in a full workspace', async () => {
    await expect(createUserService({ ...newUser, tenantId: 'tenant-1' })).rejects.toMatchObject({
      code: 'PLAN_USER_LIMIT_REACHED',
    })
    expect(db.user.create).not.toHaveBeenCalled()
  })

  it('does not apply a plan to an account without a workspace', async () => {
    await createUserService(newUser)
    expect(db.user.create).toHaveBeenCalled()
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })

  it('refuses to reactivate a suspended member in a full workspace', async () => {
    db.user.findUnique.mockResolvedValue({
      email: 'a@example.com',
      isActive: false,
      tenantId: 'tenant-1',
    })
    await expect(updateUserService('user-1', { isActive: true }, 'tenant-1')).rejects.toMatchObject(
      {
        code: 'PLAN_USER_LIMIT_REACHED',
      }
    )
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it('still lets a full workspace edit a member who is already active', async () => {
    db.user.findUnique.mockResolvedValue({
      email: 'a@example.com',
      isActive: true,
      tenantId: 'tenant-1',
    })
    await updateUserService('user-1', { name: 'Renamed', isActive: true }, 'tenant-1')
    expect(db.user.update).toHaveBeenCalled()
    expect(db.$queryRaw).not.toHaveBeenCalled()
  })
})
