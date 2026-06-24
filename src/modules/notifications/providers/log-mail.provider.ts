import { Logger } from '@nestjs/common';
import { MailMessage, MailProvider } from './mail-provider.interface';

/** provider پیش‌فرض توسعه: ایمیل را فقط در کنسول لاگ می‌کند (بدون ارسال واقعی) */
export class LogMailProvider implements MailProvider {
  private readonly logger = new Logger('LogMailProvider');

  async send(message: MailMessage): Promise<void> {
    this.logger.log(
      `[EMAIL] to=${message.to} | subject="${message.subject}" | ${message.text}`,
    );
  }
}
