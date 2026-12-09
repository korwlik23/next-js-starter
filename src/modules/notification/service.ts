import prisma from '@/lib/prisma'
import { GenerateId } from '@/lib/ulid'

export class NotificationService {
  static async notifyTenantBillingManage(
    tenantId: string,
    input: { invoiceNumber: string; plan: string; status: 'approved' | 'rejected' }
  ) {
    const recipients = await prisma.user.findMany({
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
    const approved = input.status === 'approved'
    await prisma.notification.createMany({
      data: recipients.map(({ id }) => ({
        id: GenerateId(),
        userId: id,
        title: approved ? 'Payment approved' : 'Payment needs a new slip',
        message: approved
          ? `Invoice ${input.invoiceNumber} for ${input.plan} was approved.`
          : `Invoice ${input.invoiceNumber} for ${input.plan} was rejected. Upload a new slip.`,
        type: approved ? 'success' : 'warning',
        link: '/billing/invoices',
      })),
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
