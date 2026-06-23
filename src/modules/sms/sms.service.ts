import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmsProvider } from './providers/sms-provider.interface';
import { LogSmsProvider } from './providers/log.provider';
import { KavenegarProvider } from './providers/kavenegar.provider';

/**
 * لایه‌ی انتزاعی پیامک. provider را از روی env انتخاب می‌کند:
 *   SMS_PROVIDER = log | kavenegar   (پیش‌فرض: log)
 *   SMS_API_KEY, SMS_SENDER          (برای کاوه‌نگار)
 * کمپین/سبد رهاشده/اعلان سفارش از همین سرویس استفاده می‌کنند.
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger('SmsService');
  private readonly provider: SmsProvider;

  constructor(private readonly config: ConfigService) {
    const kind = (config.get<string>('SMS_PROVIDER') || 'log').toLowerCase();
    const apiKey = config.get<string>('SMS_API_KEY');

    if (kind === 'kavenegar' && apiKey) {
      this.provider = new KavenegarProvider(
        apiKey,
        config.get<string>('SMS_SENDER'),
      );
    } else {
      this.provider = new LogSmsProvider();
    }
  }

  /** ارسال پیامک. خطا نباید جریان اصلی را بشکند (fire-and-forget). */
  async send(to: string, text: string): Promise<void> {
    try {
      await this.provider.send(to, text);
    } catch (e) {
      this.logger.warn(`SMS to ${to} failed: ${(e as Error).message}`);
    }
  }
}
