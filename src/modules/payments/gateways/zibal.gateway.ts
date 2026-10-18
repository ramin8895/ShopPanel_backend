import { BadRequestException } from '@nestjs/common';
import {
  PaymentGateway,
  PaymentRequestInput,
  PaymentRequestResult,
  PaymentVerifyInput,
  PaymentVerifyResult,
} from './payment-gateway.interface';

/**
 * کدهای نتیجه‌ی درخواست پرداخت زیبال (جدول «کدهای نتیجه درخواست پرداخت» مستندات).
 * فقط برای پیام خطای فارسی به ادمین/فروشنده.
 */
export const ZIBAL_REQUEST_ERRORS: Record<number, string> = {
  102: 'merchant یافت نشد',
  103: 'درگاه زیبال هنوز فعال نیست (قرارداد امضا یا حساب تأیید نشده است)',
  104: 'merchant نامعتبر است',
  105: 'مبلغ باید بیشتر از ۱۰۰۰ ریال باشد',
  106: 'آدرس بازگشت (callbackUrl) نامعتبر است',
  113: 'مبلغ تراکنش از سقف مجاز درگاه بیشتر است',
  115: 'IP سرور در پنل زیبال ثبت نشده است',
};

/**
 * درگاه زیبال (IPG) — https://gateway.zibal.ir
 *
 * جریان: request → trackId · کاربر به /start/{trackId} می‌رود · زیبال با GET به
 * callbackUrl برمی‌گرداند (?success=1&trackId=..&status=..&orderId=..) · verify.
 *
 * مبلغ نزد زیبال به ریال است؛ قیمت‌های ما تومان‌اند → ×۱۰.
 * merchant = «zibal» حساب تستی خود زیبال است (صفحه‌ی پرداخت شبیه‌سازی‌شده، بدون پول واقعی).
 *
 * نکته‌ی Referer: زیبال هنگام /start هدر Referer را با دامنه‌ی ثبت‌شده‌ی درگاه
 * مقایسه می‌کند. کاربر باید از داخل همان سایت (پنل یا فروشگاه) به paymentUrl
 * هدایت شود، نه از طریق redirect سرور یا صفحه‌ای با Referrer-Policy: no-referrer.
 */
export class ZibalGateway implements PaymentGateway {
  private readonly api = 'https://gateway.zibal.ir';

  constructor(private readonly merchantId: string) {}

  private async post(path: string, body: Record<string, unknown>): Promise<any> {
    let res: Response;
    try {
      res = await fetch(`${this.api}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ merchant: this.merchantId, ...body }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new BadRequestException('ارتباط با درگاه زیبال برقرار نشد؛ کمی بعد دوباره تلاش کنید');
    }
    return res.json().catch(() => ({}));
  }

  async request(input: PaymentRequestInput): Promise<PaymentRequestResult> {
    const json = await this.post('/v1/request', {
      amount: Math.round(input.amount * 10), // تومان → ریال
      callbackUrl: input.callbackUrl,
      description: input.description,
      orderId: input.orderId,
      ...(input.mobile ? { mobile: input.mobile } : {}),
    });
    if (json?.result !== 100 || !json?.trackId) {
      const msg =
        ZIBAL_REQUEST_ERRORS[Number(json?.result)] ||
        (typeof json?.message === 'string' && json.message) ||
        'خطا در ایجاد پرداخت زیبال';
      throw new BadRequestException(msg);
    }
    const authority = String(json.trackId);
    return { authority, paymentUrl: `${this.api}/start/${authority}` };
  }

  async verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult> {
    const trackId = Number(input.authority);
    if (!Number.isFinite(trackId) || trackId <= 0) return { success: false };
    const expectedRial = Math.round(input.amount * 10);

    // ۱۰۰ = تأیید شد · ۲۰۱ = قبلاً تأیید شده (مثلاً رفرش صفحه‌ی بازگشت)
    let json = await this.post('/v1/verify', { trackId });
    let alreadyVerified = false;
    if (json?.result === 201) {
      alreadyVerified = true;
      // پاسخ ۲۰۱ جزئیات تراکنش را تضمین نمی‌کند → از استعلام می‌خوانیم
      json = await this.post('/v1/inquiry', { trackId });
    }
    if (json?.result !== 100) return { success: false };

    // status: ۱ = پرداخت‌شده و تأییدشده
    if (Number(json.status) !== 1) return { success: false };
    // مبلغ و شناسه‌ی سفارش باید دقیقاً همان‌هایی باشند که ثبت کرده‌ایم؛ وگرنه
    // trackId یک پرداخت دیگر (مبلغ کمتر یا سفارش دیگر) روی این سفارش replay می‌شد.
    if (Number(json.amount) !== expectedRial) return { success: false };
    if (input.orderId && String(json.orderId ?? '') !== input.orderId) {
      return { success: false };
    }
    return {
      success: true,
      refId: json.refNumber != null ? String(json.refNumber) : undefined,
      alreadyVerified,
    };
  }
}
