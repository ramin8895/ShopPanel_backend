import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: ('SUPER_ADMIN' | 'OWNER')[]) =>
  SetMetadata(ROLES_KEY, roles);

export const NO_IMPERSONATION_KEY = 'noImpersonation';
/**
 * این endpoint در حالت جانشینی مسدود است.
 *
 * روی هر عملیاتی بگذار که می‌تواند دسترسی *ماندگار* به حساب فروشنده بسازد یا
 * پول را جابه‌جا کند: تمدید توکن، تغییر شماره/ایمیل کاربر، افزودن کارمند.
 * بدون این‌ها جانشینی عملاً یعنی «هر ادمینی می‌تواند حساب هر فروشنده‌ای را
 * برای همیشه بردارد» — که با یک لاگ ممیزی جبران نمی‌شود.
 */
export const NoImpersonation = () => SetMetadata(NO_IMPERSONATION_KEY, true);
