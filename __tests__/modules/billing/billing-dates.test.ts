import { addOneMonthClamped, dunningStep, nextPeriod } from '@/modules/billing/billing-dates'

const at = (value: string) => new Date(`${value}T00:00:00.000Z`)
const now = at('2026-12-13')

describe('addOneMonthClamped', () => {
  it('uses the last day when the next month is shorter', () => {
    expect(addOneMonthClamped(at('2027-01-31'))).toEqual(at('2027-02-28'))
    expect(addOneMonthClamped(at('2026-12-13'))).toEqual(at('2027-01-13'))
  })
})

describe('nextPeriod', () => {
  it.each([
    ['no subscription', null, '2026-12-13'],
    ['early payment', { status: 'active', currentPeriodEnd: at('2026-12-18') }, '2026-12-18'],
    [
      'payment in the grace period',
      { status: 'past_due', currentPeriodEnd: at('2026-12-10') },
      '2026-12-10',
    ],
    [
      'a month that would already be over',
      { status: 'active', currentPeriodEnd: at('2026-11-01') },
      '2026-12-13',
    ],
    [
      'a canceled subscription',
      { status: 'canceled', currentPeriodEnd: at('2026-12-18') },
      '2026-12-13',
    ],
  ])('%s', (_name, subscription, start) => {
    expect(nextPeriod(subscription, now)).toEqual({
      periodStart: at(start),
      periodEnd: addOneMonthClamped(at(start)),
    })
  })
})

describe('dunningStep', () => {
  const active = (end: string, extra = {}) => ({
    provider: 'manual',
    status: 'active',
    currentPeriodEnd: at(end),
    ...extra,
  })
  const pastDue = (grace: string) => ({
    provider: 'manual',
    status: 'past_due',
    currentPeriodEnd: at('2026-12-01'),
    graceEndsAt: at(grace),
  })

  it.each([
    ['8 days before the end', active('2026-12-21'), 'none'],
    ['exactly 7 days before the end', active('2026-12-20'), 'renew'],
    ['at the end', active('2026-12-13'), 'past_due'],
    ['ending soon but set to cancel', active('2026-12-15', { cancelAtPeriodEnd: true }), 'none'],
    ['ended and set to cancel', active('2026-12-13', { cancelAtPeriodEnd: true }), 'downgrade'],
    ['inside the grace period', pastDue('2026-12-14'), 'none'],
    ['grace period over', pastDue('2026-12-13'), 'downgrade'],
    ['billed by Stripe', { ...active('2026-12-01'), provider: 'stripe' }, 'none'],
    ['already canceled', { ...active('2026-12-01'), status: 'canceled' }, 'none'],
  ])('%s', (_name, subscription, step) => {
    expect(dunningStep(subscription, now)).toBe(step)
  })
})
