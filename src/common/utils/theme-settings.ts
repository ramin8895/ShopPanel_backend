/**
 * تنظیمات ظاهر فروشگاه (Tenant.themeSettings).
 * قبلاً فقط { theme: '<رنگ>' } بود؛ حالا قالب (layout) و شخصی‌سازی هم دارد.
 * هر کلید ناشناخته دور ریخته می‌شود تا JSON دلخواه وارد دیتابیس نشود.
 */
export const THEME_LAYOUTS = ['classic', 'boutique', 'megamarket'] as const;
export const THEME_COLORS = ['indigo', 'emerald', 'rose', 'blue', 'amber', 'slate', 'custom'] as const;

export interface ThemeSettings {
  /** کلید رنگ آماده یا custom */
  theme: (typeof THEME_COLORS)[number];
  /** رنگ دلخواه (#rrggbb) وقتی theme=custom */
  brandColor?: string;
  layout: (typeof THEME_LAYOUTS)[number];
  radius: 'sharp' | 'soft' | 'round';
  font: 'iranyekan' | 'vazirmatn';
  /** هدر وسط‌چین (لوگو وسط) یا معمولی */
  headerStyle: 'auto' | 'centered' | 'inline';
  /** کارت محصول: پیش‌فرض قالب / قاب‌دار / بدون قاب */
  cardStyle: 'auto' | 'outlined' | 'flat';
  /** دکمه‌ی تغییر حالت تیره در هدر */
  showColorMode: boolean;
}

export const DEFAULT_THEME_SETTINGS: ThemeSettings = {
  theme: 'indigo',
  layout: 'classic',
  radius: 'soft',
  font: 'iranyekan',
  headerStyle: 'auto',
  cardStyle: 'auto',
  showColorMode: true,
};

const pick = <T extends readonly string[]>(v: unknown, list: T, fallback: T[number]): T[number] =>
  (list as readonly string[]).includes(String(v)) ? (v as T[number]) : fallback;

export function normalizeThemeSettings(raw: unknown): ThemeSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_THEME_SETTINGS;
  const out: ThemeSettings = {
    theme: pick(v.theme, THEME_COLORS, d.theme),
    layout: pick(v.layout, THEME_LAYOUTS, d.layout),
    radius: pick(v.radius, ['sharp', 'soft', 'round'] as const, d.radius),
    font: pick(v.font, ['iranyekan', 'vazirmatn'] as const, d.font),
    headerStyle: pick(v.headerStyle, ['auto', 'centered', 'inline'] as const, d.headerStyle),
    cardStyle: pick(v.cardStyle, ['auto', 'outlined', 'flat'] as const, d.cardStyle),
    showColorMode: v.showColorMode === undefined ? d.showColorMode : !!v.showColorMode,
  };
  if (typeof v.brandColor === 'string' && /^#[0-9a-f]{6}$/i.test(v.brandColor)) {
    out.brandColor = v.brandColor.toLowerCase();
  }
  if (out.theme === 'custom' && !out.brandColor) out.theme = 'indigo';
  return out;
}
