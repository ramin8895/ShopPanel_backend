import { Module } from '@nestjs/common';
import { AdminSmsService } from './admin-sms.service';
import { AdminSmsController } from './admin-sms.controller';
import { SmsModule } from '../sms/sms.module';
import { AuditModule } from '../audit/audit.module';
import { AdminModule } from '../admin/admin.module';

@Module({
  imports: [SmsModule, AuditModule, AdminModule],
  controllers: [AdminSmsController],
  providers: [AdminSmsService],
  exports: [AdminSmsService],
})
export class AdminSmsModule {}
