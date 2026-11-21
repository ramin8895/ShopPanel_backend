import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PlanAccessService } from '../../plans/plan-access.service';
import { openSecret, sealSecret } from '../../../common/utils/secret-box';
import { applyStock, OutOfStockError } from '../../../common/utils/stock';
import {
  TorobPayClient,
  TorobPayCredentials,
  TorobPayError,
} from './torobpay.client';

export const TOROBPAY = 'TOROBPAY';

/** حداقل مبلغ خرید اعتباری طبق مستندات: ۲۰۰٬۰۰۰ ریال = ۲۰٬۰۰۰ تومان */
export const TOROBPAY_MIN_TOMAN = 20_000;

/** وضعیت‌های ریز سفارش ترب‌پی (Order.paymentState) */
const S = {
  TOKEN_ISSUED: 'TOKEN_ISSUED', // توکن پرداخت گرفته شد، مشتری در صفحه‌ی ترب‌پی
  VERIFYING: 'VERIFYING', // سفارش claim شد و verify در جریان است (یا نتیجه‌اش نامعلوم)؛
  //                         stockApplied می‌گوید موجودی رزرو شده یا نه
  VERIFIED: 'VERIFIED', // W_FOR_SETTLE — پول تضمین شده، منتظر settle
  SETTLED: 'SETTLED', // ONGOING — نهایی
  REVERTED: 'REVERTED', // قبل از تأیید لغو شد (مثلاً موجودی تمام شده بود)
  CANCELED: 'CANCELED', // بعد از پرداخت لغو شد → بازپرداخت انجام شد
  // سفارش محلی لغو شده ولی لغو/برگشت در ترب‌پی هنوز تأیید نشده؛ cron تا
  // تأیید (status=REVERT) ادامه می‌دهد. قاعده: هیچ نوشتن «ناموفق/بازپرداخت»
  // بدون تأیید ترب‌پی نهایی نمی‌شود، چون W_FOR_SETTLE خودکار تسویه می‌شود.
  REFUND_PENDING: 'REFUND_PENDING',
  // ترب‌پی بازپرداخت را قطعاً رد کرد → نیاز به پیگیری دستی (پنل هشدار نشان می‌دهد)
  REFUND_FAILED: 'REFUND_FAILED',
  FAILED: 'FAILED',
} as const;

const toRial = (toman: number | string | { toString(): string }) =>
  Math.round(Number(toman) * 10);

export interface CheckoutAddress {
  text?: string;
  province?: string;
  city?: string;
  postalCode?: string;
}

type Outcome = { ok: boolean; reason?: 'failed' | 'out_of_stock' | 'pending' };

/**
 * درگاه خرید اعتباری (اقساطی) ترب‌پی.
 * هر فروشنده مرچنت و ۴ مقدار اتصال خودش را دارد (PaymentProvider).
 *
 * ترتیب عملیات عمداً «اول رزرو موجودی، بعد verify» است: تا قبل از verify
 * سفارش در W_FOR_VERIFY است و اگر موجودی تمام شده باشد با revert بی‌هزینه
 * لغو می‌شود. بعد از verify فقط cancel (بازپرداخت) ممکن است.
 */
@Injectable()
export class TorobPayService {
  private readonly logger = new Logger('TorobPay');
  private readonly client: TorobPayClient;
  /** کش توکن دسترسی به تفکیک فروشگاه (اعتبار ۱ ساعت؛ ۵۵ دقیقه نگه می‌داریم) */
  private readonly tokens = new Map<string, { token: string; exp: number; fp: string }>();
  /** کش نتیجه‌ی eligible (مبلغ به مبلغ، ۶۰ ثانیه) */
  private readonly eligibleCache = new Map<string, { at: number; value: EligibleResult }>();
  private reconciling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly access: PlanAccessService,
  ) {
    this.client = new TorobPayClient(
      config.get<string>('TOROBPAY_BASE_URL') || 'https://cpg.torobpay.com',
    );
  }

  // ─────────────────────────── تنظیمات فروشنده ───────────────────────────

  private async provider(tenantId: string) {
    return this.prisma.paymentProvider.findUnique({
      where: { tenantId_provider: { tenantId, provider: TOROBPAY } },
    });
  }

  private creds(sealed: string | null | undefined): TorobPayCredentials | null {
    if (!sealed) return null;
    try {
      return JSON.parse(openSecret(sealed)) as TorobPayCredentials;
    } catch (e) {
      this.logger.error(`cannot decrypt torobpay credentials: ${(e as Error).message}`);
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
    },
  ) {
    const p = await this.provider(tenantId);
    const prev = this.creds(p?.credentials);
    const pick = (v: string | undefined, old: string | undefined) =>
      v !== undefined && v.trim() !== '' ? v.trim() : old ?? '';
    const next: TorobPayCredentials = {
      clientId: pick(dto.clientId, prev?.clientId),
      clientSecret: pick(dto.clientSecret, prev?.clientSecret),
      username: pick(dto.username, prev?.username),
      password: pick(dto.password, prev?.password),
    };
    const complete = Object.values(next).every(Boolean);
    let enabled = dto.enabled ?? p?.enabled ?? false;
    let lastError: string | null = null;
    let verifiedAt = p?.verifiedAt ?? null;

    if (enabled && !complete) {
      throw new BadRequestException('برای فعال‌سازی ترب‌پی هر ۴ مقدار اتصال لازم است');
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
      where: { tenantId_provider: { tenantId, provider: TOROBPAY } },
      create: {
        tenantId,
        provider: TOROBPAY,
        enabled,
        credentials: complete || Object.values(next).some(Boolean) ? sealSecret(JSON.stringify(next)) : null,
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
    this.eligibleCache.clear();

    if (lastError) {
      throw new BadRequestException(
        `اتصال به ترب‌پی ناموفق بود و درگاه فعال نشد: ${lastError}`,
      );
    }
    return this.publicSettings(tenantId);
  }

  /** آزمون اتصال: توکن + eligible برای ۱۰۰ هزار تومان */
  async testConnection(tenantId: string) {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    if (!c) throw new BadRequestException('ابتدا مقادیر اتصال ترب‌پی را ذخیره کنید');
    this.tokens.delete(tenantId);
    try {
      const r = await this.withToken(tenantId, c, (t) => this.client.eligible(t, toRial(100_000)));
      await this.prisma.paymentProvider.update({
        where: { id: p!.id },
        data: { verifiedAt: new Date(), lastError: null },
      });
      return { ok: true, eligible: r.eligible, title: r.title_message ?? null };
    } catch (e) {
      const msg = this.describe(e);
      await this.prisma.paymentProvider.update({ where: { id: p!.id }, data: { lastError: msg } });
      return { ok: false, error: msg };
    }
  }

  /** آیا فروشنده ترب‌پی را فعال و پیکربندی کرده؟ */
  /**
   * ترب‌پی برای خرید جدید فعال است؟ (تنظیم فروشنده + پلن).
   * سفارش‌های قبلی (settle/لغو/بازپرداخت و cron تطبیق) به این وابسته نیستند و
   * با پایین آمدن پلن هم کامل می‌شوند.
   */
  async isEnabled(tenantId: string) {
    const p = await this.provider(tenantId);
    if (!(p?.enabled && p.credentials)) return false;
    return this.access.has(tenantId, 'TOROBPAY');
  }

  // ─────────────────────────── توکن ───────────────────────────

  private async withToken<T>(
    tenantId: string,
    c: TorobPayCredentials,
    fn: (token: string) => Promise<T>,
  ): Promise<T> {
    const fp = createHash('sha256').update(JSON.stringify(c)).digest('hex');
    const get = async (fresh: boolean) => {
      const cached = this.tokens.get(tenantId);
      if (!fresh && cached && cached.fp === fp && cached.exp > Date.now()) return cached.token;
      const token = await this.client.accessToken(c);
      this.tokens.set(tenantId, { token, fp, exp: Date.now() + 55 * 60_000 });
      return token;
    };
    try {
      return await fn(await get(false));
    } catch (e) {
      // توکن منقضی/باطل → یک بار با توکن تازه
      if (e instanceof TorobPayError && e.isAuth) return fn(await get(true));
      throw e;
    }
  }

  /** اجرای یک عملیات با اعتبار فروشگاه */
  private async run<T>(tenantId: string, fn: (token: string) => Promise<T>): Promise<T> {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    if (!c) throw new TorobPayError('torobpay is not configured for this shop', 400);
    return this.withToken(tenantId, c, fn);
  }

  private describe(e: unknown) {
    if (e instanceof TorobPayError) {
      return e.userMessage || `${e.message}${e.code ? ` (کد ${e.code})` : ''}`;
    }
    return (e as Error)?.message ?? String(e);
  }

  // ─────────────────────────── صفحه‌ی پرداخت ───────────────────────────

  /**
   * آیا گزینه‌ی ترب‌پی برای این مبلغ در صفحه‌ی پرداخت نمایش داده شود؟
   * طبق مستندات باید قبل از نمایش درگاه صدا زده شود؛ false یعنی «نمایش نده».
   */
  async eligible(tenantId: string, amountToman: number): Promise<EligibleResult> {
    const no: EligibleResult = { eligible: false };
    if (!Number.isFinite(amountToman) || amountToman < TOROBPAY_MIN_TOMAN) return no;
    if (!(await this.isEnabled(tenantId))) return no;

    // مبلغ به بالا گرد به ۱۰۰۰ تومان: کش مؤثر، و جلوی سیل درخواست با مبالغ
    // مختلف به حساب مرچنت را می‌گیرد (اختلاف ناچیز در مرز صلاحیت)
    amountToman = Math.ceil(amountToman / 1000) * 1000;
    const key = `${tenantId}:${amountToman}`;
    const hit = this.eligibleCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;

    try {
      const r = await this.run(tenantId, (t) => this.client.eligible(t, toRial(amountToman)));
      const value: EligibleResult = {
        eligible: !!r.eligible,
        title: r.title_message || 'خرید اقساطی با ترب‌پی',
        description: r.description || undefined,
      };
      this.eligibleCache.set(key, { at: Date.now(), value });
      if (this.eligibleCache.size > 5000) this.eligibleCache.clear();
      return value;
    } catch (e) {
      this.logger.warn(`eligible failed for ${tenantId}: ${this.describe(e)}`);
      return no;
    }
  }

  /** اعتبارسنجی فیلدهای اجباری ترب‌پی در checkout (قبل از ساخت سفارش) */
  static validateCheckout(dto: {
    fullName?: string;
    address?: string;
    province?: string;
    city?: string;
    postalCode?: string;
  }) {
    const missing: string[] = [];
    if (!dto.fullName?.trim()) missing.push('نام و نام خانوادگی');
    if (!dto.province?.trim()) missing.push('استان');
    if (!dto.city?.trim()) missing.push('شهر');
    if (!dto.address?.trim()) missing.push('آدرس');
    if (!/^\d{10}$/.test(dto.postalCode ?? '')) missing.push('کدپستی ۱۰ رقمی');
    if (missing.length) {
      throw new BadRequestException(
        `برای پرداخت با ترب‌پی این موارد لازم است: ${missing.join('، ')}`,
      );
    }
  }

  /** صدور توکن پرداخت برای سفارش و برگرداندن آدرس صفحه‌ی ترب‌پی */
  async startPayment(orderId: string): Promise<{ paymentUrl: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { fullName: true, phone: true } },
        items: {
          include: {
            product: { select: { title: true, category: { select: { name: true } } } },
          },
        },
      },
    });
    if (!order) throw new BadRequestException('سفارش پیدا نشد');

    const addr = (order.shippingAddress ?? {}) as CheckoutAddress;
    const subtotal = order.items.reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0);
    const tax = Number(order.taxAmount);
    const shipping = Number(order.shippingCost);
    const discount = Number(order.discountAmount) + order.pointsUsed;

    const apiBase = (this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000').replace(/\/+$/, '');

    // amount = مبلغ نهایی = totalAmount سبد − تخفیف‌ها
    // TODO(sandbox): تفسیر cartItems.amount (قیمت واحد) و رابطه‌ی amount/totalAmount
    // با تیم ترب‌پی تأیید شود — مستندات صریح نیست.
    const body = {
      amount: toRial(order.totalAmount),
      discountAmount: toRial(discount),
      mobile: order.customer.phone,
      paymentMethodTypeDto: 'ONLINE_CREDIT' as const,
      returnURL: `${apiBase}/api/storefront/payment/torobpay/return?orderId=${order.id}`,
      transactionId: order.id,
      cartList: [
        {
          cartId: String(order.orderNumber),
          totalAmount: toRial(subtotal + tax + shipping),
          taxAmount: toRial(tax),
          shippingAmount: toRial(shipping),
          isTaxIncluded: true,
          isShipmentIncluded: true,
          cartItems: order.items.map((i) => ({
            id: i.variantId || i.productId,
            name: (i.variantName ? `${i.product.title} - ${i.variantName}` : i.product.title).slice(0, 250),
            count: i.quantity,
            amount: toRial(i.unitPrice),
            category: i.product.category?.name || 'عمومی',
            commissionType: 0,
          })),
        },
      ],
      address: addr.text ?? '',
      postalCode: addr.postalCode ?? '',
      city: addr.city ?? '',
      province: addr.province ?? '',
      customer_full_name: order.customer.fullName ?? '',
      registration_phone_number: order.customer.phone,
    };

    try {
      const r = await this.run(order.tenantId, (t) => this.client.createPayment(t, body));
      await this.prisma.order.update({
        where: { id: order.id },
        data: {
          paymentGateway: TOROBPAY,
          paymentAuthority: r.paymentToken,
          paymentState: S.TOKEN_ISSUED,
        },
      });
      return { paymentUrl: r.paymentPageUrl };
    } catch (e) {
      await this.prisma.order.update({
        where: { id: order.id },
        data: {
          paymentGateway: TOROBPAY,
          paymentStatus: 'FAILED',
          status: 'CANCELLED',
          paymentState: S.FAILED,
        },
      });
      this.logger.warn(`token failed for order ${order.orderNumber}: ${this.describe(e)}`);
      throw new BadRequestException(
        `ایجاد پرداخت ترب‌پی ناموفق بود: ${this.describe(e)}`,
      );
    }
  }

  // ─────────────────────────── بازگشت از ترب‌پی ───────────────────────────

  /**
   * ترب‌پی مشتری را با POST (x-www-form-urlencoded) برمی‌گرداند:
   *   transactionId=<orderId>&state=OK|FAILED&amount=<rial>
   * این درخواست از مرورگر می‌آید و قابل جعل است؛ پس به state اعتماد نمی‌کنیم:
   * OK → verify تعیین می‌کند؛ FAILED → فقط با تأیید /status ناموفق می‌شود.
   */
  async handleReturn(
    orderId: string,
    body: { transactionId?: string; state?: string; amount?: string },
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.paymentGateway !== TOROBPAY) {
      throw new BadRequestException('سفارش ترب‌پی پیدا نشد');
    }
    if (body.transactionId && body.transactionId !== order.id) {
      this.logger.warn(`transactionId mismatch for ${order.id}: ${body.transactionId}`);
      return { ok: false, reason: 'failed' as const, order };
    }

    if (String(body.state).toUpperCase() !== 'OK') {
      if (order.paymentState === S.TOKEN_ISSUED && order.paymentStatus === 'PENDING') {
        const st = await this.run(order.tenantId, (t) =>
          this.client.status(t, order.paymentAuthority!),
        ).catch(() => null);
        if (st?.status === 'REVERT') {
          await this.failIssued(order.id);
        } else if (st?.status === 'PENDING') {
          // شاید W_FOR_VERIFY باشد (state جعلی/اشتباه) → مسیر عادی verify
          const r = await this.claimAndVerify(order.id, { reserveFirst: true });
          const fresh = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
          return { ok: r.ok, reason: r.reason, order: fresh };
        } else if (st && (st.status === 'VERIFY' || st.status === 'SETTLE')) {
          const r = await this.claimAndVerify(order.id, { reserveFirst: false });
          const fresh = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
          return { ok: r.ok, reason: r.reason, order: fresh };
        }
      }
      const fresh = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      return {
        ok: fresh.paymentStatus === 'SUCCESS',
        reason: fresh.paymentStatus === 'PENDING' ? ('pending' as const) : ('failed' as const),
        order: fresh,
      };
    }

    const outcome = await this.claimAndVerify(order.id, { reserveFirst: true });
    const fresh = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    return { ok: outcome.ok, reason: outcome.reason, order: fresh };
  }

  /** TOKEN_ISSUED → FAILED (فقط وقتی ترب‌پی REVERT گزارش داده یا مهلت تمام شده) */
  private failIssued(orderId: string) {
    return this.prisma.order.updateMany({
      where: { id: orderId, paymentState: S.TOKEN_ISSUED, paymentStatus: 'PENDING' },
      data: { paymentStatus: 'FAILED', status: 'CANCELLED', paymentState: S.FAILED },
    });
  }

  /**
   * claim اتمیک سفارش (TOKEN_ISSUED → VERIFYING) و سپس verify.
   *
   * reserveFirst=true (بازگشت مشتری): اول موجودی رزرو می‌شود، بعد verify. اگر
   *   موجودی نباشد، سفارش هنوز W_FOR_VERIFY است و revert بی‌هزینه است.
   * reserveFirst=false (cron): اول verify، بعد رزرو. این‌طوری cron هر ۲ دقیقه
   *   موجودیِ سفارش‌هایی را که مشتری هنوز در صفحه‌ی پرداخت است قفل/آزاد نمی‌کند.
   *
   * هر مرحله idempotent است تا بازگشت کاربر و cron تطبیق با هم تداخل نکنند.
   */
  private async claimAndVerify(
    orderId: string,
    opts: { reserveFirst: boolean },
  ): Promise<Outcome> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!order) return { ok: false, reason: 'failed' };
    if (order.paymentStatus === 'SUCCESS') return { ok: true };
    if (order.paymentState !== S.TOKEN_ISSUED || order.paymentStatus !== 'PENDING') {
      return { ok: false, reason: order.paymentState === S.VERIFYING ? 'pending' : 'failed' };
    }

    // ۱) claim (+ رزرو موجودی در صورت reserveFirst)
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        const c = await tx.order.updateMany({
          where: { id: order.id, paymentStatus: 'PENDING', paymentState: S.TOKEN_ISSUED },
          data: {
            paymentState: S.VERIFYING,
            ...(opts.reserveFirst ? { stockApplied: true } : {}),
          },
        });
        if (!c.count) return false;
        if (opts.reserveFirst && !order.stockApplied) {
          await applyStock(tx, order.items, 'decrement', { strict: true, orderId: order.id });
        }
        return true;
      });
      if (!claimed) return { ok: false, reason: 'pending' };
    } catch (e) {
      if (!(e instanceof OutOfStockError)) throw e;
      // rollback شد، سفارش هنوز TOKEN_ISSUED است → اول claim به REFUND_PENDING،
      // بعد revert. (بدون claim ممکن بود همزمان کسی دیگر verify کرده باشد.)
      const c = await this.prisma.order.updateMany({
        where: { id: order.id, paymentStatus: 'PENDING', paymentState: S.TOKEN_ISSUED },
        data: {
          paymentStatus: 'FAILED',
          status: 'CANCELLED',
          paymentState: S.REFUND_PENDING,
          notes: this.appendNote(order.notes, 'لغو خودکار: موجودی کالا هنگام پرداخت ترب‌پی تمام شده بود'),
        },
      });
      if (!c.count) return { ok: false, reason: 'pending' };
      await this.settleRefund(order.id);
      return { ok: false, reason: 'out_of_stock' };
    }

    // ۲) verify
    let transactionId: string | undefined;
    try {
      transactionId = (
        await this.run(order.tenantId, (t) => this.client.verify(t, order.paymentAuthority!))
      ).transactionId;
    } catch (e) {
      return this.resolveUncertain(order.id, e);
    }

    // ۳) پول تضمین شد → رزرو موجودی (اگر هنوز نشده) و قطعی‌کردن سفارش
    return this.finalizePaid(order.id, transactionId);
  }

  /**
   * پرداخت در ترب‌پی تأیید شده (W_FOR_SETTLE یا ONGOING).
   * اگر موجودی هنوز رزرو نشده، strict رزرو می‌شود؛ نبودِ موجودی → لغو با بازپرداخت.
   * بعد settle.
   */
  private async finalizePaid(orderId: string, transactionId?: string): Promise<Outcome> {
    try {
      const ok = await this.prisma.$transaction(async (tx) => {
        const o = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
        if (!o || o.paymentState !== S.VERIFYING || o.paymentStatus !== 'PENDING') return false;
        if (!o.stockApplied) {
          await applyStock(tx, o.items, 'decrement', { strict: true, orderId: o.id });
        }
        const c = await tx.order.updateMany({
          where: { id: orderId, paymentState: S.VERIFYING, paymentStatus: 'PENDING', stockApplied: o.stockApplied },
          data: {
            paymentStatus: 'SUCCESS',
            status: 'PROCESSING',
            paymentState: S.VERIFIED,
            stockApplied: true,
            paymentRefId: transactionId ?? undefined,
          },
        });
        if (!c.count) throw new StaleClaimError();
        return true;
      });
      if (!ok) {
        const o = await this.prisma.order.findUnique({ where: { id: orderId } });
        return o?.paymentStatus === 'SUCCESS'
          ? { ok: true }
          : { ok: false, reason: o?.paymentState === S.REFUND_PENDING ? 'failed' : 'pending' };
      }
    } catch (e) {
      if (e instanceof StaleClaimError) return { ok: false, reason: 'pending' };
      if (!(e instanceof OutOfStockError)) throw e;
      // بعد از verify فقط cancel (بازپرداخت) ممکن است
      const c = await this.prisma.order.updateMany({
        where: { id: orderId, paymentState: S.VERIFYING, paymentStatus: 'PENDING' },
        data: {
          paymentStatus: 'REFUNDED',
          status: 'CANCELLED',
          paymentState: S.REFUND_PENDING,
        },
      });
      if (c.count) await this.settleRefund(orderId);
      return { ok: false, reason: 'out_of_stock' };
    }

    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    await this.loyalty.earnForOrder({
      id: o.id,
      tenantId: o.tenantId,
      customerId: o.customerId,
      totalAmount: o.totalAmount,
    });
    void this.notifications.orderConfirmed(o.id, { paid: true });

    // settle؛ اگر نشد، cron دوباره تلاش می‌کند (ترب‌پی هم ۱۰ دقیقه بعد خودکار نهایی می‌کند)
    await this.trySettle(o.id);
    return { ok: true };
  }

  /**
   * verify خطا داد. آیا واقعاً ناموفق است یا فقط جواب را گم کردیم؟ از /status:
   *   VERIFY/SETTLE → پرداخت انجام شده → finalizePaid
   *   PENDING       → هنوز پرداخت نشده (IPG) → claim آزاد، برگرد به TOKEN_ISSUED
   *                   (cron دو دقیقه‌ی بعد دوباره verify می‌کند)
   *   REVERT        → ناموفق
   *   خطای شبکه     → VERIFYING می‌ماند تا cron حل کند
   */
  private async resolveUncertain(orderId: string, err: unknown): Promise<Outcome> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order || order.paymentState !== S.VERIFYING) {
      return { ok: order?.paymentStatus === 'SUCCESS', reason: 'pending' };
    }
    this.logger.warn(`verify uncertain for ${order.orderNumber}: ${this.describe(err)}`);

    let status: string;
    try {
      status = (await this.run(order.tenantId, (t) => this.client.status(t, order.paymentAuthority!))).status;
    } catch {
      return { ok: false, reason: 'pending' };
    }

    if (status === 'VERIFY' || status === 'SETTLE') {
      const r = await this.finalizePaid(order.id);
      if (r.ok && status === 'SETTLE') await this.markSettled(order.id);
      return r;
    }

    const expired = Date.now() - order.createdAt.getTime() > 30 * 60_000;
    const toFailed = status === 'REVERT' || expired;
    await this.prisma.$transaction(async (tx) => {
      const o = await tx.order.findUnique({ where: { id: order.id }, include: { items: true } });
      if (!o) return;
      // شرط stockApplied همان مقداری که خواندیم → آزادسازی دوباره‌ی موجودی ممکن نیست
      const c = await tx.order.updateMany({
        where: { id: o.id, paymentState: S.VERIFYING, paymentStatus: 'PENDING', stockApplied: o.stockApplied },
        data: toFailed
          ? {
              // REVERT تأییدشده → نهایی؛ فقط منقضی (هنوز PENDING) → REFUND_PENDING
              // تا cron با revert مطمئن شود پولی گیر نکرده
              paymentState: status === 'REVERT' ? S.FAILED : S.REFUND_PENDING,
              paymentStatus: 'FAILED',
              status: 'CANCELLED',
              stockApplied: false,
            }
          : { paymentState: S.TOKEN_ISSUED, stockApplied: false },
      });
      if (c.count && o.stockApplied) await applyStock(tx, o.items, 'increment', { orderId: o.id });
    });
    return { ok: false, reason: toFailed ? 'failed' : 'pending' };
  }

  private async trySettle(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.VERIFIED) return;
    try {
      await this.run(o.tenantId, (t) => this.client.settle(t, o.paymentAuthority!));
      await this.markSettled(o.id);
    } catch (e) {
      if (e instanceof TorobPayError && e.isInvalidState) {
        // احتمالاً خودکار ONGOING شده
        const st = await this.run(o.tenantId, (t) => this.client.status(t, o.paymentAuthority!)).catch(() => null);
        if (st?.status === 'SETTLE') return this.markSettled(o.id);
      }
      this.logger.warn(`settle failed for ${o.orderNumber}: ${this.describe(e)} — retry by cron`);
    }
  }

  private async markSettled(orderId: string) {
    await this.prisma.order.updateMany({
      where: { id: orderId, paymentState: S.VERIFIED },
      data: { paymentState: S.SETTLED, paymentSettledAt: new Date() },
    });
  }

  private appendNote(prev: string | null, note: string) {
    return prev ? `${prev}\n— ${note}` : note;
  }

  /**
   * برگرداندن پول سفارشی که از قبل REFUND_PENDING شده. idempotent؛ cron هم صدا می‌زند.
   * فقط وقتی ترب‌پی REVERT گزارش دهد (یا revert/cancel موفق شود) نهایی می‌شود.
   * @returns 'done' | 'retry' | 'rejected' (ترب‌پی قطعاً قبول نمی‌کند)
   */
  private async settleRefund(orderId: string): Promise<'done' | 'retry' | 'rejected'> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.REFUND_PENDING) return 'done';
    const final = () =>
      this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.REFUND_PENDING },
        data: { paymentState: o.paymentStatus === 'REFUNDED' ? S.CANCELED : S.REVERTED },
      });

    let st: string;
    try {
      st = (await this.run(o.tenantId, (t) => this.client.status(t, o.paymentAuthority!))).status;
    } catch {
      return 'retry';
    }
    if (st === 'REVERT') {
      await final();
      return 'done';
    }
    try {
      if (st === 'PENDING') {
        // W_FOR_VERIFY → revert؛ اگر هنوز IPG باشد 1053 می‌دهد و بعداً دوباره
        await this.run(o.tenantId, (t) => this.client.revert(t, o.paymentAuthority!));
      } else {
        await this.run(o.tenantId, (t) => this.client.cancel(t, o.paymentAuthority!));
      }
      await final();
      return 'done';
    } catch (e) {
      if (e instanceof TorobPayError && e.isInvalidState && st === 'PENDING') {
        // مشتری هنوز پرداخت نکرده؛ ترب‌پی خودش تا چند دقیقه‌ی دیگر FAILED می‌کند
        return 'retry';
      }
      this.logger.error(`refund for order ${o.orderNumber} failed: ${this.describe(e)}`);
      return e instanceof TorobPayError && e.httpStatus >= 400 && e.httpStatus < 500 && !e.isAuth
        ? 'rejected'
        : 'retry';
    }
  }

  /** ترب‌پی بازپرداخت را قطعاً رد کرد: حالت نهایی + یادداشت روی سفارش + لاگ خطا */
  private async markRefundFailed(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.REFUND_PENDING) return;
    await this.prisma.order.updateMany({
      where: { id: o.id, paymentState: S.REFUND_PENDING },
      data: {
        paymentState: S.REFUND_FAILED,
        notes: this.appendNote(
          o.notes,
          'هشدار: ترب‌پی بازپرداخت این سفارش را رد کرد؛ با پشتیبانی ترب‌پی پیگیری شود',
        ),
      },
    });
    await this.prisma.paymentProvider
      .updateMany({
        where: { tenantId: o.tenantId, provider: TOROBPAY },
        data: { lastError: `بازپرداخت سفارش ${o.orderNumber} توسط ترب‌پی رد شد` },
      })
      .catch(() => undefined);
    this.logger.error(`🚨 refund REJECTED by TorobPay for order ${o.orderNumber} (${o.id}) — manual follow-up`);
  }

  // ─────────────────────────── لغو از سمت فروشنده ───────────────────────────

  /**
   * فروشنده سفارش ترب‌پی را لغو می‌کند (قبل از لغو محلی صدا زده می‌شود).
   *
   * - پرداخت‌شده (VERIFIED/SETTLED): cancel با بازپرداخت. اگر ترب‌پی قطعاً رد
   *   کند (مثلاً مهلت گذشته) خطا می‌دهیم و سفارش لغو نمی‌شود؛ اگر فقط جواب
   *   نرسید، REFUND_PENDING می‌ماند و cron تا تأیید تکرار می‌کند.
   * - هنوز در جریان (TOKEN_ISSUED/VERIFYING): REFUND_PENDING تا اگر مشتری
   *   پرداخت کرد، پولش برگردد و سفارش لغوشده دوباره زنده نشود.
   */
  async refundOnCancel(orderId: string): Promise<{ refundPending: boolean }> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentGateway !== TOROBPAY) return { refundPending: false };

    const paid = o.paymentStatus === 'SUCCESS' && (o.paymentState === S.VERIFIED || o.paymentState === S.SETTLED);
    const inFlight =
      o.paymentStatus === 'PENDING' && (o.paymentState === S.TOKEN_ISSUED || o.paymentState === S.VERIFYING);
    if (!paid && !inFlight) return { refundPending: false };

    const c = await this.prisma.order.updateMany({
      where: { id: o.id, paymentStatus: o.paymentStatus, paymentState: o.paymentState },
      data: {
        paymentStatus: paid ? 'REFUNDED' : 'FAILED',
        paymentState: S.REFUND_PENDING,
      },
    });
    if (!c.count) {
      throw new BadRequestException('وضعیت پرداخت همین حالا تغییر کرد؛ صفحه را تازه کنید و دوباره تلاش کنید');
    }

    const r = await this.settleRefund(o.id);
    if (r === 'rejected' && !paid) {
      // پرداخت در جریان بود و ترب‌پی لغوش را رد کرد → پیگیری دستی
      await this.markRefundFailed(o.id);
      return { refundPending: true };
    }
    if (r === 'rejected' && paid) {
      // برگرداندن claim تا فروشنده بداند لغو انجام نشد
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.REFUND_PENDING },
        data: { paymentStatus: o.paymentStatus, paymentState: o.paymentState },
      });
      throw new BadRequestException(
        'ترب‌پی لغو این سفارش را نپذیرفت (احتمالاً مهلت لغو گذشته)؛ سفارش لغو نشد',
      );
    }
    return { refundPending: r !== 'done' };
  }

  // ─────────────────────────── تطبیق دوره‌ای ───────────────────────────

  /**
   * هر ۲ دقیقه: سفارش‌های نیمه‌کاره‌ی ترب‌پی را با وضعیت واقعی همگام می‌کند
   * تا هیچ پرداختی گم نشود (مشتری تب را بست، سرور وسط کار ری‌استارت شد، ...).
   * صف چرخشی: قدیمی‌ترین updatedAt اول، و هر تلاش updatedAt را جلو می‌برد تا
   * سفارش‌های گیرکرده (مثلاً اعتبار خراب یک فروشنده) بقیه را پشت صف نگه ندارند.
   * از prisma خام استفاده می‌شود (cron، بدون tenant context).
   */
  @Cron('0 */2 * * * *')
  async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const twoMinAgo = new Date(Date.now() - 2 * 60_000);
      const twoDaysAgo = new Date(Date.now() - 48 * 3600_000);
      const orders = await this.prisma.order.findMany({
        where: {
          paymentGateway: TOROBPAY,
          paymentAuthority: { not: null },
          updatedAt: { lt: twoMinAgo },
          OR: [
            // پرداخت‌های در جریان فقط تا ۴۸ ساعت معنا دارند
            { paymentState: S.TOKEN_ISSUED, paymentStatus: 'PENDING', createdAt: { gte: twoDaysAgo } },
            { paymentState: S.VERIFYING, createdAt: { gte: twoDaysAgo } },
            // settle و بازپرداخت بدون محدودیت سن (لغو ممکن است روزها بعد باشد)
            { paymentState: S.VERIFIED },
            { paymentState: S.REFUND_PENDING },
          ],
        },
        orderBy: { updatedAt: 'asc' },
        take: 50,
      });

      for (const o of orders) {
        try {
          if (o.paymentState === S.VERIFIED) await this.trySettle(o.id);
          else if (o.paymentState === S.VERIFYING) await this.resolveUncertain(o.id, new Error('reconcile'));
          else if (o.paymentState === S.REFUND_PENDING) {
            if ((await this.settleRefund(o.id)) === 'rejected') await this.markRefundFailed(o.id);
          }
          else await this.reconcileIssued(o.id);
        } catch (e) {
          this.logger.warn(`reconcile ${o.orderNumber}: ${this.describe(e)}`);
        } finally {
          // جلو بردن در صف چرخشی (اگر وضعیت عوض شده باشد هم بی‌ضرر است)
          await this.prisma.order
            .updateMany({ where: { id: o.id, updatedAt: { lt: twoMinAgo } }, data: { updatedAt: new Date() } })
            .catch(() => undefined);
        }
      }
    } finally {
      this.reconciling = false;
    }
  }

  /** توکن صادر شده ولی مشتری برنگشته (یا بازگشتش گم شده): آیا پرداخت کرده؟ */
  private async reconcileIssued(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o) return;
    const st = await this.run(o.tenantId, (t) => this.client.status(t, o.paymentAuthority!));
    const age = Date.now() - o.createdAt.getTime();

    if (st.status === 'REVERT') {
      await this.failIssued(o.id);
      return;
    }
    // PENDING ممکن است W_FOR_VERIFY باشد (پرداخت کرده و برنگشته) → فوراً verify،
    // چون ترب‌پی بعد از ۱۰ دقیقه در W_FOR_VERIFY خودش سفارش را FAILED می‌کند.
    // VERIFY/SETTLE هم (بدون verify ما) از همین مسیر قطعی می‌شود.
    const r = await this.claimAndVerify(o.id, { reserveFirst: false });
    if (!r.ok && r.reason === 'pending' && st.status === 'PENDING' && age > 30 * 60_000) {
      // هنوز PENDING بعد از ۳۰ دقیقه → لغو محلی، اما نهایی‌شدن با تأیید ترب‌پی
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.TOKEN_ISSUED, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'FAILED', status: 'CANCELLED', paymentState: S.REFUND_PENDING },
      });
    }
  }
}

/** claim هم‌زمان توسط مسیر دیگری گرفته شد */
class StaleClaimError extends Error {}

export interface EligibleResult {
  eligible: boolean;
  title?: string;
  description?: string;
}
