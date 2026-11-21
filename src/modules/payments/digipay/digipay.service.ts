import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PlanAccessService } from '../../plans/plan-access.service';
import { openSecret, sealSecret } from '../../../common/utils/secret-box';
import { applyStock, failUnpaidOrder, OutOfStockError } from '../../../common/utils/stock';
import {
  DIGIPAY_TYPE,
  DigiPayClient,
  DigiPayCredentials,
  DigiPayError,
  isCreditType,
} from './digipay.client';

export const DIGIPAY = 'DIGIPAY';

/** مهلت verify طبق مستندات ۲۵ دقیقه است؛ بعد از آن دیجی‌پی خودش وجه را برمی‌گرداند */
const VERIFY_WINDOW_MS = 24 * 60_000;
/** بعد از این تعداد خطای متوالیِ deliver دیگر تلاش خودکار نمی‌کنیم (پنل هشدار می‌دهد) */
const MAX_DELIVER_FAILURES = 20;

/** وضعیت‌های ریز سفارش دیجی‌پی (Order.paymentState) */
const S = {
  TOKEN_ISSUED: 'TOKEN_ISSUED', // تیکت ساخته شد، مشتری در صفحه‌ی دیجی‌پی
  VERIFYING: 'VERIFYING', // callback رسید و verify در جریان است (یا نتیجه‌اش نامعلوم)
  VERIFIED: 'VERIFIED', // پرداخت تأیید شد؛ خرید اعتباری منتظر deliver
  SETTLED: 'SETTLED', // نهایی (غیر اعتباری، یا deliver انجام شد)
  CANCELED: 'CANCELED', // بعد از پرداخت لغو شد → وجه برگشت
  REFUND_PENDING: 'REFUND_PENDING', // لغو محلی شد، بازگشت وجه هنوز تأیید نشده (cron ادامه می‌دهد)
  REFUND_FAILED: 'REFUND_FAILED', // دیجی‌پی بازگشت وجه را قطعاً رد کرد → پیگیری دستی
  FAILED: 'FAILED',
} as const;

const toRial = (toman: number | string | { toString(): string }) =>
  Math.round(Number(toman) * 10);

/** داده‌های اضافه‌ی سفارش دیجی‌پی (Order.paymentMeta) */
interface DigiPayMeta {
  /** نوع خرید که دیجی‌پی در callback فرستاد (0/5/11/13/24) */
  type?: number;
  trackingCode?: string;
  callbackAt?: string;
  refundTried?: boolean;
  deliverFailures?: number;
}

type Outcome = { ok: boolean; reason?: 'failed' | 'out_of_stock' | 'pending' };

const KNOWN_TYPES = new Set<number>(Object.values(DIGIPAY_TYPE));

/**
 * درگاه دیجی‌پی (پرداخت یکپارچه: کیف پول، اعتباری/BNPL و درگاه اینترنتی).
 * هر فروشنده اتصال خودش را دارد (PaymentProvider با provider=DIGIPAY).
 *
 * ترتیب: موجودی هنگام ثبت سفارش رزرو می‌شود (مثل زرین‌پال)؛ بعد از callback،
 * verify. اگر verify انجام نشود (موجودی تمام شد، مشتری برنگشت) دیجی‌پی بعد از
 * ۲۵ دقیقه خودکار وجه را برمی‌گرداند، پس نیازی به «reverse» دستی نیست.
 */
@Injectable()
export class DigiPayService {
  private readonly logger = new Logger('DigiPay');
  private readonly client: DigiPayClient;
  private readonly tokens = new Map<string, { token: string; exp: number; fp: string }>();
  private reconciling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly access: PlanAccessService,
  ) {
    this.client = new DigiPayClient(
      20_000,
      config.get<string>('DIGIPAY_BASE_URL') || undefined,
      config.get<string>('DIGIPAY_SANDBOX_URL') || undefined,
    );
  }

  // ─────────────────────────── تنظیمات فروشنده ───────────────────────────

  private provider(tenantId: string) {
    return this.prisma.paymentProvider.findUnique({
      where: { tenantId_provider: { tenantId, provider: DIGIPAY } },
    });
  }

  private creds(sealed: string | null | undefined): DigiPayCredentials | null {
    if (!sealed) return null;
    try {
      return JSON.parse(openSecret(sealed)) as DigiPayCredentials;
    } catch (e) {
      this.logger.error(`cannot decrypt digipay credentials: ${(e as Error).message}`);
      return null;
    }
  }

  /** اطلاعات قابل‌نمایش در پنل — بدون افشای اسرار */
  async publicSettings(tenantId: string) {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    const mask = (v?: string) => (v ? `${v.slice(0, 3)}•••${v.slice(-2)}` : '');
    return {
      enabled: !!p?.enabled,
      configured: !!c,
      clientId: c?.clientId ?? '',
      username: c?.username ?? '',
      clientSecretMask: mask(c?.clientSecret),
      hasPassword: !!c?.password,
      sandbox: !!c?.sandbox,
      verifiedAt: p?.verifiedAt ?? null,
      lastError: p?.lastError ?? null,
    };
  }

  /**
   * ذخیره‌ی تنظیمات. فیلدهای خالیِ اسرار یعنی «همان قبلی».
   * با enabled=true اتصال واقعی (دریافت توکن) آزموده می‌شود؛ اگر خطا بدهد
   * ذخیره انجام می‌شود ولی درگاه فعال نمی‌شود.
   */
  async saveSettings(
    tenantId: string,
    dto: {
      enabled?: boolean;
      clientId?: string;
      clientSecret?: string;
      username?: string;
      password?: string;
      sandbox?: boolean;
    },
  ) {
    const p = await this.provider(tenantId);
    const prev = this.creds(p?.credentials);
    // اطلاعات اتصال را معمولاً از صفحه‌ی خود دیجی‌پی کپی می‌کنند که ارقام را با فونت فارسی نشان می‌دهد
    // (و گاهی همان ارقام فارسی کپی می‌شود: shayan۱۳۷۳). دیجی‌پی فقط ASCII می‌پذیرد → ارقام
    // فارسی/عربی به انگلیسی تبدیل می‌شوند، وگرنه احراز هویت همیشه رد می‌شود.
    const asciiDigits = (v: string) =>
      v
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const pick = (v: string | undefined, old: string | undefined) =>
      v !== undefined && v.trim() !== '' ? asciiDigits(v.trim()) : old ?? '';
    const next: DigiPayCredentials = {
      clientId: pick(dto.clientId, prev?.clientId),
      clientSecret: pick(dto.clientSecret, prev?.clientSecret),
      username: pick(dto.username, prev?.username),
      password: pick(dto.password, prev?.password),
      sandbox: dto.sandbox ?? prev?.sandbox ?? false,
    };
    const complete = !!(next.clientId && next.clientSecret && next.username && next.password);
    let enabled = dto.enabled ?? p?.enabled ?? false;
    let lastError: string | null = null;
    let verifiedAt = p?.verifiedAt ?? null;

    if (enabled && !complete) {
      throw new BadRequestException('برای فعال‌سازی دیجی‌پی هر ۴ مقدار اتصال لازم است');
    }
    if (enabled) {
      this.tokens.delete(tenantId);
      try {
        await this.client.accessToken(next);
        verifiedAt = new Date();
      } catch (e) {
        enabled = false;
        lastError = this.describe(e);
      }
    }

    await this.prisma.paymentProvider.upsert({
      where: { tenantId_provider: { tenantId, provider: DIGIPAY } },
      create: {
        tenantId,
        provider: DIGIPAY,
        enabled,
        credentials: sealSecret(JSON.stringify(next)),
        lastError,
        verifiedAt,
      },
      update: {
        enabled,
        credentials: sealSecret(JSON.stringify(next)),
        lastError,
        verifiedAt,
      },
    });

    if (lastError) {
      throw new BadRequestException(
        `اتصال به دیجی‌پی ناموفق بود و درگاه فعال نشد: ${lastError}`,
      );
    }
    return this.publicSettings(tenantId);
  }

  /** آزمون اتصال: فقط دریافت توکن (دیجی‌پی سرویس جداگانه‌ی «تست» ندارد) */
  async testConnection(tenantId: string) {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    if (!c) throw new BadRequestException('ابتدا مقادیر اتصال دیجی‌پی را ذخیره کنید');
    this.tokens.delete(tenantId);
    try {
      await this.withToken(tenantId, c, async () => undefined);
      await this.prisma.paymentProvider.update({
        where: { id: p!.id },
        data: { verifiedAt: new Date(), lastError: null },
      });
      return { ok: true, sandbox: !!c.sandbox };
    } catch (e) {
      const msg = this.describe(e);
      await this.prisma.paymentProvider.update({ where: { id: p!.id }, data: { lastError: msg } });
      return { ok: false, error: msg };
    }
  }

  /**
   * دیجی‌پی برای خرید جدید فعال است؟ (تنظیم فروشنده + پلن).
   * سفارش‌های قبلی (deliver/لغو و cron) به پلن وابسته نیستند.
   */
  async isEnabled(tenantId: string) {
    const p = await this.provider(tenantId);
    if (!(p?.enabled && p.credentials)) return false;
    return this.access.has(tenantId, 'DIGIPAY');
  }

  // ─────────────────────────── توکن ───────────────────────────

  private async withToken<T>(
    tenantId: string,
    c: DigiPayCredentials,
    fn: (token: string) => Promise<T>,
  ): Promise<T> {
    const fp = createHash('sha256').update(JSON.stringify(c)).digest('hex');
    const get = async (fresh: boolean) => {
      const cached = this.tokens.get(tenantId);
      if (!fresh && cached && cached.fp === fp && cached.exp > Date.now()) return cached.token;
      const { token, expiresIn } = await this.client.accessToken(c);
      // یک دقیقه زودتر منقضی حساب می‌شود
      this.tokens.set(tenantId, { token, fp, exp: Date.now() + Math.max(60, expiresIn - 60) * 1000 });
      return token;
    };
    try {
      return await fn(await get(false));
    } catch (e) {
      if (e instanceof DigiPayError && e.isAuth) return fn(await get(true));
      throw e;
    }
  }

  /** اجرای یک عملیات با اعتبار فروشگاه (توکن + اعتبار برای انتخاب محیط) */
  private async run<T>(
    tenantId: string,
    fn: (token: string, c: DigiPayCredentials) => Promise<T>,
  ): Promise<T> {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    if (!c) throw new DigiPayError('digipay is not configured for this shop', 400);
    return this.withToken(tenantId, c, (t) => fn(t, c));
  }

  private describe(e: unknown) {
    if (e instanceof DigiPayError) {
      return `${e.message}${e.code ? ` (کد ${e.code})` : ''}`;
    }
    return (e as Error)?.message ?? String(e);
  }

  private meta(o: { paymentMeta?: unknown }): DigiPayMeta {
    return o.paymentMeta && typeof o.paymentMeta === 'object' ? (o.paymentMeta as DigiPayMeta) : {};
  }

  private async patchMeta(orderId: string, patch: Partial<DigiPayMeta>) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId }, select: { paymentMeta: true } });
    if (!o) return;
    await this.prisma.order.update({
      where: { id: orderId },
      data: { paymentMeta: { ...this.meta(o), ...patch } as any },
    });
  }

  private appendNote(prev: string | null, note: string) {
    return prev ? `${prev}\n— ${note}` : note;
  }

  // ─────────────────────────── صفحه‌ی پرداخت ───────────────────────────

  /** اعتبارسنجی فیلدهای لازم دیجی‌پی در checkout (قبل از ساخت سفارش) */
  static validateCheckout(dto: { phone?: string; fullName?: string }) {
    const missing: string[] = [];
    if (!dto.fullName?.trim()) missing.push('نام و نام خانوادگی');
    if (!/^09\d{9}$/.test((dto.phone ?? '').trim())) missing.push('شماره‌ی موبایل معتبر (۰۹…)');
    if (missing.length) {
      throw new BadRequestException(`برای پرداخت با دیجی‌پی این موارد لازم است: ${missing.join('، ')}`);
    }
  }

  /** ساخت تیکت خرید و برگرداندن آدرس صفحه‌ی پرداخت دیجی‌پی */
  async startPayment(orderId: string): Promise<{ paymentUrl: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { phone: true } },
        items: {
          include: {
            product: {
              select: {
                isDigital: true,
                categoryId: true,
                brand: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    if (!order) throw new BadRequestException('سفارش پیدا نشد');

    const apiBase = (this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000').replace(/\/+$/, '');

    const body = {
      cellNumber: order.customer.phone,
      amount: toRial(order.totalAmount),
      providerId: order.id,
      callbackUrl: `${apiBase}/api/storefront/payment/digipay/return?orderId=${order.id}`,
      // سبد برای نمایش گزینه‌های اعتباری/اقساطی لازم است
      basketDetailsDto: {
        // مستندات: basketId حداکثر ۳۰ کاراکتر؛ شناسه‌ی سفارش uuid و ۳۶ کاراکتر است.
        // سبد نامعتبر باعث می‌شود گزینه‌ی اقساطی/اعتباری نمایش داده نشود و مشتری
        // مستقیم به درگاه برود. uuid بدون خط‌تیره، ۳۰ کاراکتر اول: یکتا و در حد مجاز.
        basketId: order.id.replace(/-/g, '').slice(0, 30),
        items: order.items.map((i) => ({
          sellerId: order.tenantId,
          supplierId: order.tenantId,
          productCode: i.variantId || i.productId,
          brand: i.product.brand?.name || 'نامشخص',
          productType: i.product.isDigital ? 3 : 1,
          count: i.quantity,
          categoryId: i.product.categoryId || 'general',
        })),
      },
    };

    try {
      const r = await this.run(order.tenantId, (t, c) => this.client.createTicket(c, t, body));
      if (!r.redirectUrl) throw new DigiPayError('no redirectUrl in response', 502);
      await this.prisma.order.update({
        where: { id: order.id },
        data: {
          paymentGateway: DIGIPAY,
          paymentAuthority: r.ticket ?? null,
          paymentState: S.TOKEN_ISSUED,
        },
      });
      return { paymentUrl: r.redirectUrl };
    } catch (e) {
      // سفارش و رزرو موجودی توسط فراخواننده (abandonUnpaid) بسته می‌شود
      await this.prisma.order
        .update({ where: { id: order.id }, data: { paymentGateway: DIGIPAY, paymentState: S.FAILED } })
        .catch(() => undefined);
      this.logger.warn(`ticket failed for order ${order.orderNumber}: ${this.describe(e)}`);
      throw new BadRequestException(`ایجاد پرداخت دیجی‌پی ناموفق بود: ${this.describe(e)}`);
    }
  }

  // ─────────────────────────── بازگشت از دیجی‌پی ───────────────────────────

  /**
   * دیجی‌پی مشتری را با POST به callbackUrl برمی‌گرداند:
   *   amount, providerId, trackingCode, type, result (SUCCESS|FAILURE), ...
   * این درخواست از مرورگر می‌آید و قابل جعل است؛ پس به result اعتماد نمی‌کنیم:
   * همیشه verify سمت سرور (با trackingCode + providerId) تعیین‌کننده است.
   */
  async handleReturn(
    orderId: string,
    body: {
      amount?: string | number;
      providerId?: string;
      trackingCode?: string;
      type?: string | number;
      result?: string;
    },
  ) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order || order.paymentGateway !== DIGIPAY) {
      throw new BadRequestException('سفارش دیجی‌پی پیدا نشد');
    }
    const fresh = () => this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });

    if (order.paymentStatus === 'SUCCESS') return { ok: true, order };

    if (body.providerId && body.providerId !== order.id) {
      this.logger.warn(`providerId mismatch for ${order.id}: ${body.providerId}`);
      return { ok: false, reason: 'failed' as const, order };
    }

    const type = Number(body.type);
    const trackingCode = String(body.trackingCode ?? '').trim();
    const paid = String(body.result).toUpperCase() === 'SUCCESS' && !!trackingCode;

    if (!paid || !KNOWN_TYPES.has(type)) {
      // انصراف یا ناموفق (فقط اگر هنوز در جریان است): موجودی آزاد می‌شود
      await this.failInFlight(order.id);
      return { ok: false, reason: 'failed' as const, order: await fresh() };
    }

    // مبلغ ارسالیِ دیجی‌پی با مبلغ سفارش باید یکی باشد (طبق مستندات قبل از verify)
    if (Math.round(Number(body.amount)) !== toRial(order.totalAmount)) {
      this.logger.warn(`amount mismatch for ${order.orderNumber}: ${body.amount} vs ${toRial(order.totalAmount)}`);
      await this.failInFlight(order.id);
      return { ok: false, reason: 'failed' as const, order: await fresh() };
    }

    // claim اتمیک (TOKEN_ISSUED → VERIFYING) + رزرو موجودی اگر cron آزادش کرده بود
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        const c = await tx.order.updateMany({
          where: { id: order.id, paymentStatus: 'PENDING', paymentState: S.TOKEN_ISSUED },
          data: {
            paymentState: S.VERIFYING,
            paymentMeta: { type, trackingCode, callbackAt: new Date().toISOString() } as any,
            ...(order.stockApplied ? {} : { stockApplied: true }),
          },
        });
        if (!c.count) return false;
        if (!order.stockApplied) {
          await applyStock(tx, order.items, 'decrement', { strict: true, orderId: order.id });
        }
        return true;
      });
      if (!claimed) {
        // یا verify همزمان در جریان است، یا سفارش قبلاً بسته شده (مثلاً cron رهاشده‌ها)
        const o = await fresh();
        return {
          ok: o.paymentStatus === 'SUCCESS',
          reason: o.paymentState === S.VERIFYING ? ('pending' as const) : ('failed' as const),
          order: o,
        };
      }
    } catch (e) {
      if (!(e instanceof OutOfStockError)) throw e;
      // verify نمی‌کنیم؛ دیجی‌پی بعد از ۲۵ دقیقه وجه را خودکار برمی‌گرداند
      await this.prisma.order.updateMany({
        where: { id: order.id, paymentStatus: 'PENDING', paymentState: S.TOKEN_ISSUED },
        data: {
          paymentStatus: 'FAILED',
          status: 'CANCELLED',
          paymentState: S.FAILED,
          notes: this.appendNote(order.notes, 'لغو خودکار: موجودی کالا هنگام پرداخت دیجی‌پی تمام شده بود'),
        },
      });
      return { ok: false, reason: 'out_of_stock' as const, order: await fresh() };
    }

    const outcome = await this.verifyAndFinalize(order.id);
    const o = await fresh();
    return { ok: outcome.ok, reason: outcome.reason, order: o };
  }

  /** انصراف/ناموفق: فقط سفارشِ هنوز-در-جریان بسته و موجودی رزروشده آزاد می‌شود */
  private async failInFlight(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentStatus !== 'PENDING' || o.paymentState !== S.TOKEN_ISSUED) return;
    await failUnpaidOrder(this.prisma, orderId);
    await this.prisma.order.updateMany({
      where: { id: orderId, paymentState: S.TOKEN_ISSUED },
      data: { paymentState: S.FAILED },
    });
  }

  /** verify سفارشِ VERIFYING و قطعی‌کردن آن. idempotent؛ cron هم صدا می‌زند. */
  private async verifyAndFinalize(orderId: string): Promise<Outcome> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) return { ok: false, reason: 'failed' };
    if (order.paymentStatus === 'SUCCESS') return { ok: true };
    if (order.paymentState !== S.VERIFYING || order.paymentStatus !== 'PENDING') {
      return { ok: false, reason: 'failed' };
    }
    const meta = this.meta(order);
    if (meta.type === undefined || !meta.trackingCode) return this.giveUp(order.id, 'missing meta');

    let verified: Awaited<ReturnType<DigiPayClient['verify']>>;
    try {
      verified = await this.run(order.tenantId, (t, c) =>
        this.client.verify(c, t, meta.type!, { trackingCode: meta.trackingCode!, providerId: order.id }),
      );
    } catch (e) {
      if (e instanceof DigiPayError && e.isDefinitive) {
        this.logger.warn(`verify rejected for ${order.orderNumber}: ${this.describe(e)}`);
        return this.giveUp(order.id, this.describe(e));
      }
      this.logger.warn(`verify uncertain for ${order.orderNumber}: ${this.describe(e)}`);
      return { ok: false, reason: 'pending' };
    }

    // مبلغ تأییدشده باید با سفارش یکی باشد؛ وگرنه پول گرفته شده ولی سفارش مطابق نیست → بازگشت وجه
    if (verified.amount !== undefined && Math.round(Number(verified.amount)) !== toRial(order.totalAmount)) {
      this.logger.error(`🚨 verified amount mismatch for ${order.orderNumber}: ${verified.amount}`);
      await this.prisma.order.updateMany({
        where: { id: order.id, paymentState: S.VERIFYING, paymentStatus: 'PENDING' },
        data: {
          paymentStatus: 'REFUNDED',
          status: 'CANCELLED',
          paymentState: S.REFUND_PENDING,
          notes: this.appendNote(order.notes, 'مبلغ تأییدشده‌ی دیجی‌پی با مبلغ سفارش یکی نبود؛ بازگشت وجه خودکار'),
        },
      });
      await this.restoreStock(order.id);
      return { ok: false, reason: 'failed' };
    }

    const credit = isCreditType(meta.type);
    const c = await this.prisma.order.updateMany({
      where: { id: order.id, paymentState: S.VERIFYING, paymentStatus: 'PENDING' },
      data: {
        paymentStatus: 'SUCCESS',
        status: 'PROCESSING',
        paymentState: credit ? S.VERIFIED : S.SETTLED,
        paymentRefId: meta.trackingCode,
        stockApplied: true,
        ...(credit ? {} : { paymentSettledAt: new Date() }),
      },
    });
    if (!c.count) {
      const o = await this.prisma.order.findUnique({ where: { id: order.id } });
      return { ok: o?.paymentStatus === 'SUCCESS' };
    }

    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    await this.loyalty.earnForOrder({
      id: o.id,
      tenantId: o.tenantId,
      customerId: o.customerId,
      totalAmount: o.totalAmount,
    });
    void this.notifications.orderConfirmed(o.id, { paid: true });

    // کالای فایلی/بدون ارسال: همین حالا تحویل‌شده است
    if (credit) await this.deliverIfDue(o.id);
    return { ok: true };
  }

  /** verify قطعاً ناموفق شد (یا مهلت گذشت): سفارش بسته و موجودی آزاد می‌شود */
  private async giveUp(orderId: string, why: string): Promise<Outcome> {
    await failUnpaidOrder(this.prisma, orderId);
    await this.prisma.order.updateMany({
      where: { id: orderId, paymentState: S.VERIFYING },
      data: { paymentState: S.FAILED },
    });
    this.logger.warn(`order ${orderId} failed: ${why}`);
    return { ok: false, reason: 'failed' };
  }

  /** موجودی رزروشده‌ی سفارشی که قبلاً stockApplied بوده را یک بار برمی‌گرداند */
  private async restoreStock(orderId: string) {
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.order.updateMany({
        where: { id: orderId, stockApplied: true },
        data: { stockApplied: false },
      });
      if (!r.count) return;
      const items = await tx.orderItem.findMany({
        where: { orderId },
        select: { productId: true, variantId: true, quantity: true },
      });
      await applyStock(tx, items, 'increment', { orderId });
    });
  }

  // ─────────────────────────── تحویل (deliver) ───────────────────────────

  /**
   * خرید اعتباری (BNPL/Credit) باید پس از تحویل کالا به دیجی‌پی اعلام شود.
   * زمان اعلام: ارسال/تحویل سفارش توسط فروشنده، یا همان لحظه‌ی پرداخت اگر
   * سفارش ارسال فیزیکی ندارد (کالای فایلی). idempotent.
   */
  async deliverIfDue(orderId: string): Promise<void> {
    const o = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!o || o.paymentGateway !== DIGIPAY) return;
    if (o.paymentStatus !== 'SUCCESS' || o.paymentState !== S.VERIFIED) return;
    const meta = this.meta(o);
    if (!isCreditType(meta.type) || !meta.trackingCode) return;
    if ((meta.deliverFailures ?? 0) >= MAX_DELIVER_FAILURES) return;
    const due = o.status === 'SHIPPED' || o.status === 'DELIVERED' || o.requiresShipping === false;
    if (!due) return;

    try {
      await this.run(o.tenantId, (t, c) =>
        this.client.deliver(c, t, meta.type!, {
          deliveryDate: Date.now(),
          invoiceNumber: String(o.orderNumber),
          trackingCode: meta.trackingCode!,
          products: o.items.map((i) => i.variantId || i.productId),
        }),
      );
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.VERIFIED },
        data: { paymentState: S.SETTLED, paymentSettledAt: new Date() },
      });
    } catch (e) {
      const n = (meta.deliverFailures ?? 0) + 1;
      await this.patchMeta(o.id, { deliverFailures: n }).catch(() => undefined);
      this.logger.warn(`deliver failed for ${o.orderNumber} (#${n}): ${this.describe(e)}`);
      if (n >= MAX_DELIVER_FAILURES) {
        this.logger.error(`🚨 deliver gave up for order ${o.orderNumber} (${o.id}) — manual follow-up`);
        await this.prisma.paymentProvider
          .updateMany({
            where: { tenantId: o.tenantId, provider: DIGIPAY },
            data: { lastError: `اعلام تحویل سفارش ${o.orderNumber} به دیجی‌پی ناموفق بود؛ پیگیری دستی لازم است` },
          })
          .catch(() => undefined);
      }
    }
  }

  // ─────────────────────────── لغو از سمت فروشنده ───────────────────────────

  /**
   * فروشنده سفارش دیجی‌پی را لغو می‌کند (قبل از لغو محلی صدا زده می‌شود).
   *
   * - پرداخت‌شده: بازگشت وجه. اگر دیجی‌پی قطعاً رد کند، سفارش لغو نمی‌شود؛ اگر
   *   فقط جواب نرسید، REFUND_PENDING می‌ماند و cron تا تأیید ادامه می‌دهد.
   * - در جریان (مشتری هنوز در صفحه‌ی دیجی‌پی): سفارش FAILED می‌شود تا بازگشتِ
   *   دیرهنگام مشتری verify نشود (verifyنشده، خودکار برمی‌گردد).
   * - verify در جریان: صبر کنید (نتیجه هنوز مشخص نیست).
   */
  async refundOnCancel(orderId: string): Promise<{ refundPending: boolean }> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentGateway !== DIGIPAY) return { refundPending: false };

    if (o.paymentState === S.VERIFYING) {
      throw new BadRequestException('پرداخت این سفارش در حال تأیید است؛ چند دقیقه بعد دوباره تلاش کنید');
    }

    if (o.paymentState === S.TOKEN_ISSUED && o.paymentStatus === 'PENDING') {
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.TOKEN_ISSUED, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'FAILED', paymentState: S.FAILED },
      });
      return { refundPending: false };
    }

    const paid = o.paymentStatus === 'SUCCESS' && (o.paymentState === S.VERIFIED || o.paymentState === S.SETTLED);
    if (!paid) return { refundPending: false };

    const c = await this.prisma.order.updateMany({
      where: { id: o.id, paymentStatus: 'SUCCESS', paymentState: o.paymentState },
      data: { paymentStatus: 'REFUNDED', paymentState: S.REFUND_PENDING },
    });
    if (!c.count) {
      throw new BadRequestException('وضعیت پرداخت همین حالا تغییر کرد؛ صفحه را تازه کنید و دوباره تلاش کنید');
    }

    const r = await this.settleRefund(o.id);
    if (r === 'rejected') {
      // برگرداندن claim تا فروشنده بداند لغو انجام نشد
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.REFUND_PENDING },
        data: { paymentStatus: 'SUCCESS', paymentState: o.paymentState },
      });
      throw new BadRequestException('دیجی‌پی بازگشت وجه این سفارش را نپذیرفت؛ سفارش لغو نشد');
    }
    return { refundPending: r !== 'done' };
  }

  /**
   * بازگشت وجه سفارشِ REFUND_PENDING. idempotent (providerId بازگشت ثابت است).
   * بار اول مستقیم refund؛ در تلاش‌های بعدی اول پیگیری (inquiry) تا دوبار برنگردد.
   * @returns 'done' | 'retry' | 'rejected'
   */
  private async settleRefund(orderId: string): Promise<'done' | 'retry' | 'rejected'> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.REFUND_PENDING) return 'done';
    const meta = this.meta(o);
    if (meta.type === undefined || !meta.trackingCode) return 'rejected';
    const refundId = `r-${o.id}`;
    const final = () =>
      this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.REFUND_PENDING },
        data: { paymentState: S.CANCELED },
      });

    try {
      if (meta.refundTried) {
        const q = await this.run(o.tenantId, (t, c) => this.client.refundInquiry(c, t, meta.type!, refundId)).catch(
          (e) => {
            // خرید/بازگشتی با این شناسه نیست → هنوز ثبت نشده، دوباره درخواست می‌دهیم
            if (e instanceof DigiPayError && e.isDefinitive) return { status: 3 };
            throw e;
          },
        );
        if (q.status === 0) {
          await final();
          return 'done';
        }
        if (q.status === 1) return 'rejected';
        if (q.status === 2) return 'retry';
        // 3 (ثبت‌نشده) → ادامه به refund
      }
      await this.patchMeta(o.id, { refundTried: true });
      await this.run(o.tenantId, (t, c) =>
        this.client.refund(c, t, meta.type!, {
          providerId: refundId,
          amount: toRial(o.totalAmount),
          saleTrackingCode: meta.trackingCode!,
        }),
      );
      await final();
      return 'done';
    } catch (e) {
      this.logger.error(`refund for order ${o.orderNumber} failed: ${this.describe(e)}`);
      return e instanceof DigiPayError && e.isDefinitive ? 'rejected' : 'retry';
    }
  }

  private async markRefundFailed(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.REFUND_PENDING) return;
    await this.prisma.order.updateMany({
      where: { id: o.id, paymentState: S.REFUND_PENDING },
      data: {
        paymentState: S.REFUND_FAILED,
        notes: this.appendNote(
          o.notes,
          'هشدار: دیجی‌پی بازگشت وجه این سفارش را رد کرد؛ با پشتیبانی دیجی‌پی پیگیری شود',
        ),
      },
    });
    await this.prisma.paymentProvider
      .updateMany({
        where: { tenantId: o.tenantId, provider: DIGIPAY },
        data: { lastError: `بازگشت وجه سفارش ${o.orderNumber} توسط دیجی‌پی رد شد` },
      })
      .catch(() => undefined);
    this.logger.error(`🚨 refund REJECTED by DigiPay for order ${o.orderNumber} (${o.id}) — manual follow-up`);
  }

  // ─────────────────────────── تطبیق دوره‌ای ───────────────────────────

  /**
   * هر ۲ دقیقه:
   *  - VERIFYING: دوباره verify (تا ۲۴ دقیقه بعد از callback؛ بعد از آن دیجی‌پی
   *    خودش وجه را برمی‌گرداند و سفارش ناموفق می‌شود)
   *  - VERIFIED اعتباری: deliver اگر زمانش رسیده
   *  - REFUND_PENDING: ادامه‌ی بازگشت وجه
   * صف چرخشی با updatedAt تا سفارش گیرکرده بقیه را پشت صف نگه ندارد.
   */
  @Cron('0 */2 * * * *')
  async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const twoMinAgo = new Date(Date.now() - 2 * 60_000);
      const orders = await this.prisma.order.findMany({
        where: {
          paymentGateway: DIGIPAY,
          updatedAt: { lt: twoMinAgo },
          paymentState: { in: [S.VERIFYING, S.VERIFIED, S.REFUND_PENDING] },
        },
        orderBy: { updatedAt: 'asc' },
        take: 50,
      });

      for (const o of orders) {
        try {
          if (o.paymentState === S.VERIFYING) {
            const at = this.meta(o).callbackAt;
            if (at && Date.now() - new Date(at).getTime() > VERIFY_WINDOW_MS) {
              await this.giveUp(o.id, 'verify window passed');
            } else {
              await this.verifyAndFinalize(o.id);
            }
          } else if (o.paymentState === S.VERIFIED) {
            await this.deliverIfDue(o.id);
          } else if (o.paymentState === S.REFUND_PENDING) {
            if ((await this.settleRefund(o.id)) === 'rejected') await this.markRefundFailed(o.id);
          }
        } catch (e) {
          this.logger.warn(`reconcile ${o.orderNumber}: ${this.describe(e)}`);
        } finally {
          await this.prisma.order
            .updateMany({ where: { id: o.id, updatedAt: { lt: twoMinAgo } }, data: { updatedAt: new Date() } })
            .catch(() => undefined);
        }
      }
    } finally {
      this.reconciling = false;
    }
  }
}
