import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  /** ثبت یک بازدید (از storefront فراخوانی می‌شود) */
  recordVisit(data: { path: string; referrer?: string; userAgent?: string }) {
    return this.prisma.scoped.storefrontVisit.create({
      data: {
        path: data.path,
        referrer: data.referrer,
        userAgent: data.userAgent,
      } as any,
    });
  }

  /** خلاصه‌ی داشبورد: تعداد محصول، سفارش، بازدید، درآمد */
  async dashboardSummary() {
    const tenantId = this.cls.get<string>('tenantId');

    const since = new Date();
    since.setDate(since.getDate() - 30);

    const [productCount, orderCount, visitCount, revenue] = await Promise.all([
      this.prisma.scoped.product.count(),
      this.prisma.scoped.order.count(),
      this.prisma.scoped.storefrontVisit.count({
        where: { createdAt: { gte: since } },
      }),
      this.prisma.order.aggregate({
        where: { tenantId, paymentStatus: 'SUCCESS' },
        _sum: { totalAmount: true },
      }),
    ]);

    return {
      productCount,
      orderCount,
      visitCount30d: visitCount,
      totalRevenue: revenue._sum.totalAmount ?? 0,
    };
  }

  /** بازدید روزانه‌ی ۳۰ روز اخیر برای نمودار */
  async visitsByDay() {
    const tenantId = this.cls.get<string>('tenantId');
    const since = new Date();
    since.setDate(since.getDate() - 30);

    // گروه‌بندی روزانه با raw query (Postgres)
    const rows = await this.prisma.$queryRaw<
      { day: Date; count: bigint }[]
    >`
      SELECT date_trunc('day', "createdAt") AS day, COUNT(*) AS count
      FROM "StorefrontVisit"
      WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since}
      GROUP BY day
      ORDER BY day ASC
    `;

    return rows.map((r) => ({
      day: r.day,
      count: Number(r.count),
    }));
  }
}
