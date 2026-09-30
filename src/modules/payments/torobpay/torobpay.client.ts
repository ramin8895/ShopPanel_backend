/**
 * کلاینت HTTP درگاه خرید اعتباری ترب‌پی (CPG) — نسخه‌ی مستندات 1.3.3.
 *
 * همه‌ی مبالغ این کلاینت «ریال» هستند (NexCart تومان ذخیره می‌کند؛
 * تبدیل ×۱۰ در TorobPayService انجام می‌شود).
 *
 * چرخه‌ی سفارش سمت ترب‌پی:
 *   NEW → IPG → W_FOR_VERIFY → (verify) → W_FOR_SETTLE → (settle) → ONGOING
 *   - اگر ۱۰ دقیقه بعد از IPG پرداخت نشود → FAILED
 *   - اگر ۱۰ دقیقه در W_FOR_VERIFY بماند → FAILED و وجه برمی‌گردد
 *   - اگر ۱۰ دقیقه در W_FOR_SETTLE بماند → خودکار ONGOING
 */

export interface TorobPayCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
}

export interface TorobPayCartItem {
  id: string;
  name: string;
  count: number;
  amount: number; // ریال، قیمت واحد
  category: string;
  commissionType: number; // مقدار مجاز: 0
}

export interface TorobPayTokenRequest {
  amount: number;
  discountAmount?: number;
  externalSourceAmount?: number;
  mobile?: string;
  paymentMethodTypeDto: 'ONLINE_CREDIT';
  returnURL: string;
  transactionId: string;
  cartList: {
    cartId: string;
    totalAmount: number;
    taxAmount?: number;
    shippingAmount?: number;
    isTaxIncluded?: boolean;
    isShipmentIncluded?: boolean;
    cartItems: TorobPayCartItem[];
  }[];
  address: string;
  postalCode: string;
  city: string;
  province: string;
  customer_full_name: string;
  registration_phone_number: string;
}

/** وضعیت خلاصه‌ی endpoint ‏/status */
export type TorobPayStatus = 'PENDING' | 'VERIFY' | 'SETTLE' | 'REVERT';

export class TorobPayError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code?: number,
    /** پیام قابل‌نمایش به کاربر (user_message) */
    public readonly userMessage?: string,
  ) {
    super(message);
  }
  /** توکن دسترسی منقضی/نامعتبر است → یک بار توکن تازه بگیر */
  get isAuth() {
    return this.httpStatus === 401;
  }
  /** سفارش در وضعیتی نیست که این عملیات مجاز باشد (کد ۱۰۵۳) */
  get isInvalidState() {
    return this.code === 1053;
  }
}

export class TorobPayClient {
  constructor(
    private readonly baseUrl = 'https://cpg.torobpay.com',
    private readonly timeoutMs = 15_000,
  ) {}

  /** دریافت توکن دسترسی (JWT یک‌ساعته) */
  async accessToken(c: TorobPayCredentials): Promise<string> {
    const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64');
    const json = await this.call<{ access_token?: string; response?: { access_token?: string } }>(
      'POST',
      '/api/online/v1/oauth/token',
      { Authorization: `Basic ${basic}` },
      { username: c.username, password: c.password },
    );
    // مستندات پاسخ را بدون پوشش response نشان داده؛ هر دو شکل را بپذیر
    const token = json.access_token ?? json.response?.access_token;
    if (!token) throw new TorobPayError('no access_token in response', 502);
    return token;
  }

  /** آیا گزینه‌ی خرید اعتباری برای این مبلغ قابل نمایش است؟ (حداقل ۲۰۰٬۰۰۰ ریال) */
  eligible(token: string, amountRial: number) {
    return this.call<{
      response: { eligible: boolean; title_message?: string; description?: string };
    }>('GET', `/api/online/offer/v1/eligible?amount=${Math.round(amountRial)}`, this.bearer(token)).then(
      (r) => r.response,
    );
  }

  /** صدور توکن پرداخت و آدرس صفحه‌ی پرداخت */
  createPayment(token: string, body: TorobPayTokenRequest) {
    return this.call<{ response: { paymentToken: string; paymentPageUrl: string } }>(
      'POST',
      '/api/online/payment/v1/token',
      this.bearer(token),
      body,
    ).then((r) => r.response);
  }

  verify(token: string, paymentToken: string) {
    return this.tx('verify', token, paymentToken);
  }
  settle(token: string, paymentToken: string) {
    return this.tx('settle', token, paymentToken);
  }
  /** لغو قبل از تأیید (تا ۳۰ دقیقه پس از پرداخت) */
  revert(token: string, paymentToken: string) {
    return this.tx('revert', token, paymentToken);
  }
  /** لغو با بازپرداخت (W_FOR_VERIFY / W_FOR_SETTLE / ONGOING) */
  cancel(token: string, paymentToken: string) {
    return this.tx('cancel', token, paymentToken);
  }

  status(token: string, paymentToken: string) {
    return this.call<{
      response: { status: TorobPayStatus; amount: number; transactionId: string };
    }>(
      'GET',
      `/api/online/payment/v1/status?paymentToken=${encodeURIComponent(paymentToken)}`,
      this.bearer(token),
    ).then((r) => r.response);
  }

  private tx(op: 'verify' | 'settle' | 'revert' | 'cancel', token: string, paymentToken: string) {
    return this.call<{ response: { transactionId: string } }>(
      'POST',
      `/api/online/payment/v1/${op}`,
      this.bearer(token),
      { paymentToken },
    ).then((r) => r.response);
  }

  private bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/+$/, '')}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new TorobPayError(`network error: ${(e as Error).message}`, 0);
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text().catch(() => '');
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* پاسخ غیر JSON */
    }

    if (!res.ok || json?.successful === false) {
      const err = json?.error ?? {};
      throw new TorobPayError(
        err.message || `HTTP ${res.status} ${text.slice(0, 200)}`,
        res.status,
        typeof err.code === 'number' ? err.code : undefined,
        err.user_message || undefined,
      );
    }
    return json as T;
  }
}
