import prisma from '@/lib/prisma'
import { VerifyEmailService } from '@/modules/auth/internal/email-verification'
import { updateUserService } from '@/modules/user/service'

jest.mock('@/lib/prisma', () => {
  const db: any = {
    user: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    emailVerificationToken: { findUnique: jest.fn(), update: jest.fn(), deleteMany: jest.fn() },
  }
  db.$transaction = jest.fn((operation: any) => operation(db))
  return { __esModule: true, default: db }
})
jest.mock('@/services/email.service', () => ({ EmailService: {} }))

const db = prisma as any

describe('email ownership after an email change', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    db.user.findUnique.mockResolvedValue({ email: 'old@example.com' })
  })

  it('drops the verified state and pending links when the email changes', async () => {
    await updateUserService('user-1', { email: 'victim@example.com' })

    expect(db.user.update.mock.calls[0][0].data).toEqual({
      email: 'victim@example.com',
      emailVerifiedAt: null,
    })
    expect(db.emailVerificationToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    })
  })

  it.each([{ name: 'New Name' }, { name: 'New Name', email: 'OLD@example.com' }])(
    'keeps the verified state when the address is the same: %j',
    async (input) => {
      await updateUserService('user-1', input)

      expect(db.user.update.mock.calls[0][0].data).not.toHaveProperty('emailVerifiedAt')
      expect(db.emailVerificationToken.deleteMany).not.toHaveBeenCalled()
    }
  )

  it('refuses a link that was sent to a previous address', async () => {
    db.emailVerificationToken.findUnique.mockResolvedValue({
      id: 'token-1',
      userId: 'user-1',
      email: 'old@example.com',
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
    })
    db.user.updateMany.mockResolvedValue({ count: 0 })

    await expect(VerifyEmailService('raw')).rejects.toThrow('AUTH_EMAIL_VERIFICATION_INVALID')
    expect(db.user.updateMany.mock.calls[0][0].where).toEqual({
      id: 'user-1',
      email: 'old@example.com',
    })
    expect(db.emailVerificationToken.update).not.toHaveBeenCalled()
  })
})
