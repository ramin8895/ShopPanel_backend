import { Module } from '@nestjs/common';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { SmsModule } from '../sms/sms.module';
import { AdminController } from './admin.controller';
import { AdminStoresController } from './admin-stores.controller';
import { AdminBackupController } from './admin-backup.controller';   // ← جدید
import { AdminAnalyticsController } from './admin-analytics.controller';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminCustomersController } from './admin-customers.controller';
import { AdminCustomersService } from './admin-customers.service';
import { AdminFinanceController } from './admin-finance.controller';
import { AdminFinanceService } from './admin-finance.service';
import { AdminService } from './admin.service';
import { AdminStoresService } from './admin-stores.service';
import { BackupService } from './backup.service';                     // ← جدید
import { SystemStatsService } from './system-stats.service';          // ← از Step 1

@Module({
  imports: [SubscriptionsModule, AuditModule, AuthModule, SmsModule],
  controllers: [
    AdminController,
    AdminStoresController,
    AdminBackupController,  // ← جدید
    AdminAnalyticsController,
    AdminFinanceController,
    AdminCustomersController,
  ],
  providers: [
    AdminService,
    AdminStoresService,
    AdminAnalyticsService,
    AdminFinanceService,
    AdminCustomersService,
    BackupService,          // ← جدید
    SystemStatsService,     // ← از Step 1
  ],
  // پیامک گروهی از سگمنت‌های CRM برای انتخاب مخاطب استفاده می‌کند
  exports: [AdminCustomersService],
})
export class AdminModule {}
