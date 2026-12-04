import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { OtpService } from './otp.service';
import { ImpersonationService } from './impersonation.service';
import { SmsModule } from '../sms/sms.module';

@Module({
  imports: [
    PassportModule,
    SmsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        // پیش‌فرض ۳۰ روز: فروشنده تا یک ماه لاگین می‌ماند و هر بار بازگشت
        // نیازی به ورود دوباره ندارد.
        // (توکن جانشینی این پیش‌فرض را با expiresIn خودش بازنویسی می‌کند)
        signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN', '30d') },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, OtpService, ImpersonationService],
  // ImpersonationService برای AdminModule صادر می‌شود تا کد یک‌بارمصرف بسازد
  exports: [AuthService, ImpersonationService, OtpService],
})
export class AuthModule {}
