import { Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * تشخیص origin مجاز برای CORS.
 *
 * چرا allowlist ساده کافی نیست: فروشنده‌ها دامنه‌ی اختصاصی دارند و استورفرانت
 * از مرورگر روی همان دامنه به api.nexcart.ir درخواست می‌زند. پس علاوه بر
 * *.nexcart.ir، دامنه‌های تأییدشده‌ی جدول Domain هم باید مجاز باشند.
 *
 * جست‌وجوی دیتابیس با کش ۵ دقیقه‌ای انجام می‌شود تا روی هر preflight یک
 * کوئری نخورد. (وقتی Redis آمد، این کش به آن‌جا منتقل می‌شود.)
 */

const CACHE_TTL_MS = 5 * 60 * 1000;
const NEXCART_HOST = /^https:\/\/([a-z0-9-]+\.)*nexcart\.ir$/i;

const TRUSTED_ORIGINS = new Set([
  'https://admin.lumieris.ir',
  'https://lumieris.ir',
  'https://www.lumieris.ir',
]);

export type CorsOriginFn = (
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) => void;

export function createCorsOriginChecker(prisma: PrismaService): CorsOriginFn {
  const logger = new Logger('Cors');
  let cache = new Set<string>();
  let cachedAt = 0;
  let inFlight: Promise<void> | null = null;

  async function refresh(): Promise<void> {
    const rows = await prisma.domain.findMany({
      where: { status: 'VERIFIED' },
      select: { domain: true },
    });
    cache = new Set(rows.map((r) => r.domain.toLowerCase()));
    cachedAt = Date.now();
  }

  async function isVerifiedDomain(host: string): Promise<boolean> {
    if (Date.now() - cachedAt > CACHE_TTL_MS) {
      // اگر چند درخواست هم‌زمان کش را منقضی ببینند، فقط یک کوئری برود
      inFlight ??= refresh()
        .catch((e) => {
          logger.error(`خواندن دامنه‌های تأییدشده شکست خورد: ${e}`);
          // کش قبلی را نگه می‌داریم؛ بهتر از رد کردن همه‌ی دامنه‌هاست
          cachedAt = Date.now();
        })
        .finally(() => {
          inFlight = null;
        });
      await inFlight;
    }
    return cache.has(host) || cache.has(host.replace(/^www\./, ''));
  }

  return (origin, callback) => {
    // درخواست بدون Origin: curl، سرور به سرور، وب‌هوک درگاه پرداخت
    if (!origin) return callback(null, true);

    if (TRUSTED_ORIGINS.has(origin.toLowerCase())) {
      return callback(null, true);
    }

    if (NEXCART_HOST.test(origin)) return callback(null, true);

    let host: string;
    try {
      const url = new URL(origin);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return callback(null, false);
      }
      host = url.hostname.toLowerCase();
    } catch {
      return callback(null, false);
    }

    // محیط توسعه
    if (host === 'localhost' || host === '127.0.0.1') {
      return callback(null, process.env.NODE_ENV !== 'production');
    }

    isVerifiedDomain(host)
      .then((ok) => callback(null, ok))
      .catch(() => callback(null, false));
  };
}
