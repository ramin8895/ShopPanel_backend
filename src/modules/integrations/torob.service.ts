import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';
import { resolveStoreBaseUrl } from '../../common/utils/store-url';

@Injectable()
export class TorobService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
  ) {}

  /**
   * آدرس‌هایی که فروشنده به پشتیبانی ترب می‌دهد:
   *  - apiUrl: Torob API v3 روی دامنه‌ی خود فروشگاه (مسیر اصلی و توصیه‌شده)
   *  - sitemapUrl: برای خزنده‌ی ترب (مسیر جایگزین، همراه متاتگ‌های صفحه‌ی محصول)
   *  - feedUrl: فید XML قدیمی (سازگاری)
   */
  async urls(tenantId: string) {
    const apiBase = this.config.get<string>('PUBLIC_BASE_URL') ?? '';
    const store = await resolveStoreBaseUrl(this.prisma, this.config, tenantId);
    return {
      apiUrl: `${store}/torob_api/v3/products`,
      sitemapUrl: `${store}/sitemap.xml`,
      feedUrl: `${apiBase}/api/feed/torob/${tenantId}.xml`,
    };
  }

  /**
   * فعال‌سازی ترب = ساخت/فعال‌کردن رکورد و برگرداندن آدرس‌ها.
   */
  async enable() {
    const tenantId = this.cls.get<string>('tenantId');
    const urls = await this.urls(tenantId);

    await this.prisma.integration.upsert({
      where: { tenantId_type: { tenantId, type: 'TOROB' } },
      create: {
        tenantId,
        type: 'TOROB',
        status: 'CONNECTED',
        connectedAt: new Date(),
        config: urls,
      },
      update: {
        status: 'CONNECTED',
        connectedAt: new Date(),
        config: urls,
      },
    });

    return urls;
  }

  async disable() {
    const tenantId = this.cls.get<string>('tenantId');
    await this.prisma.integration.updateMany({
      where: { tenantId, type: 'TOROB' },
      data: { status: 'DISCONNECTED' },
    });
    return { disconnected: true };
  }

  async getStatus() {
    const tenantId = this.cls.get<string>('tenantId');
    const integration = await this.prisma.integration.findUnique({
      where: { tenantId_type: { tenantId, type: 'TOROB' } },
    });
    return integration ?? { status: 'DISCONNECTED' };
  }
}
