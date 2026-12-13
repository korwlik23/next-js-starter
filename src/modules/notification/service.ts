import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'

export class NotificationService {
  /** Notifies everyone who may manage the tenant's billing. Pass a transaction to commit it with a write. */
  static async notifyBillingManagers(
    tenantId: string,
    content: { title: string; message: string; type: string },
    db: Pick<typeof prisma, 'user' | 'notification'> = prisma
  ) {
    const recipients = await db.user.findMany({
      where: {
        tenantId,
        isActive: true,
        deletedAt: null,
        roles: {
          some: {
            role: {
              permissions: {
                some: { permission: { name: 'billing.manage' } },
              },
            },
          },
        },
      },
      select: { id: true },
    })
    if (recipients.length === 0) return

    await db.notification.createMany({
      data: recipients.map(({ id }) => ({
        id: GenerateId(),
        userId: id,
        ...content,
        link: '/billing',
      })),
    })
  }

  static async notifyTenantBillingManage(
    tenantId: string,
    input: { invoiceNumber: string; plan: string; status: 'approved' | 'rejected' }
  ) {
    const approved = input.status === 'approved'
    await NotificationService.notifyBillingManagers(tenantId, {
      title: approved ? 'Payment approved' : 'Payment needs a new slip',
      message: approved
        ? `Invoice ${input.invoiceNumber} for ${input.plan} was approved.`
        : `Invoice ${input.invoiceNumber} for ${input.plan} was rejected. Upload a new slip.`,
      type: approved ? 'success' : 'warning',
    })
  }

  static async getNotifications(userId: string, limit: number = 10) {
    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    })

    const unreadCount = await prisma.notification.count({
      where: { userId, isRead: false },
    })

    return { items: notifications, unreadCount }
  }

  static async markAllAsRead(userId: string) {
    await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    })
  }

  static async markAsRead(userId: string, notificationId: string) {
    await prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { isRead: true },
    })
  }
}
