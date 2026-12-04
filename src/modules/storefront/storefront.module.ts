import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { StorefrontService } from './storefront.service';
import { StorefrontController } from './storefront.controller';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerAddressesService } from './customer-addresses.service';
import { PaymentsModule } from '../payments/payments.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { CouponsModule } from '../coupons/coupons.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    AuthModule,
    LoyaltyModule,
    CouponsModule,
    NotificationsModule,
    PaymentsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN', '7d') },
      }),
    }),
  ],
  controllers: [StorefrontController],
  providers: [StorefrontService, CustomerAuthService, CustomerAddressesService],
  // چت پشتیبانی برای تشخیص فروشگاه از host و توکن مشتری از همین‌ها استفاده می‌کند
  exports: [StorefrontService, CustomerAuthService, CustomerAddressesService],
})
export class StorefrontModule {}
