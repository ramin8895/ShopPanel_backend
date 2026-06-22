import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * اجازه‌ی عملیات نوشتنی (افزودن/ویرایش) را فقط در صورت فعال‌بودن اشتراک فروشگاه می‌دهد.
 * SUPER_ADMIN معاف است. روی endpointهای نوشتنیِ کاتالوگ قرار می‌گیرد.
 * باید بعد از TenantOwnershipGuard اعمال شود (تا tenant مشخص و معتبر باشد).
 */
@Injectable()
export class ActiveSubscriptionGuard implements CanActivate {
  constructor(
    private readonly cls: ClsService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (req.user?.role === 'SUPER_ADMIN') return true;

    const tenantId = this.cls.get<string>('tenantId');
    if (!tenantId) throw new ForbiddenException('فروشگاه مشخص نیست');

    const sub = await this.prisma.subscription.findUnique({
      where: { tenantId },
      select: { status: true, expiresAt: true },
    });
    const active =
      !!sub && sub.status === 'ACTIVE' && sub.expiresAt > new Date();

    if (!active) {
      throw new ForbiddenException(
        'اشتراک فروشگاه فعال نیست؛ برای افزودن یا ویرایش، اشتراک را تمدید کنید.',
      );
    }
    return true;
  }
}
