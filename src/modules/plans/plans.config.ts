/**
 * پلن‌های اشتراک نکس‌کارت (شروع / رشد / حرفه‌ای) — منبع واحد حقیقت برای
 * امکانات، سقف‌ها و قیمت. لندینگ (nexcart.ir/pricing) همین اعداد را نشان می‌دهد؛
 * اگر این‌جا عوض شد، `TIERS` در build.py لندینگ را هم عوض کن.
 *
 * ردیف‌های جدول Plan فقط برای نمایش/گزارش هستند و با ensurePlans() از روی این
 * فایل ساخته می‌شوند. برای پلن‌های شناخته‌شده، امکانات همیشه از این فایل خوانده
 * می‌شود (ویرایش ردیف در پنل ادمین امکانات را عوض نمی‌کند).
 */

export const PLAN_FEATURES = {
  CUSTOM_DOMAIN: 'دامنه‌ی اختصاصی',
  ALL_THEMES: 'قالب‌های بوتیک و مگامارکت',
  THEME_CUSTOMIZE: 'شخصی‌سازی کامل ظاهر',
  CUSTOM_CSS: 'CSS دلخواه برای ظاهر فروشگاه',
  FOOTER_BRAND: 'برند دلخواه در فوتر فروشگاه',
  TOROBPAY: 'خرید اقساطی ترب‌پی',
  DIGIPAY: 'پرداخت دیجی‌پی (اعتباری، کیف پول، درگاه)',
  SNAPPPAY: 'خرید اقساطی اسنپ‌پی',
  TOROB: 'اتصال به ترب',
  CAMPAIGNS: 'رویدادهای فروش',
  LOYALTY: 'باشگاه مشتریان',
  FORMAL_INVOICE: 'فاکتور رسمی',
  LIVE_CHAT: 'چت آنلاین',
  BLOG: 'وبلاگ فروشگاه',
  SEO_TOOLS: 'ریدایرکت ۳۰۱ و مانیتور ۴۰۴',
  SEO_REPORTS: 'گزارش سلامت سئو، سرعت سایت و Search Console',
  GOOGLE_TRACKING: 'ردیابی گوگل (GA4، GTM، Google Ads)',
  ACCOUNTING_INVENTORY: 'حسابداری و انبارداری (دفتر موجودی، خرید، هزینه، سود و زیان)',
} as const;

export type PlanFeature = keyof typeof PLAN_FEATURES;
export const ALL_FEATURES = Object.keys(PLAN_FEATURES) as PlanFeature[];

/** پلن‌های قابل خرید */
export const PLAN_SLUGS = ['start', 'growth', 'pro'] as const;
export type PlanSlug = (typeof PLAN_SLUGS)[number];

/** پلن قدیمی «اشتراک پنل فروشنده» (قبل از سه‌پلنی شدن) — همه‌ی امکانات، بدون سقف */
export const LEGACY_PLAN_SLUG = 'panel';

/** مدت‌های قابل خرید (ماه) */
export const PLAN_TERMS = [1, 3, 6, 12] as const;
export type PlanTerm = (typeof PLAN_TERMS)[number];

export interface PlanLimits {
  /** سقف محصول (حذف‌شده‌ها حساب نمی‌شوند)؛ null = نامحدود */
  products: number | null;
  /** تعداد کاربر پنل شامل مالک؛ null = نامحدود */
  users: number | null;
}

export interface PlanDefinition {
  slug: PlanSlug;
  name: string;
  /** ترتیب برای مقایسه‌ی ارتقا/تنزل */
  rank: number;
  features: PlanFeature[];
  limits: PlanLimits;
  /** قیمت هر ماه (تومان) برای هر مدت اشتراک */
  perMonth: Record<PlanTerm, number>;
  /** متن‌های کوتاه برای نمایش در پنل */
  highlights: string[];
}

const GROWTH_FEATURES: PlanFeature[] = [
  'CUSTOM_DOMAIN',
  'ALL_THEMES',
  'THEME_CUSTOMIZE',
  'FOOTER_BRAND',
  'TOROBPAY',
  'DIGIPAY',
  'SNAPPPAY',
  'TOROB',
  'CAMPAIGNS',
  'LOYALTY',
  'FORMAL_INVOICE',
  'LIVE_CHAT',
  'BLOG',
  'SEO_TOOLS',
];

export const PLANS: Record<PlanSlug, PlanDefinition> = {
  start: {
    slug: 'start',
    name: 'پلن شروع',
    rank: 1,
    features: [],
    limits: { products: 200, users: 1 },
    perMonth: { 1: 890_000, 3: 800_000, 6: 760_000, 12: 710_000 },
    highlights: [
      'تا ۲۰۰ محصول',
      'درگاه زرین‌پال و پرداخت در محل',
      'قالب کلاسیک با رنگ و لوگو',
      'کد تخفیف و رسید فروش',
      'سئوی پایه',
      'زیردامنه‌ی nexcart.ir',
    ],
  },
  growth: {
    slug: 'growth',
    name: 'پلن رشد',
    rank: 2,
    features: GROWTH_FEATURES,
    limits: { products: 2000, users: 3 },
    perMonth: { 1: 1_800_000, 3: 1_620_000, 6: 1_530_000, 12: 1_440_000 },
    highlights: [
      'تا ۲٬۰۰۰ محصول و ۳ کاربر پنل',
      'دامنه‌ی اختصاصی',
      'هر سه قالب با شخصی‌سازی کامل',
      'برند و لینک دلخواه خودتان در فوتر',
      'ترب‌پی، دیجی‌پی و اتصال به ترب',
      'رویدادهای فروش و باشگاه مشتریان',
      'فاکتور رسمی، چت آنلاین و وبلاگ',
      'ریدایرکت ۳۰۱ و مانیتور ۴۰۴',
    ],
  },
  pro: {
    slug: 'pro',
    name: 'پلن حرفه‌ای',
    rank: 3,
    features: [...ALL_FEATURES],
    limits: { products: null, users: 10 },
    perMonth: { 1: 3_000_000, 3: 2_700_000, 6: 2_550_000, 12: 2_400_000 },
    highlights: [
      'محصول نامحدود و ۱۰ کاربر پنل',
      'همه‌ی امکانات پلن رشد',
      'گزارش سلامت سئو، سرعت سایت و Search Console',
      'ردیابی گوگل (GA4، GTM، Google Ads)',
      'CSS دلخواه برای ظاهر فروشگاه',
      'حسابداری و انبارداری: دفتر موجودی، فاکتور خرید، هزینه‌ها و گزارش سود و زیان',
      'راه‌اندازی تحویلی و پشتیبانی اولویت‌دار',
    ],
  },
};

/** قیمت ماهانه‌ی پلن قدیمی، فقط برای محاسبه‌ی اعتبار باقی‌مانده هنگام تغییر پلن */
export const LEGACY_MONTHLY_PRICE = 800_000;

/** پلن پیش‌فرض نسخه‌ی آزمایشی (فروشنده‌ی تازه امکانات رشد را می‌بیند) */
export const TRIAL_PLAN_SLUG: PlanSlug = 'growth';

/** مدت نسخه‌ی آزمایشی رایگان (روز) — ثبت‌نام خودکار و «آزمایشی» پنل ادمین */
export const TRIAL_DAYS = 14;

/** تاریخ پایان نسخه‌ی آزمایشی از لحظه‌ی شروع */
export function trialExpiry(from = new Date()) {
  return new Date(from.getTime() + TRIAL_DAYS * 86_400_000);
}

export function isPlanSlug(v: unknown): v is PlanSlug {
  return typeof v === 'string' && (PLAN_SLUGS as readonly string[]).includes(v);
}

/** کمترین پلنی که این امکان را دارد */
export function minimumPlanFor(feature: PlanFeature): PlanDefinition {
  return PLAN_SLUGS.map((s) => PLANS[s]).find((p) => p.features.includes(feature)) ?? PLANS.pro;
}

/**
 * حراج زمان‌دار اشتراک. داخل بازه، درصد هر مدت از قیمت ماهانه (perMonth[1])
 * حساب می‌شود و «جای» تخفیف عادی همان مدت را می‌گیرد (روی هم جمع نمی‌شوند).
 * بعد از endsAt قیمت‌ها خودکار عادی می‌شوند. لندینگ تاریخ و قیمت‌ها را جدا دارد
 * (components/Sale.tsx و صفحه‌های قیمت)؛ با تغییر این‌جا آن‌جا را هم عوض کن.
 */
export const PLAN_SALE: {
  name: string;
  /** شروع (شامل) */
  startsAt: Date;
  /** پایان (غیرشامل) */
  endsAt: Date;
  /** درصد تخفیف هر مدت؛ مدتِ نیامده قیمت عادی دارد */
  percent: Partial<Record<PlanTerm, number>>;
} = {
  name: 'تخفیف بلک فرایدی',
  startsAt: new Date('2026-11-27T00:00:00+03:30'),
  // تا آخر شب جمعه ۱۳ آذر ۱۴۰۵
  endsAt: new Date('2026-12-05T00:00:00+03:30'),
  percent: { 3: 30, 6: 40, 12: 50 },
};

/** حراجِ فعال در این لحظه، یا null */
export function activeSale(now = new Date()) {
  return now >= PLAN_SALE.startsAt && now < PLAN_SALE.endsAt ? PLAN_SALE : null;
}

/** اطلاعات حراج برای پاسخ API (بنر پنل) */
export function saleInfo(now = new Date()) {
  const s = activeSale(now);
  return s ? { name: s.name, endsAt: s.endsAt.toISOString() } : null;
}

export interface PlanPackage {
  months: PlanTerm;
  /** مبلغ کل این مدت (تومان) */
  price: number;
  /** قیمت هر ماه در این مدت */
  perMonth: number;
  /** مبلغ بدون تخفیف (ماهانه × مدت) */
  originalPrice: number;
  discountPercent: number;
}

export function planPackages(slug: PlanSlug, now = new Date()): PlanPackage[] {
  const p = PLANS[slug];
  const sale = activeSale(now);
  return PLAN_TERMS.map((months) => {
    const off = sale?.percent[months];
    const perMonth = off
      ? Math.round((p.perMonth[1] * (100 - off)) / 100)
      : p.perMonth[months];
    const price = perMonth * months;
    const originalPrice = p.perMonth[1] * months;
    const discountPercent = Math.round((1 - price / originalPrice) * 100);
    return { months, price, perMonth, originalPrice, discountPercent };
  });
}

export function findPlanPackage(slug: PlanSlug, months: number): PlanPackage | undefined {
  return planPackages(slug).find((x) => x.months === months);
}
