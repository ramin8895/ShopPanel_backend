import { CustomerAddressesService } from './customer-addresses.service';
import { normalizeAddress } from './address.util';
import { slugify } from '../../common/utils/slugify';
import { sanitizeProductDescription } from '../../common/utils/sanitize-product-description';
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateStorefrontOrderDto } from './dto/create-order.dto';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { PlanAccessService } from '../plans/plan-access.service';
import { themeForPlan } from '../plans/plan-theme';
import { ShippingService } from '../shipping/shipping.service';
import { CouponsService } from '../coupons/coupons.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import {
  TOROBPAY,
  TorobPayService,
} from '../payments/torobpay/torobpay.service';
import { DIGIPAY, DigiPayService } from '../payments/digipay/digipay.service';
import { SNAPPPAY, SnappPayService } from '../payments/snappay/snappay.service';
import { CARD_TO_CARD, CardToCardService } from '../payments/card2card/card-to-card.service';
import { applyStock, OutOfStockError } from '../../common/utils/stock';
import { PricingService } from '../campaigns/pricing.service';
import { InvoicesService } from '../invoices/invoices.service';
import { SeoService } from '../seo/seo.service';
import { trackingAllowedForHost } from '../seo/seo.types';
import { normalizeThemeSettings } from '../../common/utils/theme-settings';
import { normalizeSliderSettings, safeLink } from '../../common/utils/slider-settings';
import { collectRefs, normalizeMenuSettings, resolveMenu } from '../../common/utils/menu-settings';
import { DigitalService } from '../digital/digital.service';
import { DIGITAL_STOCK } from '../digital/digital.constants';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import { isCustomProduct, isPriceOnRequest } from '../../common/utils/catalog-settings';
import { isPaymentGateway } from '../payments/gateways/gateway.factory';
import { normalizeStoreBenefits } from '../../common/utils/store-benefits';

/**
 * خطای «موجودی کافی نیست» با شناسه‌ی قلم، تا سبد/تسویه دقیقاً همان قلم را
 * علامت بزند (و فقط پیامِ کلی نشان ندهد). HTTP 409.
 */
function outOfStock(
  title: string,
  productId: string,
  variantId: string | null,
  available: number,
): ConflictException {
  const left = Math.max(0, available);
  return new ConflictException({
    code: 'OUT_OF_STOCK',
    productId,
    variantId,
    available: left,
    message: left > 0
      ? `از «${title}» فقط ${left.toLocaleString('fa-IR')} عدد موجود است؛ تعداد را در سبد اصلاح کنید`
      : `«${title}» ناموجود شد؛ آن را از سبد خرید حذف کنید`,
  });
}

@Injectable()
export class StorefrontService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly coupons: CouponsService,
    private readonly notifications: NotificationsService,
    private readonly payments: PaymentsService,
    private readonly torobpay: TorobPayService,
    private readonly digipay: DigiPayService,
    private readonly snappay: SnappPayService,
    private readonly cardToCard: CardToCardService,
    private readonly pricing: PricingService,
    private readonly invoices: InvoicesService,
    private readonly seo: SeoService,
    private readonly access: PlanAccessService,
    private readonly digital: DigitalService,
    private readonly customOrders: CustomOrdersService,
    private readonly customerAddresses: CustomerAddressesService,
  ) {}

  /**
   * کارت‌های محصول خروجی: قیمت رویداد فروش اعمال می‌شود و hasVariants
   * (برای «افزودن سریع» روی کارت) از شمارش تنوع‌های فعال ساخته می‌شود.
   */
  private async cards<
    T extends {
      id: string;
      price: unknown;
      compareAtPrice?: unknown;
      categoryId?: string | null;
      brandId?: string | null;
      _count?: { variants?: number };
    },
  >(tenantId: string, list: T[]) {
    const priced = await this.pricing.cards(tenantId, list as any[]);
    // امتیاز تأییدشده‌ی هر کارت در یک کوئری (نمایش اختیاری ستاره روی کارت)
    const ids = list.map((p) => p.id);
    const ratings = ids.length
      ? await this.prisma.review.groupBy({
          by: ['productId'],
          where: { productId: { in: ids }, status: 'APPROVED' },
          _avg: { rating: true },
          _count: { rating: true },
        })
      : [];
    const rated = new Map(ratings.map((r) => [r.productId, r]));
    const catalog = await this.customOrders.catalog(tenantId);
    return priced.map((p: any) => {
      const { _count, categoryId, brandId, customOrder, priceOnRequest, ...rest } = p;
      const r = rated.get(p.id);
      return {
        ...rest,
        // ساخت سفارشی / قیمت با تماس (مؤثر: تنظیم محصول + تنظیم فروشگاه)
        isCustom: isCustomProduct({ customOrder }, catalog),
        priceOnRequest: isPriceOnRequest({ priceOnRequest }, catalog),
        ratingAvg: r?._avg.rating ?? 0,
        ratingCount: r?._count.rating ?? 0,
        // کالای فایلی تمام‌شدنی نیست؛ قالب‌ها «ناموجود» نشانش ندهند
        ...(rest.isDigital ? { stock: DIGITAL_STOCK } : {}),
        hasVariants: (_count?.variants ?? 0) > 0,
      };
    });
  }

  /**
   * محصولات تخفیف‌دار برای «شگفت‌انگیز»/«تخفیف‌های ویژه»: هم تخفیف دستیِ
   * خودِ کالا (compareAtPrice) و هم کالاهای تحت رویداد فروش فعال.
   */
  private async discountedProducts(tenantId: string, limit = 20) {
    const campaigns = await this.pricing.active(tenantId);
    const now = new Date();
    const live = campaigns.filter((c) => c.startsAt <= now && c.endsAt > now);

    // رویداد «همه‌ی کالاها» نباید شرطی روی کالا بگذارد. توجه: {} داخل OR در Prisma
    // هیچ ردیفی را تطبیق نمی‌دهد (نه همه را)، پس کل OR حذف می‌شود.
    const allProducts = live.some((c) => c.scope === 'ALL');
    const or: any[] = [{ compareAtPrice: { not: null } }];
    for (const c of live) {
      if (c.scope === 'ALL') continue;
      else if (c.scope === 'CATEGORIES')
        or.push({ categoryId: { in: Array.from(c.categoryIds) } });
      else if (c.scope === 'BRANDS')
        or.push({ brandId: { in: Array.from(c.brandIds) } });
      else or.push({ id: { in: Array.from(c.productIds) } });
    }
    const candidates = await this.prisma.product.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        deletedAt: null,
        ...(allProducts ? {} : { OR: or }),
      },
      select: StorefrontService.productCardSelect,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const priced = await this.cards(tenantId, candidates);
    const pct = (p: { price: string; compareAtPrice: string | null }) =>
      p.compareAtPrice ? 1 - Number(p.price) / Number(p.compareAtPrice) : 0;
    return priced
      .filter((p) => p.compareAtPrice && Number(p.compareAtPrice) > Number(p.price))
      .sort((a, b) => pct(b) - pct(a))
      .slice(0, limit);
  }

  /**
   * تشخیص فروشگاه از روی host (ساب‌دامین یا دامین اختصاصی).
   * فقط فروشگاه‌های ACTIVE را برمی‌گرداند.
   */
  async resolveTenant(host: string) {
    const platformDomain =
      this.config.get<string>('PLATFORM_DOMAIN') ?? 'platform.com';
    const cleanHost = host.toLowerCase().split(':')[0];

    let tenantId: string | null = null;

    if (cleanHost.endsWith(`.${platformDomain}`)) {
      const subdomain = cleanHost.slice(
        0,
        cleanHost.length - platformDomain.length - 1,
      );
      const tenant = await this.prisma.tenant.findFirst({
        where: { subdomain, status: 'ACTIVE' },
        select: { id: true },
      });
      tenantId = tenant?.id ?? null;
    } else {
      const domain = await this.prisma.domain.findFirst({
        where: { domain: cleanHost, status: 'VERIFIED' },
        select: { tenantId: true, tenant: { select: { status: true } } },
      });
      if (domain?.tenant?.status === 'ACTIVE') tenantId = domain.tenantId;
    }

    if (!tenantId) throw new NotFoundException('فروشگاه پیدا نشد');
    return tenantId;
  }

  /** اطلاعات فروشگاه + تنظیمات برای هدر/فوتر storefront */
  async getStoreInfo(tenantId: string, host?: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        subdomain: true,
        logoUrl: true,
        themeSettings: true,
        menuSettings: true,
        settings: {
          select: {
            phone: true,
            address: true,
            description: true,
            instagram: true,
            telegram: true,
            whatsapp: true,
            email: true,
            metaTitle: true,
            metaDescription: true,
            announcement: true,
            announcementImageUrl: true,
            announcementBgColor: true,
            announcementTextColor: true,
            featuresBarPosition: true,
            featuresBarItems: true,
            googleSiteVerification: true,
            enamadCode: true,
            zarinpalCode: true,
            returnPolicyEnabled: true,
            returnPolicyText: true,
            footerBrandText: true,
            footerBrandUrl: true,
            footerBrandImageUrl: true,
            seoSettings: true,
            trackingSettings: true,
          },
        },
      },
    });
    if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');

    const { menuSettings: menuRaw, ...tenantRest } = tenant as any;
    const { seoSettings, trackingSettings, ...settings } = tenant.settings ?? ({} as any);
    const seo = await this.seo.getSettings(tenantId);
    const platformDomain = this.config.get<string>('PLATFORM_DOMAIN') ?? 'platform.com';
    // کدهای گوگل فقط روی دامنه‌ی اختصاصیِ غیر .ir (گوگل ادز .ir را نمی‌پذیرد)
    const { features } = await this.access.get(tenantId);
    const tracking =
      features.includes('GOOGLE_TRACKING') && host && trackingAllowedForHost(host, platformDomain)
        ? (trackingSettings ?? null)
        : null;

    // نحوه‌ی کار فروشگاه — فقط بخش‌هایی که استورفرانت لازم دارد
    const catalog = await this.customOrders.catalog(tenantId);

    // مجله: لینک منو/فوتر و «آخرین مطالب» صفحه‌ی اصلی فقط وقتی مطلب منتشرشده هست
    const liveBlog = {
      tenantId,
      OR: [
        { status: 'PUBLISHED' as const },
        { status: 'SCHEDULED' as const, publishedAt: { lte: new Date() } },
      ],
    };
    const [blogCount, blogLatest] = await Promise.all([
      this.prisma.blogPost.count({ where: liveBlog }),
      this.prisma.blogPost.findMany({
        where: liveBlog,
        orderBy: { publishedAt: 'desc' },
        take: 3,
        select: { title: true, slug: true, excerpt: true, coverImageUrl: true, publishedAt: true },
      }),
    ]);

    const menu = await this.publicMenu(tenantId, menuRaw, blogCount > 0);

    return {
      ...tenantRest,
      menu,
      blog: { count: blogCount, latest: blogLatest },
      catalog: {
        custom: catalog.custom,
        // همه‌ی محصولات سفارشی‌اند → نشان «سفارشی» روی تک‌تک کارت‌ها لازم نیست
        customByDefault: catalog.customByDefault,
        customLeadDays: catalog.customLeadDays,
        priceOnRequest: catalog.priceOnRequest,
        priceOnRequestLabel: catalog.priceOnRequestLabel,
        priceOnRequestChannel: catalog.priceOnRequestChannel,
      },
      // قالب و شخصی‌سازی طبق پلن (تنظیمات ذخیره‌شده دست نمی‌خورد)
      themeSettings: themeForPlan(normalizeThemeSettings(tenant.themeSettings), features),
      settings: tenant.settings
        ? {
            ...settings,
            featuresBarItems: normalizeStoreBenefits((settings as any).featuresBarItems).filter((item) => item.enabled),
            // برند دلخواه فوتر فقط با پلن مجاز؛ بعد از تنزل پلن خودکار به پیش‌فرض برمی‌گردد
            footerBrandText: features.includes('FOOTER_BRAND') ? settings.footerBrandText ?? null : null,
            footerBrandUrl: features.includes('FOOTER_BRAND') ? settings.footerBrandUrl ?? null : null,
            footerBrandImageUrl: features.includes('FOOTER_BRAND') ? settings.footerBrandImageUrl ?? null : null,
          }
        : null,
      seo: {
        productTitleTemplate: seo.productTitleTemplate,
        productDescTemplate: seo.productDescTemplate,
        categoryTitleTemplate: seo.categoryTitleTemplate,
        categoryDescTemplate: seo.categoryDescTemplate,
        blogTitleTemplate: seo.blogTitleTemplate,
        robotsExtra: seo.robotsExtra,
        noindexFilters: seo.noindexFilters,
      },
      tracking,
    };
  }

  /** منوی سفارشی (null = فروشنده منو نساخته → storefront منوی پیش‌فرضِ دسته‌ها را نشان می‌دهد) */
  private async publicMenu(tenantId: string, raw: unknown, hasBlog: boolean) {
    const s = normalizeMenuSettings(raw);
    // بدون آیتم هم اگر شکل منو عوض شده باشد باید options به فروشگاه برسد
    if (s.header.length === 0 && s.footer.columns.length === 0 && s.options.style === 'auto') return null;
    const refs = collectRefs(s);
    const needAll = JSON.stringify(s).includes('"type":"categories"');
    type Cat = { id: string; name: string; slug: string; parentId: string | null };
    type Named = { slug: string; title: string };
    const [cats, pages, products]: [Cat[], Named[], Named[]] = await Promise.all([
      refs.category.size || needAll
        ? this.prisma.category.findMany({
            where: { tenantId },
            orderBy: { sortOrder: 'asc' },
            select: { id: true, name: true, slug: true, parentId: true },
          })
        : Promise.resolve([] as Cat[]),
      refs.page.size
        ? this.prisma.page.findMany({
            where: { tenantId, isPublished: true, slug: { in: [...refs.page] } },
            select: { slug: true, title: true },
          })
        : Promise.resolve([] as Named[]),
      refs.product.size
        ? this.prisma.product.findMany({
            where: { tenantId, status: 'ACTIVE', slug: { in: [...refs.product] } },
            select: { slug: true, title: true },
          })
        : Promise.resolve([] as Named[]),
    ]);
    return resolveMenu(s, {
      categories: new Map(cats.map((c) => [c.slug, c])),
      allCategories: cats,
      pages: new Map(pages.map((p) => [p.slug, p])),
      products: new Map(products.map((p) => [p.slug, p])),
      hasBlog,
    });
  }

  /**
   * داده‌ی سبک برای ساخت sitemap.xml: اسلاگ محصولات، دسته‌ها و صفحات
   * به‌همراه آخرین به‌روزرسانی. فقط موارد فعال/قابل‌نمایش.
   */
  async getSitemap(tenantId: string) {
    const [products, categories, pages] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId, status: 'ACTIVE', deletedAt: null, noindex: false },
        select: {
          slug: true,
          updatedAt: true,
          title: true,
          // نقشه‌ی تصویر (image sitemap)
          images: { orderBy: { sortOrder: 'asc' }, take: 3, select: { url: true } },
        },
        // ترب: «به ترتیب جدیدترین محصول»
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.category.findMany({
        where: { tenantId, noindex: false },
        select: { id: true, slug: true },
      }),
      this.prisma.page.findMany({
        where: { tenantId, isPublished: true, noindex: false },
        select: { slug: true, updatedAt: true },
      }),
    ]);
    // دسته‌ی خالی soft-404 است؛ در نقشه‌ی سایت نمی‌آید (دسته‌ی والد با کالاهای زیردسته خالی نیست)
    const treeCounts = await this.treeProductCounts(tenantId);
    return {
      products,
      categories: categories.filter((c) => (treeCounts.get(c.id) ?? 0) > 0).map((c) => ({ slug: c.slug })),
      pages,
    };
  }

  /** همه‌ی دسته‌های فروشگاه (سبک) برای محاسبه‌ی درخت */
  private categoryRows(tenantId: string) {
    return this.prisma.category.findMany({
      where: { tenantId },
      select: { id: true, slug: true, parentId: true },
    });
  }

  /** شناسه‌ی یک دسته و همه‌ی زیردسته‌هایش در هر عمق (با محافظ در برابر حلقه) */
  private static subtreeIds(rows: { id: string; parentId: string | null }[], rootId: string): string[] {
    const byParent = new Map<string, string[]>();
    for (const r of rows) {
      if (!r.parentId) continue;
      const list = byParent.get(r.parentId) ?? [];
      list.push(r.id);
      byParent.set(r.parentId, list);
    }
    const seen = new Set<string>([rootId]);
    const stack = [rootId];
    while (stack.length) {
      for (const child of byParent.get(stack.pop()!) ?? []) {
        if (!seen.has(child)) {
          seen.add(child);
          stack.push(child);
        }
      }
    }
    return Array.from(seen);
  }

  /**
   * تعداد محصول فعال هر دسته «با احتساب همه‌ی زیردسته‌ها». دسته‌ی والدی که
   * خودش کالا ندارد ولی زیردسته‌هایش دارند خالی حساب نمی‌شود.
   */
  private async treeProductCounts(tenantId: string): Promise<Map<string, number>> {
    const [rows, grouped] = await Promise.all([
      this.categoryRows(tenantId),
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: { tenantId, status: 'ACTIVE', deletedAt: null, categoryId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const own = new Map(grouped.map((g) => [g.categoryId as string, g._count._all]));
    const out = new Map<string, number>();
    for (const r of rows) {
      out.set(
        r.id,
        StorefrontService.subtreeIds(rows, r.id).reduce((n, id) => n + (own.get(id) ?? 0), 0),
      );
    }
    return out;
  }

  /** دسته‌بندی‌های فروشگاه */
  async getCategories(tenantId: string) {
    const [list, counts] = await Promise.all([this.getCategoriesRaw(tenantId), this.treeProductCounts(tenantId)]);
    return list.map(({ _count, ...c }) => ({ ...c, _count: { products: counts.get(c.id) ?? 0 } }));
  }

  private getCategoriesRaw(tenantId: string) {
    return this.prisma.category.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        parentId: true,
        imageUrl: true,
        _count: { select: { products: true } },
      },
    });
  }

  /** یک دسته‌بندی با اسلاگ — برای صفحه‌ی اختصاصی دسته (متادیتا، عنوان، زیردسته‌ها) */
  async getCategory(tenantId: string, slug: string) {
    const select = {
      id: true,
      name: true,
      slug: true,
      description: true,
      imageUrl: true,
      metaTitle: true,
      metaDescription: true,
      noindex: true,
      parent: { select: { name: true, slug: true } },
      children: {
        orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }],
        select: { id: true, name: true, slug: true, imageUrl: true },
      },
    };
    let category = await this.prisma.category.findFirst({ where: { tenantId, slug }, select });
    if (!category) {
      // لینکی که با «نام» دسته ساخته شده (مثلاً «شکلات ایرانی» یا «تخمه (هندوانه)») نه اسلاگ:
      // با نام یا اسلاگِ نرمال‌شده پیدا می‌شود و ویترین به آدرس اصلی ریدایرکت ۳۰۸ می‌کند.
      const name = slug.trim().replace(/\s+/g, ' ');
      const normalized = slugify(slug);
      category = await this.prisma.category.findFirst({
        where: {
          tenantId,
          OR: [{ name }, ...(normalized && normalized !== slug ? [{ slug: normalized }] : [])],
        },
        orderBy: { createdAt: 'asc' },
        select,
      });
    }
    if (!category) throw new NotFoundException('دسته‌بندی پیدا نشد');
    // شمارش با احتساب زیردسته‌ها؛ صفحه‌ی دسته‌ی والد کالاهای زیردسته‌ها را هم نشان می‌دهد
    const counts = await this.treeProductCounts(tenantId);
    return {
      ...category,
      children: category.children.map(({ id, ...c }) => ({ ...c, _count: { products: counts.get(id) ?? 0 } })),
      _count: { products: counts.get(category.id) ?? 0 },
    };
  }

  /** برندهای فروشگاه (برای فیلتر) */
  getBrands(tenantId: string) {
    return this.prisma.brand.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, slug: true },
    });
  }

  /**
   * گزینه‌های تسویه: روش‌های ارسال فعال + درصد مالیات فروشگاه.
   * storefront از این برای نمایش انتخاب ارسال و محاسبه‌ی پیش‌فاکتور استفاده می‌کند.
   */
  async getCheckoutOptions(tenantId: string) {
    const [methods, settings] = await Promise.all([
      this.prisma.shippingMethod.findMany({
        where: { tenantId, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          name: true,
          type: true,
          cost: true,
          freeAbove: true,
          description: true,
        },
      }),
      this.prisma.storeSettings.findUnique({
        where: { tenantId },
        select: { taxPercent: true, purchaseTermsEnabled: true, purchaseTermsText: true },
      }),
    ]);
    const [onlineGateways, torobpay, digipay, snappay, cardToCard, invoice] = await Promise.all([
      this.payments.onlineGateways(tenantId),
      this.torobpay.isEnabled(tenantId),
      this.digipay.isEnabled(tenantId),
      this.snappay.isEnabled(tenantId),
      this.cardToCard.isEnabled(tenantId),
      this.invoices.publicOptions(tenantId),
    ]);
    const onlineGateway = onlineGateways[0]?.gateway ?? null;
    return {
      // costLabel/payOnDelivery: پس‌کرایه «پس‌کرایه» نوشته شود نه «رایگان»
      shippingMethods: methods.map((m) => {
        const c = ShippingService.costLabel(m);
        return { ...m, costLabel: c.label, payOnDelivery: c.payOnDelivery };
      }),
      taxPercent: settings?.taxPercent ?? 0,
      purchaseTerms: {
        enabled: !!settings?.purchaseTermsEnabled && !!settings?.purchaseTermsText?.trim(),
        text: settings?.purchaseTermsEnabled ? settings.purchaseTermsText ?? '' : '',
      },
      // فاکتور رسمی: آیا گزینه‌ی «فاکتور رسمی می‌خواهم» در تسویه نمایش داده شود
      invoice,
      // درگاه‌های قابل انتخاب. ترب‌پی فقط وقتی نمایش داده شود که
      // GET /storefront/payment/torobpay/eligible?amount=… برای مبلغ نهایی true بدهد.
      // zarinpal: «پرداخت آنلاین فعال است» (نام قدیمی، با هر درگاهی true می‌شود)
      // gateway: نام درگاه آنلاین فعال (ZARINPAL | ZIBAL) برای برچسب دکمه
      payment: {
        zarinpal: !!onlineGateway,
        // درگاه پیش‌فرض (سازگاری با ویترین‌های قبلی که فقط یک درگاه می‌شناسند)
        gateway: onlineGateway,
        onlineMinAmount: onlineGateways[0]?.minAmount ?? null,
        onlineMaxAmount: onlineGateways[0]?.maxAmount ?? null,
        // همه‌ی درگاه‌های آنلاین فعال، پیش‌فرض اول: [{ gateway, label, isDefault, minAmount, maxAmount }]
        // مشتری یکی را انتخاب و در POST /storefront/orders با فیلد gateway می‌فرستد.
        // حد مبلغ (تومان، فعلاً پی‌اکسا): گزینه‌ی خارج از بازه برای مبلغ نهایی پنهان شود.
        gateways: onlineGateways,
        torobpay,
        torobpayMinAmount: 20_000,
        // دیجی‌پی: نیاز به eligible ندارد؛ صفحه‌ی خودش گزینه‌ها را نشان می‌دهد
        digipay,
        // اسنپ‌پی: فقط وقتی نمایش داده شود که GET /storefront/payment/snappay/eligible?amount=…
        // برای مبلغ نهایی eligible=true بدهد؛ عنوان/توضیح همان پاسخ بدون تغییر نشان داده شود
        snappay,
        // کارت‌به‌کارت: شماره کارت بعد از ثبت سفارش در صفحه‌ی پرداخت نشان داده می‌شود (نه اینجا)
        cardToCard,
      },
    };
  }

  /**
   * اعتبارسنجی کد تخفیف برای نمایش زنده‌ی مبلغ تخفیف در صفحه‌ی تسویه.
   * مبلغ نهایی هنگام ثبت سفارش دوباره سمت سرور محاسبه می‌شود.
   */
  async validateCoupon(
    tenantId: string,
    code: string,
    subtotal: number,
    customerId?: string | null,
  ) {
    const { coupon, discount } = await this.coupons.validateAndCompute(
      tenantId,
      code,
      subtotal,
      customerId,
    );
    return { code: coupon.code, discount };
  }

  /** لیست محصولات فعال با فیلتر و مرتب‌سازی */
  async listProducts(
    tenantId: string,
    params: {
      categorySlug?: string;
      search?: string;
      brandSlug?: string;
      minPrice?: number;
      maxPrice?: number;
      inStock?: boolean;
      onSale?: boolean;
      sort?: 'newest' | 'price_asc' | 'price_desc' | 'discount';
      /** سقف تعداد خروجی (بلوک‌های صفحه‌ی اصلی) */
      limit?: number;
    },
  ) {
    const limit =
      params.limit && Number.isInteger(params.limit) && params.limit > 0 ? Math.min(params.limit, 60) : undefined;
    // وقتی فیلتر/مرتب‌سازی بعد از کوئری لازم نیست، همان دیتابیس محدود کند
    const limitInDb =
      limit != null && params.minPrice == null && params.maxPrice == null && !params.onSale &&
      (!params.sort || params.sort === 'newest');
    // دسته‌ی والد = کالاهای خودش + همه‌ی زیردسته‌هایش
    let categoryIds: string[] | undefined;
    if (params.categorySlug) {
      const all = await this.categoryRows(tenantId);
      const root = all.find((c) => c.slug === params.categorySlug);
      categoryIds = root ? StorefrontService.subtreeIds(all, root.id) : [];
    }

    // فیلتر و مرتب‌سازی قیمت بعد از اعمال رویداد فروش (در JS) انجام می‌شود،
    // چون قیمت نمایشی ممکن است با ستون price دیتابیس فرق داشته باشد.
    const rows = await this.prisma.product.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        deletedAt: null,
        ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
        ...(params.brandSlug ? { brand: { slug: params.brandSlug } } : {}),
        ...(params.search
          ? { title: { contains: params.search, mode: 'insensitive' } }
          : {}),
        ...(params.inStock
          ? { OR: [{ stock: { gt: 0 } }, { isDigital: true }] }
          : {}),
      },
      select: StorefrontService.productCardSelect,
      orderBy: { createdAt: 'desc' },
      ...(limitInDb ? { take: limit } : {}),
    });

    let list = await this.cards(tenantId, rows);
    if (params.minPrice != null)
      list = list.filter((p) => Number(p.price) >= params.minPrice!);
    if (params.maxPrice != null)
      list = list.filter((p) => Number(p.price) <= params.maxPrice!);
    const pct = (p: { price: string; compareAtPrice: string | null }) =>
      p.compareAtPrice && Number(p.compareAtPrice) > Number(p.price)
        ? 1 - Number(p.price) / Number(p.compareAtPrice)
        : 0;
    // «شگفت‌انگیزها»: تخفیف دستی یا رویداد فروش
    if (params.onSale) list = list.filter((p) => pct(p) > 0);
    if (params.sort === 'price_asc')
      list.sort((a, b) => Number(a.price) - Number(b.price));
    else if (params.sort === 'price_desc')
      list.sort((a, b) => Number(b.price) - Number(a.price));
    else if (params.sort === 'discount')
      list.sort((a, b) => pct(b) - pct(a));
    return limit != null ? list.slice(0, limit) : list;
  }

  /**
   * محصولات مشابه/نزدیک به عبارت جستجو.
   * عبارت به واژه‌ها شکسته می‌شود و در عنوان، توضیح، نام دسته و نام برند
   * جستجوی گسترده (OR) انجام می‌شود؛ سپس نتایج بر اساس میزان تطابق با
   * عنوان رتبه‌بندی و محدود می‌شوند. برای پیشنهاد هنگام نتیجه‌ی کم/خالی.
   */
  async suggestProducts(tenantId: string, search: string, limit = 8) {
    const term = (search || '').trim();
    if (!term) return [];

    // واژه‌ها (توکن‌ها)؛ توکن‌های خیلی کوتاه حذف می‌شوند مگر اینکه تنها توکن باشند
    const all = term.split(/\s+/).filter(Boolean);
    let tokens = all.filter((t) => t.length >= 2);
    if (tokens.length === 0) tokens = all;
    tokens = tokens.slice(0, 6);

    const ci = (value: string) => ({
      contains: value,
      mode: 'insensitive' as const,
    });

    const or: any[] = [];
    for (const tk of tokens) {
      or.push({ title: ci(tk) });
      or.push({ shortDescription: ci(tk) });
      or.push({ description: ci(tk) });
      or.push({ category: { name: ci(tk) } });
      or.push({ brand: { name: ci(tk) } });
    }

    const candidates = await this.prisma.product.findMany({
      where: { tenantId, status: 'ACTIVE', deletedAt: null, OR: or },
      select: { ...StorefrontService.productCardSelect, title: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

    // رتبه‌بندی: تعداد توکن‌های موجود در عنوان + پاداش تطابق کامل عبارت
    const lowTokens = tokens.map((t) => t.toLowerCase());
    const lowTerm = term.toLowerCase();
    const scored = candidates.map((p) => {
      const title = p.title.toLowerCase();
      let score = lowTokens.reduce(
        (s, tk) => (title.includes(tk) ? s + 1 : s),
        0,
      );
      if (title.includes(lowTerm)) score += 2;
      return { p, score };
    });
    scored.sort((a, b) => b.score - a.score);

    return this.cards(
      tenantId,
      scored.slice(0, limit).map((s) => s.p),
    );
  }

  /** انتخاب فیلدهای کارت محصول (مشترک) */
  private static productCardSelect = {
    id: true,
    title: true,
    slug: true,
    price: true,
    compareAtPrice: true,
    stock: true,
    // نشان «فایلی/دانلودی» روی کارت و موجودی همیشگی
    isDigital: true,
    // نام برند (نمایش اختیاری روی کارت)
    brand: { select: { name: true } },
    // ساخت سفارشی و قیمت با تماس (در cards() به مقدار مؤثر تبدیل می‌شوند)
    customOrder: true,
    priceOnRequest: true,
    // برای تشخیص محدوده‌ی رویداد فروش (در خروجی حذف می‌شوند)
    categoryId: true,
    brandId: true,
    // قیمت تنوع‌ها برای «از ارزان‌ترین» (در decorate مصرف و از خروجی حذف می‌شود)
    variants: { where: { isActive: true }, select: { price: true } },
    // دو تصویر: قالب بوتیک با هاور، تصویر دوم را نشان می‌دهد
    images: {
      orderBy: { sortOrder: 'asc' as const },
      take: 2,
      select: { url: true },
    },
    _count: { select: { variants: { where: { isActive: true } } } },
  };

  /**
   * داده‌ی تجمیعی صفحه‌ی اصلی در یک درخواست:
   * دسته‌بندی‌های اصلی (با عکس و تعداد محصول)، محصولات تخفیف‌دار، و جدیدترین‌ها.
   */
  /**
   * تعداد «جدیدترین‌ها»ی صفحه‌ی اصلی: تنظیم فروشنده، وگرنه دو ردیف کامل
   * طبق تعداد ستون دسکتاپ (قبلاً همیشه ۸ بود و در مگامارکت ۵ ستونه ردیف
   * دوم نیمه‌کاره می‌ماند).
   */
  private async homeProductCount(tenantId: string) {
    const t = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { themeSettings: true } });
    const s = normalizeThemeSettings(t?.themeSettings);
    if (s.sectionProductCount) return s.sectionProductCount;
    const cols = s.gridDesktop ?? (s.layout === 'megamarket' ? 5 : 4);
    // کاتالوگ ستون کناری دارد: پیش‌فرض ۱۰ کالا (هم‌خوان با LAYOUT_DEFAULTS فروشگاه)
    if (s.layout === 'catalog' && !s.gridDesktop) return 10;
    return cols * 2;
  }

  async getHome(tenantId: string) {
    const now = new Date();
    const [slidesRaw, sliderRow, categories, discounted, newestRaw, rawSections] =
      await Promise.all([
        this.prisma.slide.findMany({
          where: {
            tenantId,
            isActive: true,
            // زمان‌بندی: خارج از بازه‌ی شروع/پایان نمایش داده نمی‌شود
            AND: [
              { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
              { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
            ],
          },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            imageUrl: true,
            mobileImageUrl: true,
            altText: true,
            title: true,
            subtitle: true,
            link: true,
            ctaText: true,
            openInNewTab: true,
            textPosition: true,
            textTone: true,
            overlay: true,
          },
        }),
        this.prisma.tenant.findUnique({
          where: { id: tenantId },
          select: { sliderSettings: true },
        }),
        this.prisma.category.findMany({
          where: { tenantId, parentId: null },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, name: true, slug: true, imageUrl: true },
        }),
        // تخفیف دستی کالا + رویداد فروش فعال
        this.discountedProducts(tenantId),
        this.prisma.product.findMany({
          where: { tenantId, status: 'ACTIVE', deletedAt: null },
          select: StorefrontService.productCardSelect,
          orderBy: { createdAt: 'desc' },
          take: await this.homeProductCount(tenantId),
        }),
        // بخش‌های قابل‌تعریف صفحه‌ی اصلی (categoryId=null → فقط صفحه‌ی اصلی)
        this.prisma.homeSection.findMany({
          where: { tenantId, isActive: true, categoryId: null },
          orderBy: { sortOrder: 'asc' },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        }),
      ]);

    const newest = await this.cards(tenantId, newestRaw);
    const sections = await this.enrichSections(tenantId, rawSections, discounted);

    // لینک اسلایدهای قدیمی ممکن است javascript: و … باشد؛ همین‌جا خنثی می‌شود
    const slides = slidesRaw.map((sl) => ({ ...sl, link: safeLink(sl.link) }));
    const sliderSettings = normalizeSliderSettings(sliderRow?.sliderSettings);

    const treeCounts = await this.treeProductCounts(tenantId);
    const categoriesWithCounts = categories.map((c) => ({ ...c, _count: { products: treeCounts.get(c.id) ?? 0 } }));

    return { slides, sliderSettings, categories: categoriesWithCounts, discounted, newest, sections };
  }

  /**
   * داده‌ی پویا را به بخش‌ها می‌افزاید (AMAZING→تخفیف‌ها، BEST_SELLERS→پرفروش‌ها،
   * CATEGORY_BOXES→محصولات هر دسته). بین صفحه‌ی اصلی و صفحه‌ی دسته مشترک است.
   */
  private enrichSections(
    tenantId: string,
    rawSections: any[],
    discounted: unknown[],
  ) {
    return Promise.all(
      rawSections.map(async (s) => {
        let data: unknown = null;
        if (s.type === 'AMAZING') {
          data = discounted;
        } else if (s.type === 'BEST_SELLERS') {
          data = await this.bestSellers(tenantId);
        } else if (s.type === 'CATEGORY_BOXES') {
          const slugs: string[] = Array.isArray((s.config as any)?.categorySlugs)
            ? (s.config as any).categorySlugs.slice(0, 4)
            : [];
          data = await Promise.all(
            slugs.map(async (slug) => {
              const category = await this.prisma.category.findFirst({
                where: { tenantId, slug },
                select: { id: true, name: true, slug: true },
              });
              if (!category) return null;
              const tree = StorefrontService.subtreeIds(await this.categoryRows(tenantId), category.id);
              const products = await this.prisma.product.findMany({
                where: {
                  tenantId,
                  status: 'ACTIVE',
                  deletedAt: null,
                  categoryId: { in: tree },
                },
                select: StorefrontService.productCardSelect,
                orderBy: { createdAt: 'desc' },
                take: 4,
              });
              return { category: { name: category.name, slug: category.slug }, products: await this.cards(tenantId, products) };
            }),
          ).then((boxes) => boxes.filter(Boolean));
        }
        return {
          id: s.id,
          type: s.type,
          title: s.title,
          config: s.config,
          items: s.items,
          data,
        };
      }),
    );
  }

  /** بخش‌های سفارشیِ فعالِ صفحه‌ی یک دسته (صفحه‌سازِ دسته). */
  async getCategorySections(tenantId: string, categorySlug: string) {
    const category = await this.prisma.category.findFirst({
      where: { tenantId, slug: categorySlug },
      select: { id: true },
    });
    if (!category) return [];

    const rawSections = await this.prisma.homeSection.findMany({
      where: { tenantId, categoryId: category.id, isActive: true },
      orderBy: { sortOrder: 'asc' },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (rawSections.length === 0) return [];

    const discounted = rawSections.some((s) => s.type === 'AMAZING')
      ? await this.discountedProducts(tenantId)
      : [];

    return this.enrichSections(tenantId, rawSections, discounted);
  }

  /** پرفروش‌ترین محصولات بر اساس مجموع تعداد در آیتم‌های سفارش */
  private async bestSellers(tenantId: string, limit = 12) {
    const grouped = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: { order: { tenantId, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: limit,
    });
    const ids = grouped
      .map((g) => g.productId)
      .filter((id): id is string => !!id);
    if (ids.length === 0) return [];
    const products = await this.prisma.product.findMany({
      where: { id: { in: ids }, tenantId, status: 'ACTIVE', deletedAt: null },
      select: StorefrontService.productCardSelect,
    });
    // حفظ ترتیب پرفروشی
    const byId = new Map(products.map((p) => [p.id, p]));
    const ordered = ids.map((id) => byId.get(id)).filter((p) => !!p);
    return this.cards(tenantId, ordered as typeof products);
  }

  /** جزئیات یک محصول با اسلاگ (به‌همراه خلاصه‌ی امتیاز) */
  async getProduct(tenantId: string, slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { tenantId, slug, status: 'ACTIVE' },
      include: {
        images: { orderBy: { sortOrder: 'asc' } },
        attributes: true,
        variants: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: {
            id: true,
            name: true,
            options: true,
            price: true,
            stock: true,
            imageUrl: true,
          },
        },
        category: { select: { name: true, slug: true } },
        brand: { select: { name: true } },
        // فقط مشخصات نمایشی فایل‌ها (نام، حجم) — هرگز storageKey
        files: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { fileName: true, size: true, mimeType: true },
        },
      },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');

    const rating = await this.prisma.review.aggregate({
      where: { productId: product.id, status: 'APPROVED' },
      _avg: { rating: true },
      _count: { rating: true },
    });

    // قیمت رویداد فروش روی محصول و تنوع‌ها (تنوعِ دارای قیمتِ خودش جدا)
    const priced = await this.pricing.detail(tenantId, product);
    const { categoryId, brandId, tenantId: _t, files, customOrder, customInstructions, leadTimeDays, priceOnRequest, ...rest } = priced as any;
    const catalog = await this.customOrders.catalog(tenantId);
    const isCustom = isCustomProduct({ customOrder }, catalog);
    const custom = {
      isCustom,
      priceOnRequest: isPriceOnRequest({ priceOnRequest }, catalog),
      ...(isCustom
        ? {
            customInstructions: customInstructions || catalog.customInstructions,
            leadTimeDays: leadTimeDays ?? catalog.customLeadDays,
            customMaxFiles: catalog.customMaxFiles,
          }
        : {}),
    };
    const digital = product.isDigital
      ? {
          stock: DIGITAL_STOCK,
          variants: (rest.variants ?? []).map((v: any) => ({ ...v, stock: DIGITAL_STOCK })),
          digitalFiles: (files ?? []).map((f: { fileName: string; size: number; mimeType: string }) => ({
            name: f.fileName,
            size: f.size,
            ext: (f.fileName.split('.').pop() ?? '').toLowerCase(),
          })),
        }
      : { digitalFiles: [] };
    return {
      ...rest,
      description: sanitizeProductDescription(String(rest.description ?? '')),
      ...digital,
      ...custom,
      ratingAvg: rating._avg.rating ?? 0,
      ratingCount: rating._count.rating,
    };
  }

  /**
   * محصولات مرتبط با یک محصول (برای نمایش در صفحه‌ی جزئیات).
   * اولویت: هم‌دسته ← هم‌برند ← جدیدترین محصولات دیگر؛ بدون تکرار و بدون خود محصول.
   */
  async getRelatedProducts(tenantId: string, slug: string, limit = 8) {
    const current = await this.prisma.product.findFirst({
      where: { tenantId, slug, status: 'ACTIVE' },
      select: { id: true, categoryId: true, brandId: true },
    });
    if (!current) return [];

    const picked = new Map<string, any>();
    const add = (items: { id: string }[]) => {
      for (const it of items) {
        if (picked.size >= limit) break;
        picked.set(it.id, it);
      }
    };

    const fetch = (where: Record<string, unknown>) =>
      this.prisma.product.findMany({
        where: {
          tenantId,
          status: 'ACTIVE',
          deletedAt: null,
          id: { not: current.id },
          ...where,
        },
        select: StorefrontService.productCardSelect,
        orderBy: { createdAt: 'desc' },
        take: limit,
      });

    // اولویت ۱: هم‌دسته
    if (current.categoryId) add(await fetch({ categoryId: current.categoryId }));
    // اولویت ۲: هم‌برند
    if (picked.size < limit && current.brandId)
      add(await fetch({ brandId: current.brandId }));
    // تکمیل: جدیدترین محصولات دیگر
    if (picked.size < limit) add(await fetch({}));

    return this.cards(tenantId, Array.from(picked.values()).slice(0, limit));
  }

  /**
   * ثبت درخواست «خبرم کن وقتی موجود شد» برای یک محصول.
   * حداقل یکی از ایمیل/تلفن لازم است. درخواست تکراریِ هنوز اطلاع‌داده‌نشده دوباره ثبت نمی‌شود.
   */
  async requestStockNotification(
    tenantId: string,
    slug: string,
    data: { email?: string; phone?: string; customerId?: string },
  ) {
    const email = data.email?.trim() || null;
    const phone = data.phone?.trim() || null;
    if (!email && !phone) {
      throw new BadRequestException('ایمیل یا شماره تماس لازم است');
    }

    const product = await this.prisma.product.findFirst({
      where: { tenantId, slug, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');

    // جلوگیری از ثبت تکراری: همان مخاطب که هنوز اطلاع داده نشده
    const existing = await this.prisma.stockNotification.findFirst({
      where: {
        tenantId,
        productId: product.id,
        notifiedAt: null,
        ...(email ? { email } : { phone }),
      },
      select: { id: true },
    });
    if (existing) return { ok: true, alreadyRegistered: true };

    await this.prisma.stockNotification.create({
      data: {
        tenantId,
        productId: product.id,
        customerId: data.customerId ?? null,
        email,
        phone,
      },
    });
    return { ok: true, alreadyRegistered: false };
  }

  /** نظرات تأییدشده‌ی یک محصول + خلاصه‌ی امتیاز */
  async getProductReviews(tenantId: string, slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { tenantId, slug },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');

    const [reviews, agg] = await Promise.all([
      this.prisma.review.findMany({
        where: { productId: product.id, status: 'APPROVED' },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          rating: true,
          comment: true,
          createdAt: true,
          customer: { select: { fullName: true } },
        },
      }),
      this.prisma.review.aggregate({
        where: { productId: product.id, status: 'APPROVED' },
        _avg: { rating: true },
        _count: { rating: true },
      }),
    ]);

    return {
      items: reviews.map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
        authorName: r.customer.fullName ?? 'کاربر',
      })),
      ratingAvg: agg._avg.rating ?? 0,
      ratingCount: agg._count.rating,
    };
  }

  /**
   * ثبت/به‌روزرسانی نظر مشتری برای یک محصول.
   * هر مشتری برای هر محصول فقط یک نظر دارد (upsert).
   */
  async createReview(
    tenantId: string,
    customerId: string,
    slug: string,
    dto: { rating: number; comment?: string },
  ) {
    const product = await this.prisma.product.findFirst({
      where: { tenantId, slug, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');

    // اگر فروشگاه «تأیید نظرات» را فعال کرده، نظر در حالت انتظار ثبت می‌شود
    const settings = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { reviewsNeedApproval: true },
    });
    const status = settings?.reviewsNeedApproval ? 'PENDING' : 'APPROVED';

    return this.prisma.review.upsert({
      where: {
        productId_customerId: { productId: product.id, customerId },
      },
      create: {
        tenantId,
        productId: product.id,
        customerId,
        rating: dto.rating,
        comment: dto.comment?.trim() || null,
        status,
      },
      update: {
        rating: dto.rating,
        comment: dto.comment?.trim() || null,
        status,
      },
      select: { id: true, rating: true, comment: true, createdAt: true, status: true },
    });
  }

  /** موجودی و تاریخچه‌ی امتیاز مشتری */
  getLoyalty(tenantId: string, customerId: string) {
    return this.loyalty.getCustomerPoints(tenantId, customerId);
  }

  // ───────────── لیست علاقه‌مندی ─────────────

  /** محصولات لیست علاقه‌مندی مشتری (کارت محصول) */
  async getWishlist(tenantId: string, customerId: string) {
    const rows = await this.prisma.wishlist.findMany({
      where: { tenantId, customerId, product: { status: 'ACTIVE' } },
      orderBy: { createdAt: 'desc' },
      select: { product: { select: StorefrontService.productCardSelect } },
    });
    return this.cards(
      tenantId,
      rows.map((r) => r.product),
    );
  }

  /** فقط شناسه‌ی محصولات علاقه‌مندی (برای علامت‌گذاری قلب‌ها در UI) */
  async getWishlistIds(tenantId: string, customerId: string) {
    const rows = await this.prisma.wishlist.findMany({
      where: { tenantId, customerId },
      select: { productId: true },
    });
    return rows.map((r) => r.productId);
  }

  /** افزودن محصول به علاقه‌مندی (idempotent) */
  async addToWishlist(tenantId: string, customerId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');
    await this.prisma.wishlist.upsert({
      where: { customerId_productId: { customerId, productId } },
      create: { tenantId, customerId, productId },
      update: {},
    });
    return { ok: true };
  }

  /** حذف محصول از علاقه‌مندی */
  async removeFromWishlist(
    tenantId: string,
    customerId: string,
    productId: string,
  ) {
    await this.prisma.wishlist.deleteMany({
      where: { tenantId, customerId, productId },
    });
    return { ok: true };
  }

  /** پرسش‌های منتشرشده‌ی یک محصول */
  async getProductQuestions(tenantId: string, slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { tenantId, slug },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');
    return this.prisma.productQuestion.findMany({
      where: { productId: product.id, isPublished: true },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        authorName: true,
        question: true,
        answer: true,
        answeredAt: true,
        createdAt: true,
      },
    });
  }

  /** ثبت پرسش جدید (فقط مشتری وارد‌شده) */
  async createQuestion(
    tenantId: string,
    customerId: string,
    slug: string,
    question: string,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { tenantId, slug, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('محصول پیدا نشد');
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { fullName: true },
    });
    return this.prisma.productQuestion.create({
      data: {
        tenantId,
        productId: product.id,
        customerId,
        authorName: customer?.fullName || 'کاربر',
        question: question.trim(),
      },
      select: { id: true, question: true, createdAt: true },
    });
  }

  // ───────────── رویداد فروش و قیمت لحظه‌ای سبد ─────────────

  /** رویدادهای فروش در حال اجرا (نوار شمارش معکوس و بنر) */
  activeCampaigns(tenantId: string) {
    return this.pricing.publicActive(tenantId);
  }

  /**
   * قیمت لحظه‌ای اقلام سبد. سبد در localStorage قیمت لحظه‌ی افزودن را نگه
   * می‌دارد؛ با شروع/پایان رویداد یا تغییر قیمت، صفحه‌ی سبد و تسویه از این
   * endpoint قیمت درست را می‌گیرند. couponBase = جمع اقلامی که کد تخفیف
   * رویشان مجاز است (برای اعتبارسنجی زنده‌ی کوپن).
   */
  async quoteCart(
    tenantId: string,
    items: { productId: string; variantId?: string | null; quantity?: number }[],
  ) {
    const list = (Array.isArray(items) ? items : []).slice(0, 100);
    const ids = Array.from(new Set(list.map((i) => String(i.productId))));
    const vids = list.map((i) => i.variantId).filter((v): v is string => !!v);
    const [products, variants, campaigns] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: ids }, tenantId, status: 'ACTIVE', deletedAt: null },
        select: {
          id: true,
          title: true,
          price: true,
          compareAtPrice: true,
          stock: true,
          isDigital: true,
          customOrder: true,
          priceOnRequest: true,
          categoryId: true,
          brandId: true,
        },
      }),
      vids.length
        ? this.prisma.productVariant.findMany({
            where: { id: { in: vids }, product: { tenantId } },
            select: { id: true, productId: true, price: true, stock: true, isActive: true },
          })
        : Promise.resolve(
            [] as {
              id: string;
              productId: string;
              price: Prisma.Decimal | null;
              stock: number;
              isActive: boolean;
            }[],
          ),
      this.pricing.active(tenantId),
    ]);

    let couponBase = 0;
    const catalog = await this.customOrders.catalog(tenantId);
    const lines = list.map((i) => {
      const p = products.find((x) => x.id === i.productId);
      const qty = Math.max(1, Math.floor(Number(i.quantity) || 1));
      // «قیمت با تماس» قابل خرید آنلاین نیست
      if (!p || isPriceOnRequest(p, catalog)) {
        return { productId: i.productId, variantId: i.variantId ?? null, available: false };
      }
      const v = i.variantId
        ? variants.find((x) => x.id === i.variantId && x.productId === p.id)
        : undefined;
      if (i.variantId && (!v || !v.isActive)) {
        return { productId: p.id, variantId: i.variantId, available: false };
      }
      const u = this.pricing.unit(campaigns, p, v ? v.price : undefined);
      const stock = p.isDigital ? DIGITAL_STOCK : v ? v.stock : p.stock;
      if (!u.campaign || u.campaign.allowCoupons) couponBase += u.price * qty;
      return {
        productId: p.id,
        variantId: v?.id ?? null,
        isDigital: p.isDigital,
        isCustom: isCustomProduct(p, catalog),
        available: stock > 0,
        stock,
        /** موجودی برای تعداد درخواستی کافی است؟ (سبد تعداد را تا stock پایین می‌آورد) */
        enough: stock >= qty,
        price: u.price,
        compareAtPrice: u.compareAtPrice,
        campaign: u.campaign
          ? { id: u.campaign.id, label: u.campaign.label, allowCoupons: u.campaign.allowCoupons }
          : null,
      };
    });
    // سبدی که فقط کالای فایلی دارد → تسویه بدون آدرس و روش ارسال
    const known = lines.filter((l) => 'isDigital' in l) as { isDigital: boolean }[];
    const requiresShipping = !known.length || known.some((l) => !l.isDigital);
    return { lines, couponBase, requiresShipping };
  }

  /** صفحات منتشرشده‌ی فروشگاه (برای فوتر) */
  getPages(tenantId: string) {
    return this.prisma.page.findMany({
      where: { tenantId, isPublished: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      select: { slug: true, title: true },
    });
  }

  /** یک صفحه‌ی محتوای منتشرشده با اسلاگ */
  async getPage(tenantId: string, slug: string) {
    const page = await this.prisma.page.findFirst({
      where: { tenantId, slug, isPublished: true },
      select: {
        slug: true,
        title: true,
        body: true,
        updatedAt: true,
        metaTitle: true,
        metaDescription: true,
        noindex: true,
      },
    });
    if (!page) throw new NotFoundException('صفحه پیدا نشد');
    return page;
  }

  /**
   * ثبت سفارش از سمت مشتری.
   * قیمت‌ها از دیتابیس خوانده می‌شوند (نه از کلاینت) تا دستکاری ممکن نباشد.
   */
  /** وضعیت پرداخت سفارش (برای polling صفحه‌ی نتیجه) — بدون داده‌ی شخصی */
  async paymentStatus(tenantId: string, orderId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(orderId ?? '')) {
      throw new BadRequestException('شناسه‌ی سفارش نامعتبر است');
    }
    const o = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      select: {
        id: true,
        orderNumber: true,
        paymentStatus: true,
        paymentRefId: true,
        totalAmount: true,
        hasCustom: true,
        tenantId: true,
      },
    });
    if (!o) throw new NotFoundException('سفارش پیدا نشد');
    return {
      orderNumber: o.orderNumber,
      // مبلغ برای رویداد purchase گوگل (بدون داده‌ی شخصی)
      total: Number(o.totalAmount),
      // PENDING = هنوز در حال بررسی، SUCCESS = پرداخت شد، بقیه = ناموفق
      status:
        o.paymentStatus === 'SUCCESS'
          ? 'ok'
          : o.paymentStatus === 'PENDING'
            ? 'pending'
            : 'failed',
      ref: o.paymentStatus === 'SUCCESS' ? o.paymentRefId : null,
      receiptUrl:
        o.paymentStatus === 'SUCCESS' ? this.invoices.receiptUrl(o.id) : null,
      // کالای فایلی: صفحه‌ی دانلود (فقط بعد از پرداخت موفق)
      downloadsUrl:
        o.paymentStatus === 'SUCCESS' && (await this.digital.orderHasDigital(o.id))
          ? this.digital.downloadsPageUrl(o.id)
          : null,
      // ساخت سفارشی: صفحه‌ی آپلود طرح
      customUploadUrl:
        o.paymentStatus === 'SUCCESS' && o.hasCustom ? await this.customOrders.uploadPageUrl(o) : null,
    };
  }

  async createOrder(
    tenantId: string,
    dto: CreateStorefrontOrderDto,
    authCustomerId?: string | null,
  ) {
    if (!dto.items?.length) {
      throw new BadRequestException('سبد خرید خالی است');
    }
    // شرایط خرید داخل تراکنش نهایی و با قفل Serializable خوانده می‌شود؛
    // بنابراین تغییر هم‌زمان تنظیمات فروشگاه نمی‌تواند snapshot قدیمی بسازد.
    // درخواست فاکتور رسمی قبل از هر نوشتنی اعتبارسنجی می‌شود
    const invoiceRequest = await this.invoices.checkoutRequest(tenantId, dto.invoice);

    // محصولات را از DB بخوان و قیمت واقعی را محاسبه کن
    const productIds = dto.items.map((i) => i.productId);
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, tenantId, status: 'ACTIVE', deletedAt: null },
    });
    // رویدادهای فروش فعال: قیمت واحد هر قلم سمت سرور با همان منطق نمایش
    const campaigns = await this.pricing.active(tenantId);
    const catalog = await this.customOrders.catalog(tenantId);
    const blocked = products.find((p) => isPriceOnRequest(p, catalog));
    if (blocked) {
      throw new BadRequestException(
        `قیمت «${blocked.title}» با تماس مشخص می‌شود؛ برای خرید آن با فروشگاه تماس بگیرید`,
      );
    }

    // تنوع‌های انتخاب‌شده (در صورت وجود) را یک‌جا بخوان
    const variantIds = dto.items
      .map((i) => i.variantId)
      .filter((v): v is string => !!v);
    const variants = variantIds.length
      ? await this.prisma.productVariant.findMany({
          where: { id: { in: variantIds }, product: { tenantId } },
        })
      : [];

    const lineItems = dto.items.map((item) => {
      const product = products.find((p) => p.id === item.productId);
      if (!product) {
        throw new BadRequestException(`محصول ${item.productId} یافت نشد`);
      }

      // اقلام دارای تنوع: قیمت و موجودی از سطح variant خوانده می‌شود
      if (item.variantId) {
        const variant = variants.find(
          (v) => v.id === item.variantId && v.productId === product.id,
        );
        if (!variant || !variant.isActive) {
          throw new BadRequestException(
            `تنوع انتخاب‌شده برای «${product.title}» معتبر نیست`,
          );
        }
        if (!product.isDigital && variant.stock < item.quantity) {
          throw outOfStock(`${product.title} - ${variant.name}`, product.id, variant.id, variant.stock);
        }
        const u = this.pricing.unit(campaigns, product, variant.price);
        return {
          isCustom: isCustomProduct(product, catalog),
          productId: product.id,
          variantId: variant.id,
          variantName: variant.name,
          quantity: item.quantity,
          unitPrice: u.price,
          listPrice: u.listPrice,
          // بهای تمام‌شده‌ی لحظه‌ی سفارش (snapshot برای سود ناخالص)؛ تنوع، سپس محصول
          unitCost: variant.costPrice ?? product.costPrice ?? null,
          campaignId: u.campaign?.id ?? null,
          couponEligible: !u.campaign || u.campaign.allowCoupons,
        };
      }

      // اقلام بدون تنوع: مثل قبل، موجودی و قیمت در سطح محصول
      if (!product.isDigital && product.stock < item.quantity) {
        throw outOfStock(product.title, product.id, null, product.stock);
      }
      const u = this.pricing.unit(campaigns, product);
      return {
        isCustom: isCustomProduct(product, catalog),
        productId: product.id,
        variantId: null as string | null,
        variantName: null as string | null,
        quantity: item.quantity,
        unitPrice: u.price,
        listPrice: u.listPrice,
        unitCost: product.costPrice ?? null,
        campaignId: u.campaign?.id ?? null,
        couponEligible: !u.campaign || u.campaign.allowCoupons,
      };
    });

    // جمع کالاها (subtotal) — مبنای محاسبه‌ی مالیات و ارسال
    const subtotal = lineItems.reduce(
      (sum, li) => sum + Number(li.unitPrice) * li.quantity,
      0,
    );

    // سفارش فقط-فایلی ارسال ندارد: روش ارسال و آدرس نادیده گرفته می‌شود
    const requiresShipping = dto.items.some(
      (i) => !products.find((p) => p.id === i.productId)?.isDigital,
    );

    // روش ارسال (در صورت انتخاب): هزینه از DB خوانده می‌شود نه از کلاینت
    let shippingCost = 0;
    let shippingMethodId: string | null = null;
    let shippingMethodName: string | null = null;
    let shippingOnDelivery = false;
    if (requiresShipping && dto.shippingMethodId) {
      const method = await this.prisma.shippingMethod.findFirst({
        where: { id: dto.shippingMethodId, tenantId, isActive: true },
      });
      if (!method) {
        throw new BadRequestException('روش ارسال انتخاب‌شده معتبر نیست');
      }
      shippingCost = ShippingService.resolveCost(method, subtotal);
      shippingMethodId = method.id;
      shippingMethodName = method.name;
      shippingOnDelivery = method.type === 'ON_DELIVERY';
    }

    // کد تخفیف (در صورت وجود): اعتبارسنجی و محاسبه سمت سرور
    let discountAmount = 0;
    let couponCode: string | null = null;
    let couponId: string | null = null;
    if (dto.couponCode) {
      // کالاهای رویدادی که «کد تخفیف هم‌زمان» را بسته‌اند در پایه‌ی کوپن نیستند
      const couponBase = lineItems
        .filter((li) => li.couponEligible)
        .reduce((sum, li) => sum + Number(li.unitPrice) * li.quantity, 0);
      if (couponBase <= 0) {
        throw new BadRequestException(
          'کد تخفیف روی کالاهای رویداد فروش فعلی قابل استفاده نیست',
        );
      }
      const result = await this.coupons.validateAndCompute(
        tenantId,
        dto.couponCode,
        couponBase,
        authCustomerId,
      );
      discountAmount = result.discount;
      couponCode = result.coupon.code;
      couponId = result.coupon.id;
    }

    // پایه‌ی مشمول مالیات = جمع کالاها منهای تخفیف کوپن
    const taxableBase = Math.max(0, subtotal - discountAmount);

    // مالیات بر ارزش افزوده (درصد از تنظیمات فروشگاه)
    const settings = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
      select: { taxPercent: true },
    });
    const taxPercent = settings?.taxPercent ?? 0;
    const taxAmount = Math.round((taxableBase * taxPercent) / 100);

    // مبلغ قبل از کسر امتیاز: (کالاها − تخفیف) + مالیات + ارسال
    const totalAmount = taxableBase + taxAmount + shippingCost;

    // درگاه انتخابی و آدرس ساخت‌یافته (ترب‌پی استان/شهر/کدپستی را اجباری می‌خواهد)
    const toEn = (v?: string) =>
      (v ?? '')
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
        .replace(/[\s-]/g, '');
    const postalCode = dto.postalCode ? toEn(dto.postalCode) : undefined;
    const useTorobPay = dto.gateway === TOROBPAY;
    if (useTorobPay) {
      TorobPayService.validateCheckout({ ...dto, postalCode });
    }
    const useDigiPay = dto.gateway === DIGIPAY;
    if (useDigiPay) {
      DigiPayService.validateCheckout(dto);
      if (!(await this.digipay.isEnabled(tenantId))) {
        throw new BadRequestException('پرداخت با دیجی‌پی برای این فروشگاه فعال نیست');
      }
    }
    const useSnappPay = dto.gateway === SNAPPPAY;
    if (useSnappPay) {
      SnappPayService.validateCheckout(dto);
      if (!(await this.snappay.isEnabled(tenantId))) {
        throw new BadRequestException('پرداخت با اسنپ‌پی برای این فروشگاه فعال نیست');
      }
    }
    const useCardToCard = dto.gateway === CARD_TO_CARD;
    if (useCardToCard && !(await this.cardToCard.isEnabled(tenantId))) {
      throw new BadRequestException('پرداخت کارت‌به‌کارت برای این فروشگاه فعال نیست');
    }
    // درگاه آنلاین انتخاب‌شده (زرین‌پال/زیبال/پی‌اکسا): باید برای این فروشگاه فعال باشد.
    const onlineChoice = isPaymentGateway(dto.gateway) ? dto.gateway : null;
    if (onlineChoice && !(await this.payments.isGatewayEnabled(tenantId, onlineChoice))) {
      throw new BadRequestException('درگاه انتخاب‌شده برای این فروشگاه فعال نیست؛ درگاه دیگری انتخاب کنید');
    }
    // ارسال فیزیکی: آدرس کامل و کدپستی اجباری است (سمت سرور هم)؛ موقعیت روی نقشه فعلاً اختیاری
    const shipAddr = requiresShipping
      ? normalizeAddress({
          recipientName: dto.fullName,
          recipientPhone: dto.phone,
          province: dto.province,
          city: dto.city,
          postalCode: dto.postalCode,
          address: dto.address,
          lat: dto.lat,
          lng: dto.lng,
        })
      : null;
    const addressJson = shipAddr
      ? {
          text: shipAddr.address,
          province: shipAddr.province,
          city: shipAddr.city,
          postalCode: shipAddr.postalCode,
          ...(shipAddr.lat != null && shipAddr.lng != null ? { lat: shipAddr.lat, lng: shipAddr.lng } : {}),
        }
      : dto.address || dto.province || dto.city || postalCode
        ? {
            text: dto.address ?? '',
            ...(dto.province ? { province: dto.province.trim() } : {}),
            ...(dto.city ? { city: dto.city.trim() } : {}),
            ...(postalCode ? { postalCode } : {}),
          }
        : undefined;

    // مشتری: بر اساس شماره تلفن upsert
    const customer = await this.prisma.customer.upsert({
      where: { tenantId_phone: { tenantId, phone: dto.phone } },
      create: {
        tenantId,
        phone: dto.phone,
        fullName: dto.fullName,
        address: addressJson,
      },
      update: {
        fullName: dto.fullName,
        address: addressJson,
      },
    });

    // آیا پرداخت آنلاین فعال است؟ اگر بله، موجودی هنگام ثبت سفارش کم نمی‌شود
    // و فقط بعد از پرداخت موفق (در verify) کسر می‌شود تا با پرداخت‌های ناتمام
    // موجودی نشت نکند. برای پرداخت‌در‌محل، همان لحظه‌ی ثبت کسر می‌شود.
    // ترب‌پی همیشه آنلاین است؛ در غیر این صورت زرین‌پال (اگر فعال باشد)
    const online =
      useTorobPay || useDigiPay || useSnappPay || useCardToCard || (await this.payments.zarinpalEnabled(tenantId));
    // موجودی همین حالا رزرو می‌شود، جز ترب‌پی که هنگام تأیید رزرو می‌کند
    const reserveNow = !useTorobPay;

    // خرج‌کردن امتیاز: فقط برای مشتری وارد‌شده‌ای که خودِ همین سفارش را ثبت می‌کند.
    // ۱ امتیاز = ۱ تومان تخفیف. سقف = موجودی امتیاز و مبلغ سفارش.
    let pointsUsed = 0;
    if (
      dto.usePoints &&
      dto.usePoints > 0 &&
      authCustomerId &&
      authCustomerId === customer.id
    ) {
      const fresh = await this.prisma.customer.findUnique({
        where: { id: customer.id },
        select: { loyaltyPoints: true },
      });
      pointsUsed = Math.max(
        0,
        Math.min(dto.usePoints, fresh?.loyaltyPoints ?? 0, totalAmount),
      );
    }
    const finalTotal = totalAmount - pointsUsed;

    // درگاهِ آنلاینِ انتخاب‌شده: مبلغ نهایی (بعد از امتیاز) باید در بازه‌ی مجاز آن باشد
    // (پی‌اکسا ۵۰ هزار تا ۵۰ میلیون تومان). مشتری بدون انتخاب (ویترین قدیمی) رد نمی‌شود.
    if (onlineChoice && !(await this.payments.gatewayAmountOk(tenantId, onlineChoice, finalTotal))) {
      throw new BadRequestException(
        'این درگاه برای مبلغ این سفارش در دسترس نیست؛ درگاه پرداخت دیگری انتخاب کنید',
      );
    }

    // اسنپ‌پی: صلاحیت روی مبلغ نهایی (بعد از امتیاز) بررسی می‌شود
    if (useSnappPay) {
      const elig = await this.snappay.eligible(tenantId, finalTotal);
      if (!elig.eligible) {
        throw new BadRequestException(
          'پرداخت با اسنپ‌پی برای این سفارش در دسترس نیست؛ روش پرداخت دیگری انتخاب کنید',
        );
      }
    }

    // ترب‌پی: صلاحیت روی مبلغ نهایی (بعد از امتیاز) بررسی می‌شود
    if (useTorobPay) {
      const elig = await this.torobpay.eligible(tenantId, finalTotal);
      if (!elig.eligible) {
        throw new BadRequestException(
          'پرداخت با ترب‌پی برای این سفارش در دسترس نیست؛ روش پرداخت دیگری انتخاب کنید',
        );
      }
    }

    // ساخت سفارش + اقلام در یک تراکنش
    const order = await this.prisma
      .$transaction(async (tx) => {
      // این خواندن باید در همان تراکنشی باشد که سفارش را می‌سازد.
      // Serializable باعث می‌شود تغییر هم‌زمان شرایط خرید توسط فروشنده،
      // تراکنش سفارش را abort کند؛ در نتیجه متن قدیمی ثبت نخواهد شد.
      const purchaseTerms = await tx.storeSettings.findUnique({
        where: { tenantId },
        select: { purchaseTermsEnabled: true, purchaseTermsText: true },
      });
      const termsEnabled =
        !!purchaseTerms?.purchaseTermsEnabled && !!purchaseTerms.purchaseTermsText?.trim();
      if (termsEnabled && dto.purchaseTermsAccepted !== true) {
        throw new BadRequestException('برای ثبت سفارش، پذیرش شرایط خرید فروشگاه الزامی است');
      }
      if (
        termsEnabled &&
        dto.purchaseTermsText !== purchaseTerms.purchaseTermsText!.trim()
      ) {
        throw new BadRequestException(
          'شرایط خرید فروشگاه تغییر کرده است؛ صفحه را تازه‌سازی کنید و دوباره تأیید کنید',
        );
      }
      const acceptedPurchaseTermsText = termsEnabled
        ? purchaseTerms!.purchaseTermsText!.trim()
        : null;
      const purchaseTermsAcceptedAt = termsEnabled ? new Date() : null;

      const created = await tx.order.create({
        data: {
          tenantId,
          customerId: customer.id,
          status: 'PENDING',
          paymentStatus: 'PENDING',
          totalAmount: finalTotal,
          pointsUsed,
          shippingMethodId,
          shippingMethodName,
          shippingCost,
          shippingOnDelivery,
          requiresShipping,
          hasCustom: lineItems.some((li) => li.isCustom),
          taxAmount,
          couponCode,
          discountAmount,
          stockApplied: reserveNow,
          shippingAddress: addressJson,
          notes: dto.notes,
          purchaseTermsText: acceptedPurchaseTermsText,
          purchaseTermsAcceptedAt,
          ...(invoiceRequest
            ? { invoiceRequest: invoiceRequest as any, invoiceRequestedAt: new Date() }
            : {}),
          items: {
            create: lineItems.map((li) => ({
              productId: li.productId,
              variantId: li.variantId,
              variantName: li.variantName,
              quantity: li.quantity,
              unitPrice: li.unitPrice,
              listPrice: li.listPrice,
              unitCost: li.unitCost,
              campaignId: li.campaignId,
              ...(li.isCustom ? { isCustom: true, customStatus: 'AWAITING' } : {}),
            })),
          },
        },
        select: { id: true, orderNumber: true, totalAmount: true, hasCustom: true, tenantId: true },
      });

      // رزرو موجودی همین حالا — هم پرداخت در محل، هم زرین‌پال.
      // قبلاً سفارش آنلاین موجودی را فقط بعد از بازگشت از درگاه کم می‌کرد؛
      // در فاصله‌ی پرداخت، همان آخرین عدد به نفر دوم (یا فروش حضوری) هم
      // فروخته می‌شد و موجودی منفی می‌شد. حالا تا پرداخت تمام شود کالا برای
      // این مشتری نگه داشته می‌شود؛ انصراف/شکست/رهاشدن (۳۰ دقیقه) آزادش می‌کند.
      // ترب‌پی چرخه‌ی رزرو خودش را دارد (reserveFirst در TorobPayService).
      // strict: دو سفارش همزمان روی آخرین موجودی، موجودی را منفی نکنند
      if (reserveNow) {
        await applyStock(tx, lineItems, 'decrement', { strict: true, orderId: created.id });
      }

      // کسر امتیاز خرج‌شده + ثبت در تاریخچه
      if (pointsUsed > 0) {
        await tx.customer.update({
          where: { id: customer.id },
          data: { loyaltyPoints: { decrement: pointsUsed } },
        });
        await tx.loyaltyTransaction.create({
          data: {
            tenantId,
            customerId: customer.id,
            orderId: created.id,
            points: -pointsUsed,
            reason: 'redeem',
          },
        });
      }

      // ثبت استفاده از کوپن: افزایش شمارنده + رکورد redemption
      if (couponId && discountAmount > 0) {
        await tx.coupon.update({
          where: { id: couponId },
          data: { usedCount: { increment: 1 } },
        });
        await tx.couponRedemption.create({
          data: {
            couponId,
            customerId: authCustomerId ?? customer.id,
            orderId: created.id,
            amount: discountAmount,
          },
        });
      }

      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      .catch(async (e) => {
        if (e instanceof OutOfStockError) {
          // همین لحظه کسی آخرین عدد را برد → کدام قلم و چند عدد مانده
          const p = products.find((x) => x.id === e.line.productId);
          const v = e.line.variantId ? variants.find((x) => x.id === e.line.variantId) : undefined;
          const fresh = e.line.variantId
            ? await this.prisma.productVariant.findUnique({ where: { id: e.line.variantId }, select: { stock: true } })
            : await this.prisma.product.findUnique({ where: { id: e.line.productId }, select: { stock: true } });
          throw outOfStock(
            v ? `${p?.title ?? ''} - ${v.name}` : p?.title ?? 'یکی از کالاها',
            e.line.productId,
            e.line.variantId,
            fresh?.stock ?? 0,
          );
        }
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2034'
        ) {
          throw new ConflictException(
            'اطلاعات سفارش هم‌زمان تغییر کرده است؛ صفحه تسویه را تازه‌سازی و دوباره تلاش کنید',
          );
        }
        throw e;
      });

    // ذخیره‌ی آدرس برای خرید بعدی (به حساب مشتریِ واردشده؛ خطایش سفارش را خراب نمی‌کند)
    if (shipAddr && dto.saveAddress && authCustomerId) {
      await this.customerAddresses.saveFromOrder(tenantId, authCustomerId, shipAddr, dto.addressTitle);
    }

    // برای سفارش‌های پرداخت‌در‌محل، امتیاز همان لحظه کسب می‌شود.
    // (برای آنلاین، بعد از پرداخت موفق در verifyOrder انجام می‌شود.)
    if (!online) {
      await this.loyalty.earnForOrder({
        id: order.id,
        tenantId,
        customerId: customer.id,
        totalAmount: order.totalAmount,
      });
    }

    // اعلان سفارش (مشتری + فروشنده) — فقط برای پرداخت‌در‌محل همین‌جا.
    // سفارش آنلاین تا پرداخت تأیید نشده «قطعی» نیست؛ اعلانش در verify می‌رود.
    if (!online) {
      void this.notifications.orderConfirmed(order.id, { paid: false });
    }

    return order;
  }
}
