import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';

/**
 * آدرس پایه‌ی فروشگاه: دامنه‌ی اختصاصیِ تأییدشده (با SSL)، وگرنه زیردامنه‌ی پلتفرم.
 * در محیط غیر production به استورفرانت لوکال اشاره می‌کند.
 * (قبلاً فقط داخل PaymentsService بود؛ ترب و پنل سفارش هم لازمش دارند.)
 */
export async function resolveStoreBaseUrl(
  prisma: Pick<PrismaClient, 'domain' | 'tenant'>,
  config: ConfigService,
  tenantId: string,
): Promise<string> {
  if (config.get<string>('nodeEnv') !== 'production') {
    return config.get<string>('STOREFRONT_DEV_URL') || 'http://localhost:3001';
  }

  const custom = await prisma.domain.findFirst({
    where: { tenantId, status: 'VERIFIED', sslStatus: 'ISSUED' },
    orderBy: { createdAt: 'asc' },
    select: { domain: true },
  });
  if (custom?.domain) return `https://${custom.domain}`;

  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { subdomain: true },
  });
  const domain = config.get<string>('platformDomain') || 'nexcart.ir';
  return `https://${tenant?.subdomain}.${domain}`;
}

/**
 * آدرس مطلق فایل آپلودی. عکس‌ها به‌صورت «/uploads/x.jpg» ذخیره می‌شوند و
 * از روی دامنه‌ی API سرو می‌شوند، نه دامنه‌ی فروشگاه.
 */
export function absoluteAssetUrl(
  config: ConfigService,
  url: string | null | undefined,
): string | null {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  const base = (
    config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000'
  ).replace(/\/+$/, '');
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}
