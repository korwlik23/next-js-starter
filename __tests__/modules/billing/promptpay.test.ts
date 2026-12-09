import {
  buildPromptPayPayload,
  crc16Ccitt,
  toPromptPayQrDataUrl,
} from '@/modules/billing/promptpay'

function field(tag: string, value: string) {
  return `${tag}${String(value.length).padStart(2, '0')}${value}`
}

function referenceCrc16(input: string) {
  let crc = 0xffff
  for (const byte of Buffer.from(input, 'ascii')) {
    crc ^= byte << 8
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

function referencePayload(id: string, amountSatang?: number) {
  const accountId = id.startsWith('0') ? `0066${id.slice(1)}` : id
  const accountTag = id.length === 10 ? '01' : '02'
  const merchantAccount = field('00', 'A000000677010111') + field(accountTag, accountId)
  const amount =
    amountSatang === undefined
      ? []
      : [
          field(
            '54',
            `${Math.trunc(amountSatang / 100)}.${String(amountSatang % 100).padStart(2, '0')}`
          ),
        ]
  const body =
    field('00', '01') +
    field('01', amountSatang === undefined ? '11' : '12') +
    field('29', merchantAccount) +
    field('58', 'TH') +
    field('53', '764') +
    amount.join('') +
    '6304'

  return `${body}${referenceCrc16(body)}`
}

describe('PromptPay payload', () => {
  it('matches the published reusable QR example for mobile 0812345678', () => {
    const expected = referencePayload('0812345678')
    expect(expected).toBe(
      '00020101021129370016A000000677010111011300668123456785802TH530376463045D82'
    )
    expect(buildPromptPayPayload('0812345678')).toBe(expected)
  })

  it('matches the published 100 THB mobile example using integer satang', () => {
    const expected = referencePayload('0812345678', 10_000)
    expect(expected).toBe(
      '00020101021229370016A000000677010111011300668123456785802TH53037645406100.006304BB8A'
    )
    expect(buildPromptPayPayload('0812345678', 10_000)).toBe(expected)
  })

  it('uses the tax ID proxy field and formats satang without floating point amounts', () => {
    const payload = buildPromptPayPayload('1234567890123', 49_001)
    expect(payload).toContain('02131234567890123')
    expect(payload).toContain('5406490.01')
    expect(payload.endsWith(referenceCrc16(payload.slice(0, -4)))).toBe(true)
  })

  it('validates the CCITT-FALSE check value independently', () => {
    expect(referenceCrc16('123456789')).toBe('29B1')
    expect(crc16Ccitt('123456789')).toBe('29B1')
  })

  it.each(['', '8123456789', '081234567', '123456789012', '12345678901234', '+66812345678'])(
    'rejects invalid receiving IDs (%s)',
    (id) => {
      expect(() => buildPromptPayPayload(id)).toThrow()
    }
  )

  it.each([0, -1, 1.5, Number.NaN])('rejects invalid satang amount %s', (amount) => {
    expect(() => buildPromptPayPayload('0812345678', amount)).toThrow()
  })

  it('returns a PNG data URL for the generated payload', async () => {
    const dataUrl = await toPromptPayQrDataUrl(buildPromptPayPayload('0812345678'))
    expect(dataUrl).toMatch(/^data:image\/png;base64,/)
  })
})
