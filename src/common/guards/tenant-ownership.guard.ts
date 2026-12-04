import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * تضمین می‌کند کاربر احراز هویت‌شده، مالک tenant ای است که
 * در CLS (از روی هدر x-tenant-id) ست شده است.
 * SUPER_ADMIN از این بررسی معاف است.
 *
 * این گارد روی کنترلرهای پنل فروشنده (محصولات، سفارش‌ها و ...) قرار می‌گیرد.
 */
@Injectable()
export class TenantOwnershipGuard implements CanActivate {
  constructor(
    private readonly cls: ClsService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user;

    if (user?.role === 'SUPER_ADMIN') {
      return true;
    }

    const tenantId = this.cls.get<string>('tenantId');
    if (!tenantId) {
      throw new BadRequestException('Missing x-tenant-id header');
    }

    // توکن جانشینی فقط به همان فروشگاهی که برایش صادر شده دسترسی دارد.
    // بدون این بررسی، اگر فروشنده‌ای چند فروشگاه داشته باشد، ورود ادمین به
    // یکی از آن‌ها عملاً دسترسی به همه‌شان را می‌داد.
    if (
      user?.impersonatedTenantId &&
      tenantId !== user.impersonatedTenantId
    ) {
      throw new ForbiddenException(
        'توکن جانشینی فقط برای همان فروشگاه معتبر است',
      );
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerId: true, status: true },
    });
    if (!tenant) {
      throw new ForbiddenException('You do not have access to this store');
    }

    // فروشگاه تعلیق‌شده نباید از مسیرهای عادی پنل/API قابل استفاده باشد.
    if (tenant.status === 'SUSPENDED') {
      throw new ForbiddenException('دسترسی این فروشگاه به دلیل تعلیق غیرفعال است');
    }

    // مالک فروشگاه
    if (tenant.ownerId === user.userId) return true;

    // کارمند (عضو) فروشگاه
    const member = await this.prisma.tenantMember.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.userId } },
      select: { id: true },
    });
    if (member) return true;

    throw new ForbiddenException('You do not have access to this store');
  }
}
