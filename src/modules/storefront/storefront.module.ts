import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { StorefrontService } from './storefront.service';
import { StorefrontController } from './storefront.controller';
import { CustomerAuthService } from './customer-auth.service';
import { PaymentsService } from '../payments/payments.service';
import { LoyaltyModule } from '../loyalty/loyalty.module';

@Module({
  imports: [
    LoyaltyModule,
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
  providers: [StorefrontService, CustomerAuthService, PaymentsService],
})
export class StorefrontModule {}
