import { Module } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { TorobPayService } from './torobpay/torobpay.service';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * پرداخت‌ها — یک نمونه‌ی واحد (مهم: cron تطبیق ترب‌پی نباید دو بار اجرا شود،
 * پس PaymentsService/TorobPayService فقط از طریق همین ماژول provide می‌شوند).
 */
@Module({
  imports: [LoyaltyModule, NotificationsModule],
  providers: [PaymentsService, TorobPayService],
  exports: [PaymentsService, TorobPayService],
})
export class PaymentsModule {}
