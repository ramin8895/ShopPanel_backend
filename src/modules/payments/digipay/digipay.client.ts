/**
 * کلاینت HTTP درگاه یکپارچه‌ی دیجی‌پی (UPG) — مستندات «پلتفرم پذیرندگان دیجی‌پی».
 *
 * همه‌ی مبالغ این کلاینت «ریال» هستند (NexCart تومان ذخیره می‌کند؛ تبدیل ×۱۰
 * در DigiPayService انجام می‌شود).
 *
 * چرخه‌ی خرید:
 *   ticket (type=11) → مشتری در صفحه‌ی دیجی‌پی پرداخت می‌کند → POST به callbackUrl
 *   (trackingCode, providerId, type, result) → verify (حداکثر ۲۵ دقیقه، وگرنه
 *   دیجی‌پی خودکار برمی‌گرداند) → برای خرید اعتباری (type=5/13) پس از تحویل: deliver.
 */

export interface DigiPayCredentials {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  /** محیط آزمایشی (uat.mydigipay.info)؛ خالی/false = محیط عملیاتی */
  sandbox?: boolean;
}

/** نوع تیکت/خرید (جدول Ticket Types مستندات) */
export const DIGIPAY_TYPE = {
  IPG: 0,
  CREDIT: 5,
  WALLET: 11,
  BNPL: 13,
  CREDIT_CARD: 24,
} as const;

/** نوعی که برای ساخت تیکت UPG (همه‌ی ابزارهای پرداخت) به کار می‌رود */
export const DIGIPAY_TICKET_TYPE = DIGIPAY_TYPE.WALLET;

/** خریدهای اعتباری که پس از تحویل باید deliver شوند */
export const isCreditType = (type?: number | null) =>
  type === DIGIPAY_TYPE.CREDIT || type === DIGIPAY_TYPE.BNPL;

export interface DigiPayBasketItem {
  sellerId: string;
  supplierId: string;
  productCode: string;
  brand: string;
  /** 1 بادوام · 2 مصرفی · 3 خدمات · 4 مصرفی بادوام */
  productType: number;
  count: number;
  categoryId: string;
}

export interface DigiPayTicketRequest {
  cellNumber: string;
  amount: number;
  providerId: string;
  callbackUrl: string;
  basketDetailsDto?: { basketId: string; items: DigiPayBasketItem[] };
  additionalInfo?: Record<string, unknown>;
}

export interface DigiPayResult {
  status: number;
  message?: string;
  level?: string;
  title?: string;
}

export class DigiPayError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    /** result.status بدنه (کدهای ۹۰۰۰ به بعد) */
    public readonly code?: number,
  ) {
    super(message);
  }
  /** توکن منقضی/نامعتبر است → یک بار توکن تازه بگیر */
  get isAuth() {
    return this.httpStatus === 401;
  }
  /**
   * خطای قطعیِ کسب‌وکاری (خرید منقضی/ناموفق/نامعتبر) — دوباره تلاش کردن فایده ندارد.
   * ۹۰۰۴ (در حال انجام) و ۹۰۱۱ (نتیجه نامشخص) و خطای شبکه/۵xx قطعی نیستند.
   */
  get isDefinitive() {
    // فقط وقتی دیجی‌پی جواب داده (نه خطای شبکه/۵xx) و کدش «نامشخص/در حال انجام» نیست
    if (this.code === 9004 || this.code === 9011) return false;
    return this.httpStatus === 200 || this.httpStatus === 400 || this.httpStatus === 422;
  }
}

export class DigiPayClient {
  constructor(
    private readonly timeoutMs = 20_000,
    private readonly liveUrl = 'https://api.mydigipay.com/digipay/api',
    private readonly sandboxUrl = 'https://uat.mydigipay.info/digipay/api',
  ) {}

  private base(c: Pick<DigiPayCredentials, 'sandbox'>) {
    return (c.sandbox ? this.sandboxUrl : this.liveUrl).replace(/\/+$/, '');
  }

  /** دریافت توکن دسترسی (مدت اعتبار expires_in ثانیه) */
  async accessToken(c: DigiPayCredentials): Promise<{ token: string; expiresIn: number }> {
    const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64');
    // مستندات: form-data
    const form = new FormData();
    form.append('username', c.username);
    form.append('password', c.password);
    form.append('grant_type', 'password');
    const json = await this.call<{ access_token?: string; expires_in?: number }>(
      this.base(c),
      'POST',
      '/oauth/token',
      { Authorization: `Basic ${basic}` },
      form,
    );
    if (!json.access_token) throw new DigiPayError('no access_token in response', 502);
    return { token: json.access_token, expiresIn: Number(json.expires_in) || 3000 };
  }

  /** ساخت تیکت خرید؛ آدرس صفحه‌ی پرداخت در redirectUrl است */
  createTicket(c: DigiPayCredentials, token: string, body: DigiPayTicketRequest) {
    return this.call<{ ticket?: string; redirectUrl?: string; result?: DigiPayResult }>(
      this.base(c),
      'POST',
      `/tickets/business?type=${DIGIPAY_TICKET_TYPE}`,
      { ...this.bearer(token), Agent: 'WEB', 'Digipay-Version': '2022-02-02' },
      body,
    );
  }

  /** تأیید پرداخت. type = «type» که دیجی‌پی در callback فرستاده است */
  verify(c: DigiPayCredentials, token: string, type: number, body: { trackingCode: string; providerId: string }) {
    return this.call<{
      trackingCode?: string;
      providerId?: string;
      amount?: number | string;
      paymentGateway?: number;
      fpName?: string;
      additionalInfo?: Record<string, unknown>;
      result?: DigiPayResult;
    }>(this.base(c), 'POST', `/purchases/verify?type=${type}`, this.bearer(token), body);
  }

  /** اعلام تحویل کالا (فقط خرید اعتباری) */
  deliver(
    c: DigiPayCredentials,
    token: string,
    type: number,
    body: { deliveryDate: number; invoiceNumber: string; trackingCode: string; products: string[] },
  ) {
    return this.call<{ result?: DigiPayResult }>(
      this.base(c),
      'POST',
      `/purchases/deliver?type=${type}`,
      this.bearer(token),
      body,
    );
  }

  /** بازگشت وجه به مشتری. providerId باید یکتا و غیر از شناسه‌ی خرید باشد */
  refund(
    c: DigiPayCredentials,
    token: string,
    type: number,
    body: { providerId: string; amount: number; saleTrackingCode: string },
  ) {
    return this.call<{ trackingCode?: string; result?: DigiPayResult }>(
      this.base(c),
      'POST',
      `/refunds?type=${type}`,
      this.bearer(token),
      body,
    );
  }

  /** پیگیری بازگشت وجه. status: 0 موفق · 1 ناموفق · 2 نامشخص (دوباره پیگیری شود) */
  refundInquiry(c: DigiPayCredentials, token: string, type: number, inquiryId: string) {
    return this.call<{ status?: number; resultCode?: number; result?: DigiPayResult }>(
      this.base(c),
      'POST',
      `/refunds/${encodeURIComponent(inquiryId)}?type=${type}`,
      this.bearer(token),
    );
  }

  private bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  private async call<T>(
    baseUrl: string,
    method: 'GET' | 'POST',
    path: string,
    headers: Record<string, string>,
    body?: unknown,
  ): Promise<T> {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json; charset=UTF-8' } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new DigiPayError(`network error: ${(e as Error).message}`, 0);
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

    const status = json?.result?.status;
    if (!res.ok || (typeof status === 'number' && status !== 0)) {
      throw new DigiPayError(
        json?.result?.message || json?.error_description || json?.error || `HTTP ${res.status} ${text.slice(0, 200)}`,
        res.status,
        typeof status === 'number' ? status : undefined,
      );
    }
    return json as T;
  }
}
