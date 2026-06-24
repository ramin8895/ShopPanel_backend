import { Module } from '@nestjs/common';
import { SmsModule } from '../sms/sms.module';
import { MailerService } from './mailer.service';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [SmsModule],
  providers: [MailerService, NotificationsService],
  exports: [NotificationsService, MailerService],
})
export class NotificationsModule {}
