import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { NO_IMPERSONATION_KEY } from '../decorators/auth.decorators';

/**
 * endpointهای علامت‌خورده با @NoImpersonation() را وقتی توکن جانشینی است
 * مسدود می‌کند. سراسری ثبت می‌شود (APP_GUARD) و روی بقیه‌ی مسیرها بی‌اثر است.
 */
@Injectable()
export class ImpersonationGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const blocked = this.reflector.getAllAndOverride<boolean>(
      NO_IMPERSONATION_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!blocked) return true;

    const { user } = context.switchToHttp().getRequest();
    if (user?.impersonatedBy) {
      throw new ForbiddenException(
        'این عملیات در حالت جانشینی مجاز نیست. برای انجامش باید خود فروشنده وارد شود.',
      );
    }
    return true;
  }
}
