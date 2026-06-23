import { Logger } from '@nestjs/common';
import { SmsProvider } from './sms-provider.interface';

/**
 * provider توسعه: پیامک را فقط در لاگ سرور چاپ می‌کند (بدون ارسال واقعی).
 * تا زمانی که سرویس پیامک واقعی تنظیم نشده، پیش‌فرض همین است.
 */
export class LogSmsProvider implements SmsProvider {
  private readonly logger = new Logger('SMS');

  async send(to: string, text: string): Promise<void> {
    this.logger.log(`(mock) → ${to}: ${text}`);
  }
}
