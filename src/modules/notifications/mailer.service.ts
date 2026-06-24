import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailMessage, MailProvider } from './providers/mail-provider.interface';
import { LogMailProvider } from './providers/log-mail.provider';
import { SmtpMailProvider } from './providers/smtp-mail.provider';

/**
 * لایه‌ی انتزاعی ایمیل. provider را از روی env انتخاب می‌کند:
 *   MAIL_PROVIDER = log | smtp        (پیش‌فرض: log)
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger('MailerService');
  private readonly provider: MailProvider;

  constructor(private readonly config: ConfigService) {
    const kind = (config.get<string>('MAIL_PROVIDER') || 'log').toLowerCase();
    const host = config.get<string>('SMTP_HOST');

    if (kind === 'smtp' && host) {
      this.provider = new SmtpMailProvider({
        host,
        port: Number(config.get<string>('SMTP_PORT') || 587),
        user: config.get<string>('SMTP_USER'),
        pass: config.get<string>('SMTP_PASS'),
        from:
          config.get<string>('SMTP_FROM') ||
          config.get<string>('SMTP_USER') ||
          'no-reply@localhost',
      });
    } else {
      this.provider = new LogMailProvider();
    }
  }

  /** ارسال ایمیل. خطا نباید جریان اصلی را بشکند (fire-and-forget). */
  async send(message: MailMessage): Promise<void> {
    if (!message.to) return;
    try {
      await this.provider.send(message);
    } catch (e) {
      this.logger.warn(
        `Email to ${message.to} failed: ${(e as Error).message}`,
      );
    }
  }
}
