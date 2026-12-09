/** Shapes returned by the billing API routes, as the billing screens use them. */

export interface SubscriptionInfo {
  plan: string
  status: string
  current_period_start?: string | null
  current_period_end?: string
  cancel_at_period_end?: boolean
  stripe_customer_id?: string | null
}

export type InvoiceStatus = 'open' | 'paid' | 'void'
export type PaymentReviewStatus = 'pending' | 'approved' | 'rejected'

export interface InvoiceSummary {
  id: string
  number: string
  provider: 'manual' | 'stripe'
  status: InvoiceStatus
  plan: string
  currency: string
  subtotal: number
  discount: number
  couponCode: string | null
  total: number
  periodStart: string
  periodEnd: string
  paidAt: string | null
  createdAt: string
  manualPayment: { status: PaymentReviewStatus; method: string; rejectReason: string | null } | null
}

export interface InvoiceDetail extends InvoiceSummary {
  tenant: { id: string; name: string }
  paymentMethod: string | null
  lines: { description: string; quantity: number; unitAmount: number; total: number }[]
}

export interface ManualCheckout {
  invoice: InvoiceSummary
  promptpay: { payload: string; qrDataUrl: string; accountName: string | null; amount: number }
}

export interface Paginated<T> {
  data: T[]
  meta: { total: number; page: number; limit: number; totalPages: number }
}
