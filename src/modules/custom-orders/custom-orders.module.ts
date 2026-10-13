import { Global, Module } from '@nestjs/common';
import { SmsModule } from '../sms/sms.module';
import { CustomOrdersService } from './custom-orders.service';
import {
  CustomFilesController,
  CustomOrdersPublicController,
  CustomOrdersSellerController,
} from './custom-orders.controller';

@Global()
@Module({
  imports: [SmsModule],
  controllers: [CustomOrdersPublicController, CustomFilesController, CustomOrdersSellerController],
  providers: [CustomOrdersService],
  exports: [CustomOrdersService],
})
export class CustomOrdersModule {}
