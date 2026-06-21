import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  /** تنظیمات فروشگاه فعلی (upsert) */
  async getSettings() {
    const tenantId = this.cls.get<string>('tenantId');
    const existing = await this.prisma.storeSettings.findUnique({
      where: { tenantId },
    });
    return existing ?? { tenantId };
  }

  async updateSettings(data: Record<string, any>) {
    const tenantId = this.cls.get<string>('tenantId');
    return this.prisma.storeSettings.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
    });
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
