import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';

export interface JwtPayload {
  sub: string;
  email: string;
  role: 'SUPER_ADMIN' | 'OWNER';
  /** شناسه‌ی سوپرادمینی که جانشین شده — فقط در توکن جانشینی وجود دارد */
  imp?: string;
  /** ایمیل همان سوپرادمین (برای نمایش در نوار هشدار و لاگ) */
  impEmail?: string;
  /** توکن جانشینی فقط برای همین فروشگاه معتبر است */
  tid?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    // مقدار بازگشتی به request.user اضافه می‌شود
    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
      // در توکن عادی undefined است؛ هرجا مقدار داشته باشد یعنی حالت جانشینی
      impersonatedBy: payload.imp,
      impersonatorEmail: payload.impEmail,
      impersonatedTenantId: payload.tid,
    };
  }
}
