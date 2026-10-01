/**
 * نرمال‌سازی مسیر برای مقایسه‌ی ریدایرکت: هر دو سمت (ذخیره و درخواست)
 * باید دقیقاً یک شکل داشته باشند، وگرنه اسلاگ فارسی یک‌بار encode‌شده و
 * یک‌بار decode‌شده با هم جور نمی‌شوند.
 *  - دامنه و کوئری و # حذف
 *  - percent-decode (اسلاگ فارسی)
 *  - اسلش انتهایی حذف (به‌جز خود «/»)
 *  - اسلش‌های تکراری یکی
 */
export function normalizePath(raw: string): string {
  let p = String(raw ?? '').trim();
  if (!p) return '';
  try {
    if (/^https?:\/\//i.test(p)) p = new URL(p).pathname;
  } catch {
    /* نامعتبر → همان رشته */
  }
  p = p.split('#')[0].split('?')[0];
  try {
    p = decodeURIComponent(p);
  } catch {
    /* درصد ناقص → همان */
  }
  if (!p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p.slice(0, 500);
}

/** مقصد: مسیر داخلی نرمال‌شده یا URL کامل http(s) */
export function normalizeTarget(raw: string): string {
  const t = String(raw ?? '').trim();
  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t);
      return u.toString().slice(0, 1000);
    } catch {
      return '';
    }
  }
  return normalizePath(t);
}

/** مسیرهایی که ربات‌های اسکنر می‌زنند و جایی در لاگ ۴۰۴ ندارند */
const JUNK =
  /(\.(php|asp|aspx|jsp|cgi|env|git|sql|bak|zip|tar|gz|ini|log|xml\.gz)$)|(^\/(wp-|wordpress|xmlrpc|cgi-bin|phpmyadmin|\.well-known|admin|vendor|\.git|\.env))|(\/(_next|api|static)\/)/i;

export function isJunk404(path: string): boolean {
  return !path || path.length > 300 || JUNK.test(path);
}

/** مسیرهای قابل ریدایرکت: سیستمی‌ها هرگز ریدایرکت نمی‌شوند */
const RESERVED = /^\/(_next|api|checkout|cart|account|login|register|payment|torob_api)(\/|$)/i;

export function isReservedPath(path: string): boolean {
  return path === '/' || RESERVED.test(path);
}
