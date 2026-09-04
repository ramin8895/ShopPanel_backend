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
 * فقط مالک فروشگاه (یا SUPER_ADMIN) مجاز است — برای عملیات حساس مثل
 * مدیریت کارمندان. کارمندان عضو نمی‌توانند کارمند دیگری اضافه/حذف کنند.
 */
@Injectable()
export class TenantOwnerGuard implements CanActivate {
  constructor(
    private readonly cls: ClsService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user;

    if (user?.role === 'SUPER_ADMIN') return true;

    const tenantId = this.cls.get<string>('tenantId');
    if (!tenantId) throw new BadRequestException('Missing x-tenant-id header');

    // توکن جانشینی فقط به همان فروشگاه محدود است
    if (user?.impersonatedTenantId && tenantId !== user.impersonatedTenantId) {
      throw new ForbiddenException(
        'توکن جانشینی فقط برای همان فروشگاه معتبر است',
      );
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerId: true },
    });
    if (!tenant || tenant.ownerId !== user.userId) {
      throw new ForbiddenException('فقط مالک فروشگاه مجاز است');
    }
    return true;
  }
}
