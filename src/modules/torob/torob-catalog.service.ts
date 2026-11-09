import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { PricingService } from '../campaigns/pricing.service';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import {
  absoluteAssetUrl,
  resolveStoreBaseUrl,
} from '../../common/utils/store-url';

/** ساختار محصول در پاسخ Torob API v3 */
export interface TorobProduct {
  page_unique: string;
  page_url: string;
  product_group_id: string;
  title: string;
  subtitle?: string;
  current_price: number;
  old_price?: number;
  availability: boolean;
  category_name?: string;
  image_links: string[];
  spec: Record<string, string>;
  guarantee?: string;
  short_desc?: string;
  date_added: string;
  date_updated: string;
}

export type TorobSort = 'date_added_desc' | 'date_updated_desc' | 'product_id_desc';

/** مقایسه‌ی کدنقطه‌ای (مستقل از locale) — برای کلیدهای cursor پایدار */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const GUARANTEE_RE = /گارانتی|ضمانت|warranty|guarantee/i;

/** حذف HTML و فشرده‌سازی فاصله‌ها، با سقف طول */
function plain(s: string | null | undefined, max: number): string | undefined {
  if (!s) return undefined;
  const t = s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? t.slice(0, max) : undefined;
}

/**
 * تبدیل کاتالوگ یک فروشگاه به قالب ترب.
 *
 * هر محصول بدون تنوع → یک ردیف (page_unique = id محصول).
 * هر تنوع فعال → یک ردیف جدا با product_group_id مشترک
 * (page_unique = «productId_variantId»، page_url = ‎…/product/slug?variant=id).
 *
 * قیمت‌ها تومان‌اند — همان واحدی که ترب می‌خواهد.
 * طبق مستندات: کالای ناموجود current_price = 0.
 */
@Injectable()
export class TorobCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly pricing: PricingService,
    private readonly customOrders: CustomOrdersService,
  ) {}

  storeBaseUrl(tenantId: string) {
    return resolveStoreBaseUrl(this.prisma, this.config, tenantId);
  }

  /** همه‌ی ردیف‌های ترب برای فروشگاه (بعد از فیلتر اختیاری روی محصولات) */
  async build(
    tenantId: string,
    opts: {
      productIds?: string[];
      slugs?: string[];
      /**
       * ترب برای کالای ناموجود قیمت صفر می‌خواهد؛ ایران‌مارکت قیمت واقعی را می‌خواهد
       * (فقط availability=0 می‌شود). پیش‌فرض false = رفتار ترب.
       */
      keepPriceWhenUnavailable?: boolean;
    } = {},
  ): Promise<TorobProduct[]> {
    const base = await this.storeBaseUrl(tenantId);
    const catalog = await this.customOrders.catalog(tenantId);

    const products = await this.prisma.product.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        deletedAt: null,
        // «قیمت با تماس» قیمت واقعی ندارد؛ در ترب با قیمت صفر گمراه‌کننده است
        // (فقط وقتی فروشگاه این قابلیت را روشن دارد؛ خاموشش کند، محصول عادی فروخته می‌شود)
        ...(catalog.priceOnRequest ? { priceOnRequest: false } : {}),
        ...(opts.productIds ? { id: { in: opts.productIds } } : {}),
        ...(opts.slugs ? { slug: { in: opts.slugs } } : {}),
      },
      include: {
        images: { orderBy: { sortOrder: 'asc' }, select: { url: true } },
        attributes: { select: { name: true, value: true } },
        category: { select: { name: true } },
        brand: { select: { name: true } },
        variants: {
          where: { isActive: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });

    // رویداد فروش: ترب باید همان قیمتی را ببیند که مشتری در سایت می‌بیند
    const campaigns = await this.pricing.active(tenantId);

    const keep = !!opts.keepPriceWhenUnavailable;
    const rows: TorobProduct[] = [];
    for (const p of products) {
      const url = `${base}/product/${encodeURIComponent(p.slug)}`;
      const images = p.images
        .map((i) => absoluteAssetUrl(this.config, i.url))
        .filter((u): u is string => !!u);

      const spec: Record<string, string> = {};
      let guarantee: string | undefined;
      for (const a of p.attributes) {
        if (!a.name || !a.value) continue;
        if (!guarantee && GUARANTEE_RE.test(a.name)) guarantee = a.value;
        else spec[a.name] = a.value;
      }
      if (p.brand?.name && !spec['برند']) spec['برند'] = p.brand.name;

      const common = {
        product_group_id: p.id,
        title: p.title.slice(0, 500),
        category_name: p.category?.name?.slice(0, 200),
        short_desc: plain(p.shortDescription || p.metaDescription, 500),
        guarantee: guarantee?.slice(0, 200),
        date_added: p.createdAt.toISOString(),
        date_updated: p.updatedAt.toISOString(),
      };
      if (!p.variants.length) {
        const u = this.pricing.unit(campaigns, p);
        const price = u.price;
        const old = u.compareAtPrice;
        const available = p.stock > 0;
        rows.push({
          ...common,
          page_unique: p.id,
          page_url: url,
          current_price: available || keep ? price : 0,
          ...((available || keep) && old && old > price ? { old_price: old } : {}),
          availability: available,
          image_links: images,
          spec,
        });
        continue;
      }

      for (const v of p.variants) {
        const u = this.pricing.unit(campaigns, p, v.price);
        const price = u.price;
        const old = u.compareAtPrice;
        const available = v.stock > 0;
        const vImage = absoluteAssetUrl(this.config, v.imageUrl);
        const options =
          v.options && typeof v.options === 'object' && !Array.isArray(v.options)
            ? (v.options as Record<string, unknown>)
            : {};
        const vSpec = { ...spec };
        for (const [k, val] of Object.entries(options)) {
          if (val != null && val !== '') vSpec[k] = String(val);
        }
        rows.push({
          ...common,
          page_unique: `${p.id}_${v.id}`,
          page_url: `${url}?variant=${v.id}`,
          subtitle: v.name ? `${p.title} - ${v.name}`.slice(0, 500) : undefined,
          current_price: available || keep ? price : 0,
          // old_price: قیمت قبل از رویداد، یا قیمت خط‌خورده‌ی محصول برای تنوعِ بدون قیمتِ خودش
          ...((available || keep) && old && old > price ? { old_price: old } : {}),
          availability: available,
          image_links: vImage ? [vImage, ...images.filter((i) => i !== vImage)] : images,
          spec: vSpec,
        });
      }
    }
    return rows;
  }

  /** مرتب‌سازی مطابق پارامتر sort ترب */
  static sort(rows: TorobProduct[], sort: TorobSort): TorobProduct[] {
    const by =
      sort === 'product_id_desc'
        ? (a: TorobProduct, b: TorobProduct) =>
            cmp(b.page_unique, a.page_unique)
        : sort === 'date_updated_desc'
          ? (a: TorobProduct, b: TorobProduct) =>
              cmp(b.date_updated, a.date_updated) ||
              cmp(b.page_unique, a.page_unique)
          : (a: TorobProduct, b: TorobProduct) =>
              cmp(b.date_added, a.date_added) ||
              cmp(b.page_unique, a.page_unique);
    return [...rows].sort(by);
  }

  /**
   * تبدیل page_url های ترب به slug (و variant اختیاری).
   * فقط مسیر ‎/product/<slug> پذیرفته می‌شود؛ دامنه بررسی نمی‌شود چون
   * aud توکن از قبل فروشگاه را قفل کرده.
   */
  static parsePageUrl(u: string): { slug: string; variantId?: string } | null {
    try {
      const url = new URL(u);
      const m = url.pathname.match(/^\/product\/([^/]+)\/?$/);
      if (!m) return null;
      return {
        slug: decodeURIComponent(m[1]),
        variantId: url.searchParams.get('variant') || undefined,
      };
    } catch {
      return null;
    }
  }
}
