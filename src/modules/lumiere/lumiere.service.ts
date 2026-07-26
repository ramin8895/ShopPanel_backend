import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

/**
 * تنظیماتی که در `Integration.config` (type = LUMIERE) ذخیره می‌شود.
 * همه‌ی فیلدها اختیاری‌اند تا رکوردهای قدیمی هم بدون مهاجرت کار کنند.
 */
export interface LumiereConfig {
  /** همگام‌سازی فعال است؟ */
  enabled?: boolean;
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
  ) {}

  private get secret(): string {
    return this.config.get<string>('LUMIERE_SYNC_SECRET') ?? '';
  }

  private get lumiereApiUrl(): string {
    return (
      this.config.get<string>('LUMIERE_API_URL') ?? 'https://api.lumiere.ir'
    ).replace(/\/$/, '');
  }

  private get platformDomain(): string {
    return this.config.get<string>('PLATFORM_DOMAIN') ?? 'nexcart.ir';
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
      enabled: config.enabled === true && integration?.status === 'CONNECTED',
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

    if (current.enabled !== true) {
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
   * فروشگاه‌های غیرفعال هم برگردانده می‌شوند (با `syncEnabled: false`) تا لومیر
   * بداند محصولاتشان را بازنشسته کند؛ اگر اصلاً برنگردانیم، لومیر تفاوت
   * «حذف‌شده» و «هرگز وجود نداشته» را نمی‌فهمد.
   */
  async listMerchantsForSync() {
    const integrations = await this.prisma.integration.findMany({
      where: { type: 'LUMIERE' },
      select: { tenantId: true, config: true, status: true },
    });

    if (integrations.length === 0) return { items: [] };

    const tenants = await this.prisma.tenant.findMany({
      where: { id: { in: integrations.map((i) => i.tenantId) } },
      select: {
        id: true,
        name: true,
        subdomain: true,
        status: true,
        logoUrl: true,
        settings: {
          select: { phone: true, description: true, address: true },
        },
        domains: {
          where: { status: 'VERIFIED' },
          select: { domain: true },
          take: 1,
        },
      },
    });

    const configByTenant = new Map(
      integrations.map((i) => [
        i.tenantId,
        {
          config: (i.config as LumiereConfig | null) ?? {},
          status: i.status,
        },
      ]),
    );

    const publicBaseUrl =
      this.config.get<string>('PUBLIC_BASE_URL') ?? '';

    const items = await Promise.all(
      tenants.map(async (tenant) => {
        const entry = configByTenant.get(tenant.id);
        const config = entry?.config ?? {};

        // دامنه‌ی اختصاصیِ تأییدشده اولویت دارد، وگرنه ساب‌دامین.
        const storeUrl = tenant.domains[0]?.domain
          ? `https://${tenant.domains[0].domain}`
          : `https://${tenant.subdomain}.${this.platformDomain}`;

        const rating = await this.merchantRating(tenant.id);

        return {
          tenantId: tenant.id,
          name: tenant.name,
          subdomain: tenant.subdomain,
          storeUrl,
          logoUrl: tenant.logoUrl
            ? this.absoluteUrl(tenant.logoUrl, publicBaseUrl)
            : null,
          description: tenant.settings?.description ?? null,
          phone: tenant.settings?.phone ?? null,
          city: config.city ?? null,
          ratingAvg: rating.average,
          ratingCount: rating.count,
          shippingHours: config.shippingHours ?? null,
          freeShippingAbove: config.freeShippingAbove ?? null,
          // فروشگاه فقط وقتی همگام می‌شود که هم خودش فعال باشد و هم
          // یکپارچه‌سازی را روشن کرده باشد.
          syncEnabled:
            config.enabled === true &&
            entry?.status === 'CONNECTED' &&
            tenant.status === 'ACTIVE',
          isActive: tenant.status === 'ACTIVE',
          excludedCategoryIds: config.excludedCategoryIds ?? [],
        };
      }),
    );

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

    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId: params.tenantId, type: 'LUMIERE' } },
      select: { config: true, status: true },
    });

    const config = (integration?.config as LumiereConfig | null) ?? {};
    if (config.enabled !== true || integration?.status !== 'CONNECTED') {
      return { items: [], nextCursor: null, total: 0 };
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: params.tenantId },
      select: { subdomain: true, status: true, domains: {
        where: { status: 'VERIFIED' }, select: { domain: true }, take: 1,
      } },
    });
    if (!tenant || tenant.status !== 'ACTIVE') {
      return { items: [], nextCursor: null, total: 0 };
    }

    const storeBase = tenant.domains[0]?.domain
      ? `https://${tenant.domains[0].domain}`
      : `https://${tenant.subdomain}.${this.platformDomain}`;
    const publicBaseUrl = this.config.get<string>('PUBLIC_BASE_URL') ?? '';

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

    const [products, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
        take: limit,
        include: {
          images: { orderBy: { sortOrder: 'asc' }, take: 12 },
          attributes: true,
          variants: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
          brand: { select: { name: true } },
          category: { select: { id: true, name: true, parent: { select: { name: true } } } },
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    const excludedProducts = new Set(config.excludedProductIds ?? []);
    const excludedCategories = new Set(config.excludedCategoryIds ?? []);

    const items = products.map((product) => {
      const hidden =
        excludedProducts.has(product.id) ||
        (product.categoryId ? excludedCategories.has(product.categoryId) : false);

      const categoryPath = product.category
        ? [product.category.parent?.name, product.category.name]
            .filter(Boolean)
            .join('/')
        : null;

      return {
        id: product.id,
        title: product.title,
        slug: product.slug,
        sku: product.sku,
        // نکس‌کارت فعلاً فیلد بارکد ندارد؛ لومیر با برند+مدل تطبیق می‌دهد.
        gtin: null,
        shortDescription: product.shortDescription,
        description: product.description,
        price: Number(product.price),
        compareAtPrice: product.compareAtPrice
          ? Number(product.compareAtPrice)
          : null,
        stock: product.stock,
        status: product.status,
        weightGr: product.weight,
        brandName: product.brand?.name ?? null,
        categoryPath,
        images: product.images.map((image) =>
          this.absoluteUrl(image.url, publicBaseUrl),
        ),
        productUrl: `${storeBase}/product/${product.slug}`,
        attributes: product.attributes.map((attribute) => ({
          name: attribute.name,
          value: attribute.value,
        })),
        variants: product.variants.map((variant) => ({
          name: variant.name,
          price: variant.price ? Number(variant.price) : null,
          stock: variant.stock,
          options: variant.options,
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
        status: status ?? (config.enabled ? 'CONNECTED' : 'DISCONNECTED'),
        connectedAt: config.enabled ? new Date() : null,
        config: config as object,
      },
      update: {
        ...(status ? { status } : {}),
        ...(status === 'CONNECTED' ? { connectedAt: new Date() } : {}),
        config: config as object,
      },
    });
  }

  /** میانگین امتیاز نظرات تأییدشده‌ی فروشگاه — سیگنال اعتماد در لومیر */
  private async merchantRating(
    tenantId: string,
  ): Promise<{ average: number; count: number }> {
    const result = await this.prisma.review.aggregate({
      where: { tenantId, status: 'APPROVED' },
      _avg: { rating: true },
      _count: { _all: true },
    });
    return {
      average: Number((result._avg.rating ?? 0).toFixed(2)),
      count: result._count._all,
    };
  }

  /** آدرس‌های نسبیِ آپلود (`/uploads/x.jpg`) را مطلق می‌کند. */
  private absoluteUrl(url: string, baseUrl: string): string {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    return `${baseUrl.replace(/\/$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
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
