import { BadRequestException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  PaymentGateway,
  PaymentRequestInput,
  PaymentRequestResult,
  PaymentVerifyInput,
  PaymentVerifyResult,
} from './payment-gateway.interface';

/** بازه‌ی مجاز مبلغ پی‌اکسا (تومان): ۵۰٬۰۰۰ تا ۵۰٬۰۰۰٬۰۰۰ */
export const PAYEXA_MIN_TOMAN = 50_000;
export const PAYEXA_MAX_TOMAN = 50_000_000;

/** کلید تستیِ خود پی‌اکسا: به‌جای pay.pexn.ir به sandbox.pexn.ir می‌رود */
export const PAYEXA_SANDBOX_KEY = 'PAYEXA';

/** مبلغ (تومان) در بازه‌ی مجاز پی‌اکسا است؟ */
export function payexaAmountOk(toman: number) {
  return Number.isFinite(toman) && toman >= PAYEXA_MIN_TOMAN && toman <= PAYEXA_MAX_TOMAN;
}

/** پیام فارسیِ کدهای خطای درگاه (جدول «خطاها» مستندات) برای ادمین/فروشنده */
export const PAYEXA_ERRORS: Record<string, string> = {
  UNAUTHORIZED: 'کلید API پی‌اکسا نادرست است',
  IP_NOT_ALLOWED:
    'محدودیت IP در پنل پی‌اکسا فعال است؛ آن را خاموش کنید (IP سرور ما ثابت نیست)',
  MERCHANT_INACTIVE: 'درگاه پی‌اکسا هنوز فعال/تأیید نشده است',
  CONTRACT_NOT_SIGNED: 'قرارداد درگاه پی‌اکسا هنوز امضا نشده است',
  CALLBACK_NOT_ALLOWED: 'دامنه‌ی فروشگاه در پنل پی‌اکسا ثبت و تأیید نشده است',
  ORDER_ID_CONFLICT: 'برای این سفارش پرداخت دیگری با مبلغ متفاوت وجود دارد',
  INSUFFICIENT_WALLET_BALANCE: 'موجودی کیف پول پی‌اکسا فروشنده کافی نیست',
  NO_ACTIVE_CARD: 'کارت فعالی برای دریافت وجه در پی‌اکسا ثبت نشده است',
  MERCHANT_TEMPORARILY_INACTIVE:
    'برنامه‌ی Payexa Uploader روی گوشی فروشنده متصل نیست؛ کمی بعد دوباره تلاش کنید',
  RATE_LIMITED: 'تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید',
};

/**
 * درگاه کارت‌به‌کارت هوشمند پی‌اکسا (pexn.ir) — API v2
 *
 * جریان: POST /v2/payments → payment_id + payment_url · مشتری پرداخت می‌کند
 * (۳۰ دقیقه مهلت؛ مبلغ قابل‌پرداخت اندکی با مبلغ سفارش فرق دارد) · پی‌اکسا مشتری را
 * با ?payment_id&order_id&status=paid|expired|canceled به callback_url برمی‌گرداند و
 * یک اعلان POST سرور‌به‌سرور هم می‌فرستد · POST /v2/payments/{id}/verify.
 *
 * مبلغ نزد پی‌اکسا ریال است؛ قیمت‌های ما تومان → ×۱۰.
 * کلید API در ستون merchantId ذخیره می‌شود (مثل مرچنت سایر درگاه‌ها).
 */
export class PayexaGateway implements PaymentGateway {
  private readonly api: string;

  constructor(private readonly apiKey: string) {
    this.api = apiKey === PAYEXA_SANDBOX_KEY ? 'https://sandbox.pexn.ir' : 'https://pay.pexn.ir';
  }

  private async call(path: string, body?: Record<string, unknown>): Promise<{ status: number; json: any }> {
    let res: Response;
    try {
      res = await fetch(`${this.api}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new BadRequestException('ارتباط با درگاه پی‌اکسا برقرار نشد؛ کمی بعد دوباره تلاش کنید');
    }
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  async request(input: PaymentRequestInput): Promise<PaymentRequestResult> {
    if (!payexaAmountOk(input.amount)) {
      throw new BadRequestException(
        'مبلغ سفارش برای پرداخت با پی‌اکسا باید بین ۵۰ هزار تا ۵۰ میلیون تومان باشد',
      );
    }
    const { json } = await this.call('/v2/payments', {
      amount: Math.round(input.amount * 10), // تومان → ریال
      order_id: input.orderId,
      callback_url: input.callbackUrl,
      description: input.description.slice(0, 255),
    });
    if (!json?.ok || !json?.data?.payment_id || !json?.data?.payment_url) {
      const code = String(json?.error?.code ?? '');
      throw new BadRequestException(
        PAYEXA_ERRORS[code] ||
          (typeof json?.error?.message === 'string' && json.error.message) ||
          'خطا در ایجاد پرداخت پی‌اکسا',
      );
    }
    return { authority: String(json.data.payment_id), paymentUrl: String(json.data.payment_url) };
  }

  async verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult> {
    if (!input.authority) return { success: false };
    // مبلغ را هم می‌فرستیم تا در مغایرت، خود پی‌اکسا AMOUNT_MISMATCH بدهد
    const { json } = await this.call(`/v2/payments/${encodeURIComponent(input.authority)}/verify`, {
      amount: Math.round(input.amount * 10),
    });
    // PAYMENT_NOT_PAID / PAYMENT_EXPIRED / AMOUNT_MISMATCH / ... → ناموفق
    if (!json?.ok || json?.data?.status !== 'paid') return { success: false };
    const d = json.data;
    // replay: payment_id پرداخت دیگر (سفارش یا مبلغ متفاوت) نباید روی این سفارش بنشیند
    if (Number(d.amount) !== Math.round(input.amount * 10)) return { success: false };
    if (input.orderId && String(d.order_id ?? '') !== input.orderId) return { success: false };
    return {
      success: true,
      refId: String(d.payment_id),
      alreadyVerified: d.first_verification === false,
    };
  }
}

/**
 * بررسی امضای اعلان سرور‌به‌سرور: X-Payexa-Signature = t=<ثانیه>,v1=<hex>
 * v1 = HMAC-SHA256(key=کلید API, "{t}." + بدنه‌ی خام). اختیاری است (تأیید واقعی همیشه verify).
 */
export function payexaSignatureOk(
  apiKey: string,
  rawBody: Buffer | string,
  header: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!header) return false;
  const parts: Record<string, string> = {};
  for (const item of header.split(',')) {
    const i = item.indexOf('=');
    if (i > 0) parts[item.slice(0, i).trim()] = item.slice(i + 1).trim();
  }
  const t = Number(parts.t);
  if (!parts.t || !parts.v1 || !Number.isFinite(t) || Math.abs(nowSec - t) > 300) return false;
  const expected = createHmac('sha256', apiKey).update(`${parts.t}.`).update(rawBody).digest('hex');
  return (
    expected.length === parts.v1.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))
  );
}
