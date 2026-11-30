/**
 * تنظیمات ظاهر فروشگاه (Tenant.themeSettings).
 *
 * تاریخچه: اول فقط { theme: '<رنگ>' } بود، بعد قالب (layout) و چند گزینه‌ی
 * شخصی‌سازی آمد؛ حالا (۱۴۰۵/۰۷) تقریباً هر جزء فروشگاه قابل تنظیم است:
 * کارت محصول، گرید (تعداد ستون دسکتاپ/تبلت/موبایل)، دکمه‌ها، حاشیه و گوشه،
 * هدر، فوتر، صفحه‌ی محصول، ناوبری موبایل و CSS دلخواه.
 *
 * قاعده‌ی «auto»: هر کلید مقدار auto (یا null برای اعداد) دارد یعنی «پیش‌فرض
 * همان قالب». این‌طوری سه قالب شخصیت خودشان را نگه می‌دارند و فروشنده فقط
 * چیزی را عوض می‌کند که واقعاً می‌خواهد.
 *
 * هر کلید/مقدار ناشناخته دور ریخته می‌شود تا JSON دلخواه وارد دیتابیس نشود.
 * استورفرانت و پیش‌نمایش پنل همین قرارداد را می‌خوانند (CSS variables در
 * THEME-CONTRACT.md).
 */
export const THEME_LAYOUTS = ['classic', 'boutique', 'megamarket', 'catalog'] as const;
export const THEME_COLORS = ['indigo', 'emerald', 'rose', 'blue', 'amber', 'slate', 'custom'] as const;

const TONES = ['auto', 'light', 'dark', 'brand'] as const;

export interface ThemeSettings {
  // ───── رنگ و قالب (برای همه‌ی پلن‌ها) ─────
  /** کلید رنگ آماده یا custom */
  theme: (typeof THEME_COLORS)[number];
  /** رنگ دلخواه (#rrggbb) وقتی theme=custom */
  brandColor?: string;
  layout: (typeof THEME_LAYOUTS)[number];
  /** دکمه‌ی تغییر حالت تیره در هدر */
  showColorMode: boolean;

  // ───── رنگ‌های تکمیلی ─────
  /** رنگ نشان تخفیف/شگفت‌انگیز (#rrggbb)؛ خالی = قرمز پیش‌فرض قالب */
  accentColor?: string;
  /** پس‌زمینه‌ی صفحه */
  bgTone: 'auto' | 'white' | 'soft' | 'warm' | 'cool';
  /** رنگ هدر و فوتر */
  headerTone: (typeof TONES)[number];
  footerTone: (typeof TONES)[number];

  // ───── تایپوگرافی ─────
  font: 'iranyekan' | 'vazirmatn';
  /** اندازه‌ی کلی متن: ۹۳٪ / ۱۰۰٪ / ۱۰۷٪ */
  fontScale: 'sm' | 'md' | 'lg';
  headingWeight: 'auto' | 'medium' | 'bold' | 'black';

  // ───── چیدمان کلی ─────
  /** عرض محتوا: باریک ۱۱۴۰ / معمولی ۱۲۸۰ / عریض ۱۴۴۰ / تمام‌عرض */
  containerWidth: 'auto' | 'narrow' | 'normal' | 'wide' | 'full';
  /** فاصله‌ی بین بخش‌ها */
  sectionSpacing: 'auto' | 'compact' | 'normal' | 'relaxed';

  // ───── گوشه، حاشیه، سایه ─────
  radius: 'sharp' | 'soft' | 'round';
  /** گردی دلخواه (px)؛ null = طبق radius */
  radiusPx: number | null;
  /** ضخامت حاشیه‌ی کارت‌ها و کادرها (px)؛ null = پیش‌فرض قالب */
  borderWidth: number | null;
  borderTone: 'auto' | 'subtle' | 'strong' | 'brand';
  shadow: 'auto' | 'none' | 'sm' | 'md' | 'lg';

  // ───── دکمه‌ها ─────
  buttonStyle: 'auto' | 'solid' | 'outline' | 'soft';
  buttonShape: 'auto' | 'square' | 'rounded' | 'pill';

  // ───── هدر ─────
  /** هدر وسط‌چین (لوگو وسط) یا معمولی */
  headerStyle: 'auto' | 'centered' | 'inline';
  stickyHeader: boolean;
  showSearch: boolean;
  showCategoryNav: boolean;
  logoSize: 'sm' | 'md' | 'lg';
  /** متن کنار لوگوی هدر؛ خالی/undefined = نام فروشگاه. برای همه‌ی پلن‌ها آزاد است */
  headerTitle?: string;

  // ───── گرید محصولات ─────
  /** ستون در دسکتاپ (≥۱۰۲۴px)؛ null = پیش‌فرض قالب */
  gridDesktop: number | null;
  /** ستون در تبلت (۶۴۰ تا ۱۰۲۳px) */
  gridTablet: number | null;
  /** ستون در موبایل (<۶۴۰px) */
  gridMobile: number | null;
  gridGap: 'auto' | 'tight' | 'normal' | 'loose';
  /** تعداد محصول در هر بخش صفحه‌ی اصلی؛ null = پیش‌فرض */
  sectionProductCount: number | null;

  // ───── کارت محصول ─────
  /** کارت: پیش‌فرض قالب / قاب‌دار / بدون قاب / سایه‌دار */
  cardStyle: 'auto' | 'outlined' | 'flat' | 'shadow';
  /** نسبت تصویر: مربع ۱:۱ / عمودی ۴:۵ / بلند ۲:۳ / افقی ۴:۳ */
  cardImageRatio: 'auto' | 'square' | 'portrait' | 'tall' | 'landscape';
  /** cover = پر کردن کادر (برش) / contain = کل تصویر با حاشیه */
  cardImageFit: 'auto' | 'cover' | 'contain';
  cardTextAlign: 'auto' | 'start' | 'center';
  /** حداکثر خطوط عنوان؛ null = پیش‌فرض */
  cardTitleLines: number | null;
  /** دکمه‌ی افزودن به سبد روی کارت */
  cardAddToCart: 'auto' | 'always' | 'hover' | 'icon' | 'hidden';
  cardHover: 'auto' | 'none' | 'lift' | 'zoom' | 'swap';
  cardShowRating: boolean;
  cardShowDiscount: boolean;
  cardShowBrand: boolean;

  // ───── صفحه‌ی محصول ─────
  productGallery: 'auto' | 'thumbs-bottom' | 'thumbs-side' | 'grid';
  /** نوار ثابت «افزودن به سبد» پایین صفحه در موبایل */
  productStickyBar: boolean;
  showRelated: boolean;

  // ───── فوتر و موبایل ─────
  footerStyle: 'auto' | 'full' | 'simple' | 'minimal';
  /** نوار ناوبری پایین صفحه در موبایل */
  mobileNav: 'auto' | 'bottom' | 'none';

  // ───── پیشرفته ─────
  /** CSS دلخواه (پلن حرفه‌ای) — پاک‌سازی‌شده، حداکثر ۱۰ هزار نویسه */
  customCss?: string;
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  theme: 'indigo',
  layout: 'classic',
  showColorMode: true,
  bgTone: 'auto',
  headerTone: 'auto',
  footerTone: 'auto',
  font: 'iranyekan',
  fontScale: 'md',
  headingWeight: 'auto',
  containerWidth: 'auto',
  sectionSpacing: 'auto',
  radius: 'soft',
  radiusPx: null,
  borderWidth: null,
  borderTone: 'auto',
  shadow: 'auto',
  buttonStyle: 'auto',
  buttonShape: 'auto',
  headerStyle: 'auto',
  stickyHeader: true,
  showSearch: true,
  showCategoryNav: true,
  logoSize: 'md',
  gridDesktop: null,
  gridTablet: null,
  gridMobile: null,
  gridGap: 'auto',
  sectionProductCount: null,
  cardStyle: 'auto',
  cardImageRatio: 'auto',
  cardImageFit: 'auto',
  cardTextAlign: 'auto',
  cardTitleLines: null,
  cardAddToCart: 'auto',
  cardHover: 'auto',
  cardShowRating: true,
  cardShowDiscount: true,
  cardShowBrand: false,
  productGallery: 'auto',
  productStickyBar: true,
  showRelated: true,
  footerStyle: 'auto',
  mobileNav: 'auto',
};

/** مقادیر مجاز کلیدهای شمارشی (برای normalize و پنل) */
export const THEME_ENUMS = {
  theme: THEME_COLORS,
  layout: THEME_LAYOUTS,
  bgTone: ['auto', 'white', 'soft', 'warm', 'cool'],
  headerTone: TONES,
  footerTone: TONES,
  font: ['iranyekan', 'vazirmatn'],
  fontScale: ['sm', 'md', 'lg'],
  headingWeight: ['auto', 'medium', 'bold', 'black'],
  containerWidth: ['auto', 'narrow', 'normal', 'wide', 'full'],
  sectionSpacing: ['auto', 'compact', 'normal', 'relaxed'],
  radius: ['sharp', 'soft', 'round'],
  borderTone: ['auto', 'subtle', 'strong', 'brand'],
  shadow: ['auto', 'none', 'sm', 'md', 'lg'],
  buttonStyle: ['auto', 'solid', 'outline', 'soft'],
  buttonShape: ['auto', 'square', 'rounded', 'pill'],
  headerStyle: ['auto', 'centered', 'inline'],
  logoSize: ['sm', 'md', 'lg'],
  gridGap: ['auto', 'tight', 'normal', 'loose'],
  cardStyle: ['auto', 'outlined', 'flat', 'shadow'],
  cardImageRatio: ['auto', 'square', 'portrait', 'tall', 'landscape'],
  cardImageFit: ['auto', 'cover', 'contain'],
  cardTextAlign: ['auto', 'start', 'center'],
  cardAddToCart: ['auto', 'always', 'hover', 'icon', 'hidden'],
  cardHover: ['auto', 'none', 'lift', 'zoom', 'swap'],
  productGallery: ['auto', 'thumbs-bottom', 'thumbs-side', 'grid'],
  footerStyle: ['auto', 'full', 'simple', 'minimal'],
  mobileNav: ['auto', 'bottom', 'none'],
} as const satisfies Partial<Record<keyof ThemeSettings, readonly string[]>>;

/** کلیدهای عددی: [حداقل، حداکثر] — null یعنی پیش‌فرض قالب */
export const THEME_RANGES = {
  radiusPx: [0, 32],
  borderWidth: [0, 4],
  gridDesktop: [2, 6],
  gridTablet: [2, 4],
  gridMobile: [1, 2],
  sectionProductCount: [4, 24],
  cardTitleLines: [1, 3],
} as const satisfies Partial<Record<keyof ThemeSettings, readonly [number, number]>>;

export const THEME_BOOLEANS = [
  'showColorMode',
  'stickyHeader',
  'showSearch',
  'showCategoryNav',
  'cardShowRating',
  'cardShowDiscount',
  'cardShowBrand',
  'productStickyBar',
  'showRelated',
] as const satisfies readonly (keyof ThemeSettings)[];

export const CUSTOM_CSS_MAX = 10_000;
export const HEADER_TITLE_MAX = 40;

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * پاک‌سازی CSS دلخواه. داخل <style> تزریق می‌شود، پس:
 *  - هیچ «<» (جلوگیری از بستن تگ style و تزریق HTML)
 *  - بدون @import / @charset / @namespace (بارگذاری منبع بیرونی)
 *  - بدون expression()، javascript:، behavior، -moz-binding
 *  - url() فقط https یا مسیر نسبی (نه data:/http:/javascript:)
 */
export function sanitizeCustomCss(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let css = raw.slice(0, CUSTOM_CSS_MAX).replace(/\u0000/g, '');
  css = css.replace(/</g, '');
  css = css.replace(/@(import|charset|namespace)\b[^;]*;?/gi, '');
  css = css.replace(/expression\s*\(/gi, '(');
  css = css.replace(/javascript\s*:/gi, '');
  css = css.replace(/(-moz-binding|behavior)\s*:[^;}]*/gi, '');
  css = css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (m, _q, u: string) =>
    /^(https:\/\/|\/(?!\/))/i.test(u.trim()) ? m : 'none',
  );
  css = css.trim();
  return css || undefined;
}

const pick = <T extends readonly string[]>(v: unknown, list: T, fallback: T[number]): T[number] =>
  (list as readonly string[]).includes(String(v)) ? (v as T[number]) : fallback;

const pickNum = (v: unknown, [min, max]: readonly [number, number]): number | null => {
  if (v === null || v === undefined || v === '' || v === 'auto') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

export function normalizeThemeSettings(raw: unknown): ThemeSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_THEME_SETTINGS;
  const out = { ...d } as ThemeSettings & Record<string, unknown>;

  for (const [k, list] of Object.entries(THEME_ENUMS)) {
    out[k] = pick(v[k], list as readonly string[], (d as any)[k]);
  }
  for (const [k, range] of Object.entries(THEME_RANGES)) {
    out[k] = pickNum(v[k], range as readonly [number, number]);
  }
  for (const k of THEME_BOOLEANS) {
    out[k] = v[k] === undefined ? d[k] : !!v[k];
  }

  if (typeof v.brandColor === 'string' && HEX.test(v.brandColor)) out.brandColor = v.brandColor.toLowerCase();
  if (typeof v.accentColor === 'string' && HEX.test(v.accentColor)) out.accentColor = v.accentColor.toLowerCase();
  if (out.theme === 'custom' && !out.brandColor) out.theme = 'indigo';

  if (typeof v.headerTitle === 'string') {
    const t = v.headerTitle.replace(/[<>\u0000]/g, '').replace(/\s+/g, ' ').trim().slice(0, HEADER_TITLE_MAX);
    if (t) out.headerTitle = t;
  }

  const css = sanitizeCustomCss(v.customCss);
  if (css) out.customCss = css;

  return out;
}
