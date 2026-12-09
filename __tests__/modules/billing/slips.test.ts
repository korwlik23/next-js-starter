import { validatePaymentSlip } from '@/modules/billing/slips'

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pdf = Buffer.from('%PDF-1.7')

describe('payment slip validation', () => {
  it.each([
    ['image/jpeg', jpeg, 'jpg'],
    ['image/png', png, 'png'],
    ['application/pdf', pdf, 'pdf'],
  ])('accepts %s when its magic bytes match', (mimeType, bytes, extension) => {
    expect(validatePaymentSlip({ mimeType, size: bytes.length, bytes })).toMatchObject({
      mimeType,
      extension,
    })
  })

  it('accepts a file exactly at the 5 MB limit', () => {
    const bytes = Buffer.alloc(5 * 1024 * 1024)
    jpeg.copy(bytes)
    expect(() =>
      validatePaymentSlip({ mimeType: 'image/jpeg', size: bytes.length, bytes })
    ).not.toThrow()
  })

  it('rejects a file larger than 5 MB', () => {
    const bytes = Buffer.alloc(5 * 1024 * 1024 + 1)
    jpeg.copy(bytes)
    expect(() =>
      validatePaymentSlip({ mimeType: 'image/jpeg', size: bytes.length, bytes })
    ).toThrow()
  })

  it('rejects unsupported and mismatched MIME types', () => {
    expect(() =>
      validatePaymentSlip({ mimeType: 'image/webp', size: png.length, bytes: png })
    ).toThrow()
    expect(() =>
      validatePaymentSlip({ mimeType: 'image/jpeg', size: png.length, bytes: png })
    ).toThrow()
  })

  it('rejects files whose declared type has no matching magic bytes', () => {
    expect(() =>
      validatePaymentSlip({
        mimeType: 'application/pdf',
        size: 12,
        bytes: Buffer.from('not a pdf'),
      })
    ).toThrow()
  })
})
