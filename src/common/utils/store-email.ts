import { BadRequestException } from '@nestjs/common';

/**
 * ایمیل تماس فروشگاه (نمایش در فوتر/صفحه‌ی تماس): trim و lowercase؛ خالی = پاک‌کردن (null).
 * نه برای ورود است نه برای ارسال: فقط نمایش عمومی، پس اعتبارسنجی ساده و سخت‌گیرانه
 * (بدون نویسه‌ی کنترلی/فاصله) کافی است تا چیزی در href=mailto: ناامن ننشیند.
 */
export function normalizeStoreEmail(raw: unknown): string | null {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return null;
  if (v.length > 120 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v)) {
    throw new BadRequestException('ایمیل فروشگاه معتبر نیست (مثال: info@example.ir)');
  }
  return v;
}
