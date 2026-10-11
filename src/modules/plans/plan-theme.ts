import { DEFAULT_THEME_SETTINGS, ThemeSettings } from '../../common/utils/theme-settings';
import { PlanAccessService } from './plan-access.service';
import type { PlanFeature } from './plans.config';

/** کلیدهای ظاهری که فقط با THEME_CUSTOMIZE قابل تغییرند (رنگ و لوگو برای همه آزاد است) */
const CUSTOMIZE_KEYS = ['radius', 'font', 'headerStyle', 'cardStyle'] as const;

/**
 * ظاهر قابل نمایش طبق پلن: فروشگاهی که پلنش پایین آمده، ظاهر را با قالب
 * کلاسیک و تنظیمات پیش‌فرض نشان می‌دهد ولی تنظیمات ذخیره‌شده‌اش پاک نمی‌شود؛
 * با ارتقای دوباره همه‌چیز برمی‌گردد.
 */
export function themeForPlan(theme: ThemeSettings, features: PlanFeature[]): ThemeSettings {
  const out = { ...theme };
  if (!features.includes('ALL_THEMES')) out.layout = 'classic';
  if (!features.includes('THEME_CUSTOMIZE')) {
    for (const k of CUSTOMIZE_KEYS) (out as any)[k] = DEFAULT_THEME_SETTINGS[k];
  }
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
      if (k in requested && requested[k] !== current[k] && requested[k] !== DEFAULT_THEME_SETTINGS[k]) {
        throw PlanAccessService.upgradeError('THEME_CUSTOMIZE');
      }
    }
  }
}
