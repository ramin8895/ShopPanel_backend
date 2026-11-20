import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * دسترسی به اطلاعات مالی (بهای تمام‌شده، سود، هزینه‌ها): فقط مالک فروشگاه،
 * کارمند با نقش MANAGER و سوپرادمین. کارمند عادی (STAFF) ممنوع است.
 * همیشه بعد از TenantOwnershipGuard می‌آید.
 */
@Injectable()
export class FinanceAccessGuard implements CanActivate {
  constructor(
    private readonly cls: ClsService,
    private readonly prisma: PrismaService,
  ) {}

  /** مالک / MANAGER / سوپرادمین؟ (برای استفاده‌ی مستقیم در سرویس‌ها) */
  async allowed(user: { userId: string; role: string } | undefined): Promise<boolean> {
    if (!user) return false;
    if (user.role === 'SUPER_ADMIN') return true;
    const tenantId = this.cls.get<string>('tenantId');
    if (!tenantId) return false;
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { ownerId: true } });
    if (tenant?.ownerId === user.userId) return true;
    const member = await this.prisma.tenantMember.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.userId } },
      select: { role: true },
    });
    return member?.role === 'MANAGER';
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    if (await this.allowed(req.user)) return true;
    throw new ForbiddenException('دسترسی به بخش مالی فقط برای مالک و مدیر فروشگاه است');
  }
}
