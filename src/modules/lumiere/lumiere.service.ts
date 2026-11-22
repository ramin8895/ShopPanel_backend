import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';
import { PricingService } from '../campaigns/pricing.service';
import {
  absoluteAssetUrl,
  resolveStoreBaseUrl,
  resolveStoreBaseUrls,
} from '../../common/utils/store-url';
import {
  isCustomProduct,
  isPriceOnRequest,
  normalizeCatalogSettings,
} from '../../common/utils/catalog-settings';

/**
 * تنظیماتی که در `Integration.config` (type = LUMIERE) ذخیره می‌شود.
 * همه‌ی فیلدها اختیاری‌اند تا رکوردهای قدیمی هم بدون مهاجرت کار کنند.
 */
export interface LumiereConfig {
  /**
   * همگام‌سازی فعال است؟ پیش‌فرض روشن: فقط `enabled: false` صریح خاموش است
   * (فروشگاهِ بدون رکورد Integration هم در لومیر دیده می‌شود).
   */
  enabled?: boolean;
  /** شماره‌ی تماس فروشگاه در لومیر نمایش داده شود؟ (پیش‌فرض بله) */
  showPhone?: boolean;
  /** همگام‌سازی خودکار (زمان‌بندی‌شده) یا فقط دستی */
  autoSync?: boolean;
  /** محصولاتی که فروشنده از لومیر پنهان کرده */
  excludedProductIds?: string[];
  /** دسته‌بندی‌هایی که فروشنده از لومیر پنهان کرده */
  excludedCategoryIds?: string[];
  /** زمان معمول ارسال (ساعت) — برای مرتب‌سازی «سریع‌ترین ارسال» در لومیر */
  shippingHours?: number | null;
  /** آستانه‌ی ارسال رایگان (تومان) */
  freeShippingAbove?: number | null;
  /** شهر فروشگاه (برای نمایش در کارت فروشنده) */
  city?: string | null;
  /** آخرین باری که فروشنده دستی sync زد */
  lastManualSyncAt?: string | null;
}

const MAX_SKEW_MS = 5 * 60 * 1000;

/** Default-on: only an explicit `enabled: false` switches a store off. */
export const isLumiereEnabled = (config: LumiereConfig): boolean =>
  config.enabled !== false;

/**
 * سرویس یکپارچه‌سازی «لومیر».
 *
 * دو مسیر ارتباطی دارد:
 *   ۱. لومیر → نکس‌کارت (pull): لومیر با امضای HMAC فهرست فروشگاه‌ها و محصولات
 *      را می‌خواند. متدهای `listMerchantsForSync` و `listProductsForSync`.
 *   ۲. نکس‌کارت → لومیر (push): وقتی فروشنده «همگام‌سازی حالا» می‌زند یا
 *      یکپارچه‌سازی را روشن/خاموش می‌کند. متد `callLumiere`.
 *
 * هر دو مسیر از یک راز مشترک (`LUMIERE_SYNC_SECRET`) استفاده می‌کنند.
 */
@Injectable()
export class LumiereService {
  private readonly logger = new Logger(LumiereService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
    private readonly pricing: PricingService,
  ) {}

  private get secret(): string {
    return this.config.get<string>('LUMIERE_SYNC_SECRET') ?? '';
  }

  private get lumiereApiUrl(): string {
    return (
      this.config.get<string>('LUMIERE_API_URL') ?? 'http://127.0.0.1:4100'
    ).replace(/\/$/, '');
  }

  // ============================================================ امضای HMAC ==

  /** ساخت امضا: HMAC-SHA256 روی `${timestamp}.${METHOD}.${path}` */
  static sign(
    secret: string,
    timestamp: string,
    method: string,
    path: string,
  ): string {
    return createHmac('sha256', secret)
      .update(`${timestamp}.${method.toUpperCase()}.${path}`)
      .digest('hex');
  }

  /**
   * بررسی امضای درخواستِ ورودی از لومیر.
   *
   * مقایسه به‌صورت constant-time انجام می‌شود تا از حمله‌ی زمانی جلوگیری شود،
   * و timestamp بررسی می‌شود تا یک درخواستِ ضبط‌شده بعداً قابل بازپخش نباشد.
   */
  verifySignature(
    timestamp: string | undefined,
    signature: string | undefined,
    method: string,
    path: string,
  ): boolean {
    if (!this.secret) {
      this.logger.error('LUMIERE_SYNC_SECRET تنظیم نشده است.');
      return false;
    }
    if (!timestamp || !signature) return false;

    const ts = Number(timestamp);
    if (!Number.isFinite(ts)) return false;
    if (Math.abs(Date.now() - ts) > MAX_SKEW_MS) return false;

    const expected = LumiereService.sign(this.secret, timestamp, method, path);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  // ==================================================== تنظیمات فروشنده ==

  /** خواندن تنظیمات لومیرِ فروشگاهِ جاری (از CLS) */
  async getSettings() {
    const tenantId = this.cls.get<string>('tenantId');

    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId, type: 'LUMIERE' } },
      select: { status: true, connectedAt: true, config: true, updatedAt: true },
    });

    const config = (integration?.config as LumiereConfig | null) ?? {};

    return {
      enabled: isLumiereEnabled(config),
      showPhone: config.showPhone !== false,
      autoSync: config.autoSync !== false,
      excludedProductIds: config.excludedProductIds ?? [],
      excludedCategoryIds: config.excludedCategoryIds ?? [],
      shippingHours: config.shippingHours ?? null,
      freeShippingAbove: config.freeShippingAbove ?? null,
      city: config.city ?? null,
      connectedAt: integration?.connectedAt ?? null,
      lastManualSyncAt: config.lastManualSyncAt ?? null,
      updatedAt: integration?.updatedAt ?? null,
    };
  }

  /**
   * روشن‌کردن همگام‌سازی.
   *
   * بعد از ذخیره، بلافاصله به لومیر خبر می‌دهیم تا کاتالوگ همان لحظه ایندکس
   * شود؛ اگر تماس ناموفق بود خطا نمی‌دهیم، چون کرانِ زمان‌بندی‌شده‌ی لومیر
   * حداکثر تا نیم‌ساعت بعد خودش می‌آید. یعنی فعال‌سازی هرگز به‌خاطر یک قطعیِ
   * موقت شکست نمی‌خورد.
   */
  async enable() {
    const tenantId = this.cls.get<string>('tenantId');
    const current = await this.readConfig(tenantId);

    await this.writeConfig(tenantId, { ...current, enabled: true }, 'CONNECTED');

    const notified = await this.notifyLumiere(tenantId, 'enable');
    return { enabled: true, notified };
  }

  /** خاموش‌کردن همگام‌سازی — محصولات فروشگاه از لومیر حذف می‌شوند. */
  async disable() {
    const tenantId = this.cls.get<string>('tenantId');
    const current = await this.readConfig(tenantId);

    await this.writeConfig(
      tenantId,
      { ...current, enabled: false },
      'DISCONNECTED',
    );

    const notified = await this.notifyLumiere(tenantId, 'disable');
    return { enabled: false, notified };
  }

  /** به‌روزرسانی تنظیمات (ارسال، استثناها، ...) */
  async updateSettings(input: Partial<LumiereConfig>) {
    const tenantId = this.cls.get<string>('tenantId');
    const current = await this.readConfig(tenantId);

    const next: LumiereConfig = { ...current };

    if (typeof input.autoSync === 'boolean') next.autoSync = input.autoSync;
    if (Array.isArray(input.excludedProductIds)) {
      // سقف می‌گذاریم تا یک درخواستِ بدخواه رکورد config را بی‌نهایت بزرگ نکند.
      next.excludedProductIds = input.excludedProductIds
        .filter((id) => typeof id === 'string')
        .slice(0, 5000);
    }
    if (Array.isArray(input.excludedCategoryIds)) {
      next.excludedCategoryIds = input.excludedCategoryIds
        .filter((id) => typeof id === 'string')
        .slice(0, 500);
    }
    if (input.shippingHours !== undefined) {
      const hours = Number(input.shippingHours);
      next.shippingHours =
        Number.isFinite(hours) && hours >= 0 && hours <= 720 ? hours : null;
    }
    if (input.freeShippingAbove !== undefined) {
      const amount = Number(input.freeShippingAbove);
      next.freeShippingAbove =
        Number.isFinite(amount) && amount > 0 ? Math.round(amount) : null;
    }
    if (typeof input.showPhone === 'boolean') next.showPhone = input.showPhone;
    if (input.city !== undefined) {
      next.city = String(input.city ?? '').trim().slice(0, 60) || null;
    }

    await this.writeConfig(tenantId, next);
    return this.getSettings();
  }

  /** پنهان/نمایش یک محصول در لومیر */
  async toggleProduct(productId: string, hidden: boolean) {
    const tenantId = this.cls.get<string>('tenantId');

    // بررسی مالکیت: محصول باید متعلق به همین فروشگاه باشد.
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId },
      select: { id: true },
    });
    if (!product) throw new BadRequestException('محصول یافت نشد.');

    const current = await this.readConfig(tenantId);
    const excluded = new Set(current.excludedProductIds ?? []);

    if (hidden) excluded.add(productId);
    else excluded.delete(productId);

    await this.writeConfig(tenantId, {
      ...current,
      excludedProductIds: [...excluded],
    });

    return { productId, hidden };
  }

  /** پنهان/نمایش یک دسته‌بندی (همه‌ی محصولات آن) در لومیر */
  async toggleCategory(categoryId: string, hidden: boolean) {
    const tenantId = this.cls.get<string>('tenantId');

    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, tenantId },
      select: { id: true },
    });
    if (!category) throw new BadRequestException('دسته‌بندی یافت نشد.');

    const current = await this.readConfig(tenantId);
    const excluded = new Set(current.excludedCategoryIds ?? []);

    if (hidden) excluded.add(categoryId);
    else excluded.delete(categoryId);

    await this.writeConfig(tenantId, {
      ...current,
      excludedCategoryIds: [...excluded],
    });

    return { categoryId, hidden };
  }

  /** «همگام‌سازی حالا» — درخواست فوری از لومیر */
  async triggerManualSync() {
    const tenantId = this.cls.get<string>('tenantId');
    const current = await this.readConfig(tenantId);

    if (!isLumiereEnabled(current)) {
      throw new BadRequestException(
        'ابتدا همگام‌سازی با لومیر را فعال کنید.',
      );
    }

    const result = await this.callLumiere<{ started: boolean }>(
      'POST',
      `/api/sync/trigger/${tenantId}`,
    );

    await this.writeConfig(tenantId, {
      ...current,
      lastManualSyncAt: new Date().toISOString(),
    });

    if (!result) {
      throw new BadRequestException(
        'ارتباط با لومیر برقرار نشد؛ کمی بعد دوباره تلاش کنید.',
      );
    }

    return result;
  }

  /** وضعیت ایندکس از سمت لومیر (آخرین همگام‌سازی، تعداد محصول ایندکس‌شده) */
  async getSyncStatus() {
    const tenantId = this.cls.get<string>('tenantId');
    const settings = await this.getSettings();

    const remote = await this.callLumiere<Record<string, unknown>>(
      'GET',
      `/api/sync/status/${tenantId}`,
    );

    return {
      ...settings,
      // اگر لومیر در دسترس نبود، بخش تنظیمات همچنان باید نمایش داده شود؛
      // فقط آمار خالی می‌ماند.
      remote: remote ?? { registered: false, unreachable: true },
    };
  }

  /** آمار عملکرد فروشگاه در لومیر (نمایش، کلیک، CTR) */
  async getAnalytics(days = 30) {
    const tenantId = this.cls.get<string>('tenantId');
    const window = Math.min(365, Math.max(1, days));

    const remote = await this.callLumiere<Record<string, unknown>>(
      'GET',
      `/api/sync/analytics/${tenantId}?days=${window}`,
    );

    return remote ?? { registered: false, unreachable: true };
  }

  // ============================================ داده‌برداری برای لومیر ==

  /**
   * فهرست فروشگاه‌هایی که لومیر باید بشناسد.
   *
   * همه‌ی فروشگاه‌ها برمی‌گردند (نه فقط آن‌هایی که رکورد Integration دارند)،
   * چون لومیر پیش‌فرض روشن است. فروشگاه غیرفعال یا خاموش هم با
   * `syncEnabled: false` می‌آید تا لومیر بداند محصولاتش را بازنشسته کند؛ اگر
   * اصلاً برنگردد، لومیر تفاوت «حذف‌شده» و «هرگز وجود نداشته» را نمی‌فهمد.
   */
  async listMerchantsForSync() {
    const tenants = await this.prisma.tenant.findMany({
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        logoUrl: true,
        settings: {
          select: { phone: true, description: true, address: true },
        },
        subscription: { select: { status: true, expiresAt: true } },
      },
    });
    if (tenants.length === 0) return { items: [] };

    const [integrations, storeUrls, ratings] = await Promise.all([
      this.prisma.integration.findMany({
        where: { type: 'LUMIERE' },
        select: { tenantId: true, config: true },
      }),
      resolveStoreBaseUrls(this.prisma, this.config, tenants),
      this.merchantRatings(),
    ]);

    const configByTenant = new Map(
      integrations.map((i) => [
        i.tenantId,
        (i.config as LumiereConfig | null) ?? {},
      ]),
    );

    const now = Date.now();
    const items = tenants.map((tenant) => {
      const config = configByTenant.get(tenant.id) ?? {};
      const rating = ratings.get(tenant.id) ?? { average: 0, count: 0 };
      const subscriptionActive =
        tenant.subscription?.status === 'ACTIVE' &&
        tenant.subscription.expiresAt.getTime() > now;
      const showPhone = config.showPhone !== false;

      return {
        tenantId: tenant.id,
        name: tenant.name,
        subdomain: tenant.subdomain,
        storeUrl: storeUrls.get(tenant.id),
        logoUrl: absoluteAssetUrl(this.config, tenant.logoUrl),
        description: tenant.settings?.description ?? null,
        phone: showPhone ? (tenant.settings?.phone ?? null) : null,
        showPhone,
        city: config.city ?? null,
        ratingAvg: rating.average,
        ratingCount: rating.count,
        shippingHours: config.shippingHours ?? null,
        freeShippingAbove: config.freeShippingAbove ?? null,
        // Default-on: only an explicit opt-out or an inactive store is off.
        syncEnabled: isLumiereEnabled(config) && tenant.status === 'ACTIVE',
        isActive: tenant.status === 'ACTIVE',
        subscriptionActive,
        excludedCategoryIds: config.excludedCategoryIds ?? [],
      };
    });

    return { items };
  }

  /**
   * یک صفحه از محصولات یک فروشگاه، برای ایندکس در لومیر.
   *
   * صفحه‌بندی «کرسر»ی است (بر پایه‌ی updatedAt+id) نه offset؛ چون کاتالوگ در
   * حین همگام‌سازی تغییر می‌کند و offset باعث می‌شود بعضی محصولات دوبار
   * برگردند و بعضی اصلاً برنگردند.
   */
  async listProductsForSync(params: {
    tenantId: string;
    since?: string;
    cursor?: string;
    limit?: number;
  }) {
    const limit = Math.min(500, Math.max(1, params.limit ?? 200));
    const empty = { items: [], nextCursor: null, total: 0 };

    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId: params.tenantId, type: 'LUMIERE' } },
      select: { config: true },
    });

    const config = (integration?.config as LumiereConfig | null) ?? {};
    if (!isLumiereEnabled(config)) return empty;

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: params.tenantId },
      select: { status: true, settings: { select: { catalogSettings: true } } },
    });
    if (!tenant || tenant.status !== 'ACTIVE') return empty;

    const catalog = normalizeCatalogSettings(tenant.settings?.catalogSettings);
    const storeBase = await resolveStoreBaseUrl(
      this.prisma,
      this.config,
      params.tenantId,
    );

    const since = params.since ? new Date(params.since) : null;
    const cursor = this.decodeCursor(params.cursor);

    // شرط incremental: فقط محصولاتی که بعد از آخرین همگام‌سازی تغییر کرده‌اند.
    // محصولات حذف‌شده‌ی نرم (deletedAt) هم باید برگردند تا لومیر بازنشسته‌شان کند.
    const where = {
      tenantId: params.tenantId,
      ...(since && Number.isFinite(since.getTime())
        ? { updatedAt: { gte: since } }
        : {}),
      ...(cursor
        ? {
            OR: [
              { updatedAt: { gt: cursor.updatedAt } },
              { updatedAt: cursor.updatedAt, id: { gt: cursor.id } },
            ],
          }
        : {}),
    };

    const [products, total, categories, campaigns] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit,
        include: {
          images: { orderBy: { sortOrder: 'asc' }, take: 12 },
          attributes: true,
          variants: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          brand: { select: { name: true } },
        },
      }),
      this.prisma.product.count({ where }),
      // The whole (small) category tree: chain + path are computed in memory,
      // so any nesting depth works and there is no per-product query.
      this.prisma.category.findMany({
        where: { tenantId: params.tenantId },
        select: { id: true, name: true, parentId: true },
      }),
      // Same price source as the store page and the Torob feed (sale events).
      this.pricing.active(params.tenantId),
    ]);

    const categoryById = new Map(categories.map((c) => [c.id, c]));
    const chainOf = (categoryId: string | null) => {
      const chain: { id: string; name: string }[] = [];
      const seen = new Set<string>();
      let cur = categoryId ? categoryById.get(categoryId) : undefined;
      while (cur && !seen.has(cur.id) && chain.length < 10) {
        seen.add(cur.id);
        chain.push({ id: cur.id, name: cur.name });
        cur = cur.parentId ? categoryById.get(cur.parentId) : undefined;
      }
      return chain; // own category first, then ancestors
    };

    const excludedProducts = new Set(config.excludedProductIds ?? []);
    const excludedCategories = new Set(config.excludedCategoryIds ?? []);

    const items = products.map((product) => {
      const chain = chainOf(product.categoryId);
      const chainIds = chain.map((c) => c.id);
      const hidden =
        excludedProducts.has(product.id) ||
        chainIds.some((id) => excludedCategories.has(id));

      const categoryPath = chain.length
        ? [...chain].reverse().map((c) => c.name).join('/')
        : null;

      const unit = this.pricing.unit(campaigns, product);

      return {
        id: product.id,
        title: product.title,
        slug: product.slug,
        sku: product.sku,
        barcode: product.barcode,
        gtin: product.barcode,
        shortDescription: product.shortDescription,
        description: product.description,
        price: unit.price,
        compareAtPrice: unit.compareAtPrice,
        stock: product.stock,
        status: product.status,
        weightGr: product.weight,
        brandName: product.brand?.name ?? null,
        categoryPath,
        categoryId: product.categoryId,
        categoryChainIds: chainIds,
        priceOnRequest: isPriceOnRequest(product, catalog),
        isDigital: product.isDigital,
        customOrder: isCustomProduct(product, catalog),
        images: product.images
          .map((image) => absoluteAssetUrl(this.config, image.url))
          .filter((url): url is string => !!url),
        productUrl: `${storeBase}/product/${encodeURIComponent(product.slug)}`,
        attributes: product.attributes.map((attribute) => ({
          name: attribute.name,
          value: attribute.value,
        })),
        variants: product.variants.map((variant) => ({
          id: variant.id,
          name: variant.name,
          sku: variant.sku,
          // null keeps meaning "same as the product price" (already sale-priced).
          price:
            variant.price != null
              ? this.pricing.unit(campaigns, product, variant.price).price
              : null,
          stock: variant.stock,
          options: variant.options,
          imageUrl: absoluteAssetUrl(this.config, variant.imageUrl),
        })),
        updatedAt: product.updatedAt.toISOString(),
        hidden,
        deleted: product.deletedAt !== null,
      };
    });

    const last = products[products.length - 1];
    const nextCursor =
      products.length === limit && last
        ? this.encodeCursor(last.updatedAt, last.id)
        : null;

    return { items, nextCursor, total };
  }

  // ================================================================ کمکی ==

  private async readConfig(tenantId: string): Promise<LumiereConfig> {
    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId, type: 'LUMIERE' } },
      select: { config: true },
    });
    return (integration?.config as LumiereConfig | null) ?? {};
  }

  private async writeConfig(
    tenantId: string,
    config: LumiereConfig,
    status?: 'CONNECTED' | 'DISCONNECTED',
  ): Promise<void> {
    await this.prisma.integration.upsert({
      where: { tenantId_type: { tenantId, type: 'LUMIERE' } },
      create: {
        tenantId,
        type: 'LUMIERE',
        status:
          status ?? (isLumiereEnabled(config) ? 'CONNECTED' : 'DISCONNECTED'),
        connectedAt: isLumiereEnabled(config) ? new Date() : null,
        config: config as object,
      },
      update: {
        ...(status ? { status } : {}),
        ...(status === 'CONNECTED' ? { connectedAt: new Date() } : {}),
        config: config as object,
      },
    });
  }

  /** میانگین امتیاز نظرات تأییدشده‌ی همه‌ی فروشگاه‌ها — یک کوئری (نه یکی برای هر فروشگاه) */
  private async merchantRatings(): Promise<
    Map<string, { average: number; count: number }>
  > {
    const rows = await this.prisma.review.groupBy({
      by: ['tenantId'],
      where: { status: 'APPROVED' },
      _avg: { rating: true },
      _count: { _all: true },
    });
    return new Map(
      rows.map((r) => [
        r.tenantId,
        {
          average: Number((r._avg.rating ?? 0).toFixed(2)),
          count: r._count._all,
        },
      ]),
    );
  }

  private encodeCursor(updatedAt: Date, id: string): string {
    return Buffer.from(`${updatedAt.toISOString()}|${id}`).toString('base64url');
  }

  private decodeCursor(
    cursor?: string,
  ): { updatedAt: Date; id: string } | null {
    if (!cursor) return null;
    try {
      const [iso, id] = Buffer.from(cursor, 'base64url')
        .toString('utf8')
        .split('|');
      const updatedAt = new Date(iso);
      if (!id || !Number.isFinite(updatedAt.getTime())) return null;
      return { updatedAt, id };
    } catch {
      return null;
    }
  }

  /** خبردادن به لومیر که وضعیت این فروشگاه عوض شده (بدون شکست‌دادن عملیات) */
  private async notifyLumiere(
    tenantId: string,
    action: 'enable' | 'disable',
  ): Promise<boolean> {
    const path =
      action === 'enable'
        ? `/api/sync/trigger/${tenantId}`
        : '/api/sync/refresh-merchants';

    const result = await this.callLumiere('POST', path);
    if (!result) {
      this.logger.warn(
        `اطلاع‌رسانی به لومیر برای ${action} فروشگاه ${tenantId} ناموفق بود؛ ` +
          'همگام‌سازیِ زمان‌بندی‌شده آن را جبران می‌کند.',
      );
    }
    return result !== null;
  }

  /**
   * Pass-through of a super-admin request to lumiere-api's `/api/admin/*`
   * (category tree, mapping desk, shops, sync monitor).
   *
   * Only the path segment after `/admin/lumiere/` is accepted and it is
   * validated against a strict pattern, and the target host is fixed by env, so
   * a caller can never point this at another URL.
   */
  async proxyAdmin(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    rest: string,
    query: Record<string, unknown>,
    body: unknown,
  ): Promise<{ status: number; body: unknown }> {
    if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(rest)) {
      throw new BadRequestException('مسیر نامعتبر است.');
    }
    if (!this.secret) {
      throw new BadGatewayException('LUMIERE_SYNC_SECRET تنظیم نشده است.');
    }

    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (typeof v === 'string' || typeof v === 'number') {
          params.append(key, String(v));
        }
      }
    }
    const qs = params.toString();
    const path = `/api/admin/${rest}${qs ? `?${qs}` : ''}`;

    const timestamp = String(Date.now());
    const signature = LumiereService.sign(this.secret, timestamp, method, path);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(`${this.lumiereApiUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-lumiere-timestamp': timestamp,
          'x-lumiere-signature': signature,
        },
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
        signal: controller.signal,
      });
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        /* keep text */
      }
      return { status: response.status, body: parsed };
    } catch (error) {
      const err = error as Error;
      this.logger.warn(
        `admin proxy ${method} ${path} failed: ${
          err.name === 'AbortError' ? 'timeout' : err.message
        }`,
      );
      throw new BadGatewayException('ارتباط با لومیر برقرار نشد.');
    } finally {
      clearTimeout(timer);
    }
  }

  /** فراخوانی امضاشده‌ی API لومیر. در صورت خطا `null` برمی‌گرداند. */
  private async callLumiere<T>(
    method: 'GET' | 'POST',
    path: string,
  ): Promise<T | null> {
    if (!this.secret) {
      this.logger.error('LUMIERE_SYNC_SECRET تنظیم نشده است.');
      return null;
    }

    const timestamp = String(Date.now());
    const signature = LumiereService.sign(this.secret, timestamp, method, path);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);

    try {
      const response = await fetch(`${this.lumiereApiUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-lumiere-timestamp': timestamp,
          'x-lumiere-signature': signature,
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        this.logger.warn(
          `Lumiere ${method} ${path} → ${response.status} ${body.slice(0, 200)}`,
        );
        return null;
      }

      return (await response.json()) as T;
    } catch (error) {
      const err = error as Error;
      this.logger.warn(
        `تماس با لومیر ناموفق بود: ${
          err.name === 'AbortError' ? 'timeout' : err.message
        }`,
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
