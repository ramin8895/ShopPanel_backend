import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { CreateTenantDto, UpdateTenantDto } from './dto/tenant.dto';
import { normalizeThemeSettings } from '../../common/utils/theme-settings';
import { PlanAccessService } from '../plans/plan-access.service';
import { assertThemeAllowed, themeForPlan } from '../plans/plan-theme';

export const RESERVED_SUBDOMAINS = new Set([
  'www',
  'api',
  'admin',
  'app',
  'dash',
  'dashboard',
  'mail',
  'static',
  'cdn',
  'assets',
  'verify',
  'status',
  'help',
  'support',
  'blog',
  'lumiere',
]);

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly access: PlanAccessService,
  ) {}

  async create(ownerId: string, dto: CreateTenantDto) {
    const subdomain = dto.subdomain.toLowerCase();

    if (RESERVED_SUBDOMAINS.has(subdomain)) {
      throw new BadRequestException('این ساب‌دامین رزرو شده است');
    }

    const existing = await this.prisma.tenant.findUnique({
      where: { subdomain },
    });
    if (existing) {
      throw new ConflictException('این ساب‌دامین قبلاً گرفته شده است');
    }

    // اولین فروشگاهِ این کاربر؟ (پیش از ساخت شمرده می‌شود)
    const isFirstStore =
      (await this.prisma.tenant.count({ where: { ownerId } })) === 0;

    const tenant = await this.prisma.tenant.create({
      data: {
        ownerId,
        name: dto.name,
        subdomain,
        // بدون انتظار برای تأیید ادمین: فروشگاه همان لحظه روی زیردامنه بالا می‌آید.
        // (ادمین هنوز می‌تواند از پنل «تعلیق» کند)
        status: 'ACTIVE',
      },
    });

    // ۱۴ روز اشتراک آزمایشی رایگان فقط برای اولین فروشگاه
    if (isFirstStore) {
      await this.subscriptions.grantTrial(tenant.id);
    }

    return tenant;
  }

  /**
   * فروشگاه‌های کاربر: هم مالک و هم آن‌هایی که عضو (کارمند) است.
   *
   * onlyTenantId: در حالت جانشینی پر می‌شود تا ادمین فقط همان فروشگاهی را
   * ببیند که برایش لینک صادر شده، نه بقیه‌ی فروشگاه‌های همان فروشنده.
   */
  findByOwner(userId: string, onlyTenantId?: string) {
    return this.prisma.tenant.findMany({
      where: {
        ...(onlyTenantId ? { id: onlyTenantId } : {}),
        OR: [{ ownerId: userId }, { members: { some: { userId } } }],
      },
      include: { subscription: { include: { plan: true } }, domains: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOneForOwner(ownerId: string, tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      include: { subscription: { include: { plan: true } }, domains: true },
    });
    if (!tenant || tenant.ownerId !== ownerId) {
      throw new NotFoundException('فروشگاه پیدا نشد');
    }
    return tenant;
  }

  async update(ownerId: string, tenantId: string, dto: UpdateTenantDto) {
    const current = await this.findOneForOwner(ownerId, tenantId);
    const data: Record<string, any> = { ...dto };
    if (dto.themeSettings !== undefined) {
      // قالب‌های بوتیک/مگامارکت و شخصی‌سازی کامل طبق پلن
      const { features } = await this.access.get(tenantId);
      assertThemeAllowed(
        dto.themeSettings ?? undefined,
        normalizeThemeSettings(current.themeSettings ?? {}),
        features,
      );
      // ادغام با تنظیمات فعلی + حذف کلیدهای ناشناخته (JSON دلخواه ذخیره نشود)
      data.themeSettings = normalizeThemeSettings({
        ...((current.themeSettings as object) ?? {}),
        ...(dto.themeSettings ?? {}),
      });
    }
    return this.prisma.tenant.update({
      where: { id: tenantId },
      data,
    });
  }

  /**
   * resolve فروشگاه از روی host (برای storefront و middleware فرانت).
   * این متد public است و فقط فروشگاه‌های فعال را برمی‌گرداند.
   */
  async resolveByHost(host: string, platformDomain: string) {
    const cleanHost = host.toLowerCase().split(':')[0];

    // حالت ساب‌دامین پلتفرم: myshop.platform.com
    if (cleanHost.endsWith(`.${platformDomain}`)) {
      const subdomain = cleanHost.slice(
        0,
        cleanHost.length - platformDomain.length - 1,
      );
      const tenant = await this.prisma.tenant.findFirst({
        where: { subdomain, status: 'ACTIVE' },
        select: this.publicTenantSelect(),
      });
      if (!tenant) throw new NotFoundException('فروشگاه پیدا نشد');
      return this.withPlanTheme(tenant);
    }

    // حالت دامین اختصاصی
    const domain = await this.prisma.domain.findFirst({
      where: { domain: cleanHost, status: 'VERIFIED' },
      select: {
        tenant: { select: this.publicTenantSelect() },
      },
    });
    if (!domain?.tenant || domain.tenant.status !== 'ACTIVE') {
      throw new NotFoundException('فروشگاه پیدا نشد');
    }
    return this.withPlanTheme(domain.tenant);
  }

  /** ظاهر عمومی فروشگاه طبق پلن (قالب کلاسیک/پیش‌فرض برای پلن‌های پایین‌تر) */
  private async withPlanTheme<T extends { id: string; themeSettings: unknown }>(tenant: T) {
    const { features } = await this.access.get(tenant.id);
    return {
      ...tenant,
      themeSettings: themeForPlan(normalizeThemeSettings(tenant.themeSettings ?? {}), features),
    };
  }

  private publicTenantSelect() {
    return {
      id: true,
      name: true,
      subdomain: true,
      logoUrl: true,
      themeSettings: true,
      status: true,
    } as const;
  }
}
