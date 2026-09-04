import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthUser {
  userId: string;
  email: string;
  role: 'SUPER_ADMIN' | 'OWNER';
  /**
   * اگر مقدار داشته باشد یعنی این درخواست با توکن جانشینی آمده است:
   * کاربر «واقعی» فروشنده است ولی پشت فرمان یک سوپرادمین نشسته.
   */
  impersonatedBy?: string;
  impersonatorEmail?: string;
  /** توکن جانشینی فقط به این فروشگاه دسترسی دارد */
  impersonatedTenantId?: string;
}

export const CurrentUser = createParamDecorator(
  (data: keyof AuthUser | undefined, ctx: ExecutionContext): any => {
    const request = ctx.switchToHttp().getRequest();
    const user: AuthUser = request.user;
    return data ? user?.[data] : user;
  },
);
