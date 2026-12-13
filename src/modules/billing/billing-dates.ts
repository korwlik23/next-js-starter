/** Period and dunning rules as pure date logic. All arithmetic is in UTC. */

export const RENEWAL_NOTICE_DAYS = 7
export const GRACE_DAYS = 7

export type ManualSubscription = {
  provider: string
  status: string
  currentPeriodEnd: Date | null
  graceEndsAt?: Date | null
  cancelAtPeriodEnd?: boolean
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000)
}

/** One calendar month later, on the last day of the month when the day does not exist. */
export function addOneMonthClamped(date: Date): Date {
  const result = new Date(date)
  const originalDay = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + 1)
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)
  ).getUTCDate()
  result.setUTCDate(Math.min(originalDay, lastDay))
  return result
}

/**
 * The month a payment buys. It follows the current period, so paying early or within the
 * grace period neither loses nor repeats days. When that month would already be over, for
 * example because a slip was approved very late, it starts now.
 */
export function nextPeriod(
  subscription: Pick<ManualSubscription, 'status' | 'currentPeriodEnd'> | null,
  now: Date
): { periodStart: Date; periodEnd: Date } {
  const previousEnd =
    subscription && ['active', 'past_due'].includes(subscription.status)
      ? subscription.currentPeriodEnd
      : null
  const periodStart = previousEnd && addOneMonthClamped(previousEnd) > now ? previousEnd : now
  return { periodStart, periodEnd: addOneMonthClamped(periodStart) }
}

export type DunningStep = 'none' | 'renew' | 'past_due' | 'downgrade'

export function dunningStep(subscription: ManualSubscription, now: Date): DunningStep {
  if (subscription.provider !== 'manual') return 'none'

  if (subscription.status === 'past_due') {
    return subscription.graceEndsAt && subscription.graceEndsAt <= now ? 'downgrade' : 'none'
  }
  if (subscription.status !== 'active' || !subscription.currentPeriodEnd) return 'none'

  if (subscription.currentPeriodEnd <= now) {
    return subscription.cancelAtPeriodEnd ? 'downgrade' : 'past_due'
  }
  const noticeFrom = addDays(subscription.currentPeriodEnd, -RENEWAL_NOTICE_DAYS)
  return noticeFrom <= now && !subscription.cancelAtPeriodEnd ? 'renew' : 'none'
}
