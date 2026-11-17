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
  ],
  providers: [
    AdminService,
    AdminStoresService,
    AdminAnalyticsService,
    BackupService,          // ← جدید
    SystemStatsService,     // ← از Step 1
  ],
})
export class AdminModule {}
