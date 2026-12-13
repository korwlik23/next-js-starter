import { DEFAULT_LOCALE } from '@/i18n/config'
import { translate } from '@/i18n/server'
import { CreateAuditLog } from '@/lib/audit'
import { logger } from '@/lib/logger'
import prisma from '@/lib/prisma'
import { runUnscoped } from '@/lib/tenant-context'
import { NotificationService } from '@/modules/notification/service'
import { describeError } from '@/utils/describe-error'
import { addDays, dunningStep, GRACE_DAYS, RENEWAL_NOTICE_DAYS } from './billing-dates'
import { ensureOpenInvoice } from './manual-invoices'
import { isPaidPlan } from './plans'
import { lockTenant } from './tenant-lock'

export type DunningOutcome = 'none' | 'renewal_invoiced' | 'past_due' | 'downgraded'

function notice(kind: 'renewal' | 'pastDue' | 'downgraded', plan: string, date?: Date) {
  const values = {
    plan: plan.charAt(0).toUpperCase() + plan.slice(1),
    date:
      date?.toLocaleDateString(DEFAULT_LOCALE, { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }) ??
      '',
  }
  return {
    title: translate(DEFAULT_LOCALE, `billingNotices.${kind}.title`, undefined, values),
    message: translate(DEFAULT_LOCALE, `billingNotices.${kind}.message`, undefined, values),
    type: kind === 'renewal' ? 'info' : 'warning',
  }
}

/**
 * Moves one PromptPay tenant to the step its dates call for. The state change and its
 * notification commit together, so a repeated or interrupted run neither repeats nor loses one.
 */
export async function advanceTenantDunning(tenantId: string, now: Date): Promise<DunningOutcome> {
  const outcome = await prisma.$transaction(async (tx): Promise<DunningOutcome> => {
    await lockTenant(tx, tenantId)
    const subscription = await tx.subscription.findUnique({ where: { tenantId } })
    if (!subscription || !isPaidPlan(subscription.plan)) return 'none'
    const { plan } = subscription
    const step = dunningStep(subscription, now)
    if (step === 'none') return 'none'

    // The customer has done their part: wait for the review before any reminder or downgrade.
    const slipInReview = await tx.manualPayment.findFirst({
      where: { tenantId, status: 'pending' },
      select: { id: true },
    })
    if (slipInReview) return 'none'

    const notify = (content: ReturnType<typeof notice>) =>
      NotificationService.notifyBillingManagers(tenantId, content, tx as never)

    switch (step) {
      case 'renew': {
        const content = notice('renewal', plan, subscription.currentPeriodEnd!)
        const { created } = await ensureOpenInvoice(tx as never, {
          tenantId,
          plan,
          subscription,
          now,
        })
        // An unpaid invoice from an earlier checkout still needs this period's reminder, once.
        if (!created) {
          const reminded = await tx.notification.findFirst({
            where: { user: { tenantId }, title: content.title },
            select: { id: true },
          })
          if (reminded) return 'none'
        }
        await notify(content)
        return 'renewal_invoiced'
      }

      case 'past_due': {
        // Counted from today, not from the period end: if the job was down for a while the
        // customer still gets the full grace period after being told.
        const graceEndsAt = addDays(now, GRACE_DAYS)
        await tx.subscription.update({
          where: { tenantId },
          data: { status: 'past_due', graceEndsAt },
        })
        await ensureOpenInvoice(tx as never, { tenantId, plan, subscription, now })
        await notify(notice('pastDue', plan, graceEndsAt))
        return 'past_due'
      }

      case 'downgrade': {
        await tx.subscription.update({
          where: { tenantId },
          data: {
            status: 'canceled',
            plan: 'free',
            currentPeriodStart: null,
            currentPeriodEnd: null,
            graceEndsAt: null,
            cancelAtPeriodEnd: false,
          },
        })
        await tx.tenant.update({ where: { id: tenantId }, data: { plan: 'free' } })
        await notify(notice('downgraded', plan))
        return 'downgraded'
      }

      default:
        return 'none'
    }
  })

  if (outcome === 'past_due' || outcome === 'downgraded') {
    await CreateAuditLog({
      action: outcome === 'past_due' ? 'BILLING_PAST_DUE' : 'BILLING_DOWNGRADED_UNPAID',
      tenantId,
      entity: 'Subscription',
    })
  }
  return outcome
}

/** The daily run over every PromptPay subscription that is ending, overdue or out of grace. */
export async function runBillingDunning(now = new Date()) {
  const outcomes: Partial<Record<DunningOutcome, number>> = {}
  if (!process.env.PROMPTPAY_ID) {
    // Nobody could pay, so nobody may be marked overdue.
    logger.warn('[Dunning] Skipped: PROMPTPAY_ID is not configured')
    return { skipped: true, processed: 0, failed: 0, outcomes }
  }

  return runUnscoped('daily billing dunning across tenants', async () => {
    const due = await prisma.subscription.findMany({
      where: {
        provider: 'manual',
        tenant: { isActive: true, deletedAt: null },
        OR: [
          { status: 'active', currentPeriodEnd: { lte: addDays(now, RENEWAL_NOTICE_DAYS) } },
          { status: 'past_due', graceEndsAt: { lte: now } },
        ],
      },
      select: { tenantId: true },
    })

    let failed = 0
    for (const { tenantId } of due) {
      try {
        const outcome = await advanceTenantDunning(tenantId, now)
        outcomes[outcome] = (outcomes[outcome] ?? 0) + 1
      } catch (error) {
        // One tenant's failure must not stop the others; the next run picks it up again.
        failed += 1
        logger.error('[Dunning] Tenant failed', { tenantId, error: describeError(error) })
      }
    }
    logger.info('[Dunning] Run finished', { processed: due.length, failed, outcomes })
    return { skipped: false, processed: due.length, failed, outcomes }
  })
}
