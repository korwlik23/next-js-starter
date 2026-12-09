const LIVE_STRIPE_STATUSES = ['active', 'trialing', 'past_due']

/**
 * True when a live Stripe subscription bills this tenant, so manual billing must not
 * take over. Rows created before manual billing default to provider "stripe" without
 * any Stripe subscription behind them; those are not Stripe-managed.
 */
export function isManagedByStripe(
  subscription:
    | { provider: string; status: string; stripeSubscriptionId?: string | null }
    | null
    | undefined
): boolean {
  return (
    subscription?.provider === 'stripe' &&
    Boolean(subscription.stripeSubscriptionId) &&
    LIVE_STRIPE_STATUSES.includes(subscription.status)
  )
}
