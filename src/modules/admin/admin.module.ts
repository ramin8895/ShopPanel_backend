import { Module } from '@nestjs/common';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { SmsModule } from '../sms/sms.module';
import { AdminController } from './admin.controller';
import { AdminStoresController } from './admin-stores.controller';
import { AdminService } from './admin.service';
import { AdminStoresService } from './admin-stores.service';
import { SystemStatsService } from './system-stats.service';   // ← اضافه شد

@Module({
  imports: [SubscriptionsModule, AuditModule, AuthModule, SmsModule],
  controllers: [AdminController, AdminStoresController],
  providers: [AdminService, AdminStoresService, SystemStatsService],  // ← اضافه شد
})
export class AdminModule {}
