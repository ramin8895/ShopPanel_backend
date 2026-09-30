import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';

/**
 * تشخیص فروشگاه از روی hostname (زیردامنه‌ی پلتفرم یا دامنه‌ی اختصاصی تأییدشده).
 * فقط فروشگاه‌های ACTIVE. نسخه‌ی مستقل از StorefrontService.resolveTenant برای
 * ماژول‌هایی که نباید به storefront وابسته شوند (ترب، ...). null = پیدا نشد.
 */
export async function resolveTenantByHost(
  prisma: Pick<PrismaClient, 'tenant' | 'domain'>,
  config: ConfigService,
  host: string,
): Promise<string | null> {
  const platformDomain = config.get<string>('PLATFORM_DOMAIN') ?? 'platform.com';
  const clean = host.toLowerCase().split(':')[0].replace(/^www\./, '');
  if (!clean) return null;

  if (clean.endsWith(`.${platformDomain}`)) {
    const subdomain = clean.slice(0, clean.length - platformDomain.length - 1);
    const t = await prisma.tenant.findFirst({
      where: { subdomain, status: 'ACTIVE' },
      select: { id: true },
    });
    return t?.id ?? null;
  }

  const d = await prisma.domain.findFirst({
    where: { domain: { in: [clean, `www.${clean}`] }, status: 'VERIFIED' },
    select: { tenantId: true, tenant: { select: { status: true } } },
  });
  return d?.tenant?.status === 'ACTIVE' ? d.tenantId : null;
}
