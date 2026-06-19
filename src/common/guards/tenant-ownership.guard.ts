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

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerId: true, status: true },
    });

    if (!tenant || tenant.ownerId !== user.userId) {
      throw new ForbiddenException('You do not have access to this store');
    }

    return true;
  }
}
