import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ClsService } from 'nestjs-cls';
import { REQUIRES_FEATURE_KEY } from '../decorators/requires-feature.decorator';
import { PlanAccessService } from '../../modules/plans/plan-access.service';
import type { PlanFeature } from '../../modules/plans/plans.config';

/**
 * گارد سراسری امکانات پلن: فقط روی endpointهای دارای @RequiresFeature() کار می‌کند.
 * tenant از CLS (هدر x-tenant-id) خوانده می‌شود؛ بررسی مالکیت با
 * TenantOwnershipGuard همان endpoint است.
 */
@Injectable()
export class PlanFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly cls: ClsService,
    private readonly access: PlanAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const feature = this.reflector.getAllAndOverride<PlanFeature | undefined>(
      REQUIRES_FEATURE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!feature) return true;

    const req = context.switchToHttp().getRequest();
    if (req.user?.role === 'SUPER_ADMIN') return true;

    const tenantId = this.cls.get<string>('tenantId');
    if (!tenantId) return true; // TenantOwnershipGuard خطای مناسب را می‌دهد

    await this.access.assert(tenantId, feature);
    return true;
  }
}
