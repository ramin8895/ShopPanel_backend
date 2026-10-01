/**
 * منطق خالص قیمت‌گذاری رویداد فروش (بدون دیتابیس) — تا قابل تست باشد.
 *
 * قانون‌ها:
 *  - قیمت در دیتابیس عوض نمی‌شود؛ هر بار هنگام خواندن اعمال می‌شود.
 *  - اگر چند رویداد روی یک کالا بیفتند، تخفیف بیشتر (برای مشتری) برنده است.
 *  - skipDiscounted: کالایی که خودش compareAtPrice > price دارد شامل نمی‌شود.
 *  - تخفیفی که قیمت را به صفر یا کمتر برساند اعمال نمی‌شود (کالای مجانی تصادفی).
 *  - مبالغ تومان و صحیح‌اند.
 */

export type DecimalLike = number | string | { toString(): string } | null | undefined;

export interface ActiveCampaign {
  id: string;
  name: string;
  label: string | null;
  scope: 'ALL' | 'CATEGORIES' | 'BRANDS' | 'PRODUCTS';
  /** دسته‌های هدف + همه‌ی زیردسته‌هایشان (از قبل گسترش داده شده) */
  categoryIds: Set<string>;
  brandIds: Set<string>;
  productIds: Set<string>;
  discountType: 'PERCENT' | 'FIXED';
  value: number;
  maxDiscount: number | null;
  startsAt: Date;
  endsAt: Date;
  skipDiscounted: boolean;
  allowCoupons: boolean;
  showCountdown: boolean;
  bannerImageUrl: string | null;
}

export interface PriceTarget {
  id: string;
  categoryId?: string | null;
  brandId?: string | null;
  price: DecimalLike;
  compareAtPrice?: DecimalLike;
}

/** خلاصه‌ی رویداد که به کلاینت می‌رود */
export interface CampaignBadge {
  id: string;
  label: string | null;
  name: string;
  endsAt: string;
  allowCoupons: boolean;
}

export interface PricedUnit {
  /** قیمت نهایی واحد */
  price: number;
  /** قیمت خط‌خورده برای نمایش (null = بدون تخفیف) */
  compareAtPrice: number | null;
  /** قیمت واحد قبل از رویداد (null = رویدادی اعمال نشد) */
  listPrice: number | null;
  campaign: ActiveCampaign | null;
}

export const num = (v: DecimalLike): number =>
  v == null || v === '' ? 0 : Number(v.toString());

export function appliesTo(c: ActiveCampaign, p: PriceTarget): boolean {
  switch (c.scope) {
    case 'ALL':
      return true;
    case 'CATEGORIES':
      return !!p.categoryId && c.categoryIds.has(p.categoryId);
    case 'BRANDS':
      return !!p.brandId && c.brandIds.has(p.brandId);
    case 'PRODUCTS':
      return c.productIds.has(p.id);
  }
}

/** مبلغ تخفیف یک واحد با قیمت پایه‌ی base */
export function discountFor(c: ActiveCampaign, base: number): number {
  if (base <= 0) return 0;
  let d =
    c.discountType === 'PERCENT'
      ? Math.round((base * c.value) / 100)
      : Math.round(c.value);
  if (c.discountType === 'PERCENT' && c.maxDiscount != null && c.maxDiscount > 0) {
    d = Math.min(d, c.maxDiscount);
  }
  // قیمت نهایی حداقل ۱ تومان؛ وگرنه این رویداد برای این کالا اعمال نمی‌شود
  if (d <= 0 || d >= base) return 0;
  return d;
}

/**
 * قیمت یک واحد (محصول یا تنوع) با بهترین رویداد فعال.
 * @param product محصول (برای دامنه‌ی رویداد و compareAtPrice)
 * @param unitBase قیمت پایه‌ی همین واحد (قیمت تنوع یا محصول)
 * @param unitCompareAt قیمت خط‌خورده‌ی همین واحد (برای تنوع با قیمت خودش null)
 */
export function priceUnit(
  campaigns: ActiveCampaign[],
  product: PriceTarget,
  unitBase: number,
  unitCompareAt: number | null,
  now = new Date(),
): PricedUnit {
  const ownDiscounted = unitCompareAt != null && unitCompareAt > unitBase;
  let best: ActiveCampaign | null = null;
  let bestDiscount = 0;
  for (const c of campaigns) {
    if (now < c.startsAt || now >= c.endsAt) continue;
    if (c.skipDiscounted && ownDiscounted) continue;
    if (!appliesTo(c, product)) continue;
    const d = discountFor(c, unitBase);
    if (d > bestDiscount) {
      best = c;
      bestDiscount = d;
    }
  }
  if (!best) {
    return {
      price: unitBase,
      compareAtPrice: ownDiscounted ? unitCompareAt : null,
      listPrice: null,
      campaign: null,
    };
  }
  const price = unitBase - bestDiscount;
  return {
    price,
    // قیمت خط‌خورده: بیشترِ قیمت قبلیِ خودِ کالا و قیمت قبل از رویداد
    compareAtPrice: Math.max(unitCompareAt ?? 0, unitBase),
    listPrice: unitBase,
    campaign: best,
  };
}

export function badgeOf(c: ActiveCampaign | null): CampaignBadge | null {
  if (!c) return null;
  return {
    id: c.id,
    label: c.label,
    name: c.name,
    endsAt: c.endsAt.toISOString(),
    allowCoupons: c.allowCoupons,
  };
}

/** دسته‌های هدف + همه‌ی نوادگان (درخت با parentId) */
export function expandCategories(
  roots: string[],
  all: { id: string; parentId: string | null }[],
): Set<string> {
  const children = new Map<string, string[]>();
  for (const c of all) {
    if (!c.parentId) continue;
    const list = children.get(c.parentId) ?? [];
    list.push(c.id);
    children.set(c.parentId, list);
  }
  const out = new Set<string>();
  const stack = [...roots];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const ch of children.get(id) ?? []) stack.push(ch);
  }
  return out;
}
