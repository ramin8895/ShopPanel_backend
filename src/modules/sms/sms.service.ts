import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SmsProvider } from './providers/sms-provider.interface';
import { LogSmsProvider } from './providers/log.provider';
import { KavenegarProvider } from './providers/kavenegar.provider';
import { SmsIrProvider } from './providers/smsir.provider';
import { IpPanelProvider } from './providers/ippanel.provider';

/**
 * لایه‌ی انتزاعی پیامک. provider را از روی env انتخاب می‌کند:
 *   SMS_PROVIDER = log | ippanel | kavenegar | smsir   (پیش‌فرض: log)
 *   SMS_API_KEY, SMS_SENDER                   (برای سرویس‌دهنده‌ی واقعی)
 *     - ippanel: SMS_API_KEY = توکن API، SMS_SENDER = شماره خط (E.164، مثل +983000505)
 *     - smsir: SMS_API_KEY = کلید API، SMS_SENDER = شماره خط
 * کمپین/سبد رهاشده/اعلان سفارش/کد تأیید از همین سرویس استفاده می‌کنند.
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger('SmsService');
  private readonly provider: SmsProvider;
  /** کد الگوی OTP (اگر تنظیم شده باشد، کد تأیید با pattern فرستاده می‌شود) */
  private readonly otpPattern?: string;
  /** نام متغیر کد در الگو (پیش‌فرض: code) */
  private readonly otpPatternVar: string;

  /**
   * سقف روزانه‌ی سراسری ارسال پیامک — پشتیبانِ آخر.
   * سقف‌های per-IP (throttler/nginx) و per-phone (OtpService) لایه‌های
   * قبلی‌اند؛ این یکی برای چیزی است که پیش‌بینی نکرده‌ایم: باگ حلقه، کمپین
   * اشتباه، یا مسیر سوءاستفاده‌ی ناشناخته. با SMS_DAILY_LIMIT=0 خاموش می‌شود.
   */
  private readonly dailyLimit: number;
  private sentToday = 0;
  private counterDate = '';
  private limitWarned = false;

  constructor(private readonly config: ConfigService) {
    const kind = (config.get<string>('SMS_PROVIDER') || 'log').toLowerCase();
    const apiKey = config.get<string>('SMS_API_KEY');
    const sender = config.get<string>('SMS_SENDER');

    if (kind === 'ippanel' && apiKey) {
      // SMS_IPPANEL_URL اختیاری: برای عبور از بلاک CDN ایرانی روی سرور خارجی،
      // می‌توان به یک پروکسیِ ایرانی اشاره داد.
      const url = config.get<string>('SMS_IPPANEL_URL');
      this.provider = new IpPanelProvider(apiKey, sender, url);
    } else if (kind === 'smsir' && apiKey) {
      this.provider = new SmsIrProvider(apiKey, sender);
    } else if (kind === 'kavenegar' && apiKey) {
      this.provider = new KavenegarProvider(apiKey, sender);
    } else {
      this.provider = new LogSmsProvider();
    }

    this.otpPattern = config.get<string>('SMS_OTP_PATTERN') || undefined;
    this.otpPatternVar = config.get<string>('SMS_OTP_PATTERN_VAR') || 'code';

    const raw = config.get<string>('SMS_DAILY_LIMIT');
    this.dailyLimit = raw === undefined ? 2000 : Number(raw);
  }

  /**
   * آیا هنوز اجازه‌ی ارسال داریم؟ شمارنده روزانه ریست می‌شود.
   * توجه: شمارنده در حافظه‌ی همین پروسه است، پس با ری‌استارت صفر می‌شود و در
   * حالت cluster بین instanceها مشترک نیست. برای سقف دقیق‌تر باید به Redis
   * منتقل شود (فاز ۲) — این نسخه فقط برای گرفتن جلوی فاجعه است.
   */
  private allowSend(): boolean {
    if (!this.dailyLimit || this.dailyLimit <= 0) return true;

    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.counterDate) {
      this.counterDate = today;
      this.sentToday = 0;
      this.limitWarned = false;
    }

    if (this.sentToday >= this.dailyLimit) {
      if (!this.limitWarned) {
        this.limitWarned = true;
        this.logger.error(
          `🚨 سقف روزانه‌ی پیامک (${this.dailyLimit}) پر شد — ارسال‌ها تا فردا متوقف شدند. ` +
            `اگر عمدی است SMS_DAILY_LIMIT را بالا ببر، وگرنه دنبال سوءاستفاده بگرد.`,
        );
      }
      return false;
    }

    this.sentToday++;
    return true;
  }

  /** ارسال پیامک. خطا نباید جریان اصلی را بشکند (fire-and-forget). */
  async send(to: string, text: string): Promise<void> {
    if (!this.allowSend()) return;
    try {
      await this.provider.send(to, text);
    } catch (e) {
      this.logger.warn(`SMS to ${to} failed: ${(e as Error).message}`);
    }
  }

  /** ارسال با الگو؛ اگر provider الگو نداشته باشد، هیچ کاری نمی‌کند و false برمی‌گرداند. */
  async sendPattern(
    to: string,
    patternCode: string,
    params: Record<string, string>,
  ): Promise<boolean> {
    if (!this.provider.sendPattern) return false;
    if (!this.allowSend()) return false;
    try {
      await this.provider.sendPattern(to, patternCode, params);
      return true;
    } catch (e) {
      this.logger.warn(
        `SMS pattern to ${to} failed: ${(e as Error).message}`,
      );
      return false;
    }
  }

  /**
   * ارسال کد تأیید. اگر SMS_OTP_PATTERN تنظیم شده و provider الگو دارد،
   * از الگو (خط خدماتی — مطمئن‌تر برای OTP) استفاده می‌کند؛ وگرنه متن ساده.
   */
  async sendOtp(to: string, code: string): Promise<void> {
    if (this.otpPattern && this.provider.sendPattern) {
      const ok = await this.sendPattern(to, this.otpPattern, {
        [this.otpPatternVar]: code,
      });
      if (ok) return;
      // اگر الگو ناموفق بود، به متن ساده برگرد
    }
    await this.send(to, `کد ورود شما به نکس‌کارت: ${code}`);
  }
}
