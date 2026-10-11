import { Module } from '@nestjs/common';
import { AdminSmsService } from './admin-sms.service';
import { AdminSmsController } from './admin-sms.controller';
import { SmsModule } from '../sms/sms.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [SmsModule, AuditModule],
  controllers: [AdminSmsController],
  providers: [AdminSmsService],
  exports: [AdminSmsService],
})
export class AdminSmsModule {}
