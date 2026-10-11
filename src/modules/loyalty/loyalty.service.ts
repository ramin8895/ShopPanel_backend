import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PlanAccessService } from '../plans/plan-access.service';

@Injectable()
export class LoyaltyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: PlanAccessService,
  ) {}

  /**
   * در صورت فعال‌بودن باشگاه مشتریان، برای یک سفارش امتیاز کسب می‌کند.
   * idempotent: اگر قبلاً برای این سفارش امتیاز ثبت شده باشد، دوباره ثبت نمی‌شود.
   */
  async earnForOrder(order: {
    id: string;
    tenantId: string;
    customerId: string;
    totalAmount: any;
  }) {
    const settings = await this.prisma.storeSettings.findUnique({
      where: { tenantId: order.tenantId },
      select: { loyaltyEnabled: true, loyaltyPercent: true },
    });
    if (!settings?.loyaltyEnabled || settings.loyaltyPercent <= 0) return;
    if (!(await this.access.has(order.tenantId, 'LOYALTY'))) return;

    const already = await this.prisma.loyaltyTransaction.findFirst({
      where: { orderId: order.id, points: { gt: 0 } },
      select: { id: true },
    });
    if (already) return;

    const points = Math.floor(
      (Number(order.totalAmount) * settings.loyaltyPercent) / 100,
    );
    if (points <= 0) return;

    await this.prisma.$transaction([
      this.prisma.customer.update({
        where: { id: order.customerId },
        data: { loyaltyPoints: { increment: points } },
      }),
      this.prisma.loyaltyTransaction.create({
        data: {
          tenantId: order.tenantId,
          customerId: order.customerId,
          orderId: order.id,
          points,
          reason: 'order',
        },
      }),
    ]);
  }

  /** موجودی و تاریخچه‌ی امتیاز یک مشتری */
  async getCustomerPoints(tenantId: string, customerId: string) {
    const [customer, history] = await Promise.all([
      this.prisma.customer.findFirst({
        where: { id: customerId, tenantId },
        select: { loyaltyPoints: true },
      }),
      this.prisma.loyaltyTransaction.findMany({
        where: { tenantId, customerId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, points: true, reason: true, createdAt: true },
      }),
    ]);
    return {
      points: customer?.loyaltyPoints ?? 0,
      history,
    };
  }
}
