import { DEFAULT_THEME_SETTINGS, ThemeSettings } from '../../common/utils/theme-settings';
import { PlanAccessService } from './plan-access.service';
import type { PlanFeature } from './plans.config';

/**
 * کلیدهایی که برای همه‌ی پلن‌ها آزادند: رنگ برند، قالب کلاسیک، حالت تیره.
 * (لوگو جدا در Tenant.logoUrl است.) بقیه‌ی کلیدهای ظاهری با THEME_CUSTOMIZE
 * و CSS دلخواه با CUSTOM_CSS باز می‌شوند.
 */
const FREE_KEYS = new Set<keyof ThemeSettings>(['theme', 'brandColor', 'layout', 'showColorMode', 'customCss', 'headerTitle']);

const CUSTOMIZE_KEYS = (Object.keys(DEFAULT_THEME_SETTINGS) as (keyof ThemeSettings)[]).filter(
  (k) => !FREE_KEYS.has(k),
);
/** accentColor پیش‌فرض ندارد (undefined) ولی شخصی‌سازی حساب می‌شود */
CUSTOMIZE_KEYS.push('accentColor');

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * ظاهر قابل نمایش طبق پلن: فروشگاهی که پلنش پایین آمده، ظاهر را با قالب
 * کلاسیک و تنظیمات پیش‌فرض نشان می‌دهد ولی تنظیمات ذخیره‌شده‌اش پاک نمی‌شود؛
 * با ارتقای دوباره همه‌چیز برمی‌گردد.
 */
export function themeForPlan(theme: ThemeSettings, features: PlanFeature[]): ThemeSettings {
  const out = { ...theme };
  if (!features.includes('ALL_THEMES')) out.layout = 'classic';
  if (!features.includes('THEME_CUSTOMIZE')) {
    for (const k of CUSTOMIZE_KEYS) (out as any)[k] = (DEFAULT_THEME_SETTINGS as any)[k];
  }
  if (!features.includes('CUSTOM_CSS')) delete out.customCss;
  return out;
}

/**
 * ذخیره‌ی ظاهر: فقط تغییر به مقدار غیرپیش‌فرضی که پلن اجازه نمی‌دهد رد می‌شود.
 * برگرداندن به پیش‌فرض و ذخیره‌ی دوباره‌ی مقدار فعلی همیشه مجاز است.
 */
export function assertThemeAllowed(
  requested: Record<string, unknown> | undefined,
  current: ThemeSettings,
  features: PlanFeature[],
) {
  if (!requested) return;
  if (
    !features.includes('ALL_THEMES') &&
    'layout' in requested &&
    requested.layout !== current.layout &&
    requested.layout !== 'classic'
  ) {
    throw PlanAccessService.upgradeError('ALL_THEMES');
  }
  if (!features.includes('THEME_CUSTOMIZE')) {
    for (const k of CUSTOMIZE_KEYS) {
      if (
        k in requested &&
        !same(requested[k], current[k]) &&
        !same(requested[k], (DEFAULT_THEME_SETTINGS as any)[k])
      ) {
        throw PlanAccessService.upgradeError('THEME_CUSTOMIZE');
      }
    }
  }
  if (
    !features.includes('CUSTOM_CSS') &&
    typeof requested.customCss === 'string' &&
    requested.customCss.trim() &&
    requested.customCss !== current.customCss
  ) {
    throw PlanAccessService.upgradeError('CUSTOM_CSS');
  }
}
