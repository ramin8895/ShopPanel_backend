import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

@Injectable()
export class TorobService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
  ) {}

  /**
   * فعال‌سازی ترب = ساخت/فعال‌کردن رکورد و برگرداندن آدرس فید.
   * فروشنده این URL را در پنل ترب (بخش ادغام) ثبت می‌کند.
   */
  async enable() {
    const tenantId = this.cls.get<string>('tenantId');
    const baseUrl = this.config.get<string>('PUBLIC_BASE_URL') ?? '';
    const feedUrl = `${baseUrl}/api/feed/torob/${tenantId}.xml`;

    await this.prisma.integration.upsert({
      where: { tenantId_type: { tenantId, type: 'TOROB' } },
      create: {
        tenantId,
        type: 'TOROB',
        status: 'CONNECTED',
        connectedAt: new Date(),
        config: { feedUrl },
      },
      update: {
        status: 'CONNECTED',
        connectedAt: new Date(),
        config: { feedUrl },
      },
    });

    return { feedUrl };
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
