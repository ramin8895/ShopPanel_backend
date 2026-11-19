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

  /**
   * نمای کلی داشبورد فروشنده: مقایسه‌ی دوره‌ها، کارهای معوق، سفارش‌های اخیر،
   * پرفروش‌ها و روند فروش ۳۰ روز. همه‌چیز در یک درخواست تا داشبورد سریع بیاید.
   */
  async dashboardOverview() {
    const tenantId = this.cls.get<string>('tenantId');
    const day = 24 * 3600 * 1000;
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOfYesterday = new Date(startOfToday.getTime() - day);
    const d7 = new Date(now.getTime() - 7 * day);
    const d14 = new Date(now.getTime() - 14 * day);
    const d30 = new Date(now.getTime() - 30 * day);
    const d60 = new Date(now.getTime() - 60 * day);

    const paid = (from: Date, to?: Date) =>
      this.prisma.order.aggregate({
        where: {
          tenantId,
          paymentStatus: 'SUCCESS',
          createdAt: { gte: from, ...(to ? { lt: to } : {}) },
        },
        _sum: { totalAmount: true },
        _count: { _all: true },
      });
    const visits = (from: Date, to?: Date) =>
      this.prisma.storefrontVisit.count({
        where: { tenantId, createdAt: { gte: from, ...(to ? { lt: to } : {}) } },
      } as any);
    const num = (a: { _sum: { totalAmount: any } }) =>
      Number(a._sum.totalAmount ?? 0);

    const [
      today, yesterday, w, wPrev, m, mPrev,
      visits30, visitsPrev30,
      toProcess, awaitingPayment, unanswered,
      recent, statusRows, daily, top, inventory, customers30,
    ] = await Promise.all([
      paid(startOfToday),
      paid(startOfYesterday, startOfToday),
      paid(d7),
      paid(d14, d7),
      paid(d30),
      paid(d60, d30),
      visits(d30),
      visits(d60, d30),
      // پرداخت‌شده و هنوز در انتظار پردازش
      this.prisma.order.count({
        where: { tenantId, paymentStatus: 'SUCCESS', status: { in: ['PENDING', 'PROCESSING'] } },
      }),
      this.prisma.order.count({
        where: { tenantId, paymentStatus: 'PENDING', status: 'PENDING', createdAt: { gte: d7 } },
      }),
      this.prisma.productQuestion.count({
        where: { tenantId, answer: null },
      } as any),
      this.prisma.order.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          orderNumber: true,
          status: true,
          paymentStatus: true,
          totalAmount: true,
          createdAt: true,
          customer: { select: { fullName: true, phone: true } },
        },
      }),
      this.prisma.order.groupBy({
        by: ['status'],
        where: { tenantId, createdAt: { gte: d30 } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ period: Date; revenue: bigint; orders: bigint }[]>`
        SELECT date_trunc('day', "createdAt") AS period,
               SUM("totalAmount")::bigint AS revenue,
               COUNT(*)::bigint AS orders
        FROM "Order"
        WHERE "tenantId" = ${tenantId}
          AND "paymentStatus" = 'SUCCESS'
          AND "createdAt" >= ${d30}
        GROUP BY period
        ORDER BY period ASC
      `,
      this.prisma.$queryRaw<{ id: string; title: string; qty: bigint; revenue: bigint }[]>`
        SELECT oi."productId" AS id, p."title" AS title,
               SUM(oi."quantity")::bigint AS qty,
               SUM(oi."quantity" * oi."unitPrice")::bigint AS revenue
        FROM "OrderItem" oi
        JOIN "Order" o ON o."id" = oi."orderId"
        JOIN "Product" p ON p."id" = oi."productId"
        WHERE o."tenantId" = ${tenantId}
          AND o."paymentStatus" = 'SUCCESS'
          AND o."createdAt" >= ${d30}
        GROUP BY oi."productId", p."title"
        ORDER BY qty DESC
        LIMIT 5
      `,
      this.inventoryReport(),
      this.prisma.customer.count({
        where: { tenantId, createdAt: { gte: d30 } },
      }),
    ]);

    const orders30 = m._count._all;
    return {
      revenue: {
        today: num(today),
        yesterday: num(yesterday),
        last7: num(w),
        prev7: num(wPrev),
        last30: num(m),
        prev30: num(mPrev),
      },
      orders: {
        today: today._count._all,
        last7: w._count._all,
        prev7: wPrev._count._all,
        last30: orders30,
        prev30: mPrev._count._all,
      },
      avgOrderValue30: orders30 ? Math.round(num(m) / orders30) : 0,
      visits: { last30: visits30, prev30: visitsPrev30 },
      conversion30: visits30 ? Math.round((orders30 / visits30) * 1000) / 10 : 0,
      newCustomers30: customers30,
      actions: {
        toProcess,
        awaitingPayment,
        unansweredQuestions: unanswered,
        lowStock: inventory.lowStock,
        outOfStock: inventory.outOfStock,
      },
      lowItems: inventory.lowItems.slice(0, 5),
      stockValue: inventory.stockValue,
      productCount: inventory.productCount,
      recentOrders: recent.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        paymentStatus: o.paymentStatus,
        totalAmount: Number(o.totalAmount),
        createdAt: o.createdAt,
        customer: o.customer?.fullName || o.customer?.phone || '—',
      })),
      statusBreakdown: statusRows.map((r) => ({ status: r.status, count: r._count._all })),
      daily: this.fillDaily(daily, 30),
      topProducts: top.map((r) => ({
        id: r.id,
        title: r.title,
        qty: Number(r.qty),
        revenue: Number(r.revenue),
      })),
    };
  }

  // ===================================================================
  // گزارشات تفصیلی پنل فروشنده (فروش، موجودی، مشتریان، پرفروش‌ها)
  // نکته: extension مربوط به prisma.scoped عملیات groupBy را پوشش نمی‌دهد،
  // بنابراین tenantId به‌صورت صریح در where قرار می‌گیرد.
  // ===================================================================

  /** آستانه‌ی «رو‌به‌اتمام» بودن موجودی */
  private static readonly LOW_STOCK = 5;

  /** گزارش کامل: فروش + موجودی + مشتریان + پرفروش‌ترین‌ها */
  async fullReport() {
    const [sales, inventory, customers, topProducts] = await Promise.all([
      this.salesReport(),
      this.inventoryReport(),
      this.customersReport(),
      this.topProducts(),
    ]);
    return { sales, inventory, customers, topProducts };
  }

  /** گزارش فروش: مجموع‌ها + روند روزانه/ماهانه + تفکیک وضعیت سفارش */
  async salesReport() {
    const tenantId = this.cls.get<string>('tenantId');

    const since30 = new Date();
    since30.setDate(since30.getDate() - 30);
    const since12m = new Date();
    since12m.setMonth(since12m.getMonth() - 11);
    since12m.setDate(1);
    since12m.setHours(0, 0, 0, 0);

    const [paidAgg, totalOrders, pendingOrders, dailyRows, monthlyRows, statusRows] =
      await Promise.all([
        this.prisma.order.aggregate({
          where: { tenantId, paymentStatus: 'SUCCESS' },
          _sum: { totalAmount: true },
          _avg: { totalAmount: true },
          _count: { _all: true },
        }),
        this.prisma.order.count({ where: { tenantId } }),
        this.prisma.order.count({
          where: { tenantId, paymentStatus: 'PENDING' },
        }),
        this.prisma.$queryRaw<{ period: Date; revenue: bigint; orders: bigint }[]>`
          SELECT date_trunc('day', "createdAt") AS period,
                 SUM("totalAmount")::bigint AS revenue,
                 COUNT(*)::bigint AS orders
          FROM "Order"
          WHERE "tenantId" = ${tenantId}
            AND "paymentStatus" = 'SUCCESS'
            AND "createdAt" >= ${since30}
          GROUP BY period
          ORDER BY period ASC
        `,
        this.prisma.$queryRaw<{ period: Date; revenue: bigint; orders: bigint }[]>`
          SELECT date_trunc('month', "createdAt") AS period,
                 SUM("totalAmount")::bigint AS revenue,
                 COUNT(*)::bigint AS orders
          FROM "Order"
          WHERE "tenantId" = ${tenantId}
            AND "paymentStatus" = 'SUCCESS'
            AND "createdAt" >= ${since12m}
          GROUP BY period
          ORDER BY period ASC
        `,
        this.prisma.order.groupBy({
          by: ['status'],
          where: { tenantId },
          _count: { _all: true },
        }),
      ]);

    return {
      totalRevenue: Number(paidAgg._sum.totalAmount ?? 0),
      paidOrders: paidAgg._count._all,
      totalOrders,
      pendingOrders,
      avgOrderValue: Math.round(Number(paidAgg._avg.totalAmount ?? 0)),
      daily: this.fillDaily(dailyRows, 30),
      monthly: this.fillMonthly(monthlyRows, 12),
      statusBreakdown: statusRows.map((r) => ({
        status: r.status,
        count: r._count._all,
      })),
    };
  }

  /** گزارش موجودی کالا: شمارش وضعیت‌ها + ارزش انبار + فهرست رو‌به‌اتمام */
  async inventoryReport() {
    const tenantId = this.cls.get<string>('tenantId');
    const LOW = AnalyticsService.LOW_STOCK;

    const products = await this.prisma.product.findMany({
      where: { tenantId },
      select: {
        id: true,
        title: true,
        sku: true,
        stock: true,
        price: true,
        status: true,
        variants: { select: { stock: true } },
      },
    });

    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    let totalUnits = 0;
    let stockValue = 0;
    const lowItems: {
      id: string;
      title: string;
      sku: string | null;
      stock: number;
      status: string;
    }[] = [];

    for (const p of products) {
      // اگر محصول تنوع دارد، موجودی مؤثر = جمع موجودی تنوع‌ها
      const effStock =
        p.variants.length > 0
          ? p.variants.reduce((s, v) => s + v.stock, 0)
          : p.stock;

      totalUnits += effStock;
      stockValue += effStock * Number(p.price);

      if (effStock <= 0) outOfStock++;
      else if (effStock <= LOW) lowStock++;
      else inStock++;

      if (effStock <= LOW) {
        lowItems.push({
          id: p.id,
          title: p.title,
          sku: p.sku,
          stock: effStock,
          status: p.status,
        });
      }
    }

    lowItems.sort((a, b) => a.stock - b.stock);

    return {
      productCount: products.length,
      inStock,
      lowStock,
      outOfStock,
      totalUnits,
      stockValue,
      lowItems: lowItems.slice(0, 20),
    };
  }

  /** گزارش مشتریان: کل، جدید، بازگشتی/بار‌اول + مشتریان برتر */
  async customersReport() {
    const tenantId = this.cls.get<string>('tenantId');
    const since30 = new Date();
    since30.setDate(since30.getDate() - 30);

    const [total, new30d, spendRows] = await Promise.all([
      this.prisma.customer.count({ where: { tenantId } }),
      this.prisma.customer.count({
        where: { tenantId, createdAt: { gte: since30 } },
      }),
      this.prisma.order.groupBy({
        by: ['customerId'],
        where: { tenantId, paymentStatus: 'SUCCESS' },
        _sum: { totalAmount: true },
        _count: { _all: true },
      }),
    ]);

    // خریداران بار‌اول (دقیقا یک سفارش موفق) در برابر بازگشتی (دو سفارش به بالا)
    const buyers = spendRows.length;
    const returning = spendRows.filter((r) => r._count._all > 1).length;
    const firstTime = buyers - returning;

    // مشتریان برتر بر اساس مجموع خرید
    const sorted = [...spendRows].sort(
      (a, b) =>
        Number(b._sum.totalAmount ?? 0) - Number(a._sum.totalAmount ?? 0),
    );
    const topIds = sorted.slice(0, 5).map((r) => r.customerId);
    const topCustomers = await this.prisma.customer.findMany({
      where: { id: { in: topIds } },
      select: { id: true, fullName: true, phone: true },
    });
    const top = sorted.slice(0, 5).map((r) => {
      const c = topCustomers.find((x) => x.id === r.customerId);
      return {
        id: r.customerId,
        name: c?.fullName || c?.phone || '—',
        phone: c?.phone ?? '',
        spent: Number(r._sum.totalAmount ?? 0),
        orders: r._count._all,
      };
    });

    return { total, new30d, buyers, returning, firstTime, top };
  }

  /** پرفروش‌ترین محصولات بر اساس تعداد فروش (سفارش‌های پرداخت‌شده) */
  async topProducts() {
    const tenantId = this.cls.get<string>('tenantId');

    const rows = await this.prisma.$queryRaw<
      { id: string; title: string; qty: bigint; revenue: bigint }[]
    >`
      SELECT oi."productId" AS id,
             p."title" AS title,
             SUM(oi."quantity")::bigint AS qty,
             SUM(oi."quantity" * oi."unitPrice")::bigint AS revenue
      FROM "OrderItem" oi
      JOIN "Order" o ON o."id" = oi."orderId"
      JOIN "Product" p ON p."id" = oi."productId"
      WHERE o."tenantId" = ${tenantId}
        AND o."paymentStatus" = 'SUCCESS'
      GROUP BY oi."productId", p."title"
      ORDER BY qty DESC
      LIMIT 8
    `;

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      qty: Number(r.qty),
      revenue: Number(r.revenue),
    }));
  }

  // ───────────── کمکی: پر‌کردن شکاف‌های بازه‌ی زمانی ─────────────

  /**
   * ساخت آرایه‌ی پیوسته‌ی روزانه برای N روز اخیر (روزهای بدون فروش = صفر).
   * کلیدها کاملاً بر مبنای UTC ساخته می‌شوند تا با خروجی date_trunc دیتابیس
   * (که Prisma به‌صورت نیمه‌شب UTC برمی‌گرداند) مطابقت داشته باشد.
   */
  private fillDaily(
    rows: { period: Date; revenue: bigint; orders: bigint }[],
    days: number,
  ) {
    const map = new Map(
      rows.map((r) => [
        new Date(r.period).toISOString().slice(0, 10),
        { revenue: Number(r.revenue), orders: Number(r.orders) },
      ]),
    );
    const out: { period: string; revenue: number; orders: number }[] = [];
    const now = new Date();
    const cursor = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    cursor.setUTCDate(cursor.getUTCDate() - (days - 1));
    for (let i = 0; i < days; i++) {
      const key = cursor.toISOString().slice(0, 10);
      const v = map.get(key);
      out.push({ period: key, revenue: v?.revenue ?? 0, orders: v?.orders ?? 0 });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return out;
  }

  /** ساخت آرایه‌ی پیوسته‌ی ماهانه برای N ماه اخیر (ماه‌های بدون فروش = صفر). UTC-محور. */
  private fillMonthly(
    rows: { period: Date; revenue: bigint; orders: bigint }[],
    months: number,
  ) {
    const map = new Map(
      rows.map((r) => [
        new Date(r.period).toISOString().slice(0, 7),
        { revenue: Number(r.revenue), orders: Number(r.orders) },
      ]),
    );
    const out: { period: string; revenue: number; orders: number }[] = [];
    const now = new Date();
    const cursor = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1),
    );
    for (let i = 0; i < months; i++) {
      const key = cursor.toISOString().slice(0, 7);
      const v = map.get(key);
      out.push({
        period: key + '-01',
        revenue: v?.revenue ?? 0,
        orders: v?.orders ?? 0,
      });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
    return out;
  }
}
