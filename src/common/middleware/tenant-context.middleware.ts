import { Injectable, NestMiddleware } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { Request, Response, NextFunction } from 'express';

/**
 * این middleware tenantId را از هدر `x-tenant-id` می‌خواند
 * و در CLS قرار می‌دهد تا PrismaService.scoped از آن استفاده کند.
 *
 * منبع tenantId بسته به نوع درخواست:
 *  - پنل فروشنده: فرانت‌اند بعد از انتخاب فروشگاه، x-tenant-id را می‌فرستد
 *    (و در سرویس، مالکیت کاربر روی آن tenant باید چک شود)
 *  - storefront عمومی: از روی subdomain یا custom domain resolve می‌شود
 *    (در یک middleware جداگانه‌ی public)
 *
 * توجه: این middleware صرفاً مقدار را ست می‌کند؛ اعتبارسنجی مالکیت
 * در TenantsService / گاردهای اختصاصی انجام می‌شود.
 */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  constructor(private readonly cls: ClsService) {}

  use(req: Request, _res: Response, next: NextFunction) {
    const tenantId = req.headers['x-tenant-id'];
    if (typeof tenantId === 'string' && tenantId.length > 0) {
      this.cls.set('tenantId', tenantId);
    }
    next();
  }
}
