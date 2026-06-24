import { Injectable } from '@nestjs/common';
import { SmsService } from '../sms/sms.service';
import { MailerService } from './mailer.service';

export interface OrderNotice {
  storeName?: string;
  customerPhone: string;
  customerEmail?: string | null;
  orderNumber: number;
  totalAmount: number;
}

const fmt = (n: number) => Math.round(Number(n)).toLocaleString('fa-IR');

/**
 * ارکستراسیون اعلان‌ها: هر رویداد به‌صورت همزمان پیامک و (در صورت وجود ایمیل) ایمیل می‌فرستد.
 * همه‌ی فراخوانی‌ها fire-and-forget هستند و جریان اصلی را بلاک نمی‌کنند.
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly sms: SmsService,
    private readonly mailer: MailerService,
  ) {}

  /** اعلان ثبت سفارش به مشتری */
  async orderPlaced(n: OrderNotice): Promise<void> {
    const store = n.storeName || 'فروشگاه';
    const text = `سفارش شما در «${store}» با شماره ${n.orderNumber} ثبت شد. مبلغ: ${fmt(
      n.totalAmount,
    )} تومان.`;
    await Promise.all([
      this.sms.send(n.customerPhone, text),
      this.email(
        n.customerEmail,
        `ثبت سفارش ${n.orderNumber} — ${store}`,
        text,
      ),
    ]);
  }

  /** اعلان تأیید پرداخت موفق به مشتری */
  async paymentConfirmed(n: OrderNotice): Promise<void> {
    const store = n.storeName || 'فروشگاه';
    const text = `پرداخت سفارش ${n.orderNumber} در «${store}» با موفقیت تأیید شد. مبلغ: ${fmt(
      n.totalAmount,
    )} تومان. از خرید شما سپاسگزاریم.`;
    await Promise.all([
      this.sms.send(n.customerPhone, text),
      this.email(
        n.customerEmail,
        `تأیید پرداخت سفارش ${n.orderNumber} — ${store}`,
        text,
      ),
    ]);
  }

  /** قالب ساده‌ی HTML برای ایمیل‌های تراکنشی فارسی (راست‌چین) */
  private email(to: string | null | undefined, subject: string, body: string) {
    if (!to) return Promise.resolve();
    const html = `<!doctype html><html lang="fa" dir="rtl"><body style="font-family:Tahoma,Arial,sans-serif;background:#f6f7f9;padding:24px;color:#1f2937">
  <div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:24px;border:1px solid #eef0f3">
    <h2 style="margin:0 0 12px;font-size:16px">${subject}</h2>
    <p style="margin:0;font-size:14px;line-height:1.9;color:#374151">${body}</p>
  </div>
</body></html>`;
    return this.mailer.send({ to, subject, text: body, html });
  }
}
