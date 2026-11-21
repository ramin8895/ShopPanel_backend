import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';
import { MenuSettings, normalizeMenuSettings } from '../../common/utils/menu-settings';

@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService,
  ) {}

  private tenantId(): string {
    return this.cls.get('tenantId');
  }

  async get(): Promise<MenuSettings> {
    const t = await this.prisma.tenant.findUnique({
      where: { id: this.tenantId() },
      select: { menuSettings: true },
    });
    return normalizeMenuSettings(t?.menuSettings);
  }

  /** جایگزینی کامل منو بعد از پاک‌سازی؛ خروجی همان چیزی است که ذخیره شد */
  async update(body: unknown): Promise<MenuSettings> {
    const next = normalizeMenuSettings(body);
    await this.prisma.tenant.update({
      where: { id: this.tenantId() },
      data: { menuSettings: next as any },
    });
    return next;
  }
}
