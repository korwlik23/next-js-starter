type InvoiceCounterTransaction = {
  invoiceCounter: {
    upsert(args: {
      where: { periodKey: string }
      create: { periodKey: string; sequence: number }
      update: { sequence: { increment: number } }
    }): Promise<{ sequence: number }>
  }
}

export async function nextInvoiceNumber(
  transaction: InvoiceCounterTransaction,
  date = new Date()
): Promise<string> {
  const periodKey = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`
  const counter = await transaction.invoiceCounter.upsert({
    where: { periodKey },
    create: { periodKey, sequence: 1 },
    update: { sequence: { increment: 1 } },
  })

  return `INV-${periodKey}-${String(counter.sequence).padStart(6, '0')}`
}
