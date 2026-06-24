// قرارداد مشترک سرویس‌دهنده‌های ایمیل (انتزاعی تا بشود provider را عوض کرد)
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailProvider {
  send(message: MailMessage): Promise<void>;
}
