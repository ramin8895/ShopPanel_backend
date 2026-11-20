import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateExpenseDto,
  ExpensesQueryDto,
  RangeQueryDto,
  TopProductsQueryDto,
  UpdateExpenseDto,
} from './dto/accounting.dto';

const DAY = 86_400_000;
const MAX_RANGE_DAYS = 400;

/**
 * تعریف‌ها (یکسان با داشبورد فروشگاه):
 * - فروش = سفارش‌های پرداخت‌شده (paymentStatus=SUCCESS) و لغونشده؛ مبنای تاریخ: ثبت سفارش.
 * - بهای تمام‌شده = بهای snapshot لحظه‌ی سفارش؛ اگر نبود، بهای فعلی کالا؛ اگر آن هم نبود، صفر
 *   و در costCoveragePercent دیده می‌شود (چند درصد از فروش بهای معلوم داشته).
 * - سود ناخالص = فروش کالا − تخفیف کوپن − امتیاز مصرفی − بهای تمام‌شده
 * - سود خالص = سود ناخالص − هزینه‌های جاری ثبت‌شده
 * ارسال و مالیات از مشتری گرفته می‌شود و در سود نمی‌آید (جدا گزارش می‌شود).
 */
@Injectable()
export class AccountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private get tenantId() {
    return this.cls.get<string>('tenantId');
  }

  /** بازه‌ی [from, to) ؛ to فقط‌تاریخ یک روز بعد می‌شود تا همان روز را شامل شود */
  private range(q: RangeQueryDto) {
    const dateOnly = (s?: string) => !!s && s.length === 10;
    const to = q.to ? new Date(q.to) : new Date();
    const end = q.to ? (dateOnly(q.to) ? new Date(to.getTime() + DAY) : to) : new Date(Date.now() + 1);
    const from = q.from ? new Date(q.from) : new Date(end.getTime() - 30 * DAY);
    if (isNaN(from.getTime()) || isNaN(end.getTime())) throw new BadRequestException('بازه‌ی تاریخ نامعتبر است');
    if (from >= end) throw new BadRequestException('شروع بازه باید قبل از پایان باشد');
    if ((end.getTime() - from.getTime()) / DAY > MAX_RANGE_DAYS) {
      throw new BadRequestException(`بازه‌ی گزارش حداکثر ${MAX_RANGE_DAYS} روز است`);
    }
    return { from, to: end };
  }

  // ───────────── خلاصه‌ی سود و زیان ─────────────

  async summary(q: RangeQueryDto) {
    const tenantId = this.tenantId;
    const { from, to } = this.range(q);

    const [orders, lines, expenses, payables, receivables] = await Promise.all([
      this.prisma.order.aggregate({
        where: { tenantId, paymentStatus: 'SUCCESS', status: { not: 'CANCELLED' }, createdAt: { gte: from, lt: to } },
        _sum: { totalAmount: true, taxAmount: true, shippingCost: true, discountAmount: true, pointsUsed: true },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ sales: number; cogs: number; costed_sales: number; units: bigint }[]>`
        SELECT COALESCE(SUM(oi."quantity" * oi."unitPrice"), 0)::float8 AS sales,
               COALESCE(SUM(oi."quantity" * COALESCE(oi."unitCost", v."costPrice", p."costPrice", 0)), 0)::float8 AS cogs,
               COALESCE(SUM(oi."quantity" * oi."unitPrice") FILTER (WHERE COALESCE(oi."unitCost", v."costPrice", p."costPrice") IS NOT NULL), 0)::float8 AS costed_sales,
               COALESCE(SUM(oi."quantity"), 0) AS units
        FROM "OrderItem" oi
        JOIN "Order" o ON o."id" = oi."orderId"
        JOIN "Product" p ON p."id" = oi."productId"
        LEFT JOIN "ProductVariant" v ON v."id" = oi."variantId"
        WHERE o."tenantId" = ${tenantId} AND o."paymentStatus" = 'SUCCESS' AND o."status" <> 'CANCELLED'
          AND o."createdAt" >= ${from} AND o."createdAt" < ${to}
      `,
      this.prisma.$queryRaw<{ category: string; total: number }[]>`
        SELECT "category"::text AS category, SUM("amount")::float8 AS total
        FROM "StoreExpense"
        WHERE "tenantId" = ${tenantId} AND "date" >= ${from} AND "date" < ${to}
        GROUP BY "category"
      `,
      this.prisma.$queryRaw<{ total: number; count: bigint }[]>`
        SELECT COALESCE(SUM("totalAmount" - "paidAmount"), 0)::float8 AS total, COUNT(*) AS count
        FROM "Purchase"
        WHERE "tenantId" = ${tenantId} AND "status" = 'RECEIVED' AND "paidAmount" < "totalAmount"
      `,
      // سفارش‌های ثبت‌شده ولی هنوز پرداخت‌نشده (پرداخت در محل / کارت‌به‌کارت تأییدنشده / در جریان)
      this.prisma.order.aggregate({
        where: { tenantId, paymentStatus: 'PENDING', status: { not: 'CANCELLED' } },
        _sum: { totalAmount: true },
        _count: { _all: true },
      }),
    ]);

    const l = lines[0] ?? { sales: 0, cogs: 0, costed_sales: 0, units: BigInt(0) };
    const discount = num(orders._sum.discountAmount) + num(orders._sum.pointsUsed);
    const grossProfit = l.sales - discount - l.cogs;
    const expenseTotal = expenses.reduce((n, e) => n + e.total, 0);
    const revenue = num(orders._sum.totalAmount);

    return {
      range: { from, to },
      orders: orders._count._all,
      unitsSold: Number(l.units),
      revenue, // مبلغ دریافتی سفارش‌ها (با ارسال و مالیات)
      productSales: l.sales,
      discounts: discount,
      shippingCollected: num(orders._sum.shippingCost),
      taxCollected: num(orders._sum.taxAmount),
      averageOrderValue: orders._count._all ? Math.round(revenue / orders._count._all) : 0,
      cogs: Math.round(l.cogs),
      costCoveragePercent: l.sales > 0 ? Math.round((l.costed_sales / l.sales) * 100) : 100,
      grossProfit: Math.round(grossProfit),
      grossMarginPercent: l.sales > 0 ? Math.round((grossProfit / l.sales) * 1000) / 10 : 0,
      expenses: Math.round(expenseTotal),
      expensesByCategory: Object.fromEntries(expenses.map((e) => [e.category, Math.round(e.total)])),
      netProfit: Math.round(grossProfit - expenseTotal),
      payables: { total: payables[0]?.total ?? 0, invoices: Number(payables[0]?.count ?? 0) },
      receivables: { total: num(receivables._sum.totalAmount), orders: receivables._count._all },
    };
  }

  /** فروش و سود روزانه برای نمودار (روز به وقت تهران) */
  async daily(q: RangeQueryDto) {
    const tenantId = this.tenantId;
    const { from, to } = this.range(q);
    const rows = await this.prisma.$queryRaw<{ day: string; orders: bigint; sales: number; cogs: number }[]>`
      SELECT to_char(date_trunc('day', (o."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran'), 'YYYY-MM-DD') AS day,
             COUNT(DISTINCT o."id") AS orders,
             COALESCE(SUM(oi."quantity" * oi."unitPrice"), 0)::float8 AS sales,
             COALESCE(SUM(oi."quantity" * COALESCE(oi."unitCost", v."costPrice", p."costPrice", 0)), 0)::float8 AS cogs
      FROM "Order" o
      JOIN "OrderItem" oi ON oi."orderId" = o."id"
      JOIN "Product" p ON p."id" = oi."productId"
      LEFT JOIN "ProductVariant" v ON v."id" = oi."variantId"
      WHERE o."tenantId" = ${tenantId} AND o."paymentStatus" = 'SUCCESS' AND o."status" <> 'CANCELLED'
        AND o."createdAt" >= ${from} AND o."createdAt" < ${to}
      GROUP BY 1 ORDER BY 1
    `;
    return rows.map((r) => ({
      day: r.day,
      orders: Number(r.orders),
      sales: Math.round(r.sales),
      cogs: Math.round(r.cogs),
      grossProfit: Math.round(r.sales - r.cogs), // قبل از تخفیف سفارش (تخفیف در سطح سفارش است)
    }));
  }

  /** پرفروش‌ترین/پرسودترین کالاها */
  async topProducts(q: TopProductsQueryDto) {
    const tenantId = this.tenantId;
    const { from, to } = this.range(q);
    const limit = q.limit ?? 20;
    const rows = await this.prisma.$queryRaw<
      { id: string; title: string; units: bigint; sales: number; cogs: number; known: boolean }[]
    >`
      SELECT p."id", p."title",
             SUM(oi."quantity") AS units,
             SUM(oi."quantity" * oi."unitPrice")::float8 AS sales,
             SUM(oi."quantity" * COALESCE(oi."unitCost", v."costPrice", p."costPrice", 0))::float8 AS cogs,
             BOOL_AND(COALESCE(oi."unitCost", v."costPrice", p."costPrice") IS NOT NULL) AS known
      FROM "OrderItem" oi
      JOIN "Order" o ON o."id" = oi."orderId"
      JOIN "Product" p ON p."id" = oi."productId"
      LEFT JOIN "ProductVariant" v ON v."id" = oi."variantId"
      WHERE o."tenantId" = ${tenantId} AND o."paymentStatus" = 'SUCCESS' AND o."status" <> 'CANCELLED'
        AND o."createdAt" >= ${from} AND o."createdAt" < ${to}
      GROUP BY p."id", p."title"
      ORDER BY (SUM(oi."quantity" * oi."unitPrice") - SUM(oi."quantity" * COALESCE(oi."unitCost", v."costPrice", p."costPrice", 0))) DESC
      LIMIT ${limit}
    `;
    return rows.map((r) => ({
      productId: r.id,
      title: r.title,
      units: Number(r.units),
      sales: Math.round(r.sales),
      cogs: Math.round(r.cogs),
      profit: Math.round(r.sales - r.cogs),
      costKnown: r.known,
    }));
  }

  // ───────────── هزینه‌ها ─────────────

  async expenses(q: ExpensesQueryDto) {
    const { from, to } = this.range(q);
    const page = q.page ?? 1;
    const limit = q.limit ?? 30;
    const where: Prisma.StoreExpenseWhereInput = {
      date: { gte: from, lt: to },
      ...(q.category ? { category: q.category as any } : {}),
    };
    const [rows, total, sum] = await Promise.all([
      this.prisma.scoped.storeExpense.findMany({ where, orderBy: { date: 'desc' }, skip: (page - 1) * limit, take: limit }),
      this.prisma.scoped.storeExpense.count({ where }),
      this.prisma.scoped.storeExpense.aggregate({ where, _sum: { amount: true } }),
    ]);
    return {
      items: rows.map((r) => ({ ...r, amount: Number(r.amount) })),
      total,
      page,
      limit,
      sum: num(sum._sum.amount),
    };
  }

  async createExpense(dto: CreateExpenseDto, actorId?: string) {
    const r = await this.prisma.scoped.storeExpense.create({
      data: { ...dto, date: new Date(dto.date), createdById: actorId } as any,
    });
    return { ...r, amount: Number(r.amount) };
  }

  async updateExpense(id: string, dto: UpdateExpenseDto) {
    const cur = await this.prisma.scoped.storeExpense.findFirst({ where: { id }, select: { id: true } });
    if (!cur) throw new NotFoundException('هزینه پیدا نشد');
    const r = await this.prisma.scoped.storeExpense.update({
      where: { id },
      data: { ...dto, ...(dto.date ? { date: new Date(dto.date) } : {}) } as any,
    });
    return { ...r, amount: Number(r.amount) };
  }

  async removeExpense(id: string) {
    const cur = await this.prisma.scoped.storeExpense.findFirst({ where: { id }, select: { id: true } });
    if (!cur) throw new NotFoundException('هزینه پیدا نشد');
    await this.prisma.scoped.storeExpense.delete({ where: { id } });
    return { deleted: true };
  }
}

function num(d: Prisma.Decimal | number | null | undefined): number {
  return d == null ? 0 : Number(d);
}
