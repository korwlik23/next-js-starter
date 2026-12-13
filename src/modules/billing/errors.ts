import { logger } from '@/lib/logger'
import { describeError } from '@/utils/describe-error'
import { errorResponse } from '@/utils/api'
import { getLocaleFromRequest, translate } from '@/i18n/server'
import type { NextRequest } from 'next/server'
import { BillingDomainError } from './domain-error'

export { BillingDomainError } from './domain-error'

const BILLING_MESSAGE_KEYS: Record<string, string> = {
  FREE_PLAN_NOT_BILLABLE: 'freePlanNotBillable',
  INVALID_PLAN: 'invalidPlan',
  MANUAL_PAYMENT_DISABLED: 'manualPaymentDisabled',
  SUBSCRIPTION_MANAGED_BY_STRIPE: 'subscriptionManagedByStripe',
  INVALID_PROMPTPAY_ID: 'invalidPromptPayId',
  INVOICE_NOT_FOUND: 'invoiceNotFound',
  INVOICE_NOT_OPEN: 'invoiceNotOpen',
  PAYMENT_ALREADY_APPROVED: 'paymentAlreadyApproved',
  PAYMENT_SLIP_INVALID: 'paymentSlipInvalid',
  PAYMENT_SLIP_TOO_LARGE: 'paymentSlipTooLarge',
  PAYMENT_ALREADY_REVIEWED: 'paymentAlreadyReviewed',
  PAYMENT_NOT_FOUND: 'paymentNotFound',
  INVALID_REJECTION_REASON: 'invalidRejectionReason',
  INVALID_PAYMENT_STATUS: 'invalidPaymentStatus',
  PLATFORM_OPERATOR_CANNOT_REVIEW_OWN_TENANT: 'cannotReviewOwnTenant',
  PLAN_USER_LIMIT_REACHED: 'planUserLimitReached',
  INVOICE_UNDER_REVIEW: 'invoiceUnderReview',
  COUPON_INVALID: 'couponInvalid',
  COUPON_EXPIRED: 'couponExpired',
  COUPON_EXHAUSTED: 'couponExhausted',
  COUPON_NOT_APPLICABLE: 'couponNotApplicable',
  COUPON_ALREADY_USED: 'couponAlreadyUsed',
  COUPON_CODE_TAKEN: 'couponCodeTaken',
  COUPON_NOT_FOUND: 'couponNotFound',
  COUPON_LIMIT_BELOW_USAGE: 'couponLimitBelowUsage',
  TENANT_NOT_FOUND: 'workspaceNotFound',
  PLATFORM_OPERATOR_REQUIRED: 'platformOperatorRequired',
}

export function billingErrorResponse(error: unknown, request: NextRequest) {
  const locale = getLocaleFromRequest(request)

  if (error instanceof BillingDomainError) {
    const messageKey = BILLING_MESSAGE_KEYS[error.code]
    const message = messageKey
      ? translate(locale, `api.messages.${messageKey}`)
      : translate(locale, 'api.errors.server')
    return errorResponse(message, error.status, error.code)
  }

  logger.error('[Billing API] Request failed', { error: describeError(error) })
  return errorResponse(translate(locale, 'api.errors.server'), 500, 'INTERNAL_ERROR')
}
