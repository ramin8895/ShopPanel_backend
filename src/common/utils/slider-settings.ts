/**
 * تنظیمات اسلایدر صفحه‌ی اصلی (Tenant.sliderSettings).
 *
 * مثل theme-settings: هر کلید/مقدار ناشناخته دور ریخته می‌شود و عددها در بازه‌ی
 * مجاز گیر می‌افتند، تا JSON دلخواه وارد دیتابیس (و بعد HTML فروشگاه) نشود.
 * پیش‌فرض‌ها دقیقاً رفتار قبل از این قابلیت‌اند: «smart» = اسلایدهای فروشنده،
 * و اگر نداشت اسلایدر خودکار محصولات.
 */
export const SLIDER_MODES = ['smart', 'custom', 'auto', 'off'] as const;
export const SLIDER_LAYOUTS = ['classic', 'split'] as const;
export const SLIDER_TRANSITIONS = ['fade', 'slide'] as const;
export const SLIDER_HEIGHTS = ['compact', 'normal', 'tall'] as const;
export const SLIDER_CORNERS = ['auto', 'sharp', 'rounded'] as const;
export const SLIDER_INTERVALS = [3, 4, 5, 6, 8, 10, 15] as const;
export const SLIDE_TEXT_POSITIONS = ['start', 'center', 'end'] as const;
export const SLIDE_TEXT_TONES = ['light', 'dark'] as const;

export interface SideBanner {
  imageUrl: string;
  link: string | null;
  alt: string | null;
}

export interface SliderSettings {
  /**
   * smart: اسلایدهای فروشنده؛ اگر نداشت اسلایدر خودکار (پیش‌فرض قبلی)
   * custom: فقط اسلایدهای فروشنده؛ اگر نداشت هیچ اسلایدری نمایش داده نمی‌شود
   * auto: همیشه اسلایدر خودکار (معرفی فروشگاه + کالاهای تخفیف‌دار)
   * off: بدون اسلایدر
   */
  mode: (typeof SLIDER_MODES)[number];
  /** classic: اسلایدر تمام‌عرض | split: اسلایدر + دو بنر کنارش */
  layout: (typeof SLIDER_LAYOUTS)[number];
  autoplay: boolean;
  intervalSec: number;
  transition: (typeof SLIDER_TRANSITIONS)[number];
  pauseOnHover: boolean;
  loop: boolean;
  showArrows: boolean;
  showDots: boolean;
  height: (typeof SLIDER_HEIGHTS)[number];
  corners: (typeof SLIDER_CORNERS)[number];
  /** بنرهای کنار اسلایدر در layout=split (حداکثر ۲) */
  sideBanners: SideBanner[];
}

export const DEFAULT_SLIDER_SETTINGS: SliderSettings = {
  mode: 'smart',
  layout: 'classic',
  autoplay: true,
  intervalSec: 5,
  transition: 'fade',
  pauseOnHover: true,
  loop: true,
  showArrows: true,
  showDots: true,
  height: 'normal',
  corners: 'auto',
  sideBanners: [],
};

/**
 * فقط مسیر داخلی (/…)، لنگر (#…) یا http(s). جلوی javascript: و data: را می‌گیرد؛
 * لینک اسلاید مستقیم در href فروشگاه رندر می‌شود.
 */
export const SAFE_LINK_RE = /^(\/(?!\/)|#|https?:\/\/)\S*$/;

export function safeLink(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length > 0 && s.length <= 500 && SAFE_LINK_RE.test(s) ? s : null;
}

/** آدرس تصویر: مسیر آپلود (/uploads/…) یا http(s) */
export function safeImage(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s.length > 0 && s.length <= 500 && /^(\/(?!\/)|https?:\/\/)\S*$/.test(s) ? s : null;
}

function pick<T extends string>(v: unknown, list: readonly T[], fallback: T): T {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;
}

function bool(v: unknown, fallback: boolean): boolean {
  return v === undefined || v === null ? fallback : !!v;
}

function interval(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  // نزدیک‌ترین مقدار مجاز
  return SLIDER_INTERVALS.reduce((best, x) => (Math.abs(x - n) < Math.abs(best - n) ? x : best));
}

function banners(v: unknown): SideBanner[] {
  if (!Array.isArray(v)) return [];
  const out: SideBanner[] = [];
  for (const b of v) {
    if (out.length >= 2) break; // اول نامعتبرها کنار می‌روند، بعد سقف ۲
    if (!b || typeof b !== 'object') continue;
    const o = b as Record<string, unknown>;
    const imageUrl = safeImage(o.imageUrl);
    if (!imageUrl) continue;
    out.push({
      imageUrl,
      link: safeLink(o.link),
      alt: typeof o.alt === 'string' && o.alt.trim() ? o.alt.trim().slice(0, 160) : null,
    });
  }
  return out;
}

export function normalizeSliderSettings(raw: unknown): SliderSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SLIDER_SETTINGS;
  return {
    mode: pick(v.mode, SLIDER_MODES, d.mode),
    layout: pick(v.layout, SLIDER_LAYOUTS, d.layout),
    autoplay: bool(v.autoplay, d.autoplay),
    intervalSec: interval(v.intervalSec, d.intervalSec),
    transition: pick(v.transition, SLIDER_TRANSITIONS, d.transition),
    pauseOnHover: bool(v.pauseOnHover, d.pauseOnHover),
    loop: bool(v.loop, d.loop),
    showArrows: bool(v.showArrows, d.showArrows),
    showDots: bool(v.showDots, d.showDots),
    height: pick(v.height, SLIDER_HEIGHTS, d.height),
    corners: pick(v.corners, SLIDER_CORNERS, d.corners),
    sideBanners: banners(v.sideBanners),
  };
}
