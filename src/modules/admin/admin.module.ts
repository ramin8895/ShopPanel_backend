import { Module } from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { SmsModule } from '../sms/sms.module';
import { AdminStoresService } from './admin-stores.service';
import { AdminStoresController } from './admin-stores.controller';

@Module({
  // AuthModule برای ImpersonationService (ساخت کد یک‌بارمصرف جانشینی)
  imports: [SubscriptionsModule, AuditModule, AuthModule, SmsModule],
  controllers: [AdminController, AdminStoresController],
  providers: [AdminService, AdminStoresService],
})
export class AdminModule {}
