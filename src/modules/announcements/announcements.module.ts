import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AdminSmsModule } from '../admin-sms/admin-sms.module';
import { AnnouncementsService } from './announcements.service';
import { AdminAnnouncementsController, SellerAnnouncementsController } from './announcements.controller';

@Module({
  imports: [AuditModule, AdminSmsModule],
  controllers: [SellerAnnouncementsController, AdminAnnouncementsController],
  providers: [AnnouncementsService],
})
export class AnnouncementsModule {}
