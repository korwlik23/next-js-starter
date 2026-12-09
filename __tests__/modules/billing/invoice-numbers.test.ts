import { nextInvoiceNumber } from '@/modules/billing/invoice-numbers'

describe('invoice numbering', () => {
  it('increments a month-specific database sequence and formats the invoice number', async () => {
    const tx = { invoiceCounter: { upsert: jest.fn() } }
    tx.invoiceCounter.upsert
      .mockResolvedValueOnce({ sequence: 1 })
      .mockResolvedValueOnce({ sequence: 2 })

    const first = await nextInvoiceNumber(tx as any, new Date('2026-12-09T00:00:00.000Z'))
    const second = await nextInvoiceNumber(tx as any, new Date('2026-12-31T00:00:00.000Z'))

    expect(first).toBe('INV-202612-000001')
    expect(second).toBe('INV-202612-000002')
    expect(tx.invoiceCounter.upsert).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { periodKey: '202612' },
        create: { periodKey: '202612', sequence: 1 },
        update: { sequence: { increment: 1 } },
      })
    )
  })
})
