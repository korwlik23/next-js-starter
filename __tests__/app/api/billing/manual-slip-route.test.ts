/** @jest-environment node */

import { NextRequest } from 'next/server'
import prisma from '@/lib/prisma'
import { authorize } from '@/lib/authorize'
import { getAuthUserFromRequest } from '@/lib/auth'
import { GetStorageObject } from '@/lib/storage'
import { PlatformOperatorRequiredError, requirePlatformOperator } from '@/lib/platform-operator'
import { GET } from '@/app/api/billing/manual/[invoiceId]/slip/route'

jest.mock('@/lib/prisma', () => ({ manualPayment: { findFirst: jest.fn() } }))
jest.mock('@/lib/authorize', () => ({ authorize: jest.fn() }))
jest.mock('@/lib/auth', () => ({ getAuthUserFromRequest: jest.fn() }))
jest.mock('@/lib/storage', () => ({ GetStorageObject: jest.fn() }))
jest.mock('@/lib/platform-operator', () => {
  class PlatformOperatorRequiredError extends Error {}
  class PlatformOperatorUnauthenticatedError extends Error {}
  return {
    PlatformOperatorRequiredError,
    PlatformOperatorUnauthenticatedError,
    requirePlatformOperator: jest.fn(),
  }
})

const context = { params: Promise.resolve({ invoiceId: 'invoice-1' }) }

describe('manual payment slip download', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(getAuthUserFromRequest as jest.Mock).mockResolvedValue({ sub: 'tenant-user' })
    ;(requirePlatformOperator as jest.Mock).mockRejectedValue(new PlatformOperatorRequiredError())
    ;(authorize as jest.Mock).mockResolvedValue({ userId: 'tenant-user', tenantId: 'tenant-2' })
    ;(prisma.manualPayment.findFirst as jest.Mock).mockResolvedValue(null)
  })

  it('does not return a payment slip to a different tenant', async () => {
    const request = new NextRequest('https://example.test/api/billing/manual/invoice-1/slip')

    const response = await GET(request, context)

    expect(response.status).toBe(404)
    expect(prisma.manualPayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { invoiceId: 'invoice-1', tenantId: 'tenant-2' } })
    )
  })

  it('allows a platform operator to download a private slip across tenants', async () => {
    ;(requirePlatformOperator as jest.Mock).mockResolvedValue({
      userId: 'operator',
      tenantId: null,
    })
    ;(prisma.manualPayment.findFirst as jest.Mock).mockResolvedValue({
      slipFile: {
        visibility: 'private',
        storageKey: 'payment-slips/slip.pdf',
        mimeType: 'application/pdf',
      },
    })
    ;(GetStorageObject as jest.Mock).mockResolvedValue({ body: Buffer.from('%PDF-1.7') })
    const request = new NextRequest('https://example.test/api/billing/manual/invoice-1/slip')

    const response = await GET(request, context)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(prisma.manualPayment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { invoiceId: 'invoice-1' } })
    )
    expect(GetStorageObject).toHaveBeenCalledWith('payment-slips/slip.pdf')
  })
})
