import { BadRequestException } from '@nestjs/common';
import { PaymentGateway } from './payment-gateway.interface';
import { ZarinpalGateway } from './zarinpal.gateway';
import { ZibalGateway } from './zibal.gateway';
import { PayexaGateway, PAYEXA_SANDBOX_KEY } from './payexa.gateway';

/** درگاه‌های آنلاین پشتیبانی‌شده (مقدار ستون gateway در PaymentSetting / PlatformPaymentSetting) */
export const PAYMENT_GATEWAYS = [
  { value: 'ZARINPAL', label: 'زرین‌پال' },
  { value: 'ZIBAL', label: 'زیبال' },
  { value: 'PAYEXA', label: 'پی‌اکسا' },
] as const;

export type PaymentGatewayName = (typeof PAYMENT_GATEWAYS)[number]['value'];

export const DEFAULT_GATEWAY: PaymentGatewayName = 'ZARINPAL';

/** مرچنت تستیِ خودِ زیبال: صفحه‌ی پرداخت شبیه‌سازی‌شده، بدون جابه‌جایی پول */
export const ZIBAL_SANDBOX_MERCHANT = 'zibal';

export function isPaymentGateway(v: unknown): v is PaymentGatewayName {
  return PAYMENT_GATEWAYS.some((g) => g.value === v);
}

export function gatewayLabel(v: string | null | undefined): string {
  return PAYMENT_GATEWAYS.find((g) => g.value === v)?.label ?? 'آنلاین';
}

/** درگاه واقعی (نه تست/شبیه‌ساز) را از روی نام و مرچنت‌کد می‌سازد */
export function createGateway(name: string, merchantId: string): PaymentGateway {
  switch (name) {
    case 'ZARINPAL':
      return new ZarinpalGateway(merchantId);
    case 'ZIBAL':
      return new ZibalGateway(merchantId);
    case 'PAYEXA':
      return new PayexaGateway(merchantId);
    default:
      throw new BadRequestException('درگاه پشتیبانی نمی‌شود');
  }
}

/**
 * اعتبارسنجی مشترکِ ذخیره‌ی تنظیمات درگاه (پنل ادمین و پنل فروشنده).
 * مرچنت‌کد را trim می‌کند و ترکیب نامعتبر را رد می‌کند.
 */
export function normalizePaymentInput(
  input: { gateway?: string; merchantId?: string | null; enabled?: boolean; testMode?: boolean },
  current: { gateway: string; merchantId: string | null; enabled: boolean; testMode: boolean },
) {
  const gateway = input.gateway ?? current.gateway ?? DEFAULT_GATEWAY;
  if (!isPaymentGateway(gateway)) {
    throw new BadRequestException(
      `درگاه نامعتبر است. مقادیر مجاز: ${PAYMENT_GATEWAYS.map((g) => g.value).join('، ')}`,
    );
  }
  const merchantId =
    input.merchantId !== undefined ? (input.merchantId ?? '').trim() || null : current.merchantId;
  const enabled = input.enabled ?? current.enabled;
  const testMode = input.testMode ?? current.testMode;
  if (enabled && !testMode && !merchantId) {
    throw new BadRequestException(
      `برای درگاه واقعی، مرچنت‌کد ${gatewayLabel(gateway)} را وارد کنید`,
    );
  }
  return { gateway, merchantId, enabled, testMode };
}

/** مرچنت تستیِ زیبال است؟ (برای هشدار به ادمین که روی production روشن نماند) */
export function isSandboxMerchant(gateway: string, merchantId: string | null | undefined) {
  const m = (merchantId ?? '').trim();
  if (gateway === 'PAYEXA') return m === PAYEXA_SANDBOX_KEY;
  return gateway === 'ZIBAL' && m.toLowerCase() === ZIBAL_SANDBOX_MERCHANT;
}

/**
 * «تست اتصال»: یک درخواست پرداخت واقعی ثبت می‌کند و رها می‌کند (پولی گرفته نمی‌شود).
 * اگر حساب هنوز تأیید نشده باشد، همین‌جا با پیام مشخص رد می‌شود.
 */
export async function testGatewayConnection(
  name: string,
  merchantId: string | null | undefined,
  callbackUrl: string,
): Promise<{ ok: boolean; message: string }> {
  const m = (merchantId ?? '').trim();
  if (!m) return { ok: false, message: 'مرچنت‌کد وارد نشده است' };
  try {
    await createGateway(name, m).request({
      orderId: 'connection-test',
      // پی‌اکسا حداقل ۵۰ هزار تومان می‌پذیرد؛ برای بقیه مبلغ تست کوچک می‌ماند
      amount: name === 'PAYEXA' ? 50_000 : 10_000, // تومان
      description: 'تست اتصال درگاه',
      callbackUrl,
    });
    return { ok: true, message: 'اتصال برقرار است' };
  } catch (e: any) {
    return { ok: false, message: e?.response?.message ?? e?.message ?? 'اتصال ناموفق بود' };
  }
}

/**
 * پارامترهای بازگشت از درگاه را به شکل یکسان درمی‌آورد.
 *  - زرین‌پال: ?Authority=..&Status=OK|NOK
 *  - زیبال:    ?trackId=..&success=1|0&status=..&orderId=..
 *  - پی‌اکسا:  ?payment_id=..&order_id=..&status=paid|expired|canceled
 * status خروجی فقط «کاربر برگشت و درگاه ادعای موفقیت کرد» است؛ تأیید واقعی همیشه verify سمت سرور.
 */
export function parseGatewayCallback(q: Record<string, any> | undefined) {
  const query = q ?? {};
  if (query.payment_id !== undefined) {
    return {
      authority: String(query.payment_id),
      status: String(query.status) === 'paid' ? 'OK' : 'NOK',
    };
  }
  if (query.trackId !== undefined) {
    return {
      authority: String(query.trackId),
      status: String(query.success) === '1' ? 'OK' : 'NOK',
    };
  }
  return {
    authority: query.Authority as string | undefined,
    status: query.Status as string | undefined,
  };
}
