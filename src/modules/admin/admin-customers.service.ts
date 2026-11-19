import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

const DAY = 86_400_000;
const n = (v: unknown) => Number(v ?? 0);

export const SEGMENTS = {
  paid_healthy: { label: 'پولی و سالم', hint: 'اشتراک فعال و سفارش در ۳۰ روز اخیر' },
  paid_risk: { label: 'پولی کم‌فعالیت', hint: 'اشتراک فعال ولی ۳۰ روز بدون سفارش — ریسک ریزش' },
  paid_expiring: { label: 'رو به اتمام', hint: 'اشتراک پولی که ۷ روز آینده تمام می‌شود' },
  trial_empty: { label: 'آزمایشی بدون محصول', hint: 'ثبت‌نام کرده ولی محصولی نگذاشته' },
  trial_ending: { label: 'آزمایشی در آستانه‌ی پایان', hint: 'کمتر از ۳ روز تا پایان دوره‌ی آزمایشی' },
  trial_active: { label: 'آزمایشی فعال', hint: 'در حال استفاده از دوره‌ی آزمایشی' },
  churned_recent: { label: 'ریزش اخیر (بازگشت)', hint: 'اشتراک پولی در ۳۰ روز اخیر تمام شد' },
  inactive: { label: 'منقضی / غیرفعال', hint: 'اشتراک فعال ندارد' },
  pending: { label: 'در انتظار فعال‌سازی', hint: 'فروشگاه هنوز فعال نشده' },
  suspended: { label: 'معلق', hint: 'توسط ادمین معلق شده' },
} as const;
export type SegmentKey = keyof typeof SEGMENTS;

export interface CustomerRow {
  id: string;
  name: string;
  subdomain: string;
  status: string;
  createdAt: Date;
  ownerName: string | null;
  ownerPhone: string | null;
  plan: string | null;
  planSlug: string | null;
  isTrial: boolean;
  subActive: boolean;
  expiresAt: Date | null;
  daysLeft: number | null;
  products: number;
  orders30d: number;
  ordersTotal: number;
  lastOrderAt: Date | null;
  sessions30d: number;
  lifetimePaid: number;
  segment: SegmentKey;
  segmentLabel: string;
  score: number;
  health: 'good' | 'mid' | 'bad';
  scoreParts: { products: number; orders: number; recency: number; subscription: number };
}

interface Cache {
  at: number;
  rows: CustomerRow[];
}

@Injectable()
export class AdminCustomersService {
  private cache: Cache | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** امتیاز سلامت ۰ تا ۱۰۰: محصول (۲۵) + سفارش ۳۰ روز (۴۰) + تازگی آخرین سفارش (۱۵) + اشتراک (۲۰) */
  private scoreOf(p: { products: number; orders30d: number; lastOrderAt: Date | null; subActive: boolean; isTrial: boolean }, now: number) {
    const products = Math.min(25, Math.round(p.products * 2.5));
    const orders = p.orders30d === 0 ? 0 : p.orders30d < 5 ? 15 : p.orders30d < 20 ? 30 : 40;
    const age = p.lastOrderAt ? (now - p.lastOrderAt.getTime()) / DAY : Infinity;
    const recency = age <= 7 ? 15 : age <= 30 ? 8 : 0;
    const subscription = p.subActive ? (p.isTrial ? 10 : 20) : 0;
    return { total: products + orders + recency + subscription, parts: { products, orders, recency, subscription } };
  }

  private segmentOf(r: {
    status: string;
    subActive: boolean;
    isTrial: boolean;
    daysLeft: number | null;
    products: number;
    orders30d: number;
    expiresAt: Date | null;
    everPaid: boolean;
  }, now: number): SegmentKey {
    if (r.status === 'SUSPENDED') return 'suspended';
    if (r.status === 'PENDING') return 'pending';
    if (!r.subActive) {
      const expiredRecently = r.expiresAt && now - r.expiresAt.getTime() <= 30 * DAY;
      return r.everPaid && expiredRecently ? 'churned_recent' : 'inactive';
    }
    if (r.isTrial) {
      if (r.products === 0) return 'trial_empty';
      if ((r.daysLeft ?? 99) <= 3) return 'trial_ending';
      return 'trial_active';
    }
    if ((r.daysLeft ?? 99) <= 7) return 'paid_expiring';
    if (r.orders30d === 0) return 'paid_risk';
    return 'paid_healthy';
  }

  /** همه‌ی مشتری‌ها با سگمنت و امتیاز؛ ۶۰ ثانیه کش (چند کوئری تجمعی) */
  private async compute(): Promise<CustomerRow[]> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.rows;
    const now = Date.now();
    const since30 = new Date(now - 30 * DAY);

    const [tenants, products, orders, orders30, sessions, paid] = await Promise.all([
      this.prisma.tenant.findMany({
        select: {
          id: true,
          name: true,
          subdomain: true,
          status: true,
          createdAt: true,
          owner: { select: { fullName: true, phone: true } },
          subscription: {
            select: { status: true, isTrial: true, expiresAt: true, plan: { select: { slug: true, name: true } } },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.product.groupBy({
        by: ['tenantId'],
        where: { status: 'ACTIVE' },
        _count: { _all: true },
      }),
      this.prisma.order.groupBy({
        by: ['tenantId'],
        where: { status: { not: 'CANCELLED' } },
        _count: { _all: true },
        _max: { createdAt: true },
      }),
      this.prisma.order.groupBy({
        by: ['tenantId'],
        where: { status: { not: 'CANCELLED' }, createdAt: { gte: since30 } },
        _count: { _all: true },
      }),
      this.prisma.storefrontVisit.groupBy({
        by: ['tenantId'],
        where: { isEntry: true, createdAt: { gte: since30 } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ tenantId: string; total: bigint }[]>`
        SELECT s."tenantId" AS "tenantId", SUM(p.amount)::bigint AS total
        FROM "Payment" p JOIN "Subscription" s ON s.id = p."subscriptionId"
        WHERE p.status = 'SUCCESS'
        GROUP BY s."tenantId"
      `,
    ]);

    const pMap = new Map(products.map((x) => [x.tenantId, x._count._all]));
    const oMap = new Map(orders.map((x) => [x.tenantId, { c: x._count._all, last: x._max.createdAt }]));
    const o30Map = new Map(orders30.map((x) => [x.tenantId, x._count._all]));
    const sMap = new Map(sessions.map((x) => [x.tenantId, x._count._all]));
    const payMap = new Map(paid.map((x) => [x.tenantId, n(x.total)]));

    const rows = tenants.map((t): CustomerRow => {
      const sub = t.subscription;
      const expiresAt = sub?.expiresAt ?? null;
      const subActive = !!sub && sub.status === 'ACTIVE' && !!expiresAt && expiresAt.getTime() > now;
      const daysLeft = expiresAt ? Math.ceil((expiresAt.getTime() - now) / DAY) : null;
      const prod = pMap.get(t.id) ?? 0;
      const o30 = o30Map.get(t.id) ?? 0;
      const lastOrderAt = oMap.get(t.id)?.last ?? null;
      const lifetimePaid = payMap.get(t.id) ?? 0;
      const isTrial = !!sub?.isTrial;

      const seg = this.segmentOf(
        { status: t.status, subActive, isTrial, daysLeft, products: prod, orders30d: o30, expiresAt, everPaid: lifetimePaid > 0 },
        now,
      );
      const sc = this.scoreOf({ products: prod, orders30d: o30, lastOrderAt, subActive, isTrial }, now);
      return {
        id: t.id,
        name: t.name,
        subdomain: t.subdomain,
        status: t.status,
        createdAt: t.createdAt,
        ownerName: t.owner?.fullName ?? null,
        ownerPhone: t.owner?.phone ?? null,
        plan: sub?.plan?.name ?? null,
        planSlug: sub?.plan?.slug ?? null,
        isTrial,
        subActive,
        expiresAt,
        daysLeft,
        products: prod,
        orders30d: o30,
        ordersTotal: oMap.get(t.id)?.c ?? 0,
        lastOrderAt,
        sessions30d: sMap.get(t.id) ?? 0,
        lifetimePaid,
        segment: seg,
        segmentLabel: SEGMENTS[seg].label,
        score: sc.total,
        health: sc.total >= 70 ? 'good' : sc.total >= 40 ? 'mid' : 'bad',
        scoreParts: sc.parts,
      };
    });

    this.cache = { at: Date.now(), rows };
    return rows;
  }

  /** همه‌ی ردیف‌ها (کش‌شده) — برای ماژول‌های دیگر مثل پیامک گروهی */
  rows(): Promise<CustomerRow[]> {
    return this.compute();
  }

  private filtered(rows: CustomerRow[], q: { segment?: string; search?: string; sort?: string }) {
    let out = rows;
    if (q.segment && q.segment in SEGMENTS) out = out.filter((r) => r.segment === q.segment);
    const s = q.search?.trim().toLowerCase();
    if (s) {
      out = out.filter(
        (r) =>
          r.name.toLowerCase().includes(s) ||
          r.subdomain.toLowerCase().includes(s) ||
          (r.ownerName ?? '').toLowerCase().includes(s) ||
          (r.ownerPhone ?? '').includes(s),
      );
    }
    const by: Record<string, (a: CustomerRow, b: CustomerRow) => number> = {
      score_asc: (a, b) => a.score - b.score,
      score_desc: (a, b) => b.score - a.score,
      paid_desc: (a, b) => b.lifetimePaid - a.lifetimePaid,
      expiry_asc: (a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity),
      newest: (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    };
    return [...out].sort(by[q.sort ?? 'score_asc'] ?? by.score_asc);
  }

  async list(q: { segment?: string; search?: string; sort?: string; page?: number; limit?: number }) {
    const rows = await this.compute();
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 30));
    const list = this.filtered(rows, q);

    const counts: Record<string, number> = {};
    for (const k of Object.keys(SEGMENTS)) counts[k] = 0;
    for (const r of rows) counts[r.segment]++;

    return {
      total: list.length,
      page,
      pages: Math.max(1, Math.ceil(list.length / limit)),
      all: rows.length,
      segments: (Object.keys(SEGMENTS) as SegmentKey[]).map((k) => ({
        key: k,
        label: SEGMENTS[k].label,
        hint: SEGMENTS[k].hint,
        count: counts[k],
      })),
      avgScore: rows.length ? Math.round(rows.reduce((s, r) => s + r.score, 0) / rows.length) : 0,
      items: list.slice((page - 1) * limit, page * limit),
    };
  }

  async csv(q: { segment?: string; search?: string; sort?: string }): Promise<string> {
    const list = this.filtered(await this.compute(), q);
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const head = ['فروشگاه', 'زیردامنه', 'مالک', 'موبایل', 'پلن', 'سگمنت', 'امتیاز سلامت', 'انقضا', 'روز مانده', 'محصول', 'سفارش ۳۰ روز', 'بازدید ۳۰ روز', 'پرداختی کل (تومان)', 'ثبت‌نام'];
    const lines = list.map((r) =>
      [
        r.name,
        r.subdomain,
        r.ownerName ?? '',
        r.ownerPhone ?? '',
        r.plan ? `${r.plan}${r.isTrial ? ' (آزمایشی)' : ''}` : '',
        r.segmentLabel,
        r.score,
        r.expiresAt ? r.expiresAt.toISOString().slice(0, 10) : '',
        r.daysLeft ?? '',
        r.products,
        r.orders30d,
        r.sessions30d,
        r.lifetimePaid,
        r.createdAt.toISOString().slice(0, 10),
      ]
        .map(esc)
        .join(','),
    );
    return '﻿' + [head.map(esc).join(','), ...lines].join('\r\n');
  }
}
