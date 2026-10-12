import { extname, join, resolve } from 'path';

/**
 * فایل‌های کالای فایلی عمداً بیرون از پوشه‌ی عمومی `uploads/` (که nginx و
 * useStaticAssets مستقیم سرو می‌کنند) ذخیره می‌شوند؛ تنها راه دسترسی، لینک
 * توکن‌دار DownloadGrant است.
 */
export function privateRoot(): string {
  return resolve(process.env.PRIVATE_UPLOADS_DIR || join(process.cwd(), 'private-uploads'));
}

export const DIGITAL_SUBDIR = 'digital';

/** سقف حجم هر فایل (بایت). nginx هم باید برای این مسیر client_max_body_size بالاتری داشته باشد. */
export const DIGITAL_MAX_BYTES = Number(process.env.DIGITAL_MAX_MB || 200) * 1024 * 1024;

/** سقف تعداد فایل برای هر محصول */
export const DIGITAL_MAX_FILES = 10;

/**
 * پسوندهای مجاز. فایل‌های اجرایی و صفحات وب عمداً نیستند تا پلتفرم محل
 * پخش بدافزار یا فیشینگ نشود. همه‌چیز با Content-Disposition: attachment سرو
 * می‌شود، پس حتی PDF هم در دامنه‌ی api رندر نمی‌شود.
 */
export const DIGITAL_ALLOWED_EXT = [
  // سند و کتاب
  '.pdf', '.epub', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv', '.odt',
  // فشرده
  '.zip', '.rar', '.7z',
  // صوت و تصویر
  '.mp3', '.m4a', '.wav', '.ogg', '.mp4', '.mkv', '.mov', '.webm',
  // طراحی و عکس
  '.jpg', '.jpeg', '.png', '.webp', '.psd', '.ai', '.eps', '.svg', '.fig', '.sketch', '.xd', '.cdr', '.tif', '.tiff',
  // فونت
  '.ttf', '.otf', '.woff', '.woff2',
];

export function isAllowedDigitalFile(name: string) {
  return DIGITAL_ALLOWED_EXT.includes(extname(name).toLowerCase());
}

/** وضعیت‌هایی که فروشنده با آن‌ها سفارش دستی (کارت‌به‌کارت/در محل) را قطعی می‌کند */
export const CONFIRMED_STATUSES = ['PROCESSING', 'SHIPPED', 'DELIVERED'];

/**
 * آیا دانلود این سفارش باز است؟
 *  - لغوشده: هرگز
 *  - پرداخت آنلاین موفق: بله
 *  - سفارش دستی (بدون درگاه): وقتی فروشنده وضعیت را «در حال پردازش» یا
 *    جلوتر ببرد (یعنی پول را گرفته)
 */
export function downloadsUnlocked(o: {
  status: string;
  paymentStatus: string;
  paymentGateway: string | null;
}) {
  if (o.status === 'CANCELLED') return false;
  if (o.paymentStatus === 'SUCCESS') return true;
  return !o.paymentGateway && CONFIRMED_STATUSES.includes(o.status);
}

/** موجودی نمایشی کالای فایلی برای استورفرانت (تمام‌شدنی نیست) */
export const DIGITAL_STOCK = 9999;
