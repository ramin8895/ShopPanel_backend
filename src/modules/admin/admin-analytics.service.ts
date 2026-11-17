import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { LEGACY_MONTHLY_PRICE, LEGACY_PLAN_SLUG, PLANS, PlanSlug } from '../plans/plans.config';

const DAY = 86_400_000;
const TZ = 'Asia/Tehran';

export type RangeKey = '7d' | '30d' | '90d' | '12m' | 'custom';

export interface Range {
  key: RangeKey;
  from: Date;
  /** انتهای بازه (انحصاری) */
  to: Date;
  /** بازه‌ی هم‌طول قبل از این بازه، برای مقایسه */
  prevFrom: Date;
  prevTo: Date;
  granularity: 'day' | 'month';
}

const pct = (cur: number, prev: number): number | null =>
  prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : cur > 0 ? null : 0;

/** مبلغ‌ها BigInt/Decimal برمی‌گردند؛ همه را Number کن */
const n = (v: unknown) => Number(v ?? 0);

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  // جلوگیری از CSV/Formula injection در اکسل
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  // ───────────── بازه‌ی زمانی ─────────────

  resolveRange(key?: string, fromStr?: string, toStr?: string): Range {
    const now = new Date();
    let from: Date;
    let to: Date;
    let k: RangeKey;

    if (key === 'custom' || (fromStr && toStr)) {
      from = new Date(fromStr as string);
      to = new Date(toStr as string);
      if (isNaN(from.getTime()) || isNaN(to.getTime())) {
        throw new BadRequestException('تاریخ شروع یا پایان معتبر نیست');
      }
      // پایان بازه شامل خود آن روز باشد
      to = new Date(to.getTime() + DAY);
      if (to <= from) throw new BadRequestException('تاریخ پایان باید بعد از شروع باشد');
      if (to.getTime() - from.getTime() > 800 * DAY) {
        throw new BadRequestException('بازه‌ی گزارش نباید بیشتر از ۸۰۰ روز باشد');
      }
      k = 'custom';
    } else {
      const days = key === '7d' ? 7 : key === '90d' ? 90 : key === '12m' ? 365 : 30;
      k = key === '7d' || key === '90d' || key === '12m' ? key : '30d';
      to = new Date(now.getTime() + 1000);
      from = new Date(now.getTime() - days * DAY);
    }

    const len = to.getTime() - from.getTime();
    return {
      key: k,
      from,
      to,
      prevFrom: new Date(from.getTime() - len),
      prevTo: from,
      granularity: len > 120 * DAY ? 'month' : 'day',
    };
  }

  // ───────────── خلاصه‌ی داشبورد ─────────────

  async summary(range: Range) {
    const { from, to, prevFrom, prevTo } = range;
    const now = new Date();
    const in7 = new Date(now.getTime() + 7 * DAY);

    const sumPay = (gte: Date, lt: Date) =>
      this.prisma.payment.aggregate({
        where: { status: 'SUCCESS', createdAt: { gte, lt } },
        _sum: { amount: true },
        _count: { _all: true },
      });

    const [
      cur,
      prev,
      refundAgg,
      failedCount,
      newStores,
      prevNewStores,
      activeSubs,
      expiring7d,
      churned,
      cohort,
      cohortPaid,
      allTimeAgg,
      series,
      byPlan,
      byGateway,
    ] = await Promise.all([
      sumPay(from, to),
      sumPay(prevFrom, prevTo),
      this.prisma.payment.aggregate({
        where: { status: 'REFUNDED', createdAt: { gte: from, lt: to } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.payment.count({ where: { status: 'FAILED', createdAt: { gte: from, lt: to } } }),
      this.prisma.tenant.count({ where: { createdAt: { gte: from, lt: to } } }),
      this.prisma.tenant.count({ where: { createdAt: { gte: prevFrom, lt: prevTo } } }),
      this.prisma.subscription.findMany({
        where: { status: 'ACTIVE', expiresAt: { gt: now } },
        select: { isTrial: true, plan: { select: { slug: true, name: true } } },
      }),
      this.prisma.subscription.count({
        where: { status: 'ACTIVE', isTrial: false, expiresAt: { gt: now, lte: in7 } },
      }),
      // اشتراک پولی‌ای که در این بازه تمام شده و تمدید نشده (تمدید، تاریخ انقضا را جلو می‌برد)
      this.prisma.subscription.count({
        where: {
          isTrial: false,
          expiresAt: { gte: from, lt: now < to ? now : to },
          payments: { some: { status: 'SUCCESS' } },
        },
      }),
      this.prisma.tenant.count({ where: { createdAt: { gte: from, lt: to } } }),
      this.prisma.tenant.count({
        where: {
          createdAt: { gte: from, lt: to },
          subscription: { payments: { some: { status: 'SUCCESS' } } },
        },
      }),
      this.prisma.payment.aggregate({
        where: { status: 'SUCCESS' },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.timeSeries(range),
      this.revenueByPlan(from, to),
      this.prisma.payment.groupBy({
        by: ['gateway'],
        where: { status: 'SUCCESS', createdAt: { gte: from, lt: to } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);

    // توزیع اشتراک‌های فعال + MRR تخمینی از قیمت ماهانه‌ی لیست پلن (بدون تخفیف مدت)
    const dist: Record<string, { slug: string; name: string; paid: number; trial: number }> = {};
    let mrr = 0;
    let paidActive = 0;
    let trialActive = 0;
    for (const s of activeSubs) {
      const slug = s.plan?.slug ?? '—';
      const row = (dist[slug] ??= { slug, name: s.plan?.name ?? slug, paid: 0, trial: 0 });
      if (s.isTrial) {
        row.trial++;
        trialActive++;
      } else {
        row.paid++;
        paidActive++;
        mrr +=
          slug === LEGACY_PLAN_SLUG
            ? LEGACY_MONTHLY_PRICE
            : PLANS[slug as PlanSlug]?.perMonth?.[1] ?? 0;
      }
    }

    const revenue = n(cur._sum.amount);
    const prevRevenue = n(prev._sum.amount);
    const payingStores = await this.distinctPayingStores(from, to);

    return {
      range: { key: range.key, from, to, granularity: range.granularity },
      kpis: {
        revenue,
        revenuePrev: prevRevenue,
        revenueDelta: pct(revenue, prevRevenue),
        payments: cur._count._all,
        paymentsPrev: prev._count._all,
        avgPayment: cur._count._all ? Math.round(revenue / cur._count._all) : 0,
        refunded: n(refundAgg._sum.amount),
        refundedCount: refundAgg._count._all,
        failedPayments: failedCount,
        newStores,
        newStoresPrev: prevNewStores,
        newStoresDelta: pct(newStores, prevNewStores),
        payingStores,
        arpu: payingStores ? Math.round(revenue / payingStores) : 0,
        mrr,
        arr: mrr * 12,
        paidActive,
        trialActive,
        expiring7d,
        churned,
        churnRate:
          churned + paidActive > 0 ? Math.round((churned / (churned + paidActive)) * 1000) / 10 : 0,
        conversionRate: cohort ? Math.round((cohortPaid / cohort) * 1000) / 10 : 0,
        cohortSize: cohort,
        cohortPaid,
        allTimeRevenue: n(allTimeAgg._sum.amount),
        allTimePayments: allTimeAgg._count._all,
      },
      series,
      byPlan,
      byGateway: byGateway
        .map((g) => ({ gateway: g.gateway ?? 'نامشخص', total: n(g._sum.amount), count: g._count._all }))
        .sort((a, b) => b.total - a.total),
      planDistribution: Object.values(dist).sort((a, b) => b.paid + b.trial - (a.paid + a.trial)),
    };
  }

  private async distinctPayingStores(from: Date, to: Date): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ c: bigint }[]>`
      SELECT COUNT(DISTINCT s."tenantId")::bigint AS c
      FROM "Payment" p
      JOIN "Subscription" s ON s.id = p."subscriptionId"
      WHERE p.status = 'SUCCESS' AND p."createdAt" >= ${from} AND p."createdAt" < ${to}
    `;
    return n(rows[0]?.c);
  }

  private async revenueByPlan(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<{ slug: string; name: string; total: bigint; cnt: bigint }[]>`
      SELECT pl.slug AS slug, pl.name AS name,
             SUM(p.amount)::bigint AS total, COUNT(*)::bigint AS cnt
      FROM "Payment" p
      JOIN "Subscription" s ON s.id = p."subscriptionId"
      JOIN "Plan" pl ON pl.id = s."planId"
      WHERE p.status = 'SUCCESS' AND p."createdAt" >= ${from} AND p."createdAt" < ${to}
      GROUP BY pl.slug, pl.name
      ORDER BY total DESC
    `;
    return rows.map((r) => ({ slug: r.slug, name: r.name, total: n(r.total), count: n(r.cnt) }));
  }

  /** درآمد و ثبت‌نام هر روز/ماه؛ بازه‌های خالی با صفر پر می‌شوند تا نمودار پیوسته باشد */
  private async timeSeries(range: Range) {
    const { from, to, granularity } = range;
    const unit = Prisma.raw(granularity === 'month' ? `'month'` : `'day'`);
    const fmt = Prisma.raw(granularity === 'month' ? `'YYYY-MM-01'` : `'YYYY-MM-DD'`);

    const [pay, stores] = await Promise.all([
      this.prisma.$queryRaw<{ d: string; total: bigint; cnt: bigint }[]>`
        SELECT to_char(date_trunc(${unit}, (p."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}), ${fmt}) AS d,
               SUM(p.amount)::bigint AS total, COUNT(*)::bigint AS cnt
        FROM "Payment" p
        WHERE p.status = 'SUCCESS' AND p."createdAt" >= ${from} AND p."createdAt" < ${to}
        GROUP BY d
      `,
      this.prisma.$queryRaw<{ d: string; cnt: bigint }[]>`
        SELECT to_char(date_trunc(${unit}, (t."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${TZ}), ${fmt}) AS d,
               COUNT(*)::bigint AS cnt
        FROM "Tenant" t
        WHERE t."createdAt" >= ${from} AND t."createdAt" < ${to}
        GROUP BY d
      `,
    ]);

    const payMap = new Map(pay.map((r) => [r.d, r]));
    const storeMap = new Map(stores.map((r) => [r.d, n(r.cnt)]));

    const keys: string[] = [];
    const cursor = new Date(from.getTime() + 3.5 * 3_600_000); // تقریب تهران
    cursor.setUTCHours(0, 0, 0, 0);
    if (granularity === 'month') cursor.setUTCDate(1);
    const end = to.getTime() + 3.5 * 3_600_000; // هم‌مقیاس با cursor (ساعت تهران)
    for (let guard = 0; cursor.getTime() < end && guard < 1000; guard++) {
      keys.push(cursor.toISOString().slice(0, 10));
      if (granularity === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      else cursor.setUTCDate(cursor.getUTCDate() + 1);
    }

    return keys.map((d) => ({
      date: d,
      revenue: n(payMap.get(d)?.total),
      payments: n(payMap.get(d)?.cnt),
      newStores: storeMap.get(d) ?? 0,
    }));
  }

  // ───────────── تراکنش‌ها ─────────────

  private paymentWhere(q: PaymentQuery, range: Range): Prisma.PaymentWhereInput {
    const where: Prisma.PaymentWhereInput = { createdAt: { gte: range.from, lt: range.to } };
    if (q.status && ['SUCCESS', 'FAILED', 'PENDING', 'REFUNDED'].includes(q.status)) {
      where.status = q.status as any;
    }
    if (q.gateway) where.gateway = q.gateway;
    const sub: Prisma.SubscriptionWhereInput = {};
    if (q.plan) sub.plan = { slug: q.plan };
    const s = q.search?.trim();
    if (s) {
      sub.tenant = {
        OR: [
          { name: { contains: s, mode: 'insensitive' } },
          { subdomain: { contains: s, mode: 'insensitive' } },
        ],
      };
    }
    if (Object.keys(sub).length) where.subscription = sub;
    return where;
  }

  private paymentSelect = {
    id: true,
    amount: true,
    status: true,
    gateway: true,
    refId: true,
    createdAt: true,
    subscription: {
      select: {
        isTrial: true,
        plan: { select: { slug: true, name: true } },
        tenant: { select: { id: true, name: true, subdomain: true } },
      },
    },
  } satisfies Prisma.PaymentSelect;

  async payments(q: PaymentQuery, range: Range) {
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 30));
    const where = this.paymentWhere(q, range);

    const [total, rows, sum] = await Promise.all([
      this.prisma.payment.count({ where }),
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: this.paymentSelect,
      }),
      this.prisma.payment.aggregate({ where: { ...where, status: 'SUCCESS' }, _sum: { amount: true } }),
    ]);

    return {
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      successSum: n(sum._sum.amount),
      items: rows.map((p) => this.mapPayment(p)),
    };
  }

  private mapPayment(p: any) {
    return {
      id: p.id,
      amount: n(p.amount),
      status: p.status as string,
      gateway: (p.gateway as string | null) ?? null,
      refId: (p.refId as string | null) ?? null,
      createdAt: p.createdAt as Date,
      storeId: p.subscription?.tenant?.id ?? null,
      store: p.subscription?.tenant?.name ?? '—',
      subdomain: p.subscription?.tenant?.subdomain ?? '',
      plan: p.subscription?.plan?.name ?? '—',
      planSlug: p.subscription?.plan?.slug ?? '',
      isTrial: !!p.subscription?.isTrial,
    };
  }

  /** خروجی CSV (UTF-8 با BOM تا اکسل فارسی را درست باز کند) */
  async paymentsCsv(q: PaymentQuery, range: Range): Promise<string> {
    const rows = await this.prisma.payment.findMany({
      where: this.paymentWhere(q, range),
      orderBy: { createdAt: 'desc' },
      take: 20_000,
      select: this.paymentSelect,
    });
    const STATUS: Record<string, string> = {
      SUCCESS: 'موفق',
      FAILED: 'ناموفق',
      PENDING: 'در انتظار',
      REFUNDED: 'برگشتی',
    };
    const head = ['شناسه', 'تاریخ', 'فروشگاه', 'زیردامنه', 'پلن', 'مبلغ (تومان)', 'وضعیت', 'درگاه', 'کد پیگیری'];
    const lines = rows.map((r) => {
      const p = this.mapPayment(r);
      return [
        p.id,
        p.createdAt.toISOString(),
        p.store,
        p.subdomain,
        p.plan,
        p.amount,
        STATUS[p.status] ?? p.status,
        p.gateway ?? '',
        p.refId ?? '',
      ]
        .map(csvCell)
        .join(',');
    });
    return '﻿' + [head.map(csvCell).join(','), ...lines].join('\r\n');
  }
}

export interface PaymentQuery {
  status?: string;
  gateway?: string;
  plan?: string;
  search?: string;
  page?: number;
  limit?: number;
}
