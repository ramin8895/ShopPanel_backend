import { SmsProvider } from './sms-provider.interface';

/**
 * سرویس‌دهنده‌ی ippanel (edge API). با SMS_PROVIDER=ippanel فعال می‌شود.
 *   SMS_API_KEY = توکن API (هدر Authorization)
 *   SMS_SENDER  = شماره خط ارسال به‌صورت E.164 (مثلاً +983000505)
 * از روش webservice برای ارسال متن ساده استفاده می‌کند.
 * مرجع: https://docs.ippanel.com/docs/send/webservice
 */
export class IpPanelProvider implements SmsProvider {
  private readonly endpoint: string;

  constructor(
    private readonly apiKey: string,
    private readonly fromNumber?: string,
    // برای عبور از بلاکِ CDN ایرانی روی سرورهای خارجی می‌توان با
    // SMS_IPPANEL_URL آدرس را به یک پروکسیِ ایرانی تغییر داد.
    endpoint?: string,
  ) {
    this.endpoint = endpoint || 'https://edge.ippanel.com/v1/api/send';
  }

  /** شماره را به قالب E.164 ایران تبدیل می‌کند (۰۹… → +989…). */
  private toE164(phone: string): string {
    const p = phone.trim().replace(/[\s-]/g, '');
    if (p.startsWith('+')) return p;
    if (p.startsWith('0098')) return '+' + p.slice(2);
    if (p.startsWith('98')) return '+' + p;
    if (p.startsWith('0')) return '+98' + p.slice(1);
    return '+98' + p;
  }

  /** شماره‌ی خط فرستنده را با + شروع می‌کند (ippanel قالب E.164 می‌خواهد). */
  private sender(): string | undefined {
    if (!this.fromNumber) return undefined;
    const s = this.fromNumber.trim();
    return s.startsWith('+') ? s : '+' + s.replace(/^0+/, '');
  }

  async send(to: string, text: string): Promise<void> {
    await this.post({
      sending_type: 'webservice',
      from_number: this.sender(),
      message: text,
      params: { recipients: [this.toE164(to)] },
    });
  }

  /**
   * ارسال با الگو (برای کد تأیید روی خط خدماتی).
   * مرجع: https://docs.ippanel.com/docs/send/pattern
   */
  async sendPattern(
    to: string,
    patternCode: string,
    params: Record<string, string>,
  ): Promise<void> {
    await this.post({
      sending_type: 'pattern',
      from_number: this.sender(),
      code: patternCode,
      recipients: [this.toE164(to)],
      params,
    });
  }

  /**
   * ارسال درخواست به ippanel و بررسی پاسخ.
   * خطاهای ۵xx (مثل 502 Bad Gateway) معمولاً گذرا هستند؛ تا ۳ بار با
   * فاصله‌ی کوتاه تلاش می‌کند. در صورت شکست نهایی، بدنه‌ی پاسخ هم در پیام
   * خطا می‌آید تا علت در لاگ دیده شود.
   */
  private async post(body: Record<string, unknown>): Promise<void> {
    const payload = JSON.stringify(body);
    let lastErr = '';

    for (let attempt = 1; attempt <= 3; attempt++) {
      let res: Response;
      try {
        res = await fetch(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: this.apiKey,
          },
          body: payload,
        });
      } catch (e) {
        lastErr = `network error: ${(e as Error).message}`;
        if (attempt < 3) {
          await this.delay(attempt * 500);
          continue;
        }
        throw new Error(`ippanel ${lastErr}`);
      }

      const text = await res.text().catch(() => '');

      if (res.ok) {
        // پاسخ موفق: { data: {...}, meta: { status: true, ... } }
        let data: { meta?: { status?: boolean; message?: string } } = {};
        try {
          data = JSON.parse(text);
        } catch {
          /* بدنه‌ی غیر-JSON؛ اگر HTTP 2xx باشد موفق در نظر می‌گیریم */
        }
        if (data.meta && data.meta.status === false) {
          throw new Error(
            `ippanel error: ${data.meta.message ?? 'unknown'}`,
          );
        }
        return;
      }

      lastErr = `HTTP ${res.status} — ${text.slice(0, 200)}`;
      // فقط خطاهای سرور (۵xx) قابل‌تکرارند؛ ۴xx (توکن/اعتبار) بی‌فایده‌اند
      if (res.status >= 500 && attempt < 3) {
        await this.delay(attempt * 500);
        continue;
      }
      throw new Error(`ippanel send failed (${lastErr})`);
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}
