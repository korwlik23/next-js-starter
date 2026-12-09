/** @jest-environment node */

import prisma from '@/lib/prisma'
import { GetStorageObject, VerifySignedStorageUrl } from '@/lib/storage'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/storage/file/route'

jest.mock('@/lib/prisma', () => ({
  uploadedFile: { findFirst: jest.fn() },
  manualPayment: { findFirst: jest.fn() },
}))
jest.mock('@/lib/storage', () => ({
  GetStorageObject: jest.fn(),
  VerifySignedStorageUrl: jest.fn(),
}))

describe('public storage file route', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(VerifySignedStorageUrl as jest.Mock).mockReturnValue(true)
    ;(prisma.uploadedFile.findFirst as jest.Mock).mockResolvedValue({ id: 'private-slip' })
    ;(prisma.manualPayment.findFirst as jest.Mock).mockResolvedValue(null)
  })

  it('refuses to serve a private payment slip even with a valid signed storage URL', async () => {
    const request = new NextRequest(
      'https://example.test/api/storage/file?key=payment-slips/private.png'
    )

    const response = await GET(request)

    expect(response.status).toBe(403)
    expect(prisma.uploadedFile.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          storageKey: 'payment-slips/private.png',
          visibility: 'private',
        },
      })
    )
    expect(prisma.manualPayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { slipFile: { storageKey: 'payment-slips/private.png' } },
      })
    )
    expect(GetStorageObject).not.toHaveBeenCalled()
  })
})
