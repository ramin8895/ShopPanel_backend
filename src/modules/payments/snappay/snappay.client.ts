/**
 * کلاینت HTTP اسنپ‌پی (خرید اقساطی / پرداخت آخر ماه) — «مستندات API فروش اقساطی، ویرایش ۲.۱».
 *
 * مبالغ این کلاینت «ریال» هستند (NexCart تومان ذخیره می‌کند؛ ×۱۰ در SnappPayService).
 *
 * چرخه:
 *   eligible (نمایش/عدم نمایش) → token (paymentToken + paymentPageUrl) → مشتری در صفحه‌ی اسنپ‌پی
 *   → POST به returnURL (transactionId, state, amount) → verify → settle.
 *   لغو بعد از settle: cancel · تغییر مبلغ/اقلام بعد از settle: update.
 *
 * همه‌ی درخواست‌ها باید از IP سرورِ whitelist‌شده‌ی اسنپ‌پی بروند.
 */

export interface SnappPayCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  /** آدرس پایه‌ی API (بدون «/api/online/…») که اسنپ‌پی همراه مشخصات می‌دهد: استیج یا پروداکشن */
  baseUrl: string;
}

export type SnappPayMethodType = 'POSTPAID' | 'INSTALLMENT' | 'FINANCING';

/** وضعیت‌های استعلام (Get Payment Status) */
export type SnappPayStatus = 'SETTLE' | 'CANCEL' | 'VERIFY' | 'PENDING' | 'REVERT' | string;

export interface SnappPayCartItem {
  amount: number; // ریال، قیمت واحد
  category: string;
  count: number;
  id: number;
  name: string;
  commissionType: number; // مستندات: اگر تنوع دسته‌بندی کم است ۱۰۰
}

export interface SnappPayCart {
  cartId: number;
  cartItems: SnappPayCartItem[];
  isShipmentIncluded: boolean;
  isTaxIncluded: boolean;
  shippingAmount: number;
  taxAmount: number;
  totalAmount: number;
}

export interface SnappPayTokenRequest {
  amount: number;
  cartList: SnappPayCart[];
  discountAmount: number;
  externalSourceAmount: number;
  mobile: string;
  returnURL: string;
  transactionId: string;
  forcedPaymentMethodTypes?: SnappPayMethodType[];
}

export class SnappPayError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code?: number,
    /** پاسخ اسنپ‌پی رسید و successful=false بود (نه خطای شبکه/۵xx) */
    public readonly answered = false,
  ) {
    super(message);
  }
  /** 401: اطلاعات Basic یا نام کاربری/رمز اشتباه */
  get isAuth() {
    return this.httpStatus === 401;
  }
  /** 403: معمولاً IP سرور در whitelist اسنپ‌پی نیست */
  get isForbidden() {
    return this.httpStatus === 403;
  }
  /**
   * اسنپ‌پی جواب روشن «نه» داد (۴xx یا successful=false). خطای شبکه، timeout و ۵xx
   * قطعی نیستند. ولی حتی «قطعی» هم برای verify/settle باید با status تأیید شود
   * (مستندات: تصمیم‌گیری بر اساس Get Payment Status).
   */
  get isDefinitive() {
    return this.answered || (this.httpStatus >= 400 && this.httpStatus < 500);
  }
}

interface Envelope<T> {
  successful?: boolean;
  response?: T;
  errorData?: { errorCode?: number; message?: string; data?: unknown } | null;
}

export class SnappPayClient {
  constructor(
    private readonly timeoutMs = 20_000,
    /** مستندات: برای verify مهلت ۳۰ ثانیه */
    private readonly verifyTimeoutMs = 30_000,
  ) {}

  private url(c: Pick<SnappPayCredentials, 'baseUrl'>, path: string) {
    return `${c.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  /** توکن دسترسی (۳۶۰۰ ثانیه). مستندات می‌گویند کش نکنید؛ برای هر عملیات توکن تازه می‌گیریم. */
  async accessToken(c: SnappPayCredentials): Promise<string> {
    const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64');
    const form = new URLSearchParams({
      grant_type: 'password',
      scope: 'online-merchant',
      username: c.username,
      password: c.password,
    });
    const json = await this.send<{ access_token?: string }>(c, 'POST', '/api/online/v1/oauth/token', {
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      raw: true,
    });
    if (!json.access_token) throw new SnappPayError('no access_token in response', 502);
    return json.access_token;
  }

  /** مبلغ ریال. عنوان/توضیح بازگشتی همیشه داینامیک است و باید بدون تغییر نمایش داده شود. */
  eligible(c: SnappPayCredentials, token: string, amountRial: number, types?: SnappPayMethodType[]) {
    const qs = new URLSearchParams({ amount: String(amountRial) });
    if (types?.length) qs.set('paymentMethodTypes', types.join(','));
    return this.env<{ eligible?: boolean; title_message?: string; description?: string }>(
      c,
      'GET',
      `/api/online/offer/v1/eligible?${qs.toString()}`,
      token,
    );
  }

  createToken(c: SnappPayCredentials, token: string, body: SnappPayTokenRequest) {
    return this.env<{ paymentToken?: string; paymentPageUrl?: string }>(c, 'POST', '/api/online/payment/v1/token', token, body);
  }

  verify(c: SnappPayCredentials, token: string, paymentToken: string) {
    return this.env<{ transactionId?: string }>(c, 'POST', '/api/online/payment/v1/verify', token, { paymentToken }, this.verifyTimeoutMs);
  }

  settle(c: SnappPayCredentials, token: string, paymentToken: string) {
    return this.env<{ transactionId?: string }>(c, 'POST', '/api/online/payment/v1/settle', token, { paymentToken });
  }

  /** فقط اگر پشتیبانی اسنپ‌پی خواست (مستندات: پیاده‌سازی لازم نیست) */
  revert(c: SnappPayCredentials, token: string, paymentToken: string) {
    return this.env<{ transactionId?: string }>(c, 'POST', '/api/online/payment/v1/revert', token, { paymentToken });
  }

  status(c: SnappPayCredentials, token: string, paymentToken: string) {
    return this.env<{ transactionId?: string; status?: SnappPayStatus; amount?: number }>(
      c,
      'GET',
      `/api/online/payment/v1/status?paymentToken=${encodeURIComponent(paymentToken)}`,
      token,
    );
  }

  /** لغو بعد از settle؛ برگشت‌ناپذیر (قبلش تأییدیه‌ی ادمین) */
  cancel(c: SnappPayCredentials, token: string, paymentToken: string) {
    return this.env<{ transactionId?: string }>(c, 'POST', '/api/online/payment/v1/cancel', token, { paymentToken });
  }

  /** تغییر مبلغ/اقلام بعد از settle؛ مبلغ جدید باید کمتر از مبلغ سفارش باشد */
  update(
    c: SnappPayCredentials,
    token: string,
    body: { paymentToken: string; amount: number; cartList: SnappPayCart[]; discountAmount: number; externalSourceAmount: number },
  ) {
    return this.env<{ transactionId?: string }>(c, 'POST', '/api/online/payment/v1/update', token, body);
  }

  // ───────────── پایه ─────────────

  /** درخواست با قالب {successful, response, errorData}؛ خروجی = محتوای response */
  private async env<T>(
    c: SnappPayCredentials,
    method: 'GET' | 'POST',
    path: string,
    token: string,
    body?: unknown,
    timeoutMs?: number,
  ): Promise<T> {
    const json = await this.send<Envelope<T>>(c, method, path, {
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs,
    });
    if (json.successful === false || (json.successful === undefined && json.errorData)) {
      throw new SnappPayError(
        json.errorData?.message || `errorCode ${json.errorData?.errorCode ?? '?'}`,
        200,
        json.errorData?.errorCode,
        true,
      );
    }
    return (json.response ?? ({} as T)) as T;
  }

  private async send<T>(
    c: Pick<SnappPayCredentials, 'baseUrl'>,
    method: 'GET' | 'POST',
    path: string,
    o: { headers: Record<string, string>; body?: string; raw?: boolean; timeoutMs?: number },
  ): Promise<T> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(this.url(c, path), {
        method,
        headers: { Accept: 'application/json', ...o.headers },
        body: o.body,
        signal: ctrl.signal,
      });
    } catch (e) {
      const aborted = (e as Error).name === 'AbortError';
      throw new SnappPayError(aborted ? 'timeout' : `network error: ${(e as Error).message}`, 0);
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text().catch(() => '');
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      /* غیر JSON */
    }
    if (!res.ok) {
      const msg =
        json?.errorData?.message ||
        json?.error_description ||
        json?.message ||
        (res.status === 403
          ? 'Access Denied — IP سرور در whitelist اسنپ‌پی نیست'
          : res.status === 401
            ? 'Unauthorized — اطلاعات احراز هویت نادرست است'
            : `HTTP ${res.status} ${text.slice(0, 160)}`);
      throw new SnappPayError(msg, res.status, json?.errorData?.errorCode);
    }
    return json as T;
  }
}
