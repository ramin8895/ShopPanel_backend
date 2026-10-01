import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';

/**
 * تشخیص فروشگاه از host (زیردامنه‌ی پلتفرم یا دامنه‌ی اختصاصیِ تأییدشده).
 * فقط فروشگاه‌های ACTIVE. نسخه‌ی مستقل از StorefrontService برای ماژول‌هایی
 * که نباید به StorefrontModule وابسته شوند (وابستگی حلقوی ماژول‌ها).
 */
export async function resolveTenantByHost(
  prisma: Pick<PrismaClient, 'tenant' | 'domain'>,
  config: ConfigService,
  host: string,
): Promise<string> {
  const platformDomain = config.get<string>('PLATFORM_DOMAIN') ?? 'platform.com';
  const cleanHost = String(host ?? '').toLowerCase().split(':')[0];
  let tenantId: string | null = null;
  if (cleanHost.endsWith(`.${platformDomain}`)) {
    const subdomain = cleanHost.slice(0, cleanHost.length - platformDomain.length - 1);
    const t = await prisma.tenant.findFirst({
      where: { subdomain, status: 'ACTIVE' },
      select: { id: true },
    });
    tenantId = t?.id ?? null;
  } else if (cleanHost) {
    const d = await prisma.domain.findFirst({
      where: { domain: cleanHost, status: 'VERIFIED' },
      select: { tenantId: true, tenant: { select: { status: true } } },
    });
    if (d?.tenant?.status === 'ACTIVE') tenantId = d.tenantId;
  }
  if (!tenantId) throw new NotFoundException('فروشگاه پیدا نشد');
  return tenantId;
}
