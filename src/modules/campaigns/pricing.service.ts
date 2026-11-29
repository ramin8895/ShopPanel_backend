import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ActiveCampaign,
  CampaignBadge,
  PriceTarget,
  PricedUnit,
  badgeOf,
  expandCategories,
  num,
  priceUnit,
} from './pricing';

/** کش رویدادهای فعال هر فروشگاه — کوتاه، چون شروع/پایان رویداد باید سریع دیده شود */
const TTL_MS = 30_000;

interface CacheEntry {
  at: number;
  campaigns: ActiveCampaign[];
}

/** کارت/محصول با قیمت رویداد اعمال‌شده (قیمت‌ها رشته، مثل Decimal سریال‌شده) */
export type Priced<T> = Omit<T, 'price' | 'compareAtPrice'> & {
  price: string;
  compareAtPrice: string | null;
  campaign: CampaignBadge | null;
};

/**
 * قیمت‌گذاری رویداد فروش برای همه‌ی مسیرهای خواندن قیمت:
 * استورفرانت، ثبت سفارش، API و فید ترب.
 */
@Injectable()
export class PricingService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly prisma: PrismaService) {}

  /** بعد از ساخت/ویرایش/حذف رویداد صدا زده می‌شود */
  invalidate(tenantId: string) {
    this.cache.delete(tenantId);
  }

  /** رویدادهایی که الان فعال‌اند (یا تا TTL دیگر شروع می‌شوند) */
  async active(tenantId: string): Promise<ActiveCampaign[]> {
    const hit = this.cache.get(tenantId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.campaigns;

    const now = new Date();
    const rows = await this.prisma.campaign.findMany({
      where: {
        tenantId,
        isActive: true,
        endsAt: { gt: now },
        // رویدادی که تا چند ثانیه‌ی دیگر شروع می‌شود هم در کش باشد؛
        // priceUnit خودش بازه را با ساعت لحظه‌ی درخواست چک می‌کند.
        startsAt: { lte: new Date(now.getTime() + TTL_MS) },
      },
    });

    let categories: { id: string; parentId: string | null }[] = [];
    if (rows.some((r) => r.scope === 'CATEGORIES')) {
      categories = await this.prisma.category.findMany({
        where: { tenantId },
        select: { id: true, parentId: true },
      });
    }

    const campaigns: ActiveCampaign[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      label: r.label,
      scope: r.scope,
      categoryIds:
        r.scope === 'CATEGORIES'
          ? expandCategories(r.categoryIds, categories)
          : new Set(),
      brandIds: new Set(r.brandIds),
      productIds: new Set(r.productIds),
      discountType: r.discountType === 'FIXED' ? 'FIXED' : 'PERCENT',
      value: num(r.value),
      maxDiscount: r.maxDiscount != null ? num(r.maxDiscount) : null,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      skipDiscounted: r.skipDiscounted,
      allowCoupons: r.allowCoupons,
      showCountdown: r.showCountdown,
      bannerImageUrl: r.bannerImageUrl,
    }));

    this.cache.set(tenantId, { at: Date.now(), campaigns });
    return campaigns;
  }

  /** قیمت یک واحد (محصول بدون تنوع یا یک تنوع) */
  unit(
    campaigns: ActiveCampaign[],
    product: PriceTarget,
    variantPrice?: unknown,
  ): PricedUnit {
    const ownVariantPrice = variantPrice != null;
    const base = ownVariantPrice ? num(variantPrice as any) : num(product.price);
    // قیمت خط‌خورده‌ی محصول فقط برای واحدی معنا دارد که قیمت خودش را ندارد
    const compareAt =
      !ownVariantPrice && product.compareAtPrice != null
        ? num(product.compareAtPrice)
        : null;
    return priceUnit(campaigns, product, base, compareAt);
  }

  /** کارت‌های محصول (لیست، صفحه‌ی اصلی، مرتبط‌ها، علاقه‌مندی‌ها) */
  async cards<T extends PriceTarget>(tenantId: string, items: T[]): Promise<Priced<T>[]> {
    if (!items.length) return [];
    const campaigns = await this.active(tenantId);
    return items.map((p) => this.decorate(campaigns, p));
  }

  decorate<T extends PriceTarget & { variants?: { price: unknown }[] }>(
    campaigns: ActiveCampaign[],
    p: T,
  ): Priced<T> & { priceFrom: boolean } {
    const u = this.unit(campaigns, p);
    const { variants, ...rest } = p as T & { variants?: { price: unknown }[] };

    // محصول تنوع‌دار: قیمت هر تنوع = قیمت خودش یا (اگر نداشت) قیمت محصول. اگر قیمت
    // اصلی خالی است (۰) و فقط تنوع‌ها قیمت دارند، کارت «از ارزان‌ترین» را نشان
    // می‌دهد؛ وگرنه ۰ تومان دیده می‌شد. تنوعِ بدون هیچ قیمتی در محاسبه نمی‌آید.
    if (variants?.length) {
      const units = variants
        .map((v) => (v.price != null ? this.unit(campaigns, p, v.price) : u))
        .filter((x) => x.price > 0);
      if (units.length) {
        const min = Math.min(...units.map((x) => x.price));
        const max = Math.max(...units.map((x) => x.price));
        // قیمت خط‌خورده و رویداد از همان واحدی می‌آید که قیمتش نمایش داده می‌شود؛
        // وگرنه کالای تنوع‌دارِ مشمول رویداد «بدون تخفیف» دیده می‌شد و از لیست تخفیف می‌افتاد.
        const shown =
          min === u.price
            ? u
            : units
                .filter((x) => x.price === min)
                .sort((x, y) => (y.compareAtPrice ?? 0) - (x.compareAtPrice ?? 0))[0];
        return {
          ...(rest as unknown as T),
          price: String(min),
          compareAtPrice: shown.compareAtPrice != null ? String(shown.compareAtPrice) : null,
          campaign: badgeOf(shown.campaign),
          priceFrom: max > min,
        } as Priced<T> & { priceFrom: boolean };
      }
    }
    return {
      ...(rest as unknown as T),
      price: String(u.price),
      compareAtPrice: u.compareAtPrice != null ? String(u.compareAtPrice) : null,
      campaign: badgeOf(u.campaign),
      priceFrom: false,
    } as Priced<T> & { priceFrom: boolean };
  }

  /**
   * محصول کامل با تنوع‌ها: قیمت هر تنوعِ دارای قیمتِ خودش جدا حساب می‌شود و
   * compareAtPrice تنوع (فیلد جدید) برای نمایش قیمت خط‌خورده پر می‌شود.
   */
  async detail<
    T extends PriceTarget & {
      variants?: { price: unknown; [k: string]: unknown }[];
    },
  >(tenantId: string, product: T) {
    const campaigns = await this.active(tenantId);
    const base = this.decorate(campaigns, product);
    // قیمتِ خودِ محصول (نه «از ارزان‌ترین» که decorate در base گذاشته): تنوعِ بدون قیمت
    // باید همین را نشان بدهد. قبلاً ویترین product.price را می‌خواند که بعد از decorate
    // کمترین قیمتِ تنوع‌ها بود، پس تنوع خالی قیمتِ ارزان‌ترین تنوع را می‌گرفت.
    const own = this.unit(campaigns, product);
    const variants = (product.variants ?? []).map((v) => {
      if (v.price == null) {
        if (own.price <= 0) return { ...v, compareAtPrice: null };
        return {
          ...v,
          price: String(own.price),
          compareAtPrice: own.compareAtPrice != null ? String(own.compareAtPrice) : null,
        };
      }
      const u = this.unit(campaigns, product, v.price);
      return {
        ...v,
        price: String(u.price),
        compareAtPrice: u.compareAtPrice != null ? String(u.compareAtPrice) : null,
      };
    });
    return { ...base, variants };
  }

  /** رویدادهای فعالِ قابل نمایش برای نوار شمارش معکوس استورفرانت */
  async publicActive(tenantId: string) {
    const now = new Date();
    const list = await this.active(tenantId);
    return list
      .filter((c) => c.startsAt <= now && c.endsAt > now)
      .map((c) => ({
        id: c.id,
        name: c.name,
        label: c.label,
        scope: c.scope,
        discountType: c.discountType,
        value: c.value,
        endsAt: c.endsAt.toISOString(),
        showCountdown: c.showCountdown,
        bannerImageUrl: c.bannerImageUrl,
      }));
  }
}
