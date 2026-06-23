import { SmsProvider } from './sms-provider.interface';

/**
 * سرویس‌دهنده‌ی کاوه‌نگار (واقعی). با تنظیم SMS_PROVIDER=kavenegar و SMS_API_KEY فعال می‌شود.
 */
export class KavenegarProvider implements SmsProvider {
  constructor(
    private readonly apiKey: string,
    private readonly sender?: string,
  ) {}

  async send(to: string, text: string): Promise<void> {
    const base = `https://api.kavenegar.com/v1/${this.apiKey}/sms/send.json`;
    const params = new URLSearchParams({ receptor: to, message: text });
    if (this.sender) params.set('sender', this.sender);

    const res = await fetch(`${base}?${params.toString()}`, { method: 'POST' });
    if (!res.ok) {
      throw new Error(`Kavenegar send failed (${res.status})`);
    }
  }
}
