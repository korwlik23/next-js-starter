export const MAX_PAYMENT_SLIP_BYTES = 5 * 1024 * 1024

export type PaymentSlipMimeType = 'image/jpeg' | 'image/png' | 'application/pdf'

export type ValidatedPaymentSlip = {
  mimeType: PaymentSlipMimeType
  extension: 'jpg' | 'png' | 'pdf'
}

export class PaymentSlipTooLargeError extends Error {
  constructor() {
    super('Payment slip must not exceed 5 MB')
    this.name = 'PaymentSlipTooLargeError'
  }
}

export class InvalidPaymentSlipError extends Error {
  constructor() {
    super('Payment slip must be a JPEG, PNG, or PDF with matching file contents')
    this.name = 'InvalidPaymentSlipError'
  }
}

export function validatePaymentSlip(input: {
  mimeType: string
  size: number
  bytes: Uint8Array
}): ValidatedPaymentSlip {
  if (input.size > MAX_PAYMENT_SLIP_BYTES || input.bytes.byteLength > MAX_PAYMENT_SLIP_BYTES) {
    throw new PaymentSlipTooLargeError()
  }

  if (
    !Number.isSafeInteger(input.size) ||
    input.size <= 0 ||
    input.size !== input.bytes.byteLength
  ) {
    throw new InvalidPaymentSlipError()
  }

  const bytes = input.bytes
  if (
    input.mimeType === 'image/jpeg' &&
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { mimeType: 'image/jpeg', extension: 'jpg' }
  }

  const isPng = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
    (byte, index) => bytes[index] === byte
  )
  if (input.mimeType === 'image/png' && bytes.byteLength >= 8 && isPng) {
    return { mimeType: 'image/png', extension: 'png' }
  }

  if (
    input.mimeType === 'application/pdf' &&
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { mimeType: 'application/pdf', extension: 'pdf' }
  }

  throw new InvalidPaymentSlipError()
}
