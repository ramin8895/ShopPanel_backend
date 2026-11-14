/**
 * همان slugify پنل فروشنده (fe/src/lib/slugify.ts): حروف فارسی حفظ می‌شود، فاصله ← «-»،
 * کاراکتر غیرمجاز (پرانتز، ...) حذف می‌شود. برای پیدا کردن دسته‌ای که با «نام» یا
 * اسلاگِ ناقص صدا زده شده استفاده می‌شود.
 */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^؀-ۿa-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}
