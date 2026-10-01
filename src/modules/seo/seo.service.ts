import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import {
  SeoSettings,
  TrackingSettings,
  cleanRobotsExtra,
  cleanTracking,
  readSeoSettings,
} from './seo.types';
import {
  isJunk404,
  isReservedPath,
  normalizePath,
  normalizeTarget,
} from './paths';

const VITAL_METRICS = new Set(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']);
const PAGE_TYPES = new Set(['home', 'product', 'category', 'blog', 'page', 'other']);

/** آستانه‌های رسمی Core Web Vitals (خوب / نیاز به بهبود) */
const VITAL_THRESHOLDS: Record<string, [number, number]> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

/** کش نقشه‌ی ریدایرکت هر فروشگاه برای middleware استورفرانت */
interface RedirectMapEntry {
  at: number;
  rows: { from: string; to: string; code: number }[];
}

@Injectable()
export class SeoService {
  private readonly logger = new Logger('Seo');
  private readonly redirectCache = new Map<string, RedirectMapEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private tid() {
    return this.cls.get<string>('tenantId');
  }

  // ───────────── تنظیمات ─────────────

  async getSettings(tenantId: string): Promise<SeoSettings> {
    const s = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { seoSettings: true },
    });
    return readSeoSettings(s?.seoSettings);
  }

  async saveSettings(input: Partial<SeoSettings>) {
    const tenantId = this.tid();
    const next = { ...(await this.getSettings(tenantId)), ...input };
    next.robotsExtra = cleanRobotsExtra(next.robotsExtra);
    for (const k of [
      'productTitleTemplate',
      'productDescTemplate',
      'categoryTitleTemplate',
      'categoryDescTemplate',
      'blogTitleTemplate',
    ] as const) {
      next[k] = (next[k] ?? '').toString().slice(0, 300);
    }
    await this.prisma.storeSettings.upsert({
      where: { tenantId },
      create: { tenantId, seoSettings: next as any },
      update: { seoSettings: next as any },
    });
    return next;
  }

  async getTracking(tenantId: string): Promise<TrackingSettings> {
    const s = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { trackingSettings: true },
    });
    return (s?.trackingSettings as TrackingSettings) ?? {};
  }

  async saveTracking(input: Partial<TrackingSettings>) {
    const tenantId = this.tid();
    const next = cleanTracking(input);
    await this.prisma.storeSettings.upsert({
      where: { tenantId },
      create: { tenantId, trackingSettings: next as any },
      update: { trackingSettings: next as any },
    });
    return next;
  }

  // ───────────── ریدایرکت‌ها ─────────────

  private invalidateRedirects(tenantId: string) {
    this.redirectCache.delete(tenantId);
  }

  listRedirects() {
    return this.prisma.scoped.redirect.findMany({
      orderBy: [{ updatedAt: 'desc' }],
      take: 2000,
    });
  }

  /**
   * ساخت/به‌روزرسانی ریدایرکت با جلوگیری از زنجیره و حلقه:
   *  - اگر مقصد خودش ریدایرکت دارد، مستقیم به مقصد نهایی می‌رود (A→B→C ⇒ A→C)
   *  - ریدایرکت‌هایی که به مبدأ جدید اشاره می‌کردند به مقصد جدید آپدیت می‌شوند
   *  - حلقه (A→…→A) رد می‌شود
   */
  async upsertRedirect(
    tenantId: string,
    fromRaw: string,
    toRaw: string,
    opts: { code?: number; source?: string } = {},
  ) {
    const from = normalizePath(fromRaw);
    let to = normalizeTarget(toRaw);
    if (!from || from === '/') throw new BadRequestException('مسیر مبدأ معتبر نیست');
    if (isReservedPath(from)) {
      throw new BadRequestException(`مسیر «${from}» سیستمی است و قابل ریدایرکت نیست`);
    }
    if (!to) throw new BadRequestException('مسیر مقصد معتبر نیست');
    const code = opts.code === 302 ? 302 : 301;

    // دنبال کردن زنجیره‌ی مقصد (حداکثر ۱۰ پرش)
    const seen = new Set([from]);
    for (let i = 0; i < 10 && to.startsWith('/'); i++) {
      if (seen.has(to)) throw new BadRequestException('این ریدایرکت حلقه می‌سازد');
      seen.add(to);
      const next = await this.prisma.redirect.findUnique({
        where: { tenantId_fromPath: { tenantId, fromPath: to } },
        select: { toPath: true },
      });
      if (!next) break;
      to = next.toPath;
    }
    if (to === from) throw new BadRequestException('مبدأ و مقصد یکی است');

    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.redirect.upsert({
        where: { tenantId_fromPath: { tenantId, fromPath: from } },
        create: { tenantId, fromPath: from, toPath: to, code, source: opts.source ?? 'MANUAL' },
        update: { toPath: to, code, source: opts.source ?? 'MANUAL' },
      });
      // هر چه به «from» اشاره می‌کرد، حالا مستقیم به «to» برود
      await tx.redirect.updateMany({
        where: { tenantId, toPath: from },
        data: { toPath: to },
      });
      // مسیر مقصد زنده است؛ ریدایرکتی که از آن شروع شود صفحه را می‌پوشاند
      if (to.startsWith('/')) {
        await tx.redirect.deleteMany({ where: { tenantId, fromPath: to } });
      }
      // ۴۰۴ همین مسیر حل شد
      await tx.notFoundLog.updateMany({
        where: { tenantId, path: from },
        data: { resolved: true },
      });
      return saved;
    });
    this.invalidateRedirects(tenantId);
    return row;
  }

  createRedirect(dto: { from: string; to: string; code?: number }) {
    return this.upsertRedirect(this.tid(), dto.from, dto.to, { code: dto.code });
  }

  async importRedirects(rows: { from: string; to: string; code?: number }[]) {
    const tenantId = this.tid();
    const result = { created: 0, failed: [] as { row: number; from: string; error: string }[] };
    for (let i = 0; i < rows.length && i < 5000; i++) {
      const r = rows[i];
      try {
        await this.upsertRedirect(tenantId, r.from, r.to, { code: r.code, source: 'IMPORT' });
        result.created++;
      } catch (e) {
        result.failed.push({ row: i + 1, from: r.from, error: (e as Error).message });
      }
    }
    return result;
  }

  async deleteRedirect(id: string) {
    const row = await this.prisma.scoped.redirect.findFirst({ where: { id } });
    if (!row) throw new NotFoundException('ریدایرکت پیدا نشد');
    await this.prisma.redirect.delete({ where: { id } });
    this.invalidateRedirects(row.tenantId);
    return { ok: true };
  }

  /** اسلاگ عوض شد → ریدایرکت خودکار (اگر در تنظیمات روشن است) */
  async onSlugChange(tenantId: string, base: string, oldSlug: string, newSlug: string) {
    if (!oldSlug || oldSlug === newSlug) return;
    const s = await this.getSettings(tenantId);
    // مسیر جدید زنده است: هر ریدایرکتی که از آن شروع می‌شد برداشته می‌شود
    await this.prisma.redirect.deleteMany({
      where: { tenantId, fromPath: normalizePath(`${base}/${newSlug}`) },
    });
    this.invalidateRedirects(tenantId);
    if (!s.autoRedirectOnSlugChange) return;
    await this.upsertRedirect(tenantId, `${base}/${oldSlug}`, `${base}/${newSlug}`, {
      source: 'AUTO_SLUG',
    }).catch((e) => this.logger.warn(`auto redirect: ${(e as Error).message}`));
  }

  /** محصول حذف شد → ریدایرکت به دسته‌اش (یا صفحه‌ی محصولات) */
  async onProductDeleted(tenantId: string, slug: string, categorySlug?: string | null) {
    const s = await this.getSettings(tenantId);
    if (!s.redirectDeletedToCategory) return;
    await this.upsertRedirect(
      tenantId,
      `/product/${slug}`,
      categorySlug ? `/category/${categorySlug}` : '/products',
      { source: 'AUTO_DELETE' },
    ).catch((e) => this.logger.warn(`delete redirect: ${(e as Error).message}`));
  }

  /** مسیر زنده شد (مثلاً محصول جدید با همان اسلاگ) → ریدایرکت پوشاننده حذف */
  async onPathLive(tenantId: string, path: string) {
    const res = await this.prisma.redirect.deleteMany({
      where: { tenantId, fromPath: normalizePath(path) },
    });
    if (res.count) this.invalidateRedirects(tenantId);
  }

  /** نقشه‌ی ریدایرکت برای middleware استورفرانت (کش ۶۰ ثانیه‌ای) */
  async redirectMap(tenantId: string) {
    const hit = this.redirectCache.get(tenantId);
    if (hit && Date.now() - hit.at < 60_000) return hit.rows;
    const rows = await this.prisma.redirect.findMany({
      where: { tenantId },
      select: { fromPath: true, toPath: true, code: true },
      take: 5000,
    });
    const map = rows.map((r) => ({ from: r.fromPath, to: r.toPath, code: r.code }));
    this.redirectCache.set(tenantId, { at: Date.now(), rows: map });
    return map;
  }

  async recordRedirectHit(tenantId: string, from: string) {
    await this.prisma.redirect.updateMany({
      where: { tenantId, fromPath: normalizePath(from) },
      data: { hits: { increment: 1 }, lastHitAt: new Date() },
    });
  }

  // ───────────── ۴۰۴ ─────────────

  async record404(tenantId: string, rawPath: string, referrer?: string) {
    const path = normalizePath(rawPath);
    if (isJunk404(path) || isReservedPath(path)) return { ok: true };
    const ref = referrer ? String(referrer).slice(0, 300) : null;
    await this.prisma.notFoundLog.upsert({
      where: { tenantId_path: { tenantId, path } },
      create: { tenantId, path, referrer: ref },
      update: {
        hits: { increment: 1 },
        lastSeen: new Date(),
        ...(ref ? { referrer: ref } : {}),
      },
    });
    return { ok: true };
  }

  list404(includeResolved = false) {
    return this.prisma.notFoundLog.findMany({
      where: { tenantId: this.tid(), ...(includeResolved ? {} : { resolved: false }) },
      orderBy: [{ hits: 'desc' }, { lastSeen: 'desc' }],
      take: 300,
    });
  }

  async resolve404(path: string) {
    await this.prisma.notFoundLog.updateMany({
      where: { tenantId: this.tid(), path: normalizePath(path) },
      data: { resolved: true },
    });
    return { ok: true };
  }

  async clear404() {
    await this.prisma.notFoundLog.deleteMany({ where: { tenantId: this.tid(), resolved: true } });
    return { ok: true };
  }

  // ───────────── Core Web Vitals ─────────────

  async recordVitals(
    tenantId: string,
    samples: { metric: string; value: number; pageType?: string; device?: string }[],
  ) {
    const rows = (Array.isArray(samples) ? samples : [])
      .slice(0, 10)
      .filter((s) => VITAL_METRICS.has(s?.metric) && Number.isFinite(Number(s.value)))
      .map((s) => ({
        tenantId,
        metric: s.metric,
        value: Math.max(0, Math.min(Number(s.value), 120_000)),
        pageType: PAGE_TYPES.has(String(s.pageType)) ? String(s.pageType) : 'other',
        device: s.device === 'desktop' ? 'desktop' : 'mobile',
      }));
    if (rows.length) await this.prisma.webVitalSample.createMany({ data: rows });
    return { ok: true };
  }

  /** p75 هر متریک به تفکیک نوع صفحه و دستگاه در ۲۸ روز اخیر */
  async vitalsReport() {
    const tenantId = this.tid();
    const rows = await this.prisma.$queryRaw<
      { pageType: string; device: string; metric: string; n: number; p75: number }[]
    >`
      SELECT "pageType", "device", "metric", count(*)::int AS n,
             percentile_cont(0.75) WITHIN GROUP (ORDER BY "value") AS p75
      FROM "WebVitalSample"
      WHERE "tenantId" = ${tenantId} AND "createdAt" > now() - interval '28 days'
      GROUP BY 1, 2, 3`;
    return rows.map((r) => {
      const [good, poor] = VITAL_THRESHOLDS[r.metric] ?? [0, 0];
      const p75 = Number(r.p75);
      return {
        ...r,
        p75,
        rating: p75 <= good ? 'good' : p75 <= poor ? 'needs-improvement' : 'poor',
      };
    });
  }

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async cleanupVitals() {
    const cutoff = new Date(Date.now() - 30 * 86_400_000);
    const res = await this.prisma.webVitalSample.deleteMany({ where: { createdAt: { lt: cutoff } } });
    if (res.count) this.logger.log(`${res.count} نمونه‌ی Web Vitals قدیمی حذف شد`);
  }

  // ───────────── بررسی سلامت سئو (Audit) ─────────────

  async audit() {
    const tenantId = this.tid();
    const [products, categories, pages, posts, settings, store, open404, redirects] =
      await Promise.all([
        this.prisma.product.findMany({
          where: { tenantId, deletedAt: null, status: 'ACTIVE' },
          select: {
            id: true,
            title: true,
            slug: true,
            description: true,
            shortDescription: true,
            metaTitle: true,
            metaDescription: true,
            noindex: true,
            categoryId: true,
            _count: { select: { images: true } },
          },
        }),
        this.prisma.category.findMany({
          where: { tenantId },
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
            metaDescription: true,
            noindex: true,
            _count: { select: { products: true } },
          },
        }),
        this.prisma.page.findMany({
          where: { tenantId, isPublished: true },
          select: { id: true, title: true, slug: true, body: true, metaDescription: true, noindex: true },
        }),
        this.prisma.blogPost.findMany({
          where: { tenantId, status: { not: 'DRAFT' } },
          select: {
            id: true,
            title: true,
            slug: true,
            content: true,
            metaDescription: true,
            excerpt: true,
            focusKeyword: true,
            coverImageUrl: true,
          },
        }),
        this.getSettings(tenantId),
        this.prisma.tenant.findUnique({
          where: { id: tenantId },
          select: {
            logoUrl: true,
            settings: {
              select: {
                googleSiteVerification: true,
                metaDescription: true,
                description: true,
              },
            },
          },
        }),
        this.prisma.notFoundLog.aggregate({
          where: { tenantId, resolved: false },
          _count: true,
          _sum: { hits: true },
        }),
        this.prisma.redirect.count({ where: { tenantId } }),
      ]);

    type Item = { id: string; title: string; href: string };
    const checks: {
      id: string;
      level: 'error' | 'warning' | 'info';
      title: string;
      hint: string;
      weight: number;
      total: number;
      items: Item[];
    }[] = [];
    const add = (
      id: string,
      level: 'error' | 'warning' | 'info',
      title: string,
      hint: string,
      weight: number,
      total: number,
      items: Item[],
    ) => checks.push({ id, level, title, hint, weight, total, items: items.slice(0, 100) });

    const pItem = (p: { id: string; title: string }) => ({
      id: p.id,
      title: p.title,
      href: `/dashboard/products/${p.id}`,
    });
    const plain = (s?: string | null) => (s ?? '').replace(/[#*_>`\[\]()!-]/g, ' ').replace(/\s+/g, ' ').trim();

    // محصولات
    const n = products.length || 1;
    add(
      'product-no-desc',
      'error',
      'محصول بدون توضیحات کافی',
      'گوگل صفحه‌ی بدون متن را «محتوای کم» می‌بیند. حداقل ۳۰۰ نویسه توضیح یکتا بنویسید.',
      3,
      n,
      products.filter((p) => plain(p.description).length + plain(p.shortDescription).length < 300).map(pItem),
    );
    add(
      'product-no-image',
      'error',
      'محصول بدون تصویر',
      'بدون تصویر در نتایج تصویری گوگل و ترب دیده نمی‌شود.',
      3,
      n,
      products.filter((p) => p._count.images === 0).map(pItem),
    );
    const titleCount = new Map<string, number>();
    for (const p of products) {
      const t = (p.metaTitle || p.title).trim();
      titleCount.set(t, (titleCount.get(t) ?? 0) + 1);
    }
    add(
      'product-dup-title',
      'warning',
      'عنوان تکراری',
      'دو صفحه با عنوان یکسان برای گوگل با هم رقابت می‌کنند. عنوان سئو را یکتا کنید.',
      2,
      n,
      products.filter((p) => (titleCount.get((p.metaTitle || p.title).trim()) ?? 0) > 1).map(pItem),
    );
    add(
      'product-long-title',
      'warning',
      'عنوان سئوی طولانی (بیش از ۶۰ نویسه)',
      'گوگل عنوان‌های طولانی را کوتاه می‌کند و کلمه‌ی مهم ممکن است دیده نشود.',
      1,
      n,
      products.filter((p) => (p.metaTitle || p.title).length > 60).map(pItem),
    );
    add(
      'product-no-meta-desc',
      'info',
      'محصول بدون توضیحات متا',
      'بدون آن، گوگل خودش بخشی از متن صفحه را انتخاب می‌کند. ۱۲۰ تا ۱۶۰ نویسه بنویسید.',
      1,
      n,
      products.filter((p) => !p.metaDescription && plain(p.shortDescription).length < 80).map(pItem),
    );
    add(
      'product-no-category',
      'warning',
      'محصول بدون دسته‌بندی',
      'محصول بدون دسته در مسیر راهنما و لینک‌سازی داخلی حضور ندارد.',
      1,
      n,
      products.filter((p) => !p.categoryId).map(pItem),
    );
    add(
      'product-noindex',
      'info',
      'محصول noindex',
      'این محصولات عمداً از گوگل پنهان‌اند. اگر اشتباهی است، تیک noindex را بردارید.',
      0,
      n,
      products.filter((p) => p.noindex).map(pItem),
    );

    // دسته‌ها
    const nc = categories.length || 1;
    add(
      'category-no-desc',
      'warning',
      'دسته‌بندی بدون توضیح',
      'متن معرفی ۱۵۰+ کلمه‌ای بالای صفحه‌ی دسته، شانس رتبه گرفتن آن را زیاد می‌کند.',
      2,
      nc,
      categories
        .filter((c) => plain(c.description).length < 150 && c._count.products > 0)
        .map((c) => ({ id: c.id, title: c.name, href: '/dashboard/categories' })),
    );
    add(
      'category-empty',
      'info',
      'دسته‌بندی خالی',
      'صفحه‌ی دسته‌ی بدون محصول «soft 404» حساب می‌شود؛ محصول اضافه کنید یا noindex بزنید.',
      1,
      nc,
      categories
        .filter((c) => c._count.products === 0 && !c.noindex)
        .map((c) => ({ id: c.id, title: c.name, href: '/dashboard/categories' })),
    );

    // صفحات و وبلاگ
    add(
      'page-thin',
      'info',
      'صفحه‌ی محتوای کوتاه',
      'صفحه‌های درباره‌ما/قوانین با کمتر از ۳۰۰ نویسه ارزش کمی برای گوگل دارند.',
      1,
      pages.length || 1,
      pages
        .filter((p) => plain(p.body).length < 300 && !p.noindex)
        .map((p) => ({ id: p.id, title: p.title, href: '/dashboard/pages' })),
    );
    const nb = posts.length || 1;
    add(
      'blog-no-keyword',
      'warning',
      'مقاله بدون کلمه‌ی کلیدی',
      'بدون کلمه‌ی کلیدی، امتیازدهی سئوی مقاله کار نمی‌کند و تمرکز محتوا مشخص نیست.',
      1,
      nb,
      posts
        .filter((p) => !p.focusKeyword)
        .map((p) => ({ id: p.id, title: p.title, href: `/dashboard/blog/${p.id}` })),
    );
    add(
      'blog-short',
      'warning',
      'مقاله‌ی کوتاه (کمتر از ۶۰۰ کلمه)',
      'مقاله‌های آموزشی/راهنمای خرید معمولاً با ۸۰۰ کلمه به بالا رتبه می‌گیرند.',
      2,
      nb,
      posts
        .filter((p) => plain(p.content).split(' ').filter(Boolean).length < 600)
        .map((p) => ({ id: p.id, title: p.title, href: `/dashboard/blog/${p.id}` })),
    );
    add(
      'blog-no-cover',
      'info',
      'مقاله بدون تصویر شاخص',
      'تصویر شاخص در اشتراک‌گذاری و نتایج گوگل دیسکاور استفاده می‌شود.',
      1,
      nb,
      posts
        .filter((p) => !p.coverImageUrl)
        .map((p) => ({ id: p.id, title: p.title, href: `/dashboard/blog/${p.id}` })),
    );

    // کل سایت
    const site: Item[] = [];
    if (!store?.settings?.googleSiteVerification)
      site.push({ id: 'gsc', title: 'تأیید مالکیت Google Search Console انجام نشده', href: '/dashboard/settings?tab=integrations' });
    if (!store?.settings?.metaDescription && !store?.settings?.description)
      site.push({ id: 'desc', title: 'توضیحات متای صفحه‌ی اصلی خالی است', href: '/dashboard/settings?tab=store' });
    if (!store?.logoUrl)
      site.push({ id: 'logo', title: 'لوگو ندارد (در نتایج گوگل و اشتراک‌گذاری نمایش داده می‌شود)', href: '/dashboard/settings?tab=appearance' });
    if (posts.length === 0)
      site.push({ id: 'blog', title: 'وبلاگ هنوز مقاله‌ای ندارد', href: '/dashboard/blog' });
    add('site', 'warning', 'تنظیمات کلی سایت', 'پایه‌هایی که روی همه‌ی صفحه‌ها اثر دارند.', 2, 4, site);

    // امتیاز: هر چک به نسبت «مورد مشکل‌دار / کل» از وزنش کم می‌کند
    const totalWeight = checks.reduce((s, c) => s + c.weight, 0) || 1;
    const lost = checks.reduce(
      (s, c) => s + c.weight * Math.min(1, c.items.length / Math.max(1, c.total)),
      0,
    );
    const score = Math.max(0, Math.round(100 * (1 - lost / totalWeight)));

    return {
      score,
      counts: {
        products: products.length,
        categories: categories.length,
        pages: pages.length,
        posts: posts.length,
        redirects,
        open404: open404._count,
        open404Hits: open404._sum.hits ?? 0,
      },
      settings: {
        autoRedirectOnSlugChange: settings.autoRedirectOnSlugChange,
        noindexFilters: settings.noindexFilters,
      },
      checks: checks.map(({ weight, ...c }) => c),
    };
  }
}
