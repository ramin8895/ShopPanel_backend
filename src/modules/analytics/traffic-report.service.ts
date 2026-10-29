import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Cron } from '@nestjs/schedule';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { Period, RangeKey, buildPeriod, fillDays, parseRange, pctChange } from './traffic.util';

const TZ_DAY = Prisma.sql`to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD')`;
const TZ_HOUR = Prisma.sql`EXTRACT(HOUR FROM ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Tehran')::int`;

const num = (v: unknown) => Number(v ?? 0);

export type ProductSort = 'views' | 'visitors' | 'orders' | 'revenue' | 'conversion' | 'change';
const SORTS: ProductSort[] = ['views', 'visitors', 'orders', 'revenue', 'conversion', 'change'];

/**
 * گزارش‌های آمار بازدید پنل فروشنده: کلی، دسته‌بندی، کالا.
 * ($queryRaw از prisma.scoped پوشش داده نمی‌شود؛ tenantId همه‌جا صریح است.)
 * روزها و ساعت‌ها به وقت تهران محاسبه می‌شوند.
 */
@Injectable()
export class TrafficReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  private range(range?: string): { key: RangeKey; p: Period } {
    const key = parseRange(range);
    return { key, p: buildPeriod(key) };
  }

  /** مجموع بازدید/بازدیدکننده/نشست در یک بازه */
  private async totals(tenantId: string, from: Date, to: Date) {
    const [r] = await this.prisma.$queryRaw<
      { views: bigint; visitors: bigint; sessions: bigint; product_views: bigint; category_views: bigint }[]
    >`
      SELECT COUNT(*)::bigint AS views,
             COUNT(DISTINCT "visitorId")::bigint AS visitors,
             COUNT(DISTINCT "sessionId")::bigint AS sessions,
             COUNT(*) FILTER (WHERE "kind" = 'PRODUCT')::bigint AS product_views,
             COUNT(*) FILTER (WHERE "kind" = 'CATEGORY')::bigint AS category_views
      FROM "StorefrontVisit"
      WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${from} AND "createdAt" < ${to}
    `;
    const orders = await this.prisma.order.count({
      where: { tenantId, paymentStatus: 'SUCCESS', createdAt: { gte: from, lt: to } },
    });
    return {
      views: num(r?.views),
      visitors: num(r?.visitors),
      sessions: num(r?.sessions),
      productViews: num(r?.product_views),
      categoryViews: num(r?.category_views),
      orders,
    };
  }

  // ───────────── کلی ─────────────

  async overview(range?: string) {
    const tenantId = this.tenantId();
    const { key, p } = this.range(range);

    const [cur, prev, dayRows, sourceRows, referrerRows, deviceRows, hourRows, any] = await Promise.all([
      this.totals(tenantId, p.from, p.to),
      this.totals(tenantId, p.prevFrom, p.prevTo),
      this.prisma.$queryRaw<{ day: string; views: bigint; visitors: bigint }[]>`
        SELECT ${TZ_DAY} AS day, COUNT(*)::bigint AS views, COUNT(DISTINCT "visitorId")::bigint AS visitors
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1
      `,
      this.prisma.$queryRaw<{ source: string; sessions: bigint; visitors: bigint }[]>`
        SELECT COALESCE("source", 'direct') AS source,
               COUNT(DISTINCT COALESCE("sessionId", "id"))::bigint AS sessions,
               COUNT(DISTINCT "visitorId")::bigint AS visitors
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "isEntry" = true
          AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1 ORDER BY sessions DESC
      `,
      this.prisma.$queryRaw<{ host: string; source: string; sessions: bigint }[]>`
        SELECT "referrerHost" AS host, MAX("source") AS source,
               COUNT(DISTINCT COALESCE("sessionId", "id"))::bigint AS sessions
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "isEntry" = true AND "referrerHost" IS NOT NULL
          AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1 ORDER BY sessions DESC LIMIT 10
      `,
      this.prisma.$queryRaw<{ device: string; views: bigint; visitors: bigint }[]>`
        SELECT COALESCE("device", 'desktop') AS device, COUNT(*)::bigint AS views,
               COUNT(DISTINCT "visitorId")::bigint AS visitors
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1 ORDER BY views DESC
      `,
      this.prisma.$queryRaw<{ hour: number; views: bigint }[]>`
        SELECT ${TZ_HOUR} AS hour, COUNT(*)::bigint AS views
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1
      `,
      this.prisma.storefrontVisit.findFirst({ where: { tenantId }, select: { id: true } }),
    ]);

    const series = fillDays(
      dayRows.map((r) => ({ day: r.day, views: num(r.views), visitors: num(r.visitors) })),
      p,
    );
    const hours = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      views: num(hourRows.find((r) => r.hour === h)?.views),
    }));

    const rate = (o: number, s: number) => (s ? Math.round((o / s) * 10000) / 100 : 0);

    return {
      range: key,
      days: p.days,
      from: p.from,
      to: p.to,
      hasData: !!any,
      totals: {
        ...cur,
        pagesPerSession: cur.sessions ? Math.round((cur.views / cur.sessions) * 10) / 10 : 0,
        conversionRate: rate(cur.orders, cur.sessions),
      },
      change: {
        views: pctChange(cur.views, prev.views),
        visitors: pctChange(cur.visitors, prev.visitors),
        sessions: pctChange(cur.sessions, prev.sessions),
        orders: pctChange(cur.orders, prev.orders),
        conversionRate: pctChange(rate(cur.orders, cur.sessions), rate(prev.orders, prev.sessions)),
      },
      series,
      sources: sourceRows.map((r) => ({ source: r.source, sessions: num(r.sessions), visitors: num(r.visitors) })),
      referrers: referrerRows.map((r) => ({ host: r.host, source: r.source, sessions: num(r.sessions) })),
      devices: deviceRows.map((r) => ({ device: r.device, views: num(r.views), visitors: num(r.visitors) })),
      hours,
    };
  }

  // ───────────── فروش (مشترک دسته/کالا) ─────────────

  private async salesByProduct(tenantId: string, from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<
      { id: string; qty: bigint; revenue: bigint; orders: bigint }[]
    >`
      SELECT oi."productId" AS id,
             SUM(oi."quantity")::bigint AS qty,
             SUM(oi."quantity" * oi."unitPrice")::bigint AS revenue,
             COUNT(DISTINCT o."id")::bigint AS orders
      FROM "OrderItem" oi
      JOIN "Order" o ON o."id" = oi."orderId"
      WHERE o."tenantId" = ${tenantId} AND o."paymentStatus" = 'SUCCESS'
        AND o."createdAt" >= ${from} AND o."createdAt" < ${to}
      GROUP BY oi."productId"
    `;
    return new Map(rows.map((r) => [r.id, { qty: num(r.qty), revenue: num(r.revenue), orders: num(r.orders) }]));
  }

  // ───────────── دسته‌بندی ─────────────

  async categories(range?: string) {
    const tenantId = this.tenantId();
    const { key, p } = this.range(range);

    const viewsQ = (from: Date, to: Date) =>
      this.prisma.$queryRaw<{ id: string; cat_views: bigint; prod_views: bigint; visitors: bigint }[]>`
        SELECT "categoryId" AS id,
               COUNT(*) FILTER (WHERE "kind" = 'CATEGORY')::bigint AS cat_views,
               COUNT(*) FILTER (WHERE "kind" = 'PRODUCT')::bigint AS prod_views,
               COUNT(DISTINCT "visitorId")::bigint AS visitors
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "categoryId" IS NOT NULL
          AND "createdAt" >= ${from} AND "createdAt" < ${to}
        GROUP BY "categoryId"
      `;

    const [cats, cur, prev, salesRows] = await Promise.all([
      this.prisma.category.findMany({
        where: { tenantId },
        select: { id: true, name: true, slug: true, parentId: true, _count: { select: { products: true } } },
      }),
      viewsQ(p.from, p.to),
      viewsQ(p.prevFrom, p.prevTo),
      this.prisma.$queryRaw<{ id: string; qty: bigint; revenue: bigint; orders: bigint }[]>`
        SELECT pr."categoryId" AS id,
               SUM(oi."quantity")::bigint AS qty,
               SUM(oi."quantity" * oi."unitPrice")::bigint AS revenue,
               COUNT(DISTINCT o."id")::bigint AS orders
        FROM "OrderItem" oi
        JOIN "Order" o ON o."id" = oi."orderId"
        JOIN "Product" pr ON pr."id" = oi."productId"
        WHERE o."tenantId" = ${tenantId} AND o."paymentStatus" = 'SUCCESS'
          AND pr."categoryId" IS NOT NULL
          AND o."createdAt" >= ${p.from} AND o."createdAt" < ${p.to}
        GROUP BY pr."categoryId"
      `,
    ]);

    const curMap = new Map(cur.map((r) => [r.id, r]));
    const prevMap = new Map(prev.map((r) => [r.id, r]));
    const salesMap = new Map(salesRows.map((r) => [r.id, r]));
    const nameOf = new Map(cats.map((c) => [c.id, c.name]));

    const rows = cats.map((c) => {
      const v = curMap.get(c.id);
      const pv = prevMap.get(c.id);
      const s = salesMap.get(c.id);
      const catViews = num(v?.cat_views);
      const prodViews = num(v?.prod_views);
      const views = catViews + prodViews;
      const prevViews = num(pv?.cat_views) + num(pv?.prod_views);
      const visitors = num(v?.visitors);
      const orders = num(s?.orders);
      return {
        id: c.id,
        name: c.name,
        slug: c.slug,
        parentName: c.parentId ? (nameOf.get(c.parentId) ?? null) : null,
        productCount: c._count.products,
        categoryViews: catViews,
        productViews: prodViews,
        views,
        visitors,
        change: pctChange(views, prevViews),
        orders,
        units: num(s?.qty),
        revenue: num(s?.revenue),
        conversionRate: visitors ? Math.round((orders / visitors) * 10000) / 100 : 0,
      };
    });
    rows.sort((a, b) => b.views - a.views || a.name.localeCompare(b.name, 'fa'));

    return {
      range: key,
      days: p.days,
      totals: {
        views: rows.reduce((s, r) => s + r.views, 0),
        categoriesWithViews: rows.filter((r) => r.views > 0).length,
        categoriesTotal: rows.length,
      },
      rows,
    };
  }

  // ───────────── کالا ─────────────

  async products(q: {
    range?: string;
    search?: string;
    categoryId?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
  }) {
    const tenantId = this.tenantId();
    const { key, p } = this.range(q.range);
    const sort: ProductSort = SORTS.includes(q.sort as ProductSort) ? (q.sort as ProductSort) : 'views';
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 20, 5), 100);
    const page = Math.max(Number(q.page) || 1, 1);

    const viewsQ = (from: Date, to: Date) =>
      this.prisma.$queryRaw<{ id: string; views: bigint; visitors: bigint }[]>`
        SELECT "productId" AS id, COUNT(*)::bigint AS views, COUNT(DISTINCT "visitorId")::bigint AS visitors
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND "kind" = 'PRODUCT' AND "productId" IS NOT NULL
          AND "createdAt" >= ${from} AND "createdAt" < ${to}
        GROUP BY "productId"
      `;

    const search = q.search?.trim();
    const [products, cur, prev, sales, cats] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          tenantId,
          ...(q.categoryId ? { categoryId: q.categoryId } : {}),
          ...(search ? { title: { contains: search, mode: 'insensitive' as const } } : {}),
        },
        select: {
          id: true,
          title: true,
          slug: true,
          status: true,
          categoryId: true,
          images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
        },
      }),
      viewsQ(p.from, p.to),
      viewsQ(p.prevFrom, p.prevTo),
      this.salesByProduct(tenantId, p.from, p.to),
      this.prisma.category.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    ]);

    const curMap = new Map(cur.map((r) => [r.id, r]));
    const prevMap = new Map(prev.map((r) => [r.id, num(r.views)]));
    const catName = new Map(cats.map((c) => [c.id, c.name]));

    const all = products.map((pr) => {
      const v = curMap.get(pr.id);
      const s = sales.get(pr.id);
      const views = num(v?.views);
      const visitors = num(v?.visitors);
      const orders = s?.orders ?? 0;
      return {
        id: pr.id,
        title: pr.title,
        slug: pr.slug,
        status: pr.status,
        imageUrl: pr.images[0]?.url ?? null,
        category: pr.categoryId ? (catName.get(pr.categoryId) ?? null) : null,
        views,
        visitors,
        change: pctChange(views, prevMap.get(pr.id) ?? 0),
        orders,
        units: s?.qty ?? 0,
        revenue: s?.revenue ?? 0,
        conversionRate: visitors ? Math.round((orders / visitors) * 10000) / 100 : 0,
      };
    });

    const key2 = (r: (typeof all)[number]) =>
      sort === 'change' ? (r.change ?? -Infinity) : sort === 'conversion' ? r.conversionRate : (r as any)[sort];
    all.sort((a, b) => key2(b) - key2(a) || b.views - a.views || a.title.localeCompare(b.title, 'fa'));

    return {
      range: key,
      days: p.days,
      sort,
      page,
      pageSize,
      total: all.length,
      summary: {
        views: all.reduce((s, r) => s + r.views, 0),
        productsWithViews: all.filter((r) => r.views > 0).length,
        // بازدید دارند ولی نفروخته‌اند: کاندیدای بازنگری قیمت/عکس/توضیح
        viewedNoSales: all.filter((r) => r.views >= 10 && r.orders === 0).length,
      },
      rows: all.slice((page - 1) * pageSize, page * pageSize),
    };
  }

  // ───────────── جزئیات یک کالا/دسته ─────────────

  async detail(type: 'product' | 'category', id: string, range?: string) {
    const tenantId = this.tenantId();
    const { key, p } = this.range(range);
    const isProduct = type === 'product';

    // مالکیت: فقط کالا/دسته‌ی همین فروشگاه
    const title = isProduct
      ? (await this.prisma.product.findFirst({ where: { id, tenantId }, select: { title: true } }))?.title
      : (await this.prisma.category.findFirst({ where: { id, tenantId }, select: { name: true } }))?.name;
    if (!title) return null;

    const match = isProduct
      ? Prisma.sql`"kind" = 'PRODUCT' AND "productId" = ${id}`
      : Prisma.sql`"categoryId" = ${id}`;

    const [dayRows, sourceRows, deviceRows, top] = await Promise.all([
      this.prisma.$queryRaw<{ day: string; views: bigint; visitors: bigint }[]>`
        SELECT ${TZ_DAY} AS day, COUNT(*)::bigint AS views, COUNT(DISTINCT "visitorId")::bigint AS visitors
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND ${match} AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1
      `,
      // منبع ورود: نشست‌هایی که مستقیم روی همین صفحه/دسته فرود آمدند
      this.prisma.$queryRaw<{ source: string; sessions: bigint }[]>`
        SELECT COALESCE("source", 'direct') AS source,
               COUNT(DISTINCT COALESCE("sessionId", "id"))::bigint AS sessions
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND ${match} AND "isEntry" = true
          AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1 ORDER BY sessions DESC
      `,
      this.prisma.$queryRaw<{ device: string; views: bigint }[]>`
        SELECT COALESCE("device", 'desktop') AS device, COUNT(*)::bigint AS views
        FROM "StorefrontVisit"
        WHERE "tenantId" = ${tenantId} AND ${match} AND "createdAt" >= ${p.from} AND "createdAt" < ${p.to}
        GROUP BY 1 ORDER BY views DESC
      `,
      isProduct
        ? Promise.resolve([] as { id: string; title: string; views: bigint }[])
        : this.prisma.$queryRaw<{ id: string; title: string; views: bigint }[]>`
            SELECT v."productId" AS id, pr."title" AS title, COUNT(*)::bigint AS views
            FROM "StorefrontVisit" v
            JOIN "Product" pr ON pr."id" = v."productId"
            WHERE v."tenantId" = ${tenantId} AND v."kind" = 'PRODUCT' AND v."categoryId" = ${id}
              AND v."createdAt" >= ${p.from} AND v."createdAt" < ${p.to}
            GROUP BY v."productId", pr."title" ORDER BY views DESC LIMIT 10
          `,
    ]);

    return {
      type,
      id,
      title,
      range: key,
      days: p.days,
      series: fillDays(
        dayRows.map((r) => ({ day: r.day, views: num(r.views), visitors: num(r.visitors) })),
        p,
      ),
      sources: sourceRows.map((r) => ({ source: r.source, sessions: num(r.sessions) })),
      devices: deviceRows.map((r) => ({ device: r.device, views: num(r.views) })),
      topProducts: top.map((r) => ({ id: r.id, title: r.title, views: num(r.views) })),
    };
  }

  // ───────────── نگهداری داده ─────────────

  /** بازدیدهای قدیمی‌تر از ۴۰۰ روز پاک می‌شوند (دسته‌ای، تا جدول بی‌نهایت بزرگ نشود) */
  @Cron('0 30 3 * * *')
  async prune() {
    const cutoff = new Date(Date.now() - 400 * 86_400_000);
    for (let i = 0; i < 40; i++) {
      const n = await this.prisma.$executeRaw`
        DELETE FROM "StorefrontVisit"
        WHERE "id" IN (SELECT "id" FROM "StorefrontVisit" WHERE "createdAt" < ${cutoff} LIMIT 20000)
      `;
      if (n < 20000) break;
    }
  }
}
