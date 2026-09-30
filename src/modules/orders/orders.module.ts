import { Module } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { SmsModule } from '../sms/sms.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [SmsModule, PaymentsModule],
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
