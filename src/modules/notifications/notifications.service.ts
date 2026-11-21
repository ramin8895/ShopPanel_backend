import { Injectable, Logger, Optional } from '@nestjs/common';
import { InvoicesService } from '../invoices/invoices.service';
import { DigitalService } from '../digital/digital.service';
import { CustomOrdersService } from '../custom-orders/custom-orders.service';
import { SmsService } from '../sms/sms.service';
import { MailerService } from './mailer.service';
import { PrismaService } from '../../prisma/prisma.service';

export interface OrderNotice {
  storeName?: string;
  customerPhone: string;
  customerEmail?: string | null;
  orderNumber: number;
  totalAmount: number;
  /** کالای فایلی: لینک صفحه‌ی دانلود (فقط وقتی سفارش قطعی و پرداخت‌شده است) */
  downloadsUrl?: string | null;
  /** ساخت سفارشی: لینک آپلود طرح */
  customUploadUrl?: string | null;
}

const fmt = (n: number) => Math.round(Number(n)).toLocaleString('fa-IR');

/** برچسب فارسی درگاه برای پیامک فروشنده */
const GATEWAY_FA: Record<string, string> = {
  ZARINPAL: 'زرین‌پال',
  ZIBAL: 'زیبال',
  PAYEXA: 'پی‌اکسا',
  TOROBPAY: 'ترب‌پی (اقساطی)',
  DIGIPAY: 'دیجی‌پی',
  SNAPPPAY: 'اسنپ‌پی (اقساطی)',
  TEST: 'درگاه تست',
  CARD_TO_CARD: 'کارت به کارت',
};

/**
 * ارکستراسیون اعلان‌ها: هر رویداد به‌صورت همزمان پیامک و (در صورت وجود ایمیل) ایمیل می‌فرستد.
 * همه‌ی فراخوانی‌ها fire-and-forget هستند و جریان اصلی را بلاک نمی‌کنند.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly sms: SmsService,
    private readonly mailer: MailerService,
    private readonly prisma: PrismaService,
    // اختیاری: در تست‌ها/اسکریپت‌هایی که InvoicesModule بالا نیامده هم کار کند
    @Optional() private readonly invoices?: InvoicesService,
    @Optional() private readonly digital?: DigitalService,
    @Optional() private readonly customOrders?: CustomOrdersService,
  ) {}

  /**
   * نقطه‌ی واحد اعلانِ «سفارش قطعی شد».
   *  - پرداخت در محل: همان لحظه‌ی ثبت سفارش صدا زده می‌شود (paid=false)
   *  - پرداخت آنلاین: فقط بعد از تأیید موفق پرداخت (paid=true)
   * این‌طوری سفارش‌هایی که به درگاه رفتند و پرداخت نشدند نه برای مشتری و نه
   * برای فروشنده پیامک «ثبت سفارش» نمی‌سازند.
   */
  async orderConfirmed(
    orderId: string,
    opts: { paid: boolean; skipSeller?: boolean },
  ): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: {
          orderNumber: true,
          totalAmount: true,
          paymentGateway: true,
          hasCustom: true,
          tenantId: true,
          tenant: {
            select: {
              name: true,
              settings: {
                select: { orderSmsEnabled: true, orderSmsPhones: true },
              },
            },
          },
          customer: { select: { fullName: true, phone: true, email: true } },
          _count: { select: { items: true } },
        },
      });
      if (!order) return;

      const notice: OrderNotice = {
        storeName: order.tenant?.name,
        customerPhone: order.customer.phone,
        customerEmail: order.customer.email,
        orderNumber: order.orderNumber,
        totalAmount: Number(order.totalAmount),
        downloadsUrl:
          opts.paid && this.digital && (await this.digital.orderHasDigital(orderId))
            ? this.digital.downloadsPageUrl(orderId)
            : null,
        // سفارش دستی هم همین لحظه قطعی است؛ آپلود طرح برای هر دو باز است
        customUploadUrl:
          order.hasCustom && this.customOrders
            ? await this.customOrders.uploadPageUrl({ id: orderId, tenantId: order.tenantId })
            : null,
      };

      const tasks: Promise<unknown>[] = [
        opts.paid ? this.paymentConfirmed(notice) : this.orderPlaced(notice),
      ];

      const s = order.tenant?.settings;
      // skipSeller: فروشنده قبلاً (هنگام اعلام واریز) خبردار شده؛ پیامک تکراری نمی‌رود
      if (!opts.skipSeller && s?.orderSmsEnabled && s.orderSmsPhones?.length) {
        const payLabel = opts.paid
          ? `آنلاین — ${GATEWAY_FA[order.paymentGateway ?? ''] ?? 'پرداخت‌شده'}`
          : 'پرداخت در محل / دستی';
        const text = this.sellerText({
          storeName: notice.storeName,
          orderNumber: order.orderNumber,
          totalAmount: notice.totalAmount,
          customer: order.customer.fullName || order.customer.phone,
          customerPhone: order.customer.phone,
          itemsCount: order._count.items,
          payLabel,
        });
        for (const phone of s.orderSmsPhones) {
          tasks.push(this.sms.send(phone, text));
        }
      }

      // صدور خودکار فاکتور رسمی (اگر مشتری درخواست داده و فروشنده autoIssue را روشن کرده)
      if (this.invoices) tasks.push(this.invoices.onOrderConfirmed(orderId));

      await Promise.all(tasks);
    } catch (e) {
      this.logger.warn(
        `order notification ${orderId} failed: ${(e as Error).message}`,
      );
    }
  }

  /**
   * کارت‌به‌کارت: مشتری واریز را اعلام کرد (۴ رقم آخر کارتش را زد) → فروشنده باید تأیید کند.
   * فقط به شماره‌های «اعلان سفارش» فروشنده می‌رود (اگر روشن باشد).
   */
  async cardPaymentSubmitted(orderId: string, last4: string): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: {
          orderNumber: true,
          totalAmount: true,
          tenant: {
            select: { name: true, settings: { select: { orderSmsEnabled: true, orderSmsPhones: true } } },
          },
          customer: { select: { fullName: true, phone: true } },
        },
      });
      const s = order?.tenant?.settings;
      if (!order || !s?.orderSmsEnabled || !s.orderSmsPhones?.length) return;
      const text = [
        `واریز کارت‌به‌کارت در «${order.tenant?.name || 'فروشگاه'}»`,
        `سفارش ${order.orderNumber} — ${fmt(Number(order.totalAmount))} تومان`,
        `مشتری: ${order.customer.fullName || order.customer.phone}`,
        `۴ رقم آخر کارت پرداخت‌کننده: ${last4}`,
        'پس از بررسی واریز، سفارش را در پنل تأیید کنید.',
        'نکس‌کارت',
      ].join('\n');
      await Promise.all(s.orderSmsPhones.map((p) => this.sms.send(p, text)));
    } catch (e) {
      this.logger.warn(`card payment notice ${orderId} failed: ${(e as Error).message}`);
    }
  }

  /** کارت‌به‌کارت: فروشنده واریز را تأیید نکرد */
  async cardPaymentRejected(orderId: string, reason?: string): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { orderNumber: true, tenant: { select: { name: true } }, customer: { select: { phone: true } } },
      });
      if (!order) return;
      const text =
        `واریز کارت‌به‌کارت سفارش ${order.orderNumber} در «${order.tenant?.name || 'فروشگاه'}» تأیید نشد و سفارش لغو شد.` +
        (reason ? `\nدلیل: ${reason}` : '') +
        '\nدر صورت واریز، با فروشگاه تماس بگیرید.';
      await this.sms.send(order.customer.phone, text);
    } catch (e) {
      this.logger.warn(`card payment reject notice ${orderId} failed: ${(e as Error).message}`);
    }
  }

  /** متن پیامک سفارش جدید برای فروشنده (کوتاه تا در ۲ پارت جا شود) */
  sellerText(n: {
    storeName?: string;
    orderNumber: number;
    totalAmount: number;
    customer: string;
    customerPhone: string;
    itemsCount: number;
    payLabel: string;
  }) {
    return [
      `سفارش جدید در «${n.storeName || 'فروشگاه'}»`,
      `شماره: ${n.orderNumber}`,
      `مبلغ: ${fmt(n.totalAmount)} تومان (${n.itemsCount.toLocaleString('fa-IR')} قلم)`,
      `مشتری: ${n.customer} ${n.customer === n.customerPhone ? '' : n.customerPhone}`.trim(),
      `پرداخت: ${n.payLabel}`,
      'نکس‌کارت',
    ].join('\n');
  }

  /** اعلان ثبت سفارش به مشتری */
  async orderPlaced(n: OrderNotice): Promise<void> {
    const store = n.storeName || 'فروشگاه';
    const text =
      `سفارش شما در «${store}» با شماره ${n.orderNumber} ثبت شد. مبلغ: ${fmt(n.totalAmount)} تومان.` +
      (n.customUploadUrl ? `\nطرح خود را این‌جا آپلود کنید:\n${n.customUploadUrl}` : '');
    // (سفارش دستی کالای فایلی: لینک دانلود بعد از تأیید فروشنده با پیامک تغییر وضعیت می‌رود)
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
    const text =
      `پرداخت سفارش ${n.orderNumber} در «${store}» با موفقیت تأیید شد. مبلغ: ${fmt(
        n.totalAmount,
      )} تومان.` +
      (n.downloadsUrl ? `\nدانلود فایل‌ها:\n${n.downloadsUrl}` : '') +
      (n.customUploadUrl ? `\nطرح خود را این‌جا آپلود کنید:\n${n.customUploadUrl}` : '') +
      (!n.downloadsUrl && !n.customUploadUrl ? ' از خرید شما سپاسگزاریم.' : '');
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
