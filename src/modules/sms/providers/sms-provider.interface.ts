// قرارداد مشترک همه‌ی سرویس‌دهنده‌های پیامک (انتزاعی تا بشود provider را عوض کرد)
export interface SmsProvider {
  send(to: string, text: string): Promise<void>;

  /**
   * ارسال با الگو (pattern) — برای پیام‌های خدماتی مثل کد تأیید.
   * اختیاری است؛ فقط سرویس‌دهنده‌هایی که الگو دارند آن را پیاده می‌کنند.
   * params: مقادیر متغیرهای الگو (نام‌ها باید با الگوی داشبورد یکی باشند).
   */
  sendPattern?(
    to: string,
    patternCode: string,
    params: Record<string, string>,
  ): Promise<void>;
}
