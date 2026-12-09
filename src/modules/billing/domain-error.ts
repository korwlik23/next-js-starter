export class BillingDomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message = code
  ) {
    super(message)
    this.name = 'BillingDomainError'
  }
}
