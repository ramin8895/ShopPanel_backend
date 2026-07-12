import { SmsProvider } from './sms-provider.interface';

/**
 * سرویس‌دهنده‌ی sms.ir (واقعی). با SMS_PROVIDER=smsir فعال می‌شود.
 *   SMS_API_KEY = کلید API (هدر X-API-KEY)
 *   SMS_SENDER  = شماره خط ارسال (lineNumber)
 * از REST API نسخه‌ی ۱ (ارسال گروهیِ ساده) استفاده می‌کند.
 * مرجع: https://app.sms.ir/developer/help/bulkSend
 */
export class SmsIrProvider implements SmsProvider {
  private readonly endpoint = 'https://api.sms.ir/v1/send/bulk';

  constructor(
    private readonly apiKey: string,
    private readonly lineNumber?: string,
  ) {}

  async send(to: string, text: string): Promise<void> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-API-KEY': this.apiKey,
      },
      body: JSON.stringify({
        lineNumber: this.lineNumber ? Number(this.lineNumber) : undefined,
        messageText: text,
        mobiles: [to],
      }),
    });

    if (!res.ok) {
      throw new Error(`sms.ir send failed (HTTP ${res.status})`);
    }
    // پاسخ sms.ir: { status: 1, message: '...', data: {...} } — status=1 یعنی موفق
    const data: { status?: number; message?: string } = await res
      .json()
      .catch(() => ({}));
    if (typeof data.status !== 'undefined' && data.status !== 1) {
      throw new Error(`sms.ir error: ${data.message ?? 'unknown'}`);
    }
  }
}
