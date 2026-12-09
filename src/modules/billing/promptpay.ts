import QRCode from 'qrcode'

const PROMPTPAY_AID = 'A000000677010111'
const THB_CURRENCY_CODE = '764'
const MAX_AMOUNT_SATANG = 999_999_999_999

export class InvalidPromptPayIdError extends Error {
  constructor() {
    super('PromptPay ID must be a 10-digit Thai mobile number or a 13-digit ID')
    this.name = 'InvalidPromptPayIdError'
  }
}

export class InvalidPromptPayAmountError extends Error {
  constructor() {
    super('PromptPay amount must be a positive integer number of satang')
    this.name = 'InvalidPromptPayAmountError'
  }
}

function tlv(tag: string, value: string) {
  if (value.length > 99) throw new Error(`PromptPay field ${tag} is too long`)
  return `${tag}${String(value.length).padStart(2, '0')}${value}`
}

function normalizePromptPayId(id: string) {
  if (/^0\d{9}$/.test(id)) return { tag: '01', value: `0066${id.slice(1)}` }
  if (/^\d{13}$/.test(id)) return { tag: '02', value: id }
  throw new InvalidPromptPayIdError()
}

function formatSatangAsBaht(amountSatang: number) {
  const baht = Math.floor(amountSatang / 100)
  const satang = String(amountSatang % 100).padStart(2, '0')
  return `${baht}.${satang}`
}

export function crc16Ccitt(input: string): string {
  let crc = 0xffff

  for (const byte of Buffer.from(input, 'ascii')) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }

  return crc.toString(16).toUpperCase().padStart(4, '0')
}

export function buildPromptPayPayload(id: string, amountSatang?: number): string {
  const proxy = normalizePromptPayId(id)
  if (
    amountSatang !== undefined &&
    (!Number.isSafeInteger(amountSatang) || amountSatang <= 0 || amountSatang > MAX_AMOUNT_SATANG)
  ) {
    throw new InvalidPromptPayAmountError()
  }

  const merchantAccount = tlv('00', PROMPTPAY_AID) + tlv(proxy.tag, proxy.value)
  const fields = [
    tlv('00', '01'),
    tlv('01', amountSatang === undefined ? '11' : '12'),
    tlv('29', merchantAccount),
    // This order matches the published Thai mobile vectors; the TLV format allows either order.
    tlv('58', 'TH'),
    tlv('53', THB_CURRENCY_CODE),
  ]

  if (amountSatang !== undefined) fields.push(tlv('54', formatSatangAsBaht(amountSatang)))

  const body = `${fields.join('')}6304`
  return `${body}${crc16Ccitt(body)}`
}

export function toPromptPayQrDataUrl(payload: string): Promise<string> {
  return QRCode.toDataURL(payload, { type: 'image/png' })
}
