import { BadRequestException } from '@nestjs/common';
import {
  PaymentGateway,
  PaymentRequestInput,
  PaymentRequestResult,
  PaymentVerifyInput,
  PaymentVerifyResult,
} from './payment-gateway.interface';

/**
 * زرین‌پال نسخه‌ی v4.
 * مبلغ نزد زرین‌پال به ریال است؛ قیمت‌های ما تومان‌اند → ×۱۰.
 */
export class ZarinpalGateway implements PaymentGateway {
  private readonly api = 'https://payment.zarinpal.com/pg/v4/payment';
  private readonly startPay = 'https://payment.zarinpal.com/pg/StartPay';

  constructor(private readonly merchantId: string) {}

  async request(input: PaymentRequestInput): Promise<PaymentRequestResult> {
    const res = await fetch(`${this.api}/request.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        merchant_id: this.merchantId,
        amount: input.amount * 10, // تومان → ریال
        description: input.description,
        callback_url: input.callbackUrl,
        metadata: input.mobile ? { mobile: input.mobile } : undefined,
      }),
    });
    const json: any = await res.json().catch(() => ({}));
    const authority = json?.data?.authority;
    if (!authority) {
      const msg = json?.errors?.message || 'خطا در ایجاد پرداخت زرین‌پال';
      throw new BadRequestException(msg);
    }
    return { authority, paymentUrl: `${this.startPay}/${authority}` };
  }

  async verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult> {
    const res = await fetch(`${this.api}/verify.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        merchant_id: this.merchantId,
        amount: input.amount * 10,
        authority: input.authority,
      }),
    });
    const json: any = await res.json().catch(() => ({}));
    const code = json?.data?.code;
    // 100 = موفق، 101 = قبلاً تأیید شده
    if (code === 100 || code === 101) {
      return {
        success: true,
        refId: String(json.data.ref_id),
        alreadyVerified: code === 101,
      };
    }
    return { success: false };
  }
}
