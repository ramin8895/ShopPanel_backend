// قرارداد مشترک همه‌ی سرویس‌دهنده‌های پیامک (انتزاعی تا بشود provider را عوض کرد)
export interface SmsProvider {
  send(to: string, text: string): Promise<void>;
}
