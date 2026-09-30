import { Module } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { SettingsController } from './settings.controller';
import { SmsModule } from '../sms/sms.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [SmsModule, PaymentsModule],
  controllers: [SettingsController],
  providers: [SettingsService],
})
export class SettingsModule {}
