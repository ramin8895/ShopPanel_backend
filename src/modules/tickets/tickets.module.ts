import { Module } from '@nestjs/common';
import { SmsModule } from '../sms/sms.module';
import { AuditModule } from '../audit/audit.module';
import { TicketsService } from './tickets.service';
import { AdminTicketsController, SellerTicketsController } from './tickets.controller';

@Module({
  imports: [SmsModule, AuditModule],
  controllers: [SellerTicketsController, AdminTicketsController],
  providers: [TicketsService],
})
export class TicketsModule {}
