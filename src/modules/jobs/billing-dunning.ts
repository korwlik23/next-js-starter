import { inngest } from '@/lib/inngest'
import { runBillingDunning } from '@/modules/billing/dunning'

/** Daily at 02:00 UTC (09:00 in Bangkok). Safe to run again on the same day. */
export const billingDunningJob = inngest.createFunction(
  { id: 'billing-dunning', concurrency: 1, triggers: [{ cron: '0 2 * * *' }] },
  async ({ step }) =>
    step.run('advance-subscriptions', async () => {
      const result = await runBillingDunning()
      // Throwing lets Inngest retry; tenants already handled are left as they are.
      if (result.failed > 0) throw new Error(`Dunning failed for ${result.failed} tenant(s)`)
      return result
    })
)
