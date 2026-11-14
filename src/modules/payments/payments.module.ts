import { Module } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { TorobPayService } from './torobpay/torobpay.service';
import { DigiPayService } from './digipay/digipay.service';
import { SnappPayService } from './snappay/snappay.service';
import { CardToCardService } from './card2card/card-to-card.service';
import { AuditModule } from '../audit/audit.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * پرداخت‌ها — یک نمونه‌ی واحد (مهم: cron تطبیق ترب‌پی نباید دو بار اجرا شود،
 * پس PaymentsService/TorobPayService فقط از طریق همین ماژول provide می‌شوند).
 */
@Module({
  imports: [LoyaltyModule, NotificationsModule, AuditModule],
  providers: [PaymentsService, TorobPayService, DigiPayService, SnappPayService, CardToCardService],
  exports: [PaymentsService, TorobPayService, DigiPayService, SnappPayService, CardToCardService],
})
export class PaymentsModule {}
