import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  /**
   * تنظیمات فروشگاه فعلی به‌همراه نام نمایشی.
   * نام روی Tenant است نه StoreSettings، ولی برای پنل یک‌جا برگردانده می‌شود.
   */
  async getSettings() {
    const tenantId = this.cls.get<string>('tenantId');
    const [tenant, existing] = await Promise.all([
      this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      }),
      this.prisma.storeSettings.findUnique({ where: { tenantId } }),
    ]);
    return { ...(existing ?? { tenantId }), name: tenant?.name ?? '' };
  }

  async updateSettings(data: Record<string, any>) {
    const tenantId = this.cls.get<string>('tenantId');
    // نام نمایشی روی Tenant ذخیره می‌شود؛ بقیه روی StoreSettings
    const { name, ...settings } = data;

    const [tenant, saved] = await this.prisma.$transaction([
      name !== undefined
        ? this.prisma.tenant.update({
            where: { id: tenantId },
            data: { name: String(name).trim() },
            select: { name: true },
          })
        : this.prisma.tenant.findUnique({
            where: { id: tenantId },
            select: { name: true },
          }),
      this.prisma.storeSettings.upsert({
        where: { tenantId },
        create: { tenantId, ...settings },
        update: settings,
      }),
    ]);

    return { ...saved, name: tenant?.name ?? '' };
  }

  /** تنظیمات درگاه پرداخت فروشگاه (upsert) */
  async getPayment() {
    const tenantId = this.cls.get<string>('tenantId');
    const existing = await this.prisma.paymentSetting.findUnique({
      where: { tenantId },
    });
    return (
      existing ?? { tenantId, gateway: 'ZARINPAL', enabled: false, testMode: true }
    );
  }

  async updatePayment(data: {
    gateway?: string;
    merchantId?: string;
    enabled?: boolean;
    testMode?: boolean;
  }) {
    const tenantId = this.cls.get<string>('tenantId');
    return this.prisma.paymentSetting.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
    });
  }

  /** پروفایل کاربر */
  getProfile(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, fullName: true, phone: true, role: true },
    });
  }

  updateProfile(userId: string, data: { fullName?: string; phone?: string }) {
    return this.prisma.user.update({
      where: { id: userId },
      data,
      select: { id: true, email: true, fullName: true, phone: true },
    });
  }
}
