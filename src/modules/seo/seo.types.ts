import { BadRequestException } from '@nestjs/common';

/** تنظیمات سئوی فروشگاه (StoreSettings.seoSettings) */
export interface SeoSettings {
  /** متغیرها: {name} {store} {category} {brand} {price} */
  productTitleTemplate?: string;
  productDescTemplate?: string;
  /** متغیرها: {name} {store} {count} */
  categoryTitleTemplate?: string;
  categoryDescTemplate?: string;
  /** متغیرها: {name} {store} */
  blogTitleTemplate?: string;
  /** خطوط اضافه‌ی robots.txt (فقط User-agent / Allow / Disallow / Crawl-delay) */
  robotsExtra?: string;
  /** صفحه‌های فیلتر/مرتب‌سازی (‎?sort= ‎?brand= …) noindex شوند */
  noindexFilters: boolean;
  /** با عوض شدن اسلاگ، ریدایرکت ۳۰۱ خودکار ساخته شود */
  autoRedirectOnSlugChange: boolean;
  /** محصول حذف‌شده به صفحه‌ی دسته‌اش ریدایرکت شود */
  redirectDeletedToCategory: boolean;
}

export const DEFAULT_SEO_SETTINGS: SeoSettings = {
  productTitleTemplate: '{name}',
  productDescTemplate: '',
  categoryTitleTemplate: 'خرید {name}',
  categoryDescTemplate: '',
  blogTitleTemplate: '{name}',
  robotsExtra: '',
  noindexFilters: true,
  autoRedirectOnSlugChange: true,
  redirectDeletedToCategory: true,
};

export function readSeoSettings(raw: unknown): SeoSettings {
  const v = raw && typeof raw === 'object' ? (raw as Partial<SeoSettings>) : {};
  return { ...DEFAULT_SEO_SETTINGS, ...v };
}

const ROBOTS_LINE = /^(user-agent|allow|disallow|crawl-delay)\s*:\s*[^\s<>"']*$/i;

/** فقط دستورهای مجاز robots؛ «Disallow: /» برای همه‌ی ربات‌ها رد می‌شود */
export function cleanRobotsExtra(raw: unknown): string {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length > 50) throw new BadRequestException('حداکثر ۵۰ خط برای robots.txt مجاز است');
  let agent = '*';
  for (const l of lines) {
    if (l.startsWith('#')) continue;
    if (!ROBOTS_LINE.test(l)) {
      throw new BadRequestException(`خط «${l}» در robots.txt مجاز نیست`);
    }
    const [k, v] = l.split(':').map((x) => x.trim());
    if (/^user-agent$/i.test(k)) agent = v;
    if (/^disallow$/i.test(k) && v === '/' && agent === '*') {
      throw new BadRequestException(
        '«Disallow: /» کل فروشگاه را از گوگل حذف می‌کند و مجاز نیست',
      );
    }
  }
  return lines.join('\n');
}

/** کدهای رهگیری گوگل (StoreSettings.trackingSettings) */
export interface TrackingSettings {
  gaMeasurementId?: string; // G-XXXXXXX
  gtmContainerId?: string; // GTM-XXXXXX
  googleAdsId?: string; // AW-123456789
  adsPurchaseLabel?: string; // برچسب کانورژن خرید
  adsAddToCartLabel?: string; // برچسب کانورژن افزودن به سبد (اختیاری)
  enhancedConversions?: boolean; // ارسال هش ایمیل/موبایل خریدار
}

const ID_RULES: Record<string, RegExp> = {
  gaMeasurementId: /^G-[A-Z0-9]{4,15}$/,
  gtmContainerId: /^GTM-[A-Z0-9]{4,12}$/,
  googleAdsId: /^AW-\d{6,14}$/,
  adsPurchaseLabel: /^[A-Za-z0-9_-]{4,40}$/,
  adsAddToCartLabel: /^[A-Za-z0-9_-]{4,40}$/,
};

export function cleanTracking(input: Partial<TrackingSettings>): TrackingSettings {
  const out: TrackingSettings = {};
  for (const [k, re] of Object.entries(ID_RULES)) {
    const raw = (input as any)[k];
    if (raw == null || raw === '') continue;
    const v = String(raw).trim().toUpperCase().replace(/\s+/g, '');
    const value = k.endsWith('Label') ? String(raw).trim() : v;
    if (!re.test(value)) {
      throw new BadRequestException(`مقدار «${raw}» برای ${k} معتبر نیست`);
    }
    (out as any)[k] = value;
  }
  out.enhancedConversions = !!input.enhancedConversions;
  return out;
}

/**
 * گوگل ادز تبلیغ دامنه‌های ‎.ir‎ را نمی‌پذیرد و تبلیغ‌دهنده‌ی داخل ایران را هم.
 * پس کدهای رهگیری فقط روی دامنه‌ی اختصاصیِ غیر ‎.ir‎ تزریق می‌شوند.
 */
export function trackingAllowedForHost(host: string, platformDomain: string): boolean {
  const h = (host || '').toLowerCase().split(':')[0];
  if (!h || h.endsWith(`.${platformDomain}`) || h === platformDomain) return false;
  return !h.endsWith('.ir');
}
