import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { randomInt } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PlanAccessService } from '../../plans/plan-access.service';
import { openSecret, sealSecret } from '../../../common/utils/secret-box';
import { applyStock, failUnpaidOrder, OutOfStockError } from '../../../common/utils/stock';
import {
  SnappPayCart,
  SnappPayClient,
  SnappPayCredentials,
  SnappPayError,
  SnappPayStatus,
} from './snappay.client';

export const SNAPPPAY = 'SNAPPPAY';

/** اگر وضعیت اسنپ‌پی PENDING بماند (مشتری پرداخت را کامل نکرده) بعد از این مدت رها می‌کنیم */
const PENDING_GIVE_UP_MS = 30 * 60_000;
/** اگر وضعیت اصلاً قابل استعلام نباشد (قطعی API/IP) تا این مدت صبر می‌کنیم */
const UNKNOWN_GIVE_UP_MS = 6 * 60 * 60_000;

/** وضعیت‌های ریز سفارش اسنپ‌پی (Order.paymentState) */
const S = {
  TOKEN_ISSUED: 'TOKEN_ISSUED', // توکن ساخته شد؛ مشتری در صفحه‌ی اسنپ‌پی
  VERIFYING: 'VERIFYING', // callback موفق رسید؛ verify در جریان/نامعلوم
  VERIFIED: 'VERIFIED', // verify شد؛ settle (اجباری) باقی است
  SETTLED: 'SETTLED', // نهایی: پرداخت موفق
  CANCEL_PENDING: 'CANCEL_PENDING', // لغو محلی شد؛ cancel اسنپ‌پی هنوز تأیید نشده (cron ادامه می‌دهد)
  CANCELED: 'CANCELED', // لغو در اسنپ‌پی انجام شد
  CANCEL_FAILED: 'CANCEL_FAILED', // اسنپ‌پی لغو را قطعاً رد کرد → پیگیری دستی
  FAILED: 'FAILED',
} as const;

const toRial = (toman: number | string | { toString(): string }) => Math.round(Number(toman) * 10);

interface SnappPayMeta {
  paymentToken?: string;
  callbackAt?: string;
}

type Outcome = { ok: boolean; reason?: 'failed' | 'out_of_stock' | 'pending' };

/** پسوندهای مجاز برای آدرس API (جلوگیری از SSRF با آدرس دلخواه فروشنده) */
function allowedHostSuffixes(config: ConfigService): string[] {
  const extra = (config.get<string>('SNAPPPAY_ALLOWED_HOSTS') || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return ['snapppay.ir', ...extra];
}

/**
 * درگاه اسنپ‌پی (خرید اقساطی / پرداخت آخر ماه). هر فروشنده اتصال خودش را دارد
 * (PaymentProvider با provider=SNAPPPAY).
 *
 * ترتیب: موجودی هنگام ثبت سفارش رزرو می‌شود. بعد از callback: verify → settle.
 * سفارش فقط بعد از settle موفق «پرداخت‌شده» است. اگر verify نشود اسنپ‌پی خودش
 * پرداخت را برمی‌گرداند. لغو بعد از settle فقط با cancel ممکن است.
 */
@Injectable()
export class SnappPayService {
  private readonly logger = new Logger('SnappPay');
  private readonly client = new SnappPayClient();
  private reconciling = false;
  private readonly eligCache = new Map<string, { at: number; value: EligibleResult }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly access: PlanAccessService,
  ) {}

  // ─────────────────────────── تنظیمات فروشنده ───────────────────────────

  private provider(tenantId: string) {
    return this.prisma.paymentProvider.findUnique({
      where: { tenantId_provider: { tenantId, provider: SNAPPPAY } },
    });
  }

  private creds(sealed: string | null | undefined): SnappPayCredentials | null {
    if (!sealed) return null;
    try {
      return JSON.parse(openSecret(sealed)) as SnappPayCredentials;
    } catch (e) {
      this.logger.error(`cannot decrypt snapppay credentials: ${(e as Error).message}`);
      return null;
    }
  }

  /** آدرس پایه فقط https و روی دامنه‌ی اسنپ‌پی؛ فقط origin نگه داشته می‌شود */
  private normalizeBaseUrl(raw: string): string {
    let u: URL;
    try {
      u = new URL(raw.trim());
    } catch {
      throw new BadRequestException('آدرس API اسنپ‌پی معتبر نیست (مثل https://…)');
    }
    const host = u.hostname.toLowerCase();
    const ok = allowedHostSuffixes(this.config).some((s) => host === s || host.endsWith(`.${s}`));
    if (u.protocol !== 'https:' || u.username || u.password || !ok) {
      throw new BadRequestException('آدرس API باید https و متعلق به دامنه‌ی اسنپ‌پی باشد');
    }
    return u.origin;
  }

  async publicSettings(tenantId: string) {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    const mask = (v?: string) => (v ? `${v.slice(0, 3)}•••${v.slice(-2)}` : '');
    return {
      enabled: !!p?.enabled,
      configured: !!c,
      baseUrl: c?.baseUrl ?? '',
      clientId: c?.clientId ?? '',
      username: c?.username ?? '',
      clientSecretMask: mask(c?.clientSecret),
      hasPassword: !!c?.password,
      verifiedAt: p?.verifiedAt ?? null,
      lastError: p?.lastError ?? null,
    };
  }

  /** فیلد خالی = همان مقدار قبلی. با enabled=true اتصال واقعی آزموده می‌شود. */
  async saveSettings(
    tenantId: string,
    dto: {
      enabled?: boolean;
      baseUrl?: string;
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
    const baseUrlRaw = pick(dto.baseUrl, prev?.baseUrl);
    const next: SnappPayCredentials = {
      baseUrl: baseUrlRaw ? this.normalizeBaseUrl(baseUrlRaw) : '',
      clientId: pick(dto.clientId, prev?.clientId),
      clientSecret: pick(dto.clientSecret, prev?.clientSecret),
      username: pick(dto.username, prev?.username),
      password: pick(dto.password, prev?.password),
    };
    const complete = !!(next.baseUrl && next.clientId && next.clientSecret && next.username && next.password);
    let enabled = dto.enabled ?? p?.enabled ?? false;
    let lastError: string | null = null;
    let verifiedAt = p?.verifiedAt ?? null;

    if (enabled && !complete) {
      throw new BadRequestException('برای فعال‌سازی اسنپ‌پی هر ۵ مقدار اتصال لازم است');
    }
    if (enabled) {
      try {
        await this.client.accessToken(next);
        verifiedAt = new Date();
      } catch (e) {
        enabled = false;
        lastError = this.describe(e);
      }
    }

    const sealed = sealSecret(JSON.stringify(next));
    await this.prisma.paymentProvider.upsert({
      where: { tenantId_provider: { tenantId, provider: SNAPPPAY } },
      create: { tenantId, provider: SNAPPPAY, enabled, credentials: sealed, lastError, verifiedAt },
      update: { enabled, credentials: sealed, lastError, verifiedAt },
    });
    this.eligCache.clear();

    if (lastError) {
      throw new BadRequestException(`اتصال به اسنپ‌پی ناموفق بود و درگاه فعال نشد: ${lastError}`);
    }
    return this.publicSettings(tenantId);
  }

  /** آزمون اتصال: توکن + یک استعلام صلاحیت (whitelist بودن IP سرور را هم می‌آزماید) */
  async testConnection(tenantId: string) {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    if (!c) throw new BadRequestException('ابتدا مقادیر اتصال اسنپ‌پی را ذخیره کنید');
    try {
      await this.run(tenantId, (t, cc) => this.client.eligible(cc, t, 50_000_000));
      await this.prisma.paymentProvider.update({
        where: { id: p!.id },
        data: { verifiedAt: new Date(), lastError: null },
      });
      return { ok: true };
    } catch (e) {
      const msg = this.describe(e);
      await this.prisma.paymentProvider.update({ where: { id: p!.id }, data: { lastError: msg } });
      return { ok: false, error: msg };
    }
  }

  /** برای خرید جدید فعال است؟ (تنظیم فروشنده + پلن). سفارش‌های قبلی به پلن وابسته نیستند. */
  async isEnabled(tenantId: string) {
    const p = await this.provider(tenantId);
    if (!(p?.enabled && p.credentials)) return false;
    return this.access.has(tenantId, 'SNAPPPAY');
  }

  // ─────────────────────────── ابزار ───────────────────────────

  /** هر عملیات یک توکن تازه می‌گیرد (مستندات: توکن را کش نکنید) */
  private async run<T>(
    tenantId: string,
    fn: (token: string, c: SnappPayCredentials) => Promise<T>,
  ): Promise<T> {
    const p = await this.provider(tenantId);
    const c = this.creds(p?.credentials);
    if (!c?.baseUrl) throw new SnappPayError('snapppay is not configured for this shop', 400);
    const token = await this.client.accessToken(c);
    return fn(token, c);
  }

  private describe(e: unknown) {
    if (e instanceof SnappPayError) return `${e.message}${e.code ? ` (کد ${e.code})` : ''}`;
    return (e as Error)?.message ?? String(e);
  }

  private meta(o: { paymentMeta?: unknown }): SnappPayMeta {
    return o.paymentMeta && typeof o.paymentMeta === 'object' ? (o.paymentMeta as SnappPayMeta) : {};
  }

  private appendNote(prev: string | null, note: string) {
    return prev ? `${prev}\n— ${note}` : note;
  }

  /** استعلام وضعیت؛ null اگر جواب نرسید */
  private async statusOf(tenantId: string, paymentToken: string): Promise<SnappPayStatus | null> {
    try {
      const r = await this.run(tenantId, (t, c) => this.client.status(c, t, paymentToken));
      return (r.status ?? null) as SnappPayStatus | null;
    } catch (e) {
      this.logger.warn(`status check failed: ${this.describe(e)}`);
      return null;
    }
  }

  private async newTransactionId(): Promise<string> {
    // مستندات: یکتا در سیستم پذیرنده، ۵ تا ۱۰ رقم. چون callback فقط transactionId دارد، سراسری یکتا می‌گیریم.
    for (let i = 0; i < 8; i++) {
      const id = String(randomInt(1_000_000_000, 10_000_000_000));
      const clash = await this.prisma.order.findFirst({
        where: { paymentGateway: SNAPPPAY, paymentAuthority: id },
        select: { id: true },
      });
      if (!clash) return id;
    }
    throw new BadRequestException('ساخت شناسه‌ی تراکنش اسنپ‌پی ناموفق بود؛ دوباره تلاش کنید');
  }

  private formatMobile(phone: string) {
    const p = phone.trim();
    const style = (this.config.get<string>('SNAPPPAY_MOBILE_FORMAT') || 'plus98').toLowerCase();
    if (style === 'zero') return p;
    if (style === '98') return `98${p.replace(/^0/, '')}`;
    return `+98${p.replace(/^0/, '')}`;
  }

  // ─────────────────────────── صلاحیت (eligible) ───────────────────────────

  /**
   * آیا اسنپ‌پی برای این مبلغ (تومان) قابل‌نمایش است؟ عنوان و توضیح داینامیک‌اند
   * و باید بدون تغییر نمایش داده شوند. نتیجه ۶۰ ثانیه برای همان مبلغ کش می‌شود.
   */
  async eligible(tenantId: string, amountToman: number): Promise<EligibleResult> {
    const no: EligibleResult = { eligible: false };
    const amount = Math.round(Number(amountToman));
    if (!Number.isFinite(amount) || amount <= 0) return no;
    if (!(await this.isEnabled(tenantId))) return no;

    const key = `${tenantId}:${amount}`;
    const hit = this.eligCache.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;

    try {
      const r = await this.run(tenantId, (t, c) => this.client.eligible(c, t, amount * 10));
      const value: EligibleResult = r.eligible
        ? { eligible: true, title: r.title_message ?? '', description: r.description ?? '' }
        : no;
      if (this.eligCache.size > 500) this.eligCache.clear();
      this.eligCache.set(key, { at: Date.now(), value });
      return value;
    } catch (e) {
      this.logger.warn(`eligible failed: ${this.describe(e)}`);
      return no;
    }
  }

  // ─────────────────────────── شروع پرداخت ───────────────────────────

  static validateCheckout(dto: { phone?: string; fullName?: string }) {
    const missing: string[] = [];
    if (!dto.fullName?.trim()) missing.push('نام و نام خانوادگی');
    if (!/^09\d{9}$/.test((dto.phone ?? '').trim())) missing.push('شماره‌ی موبایل معتبر (۰۹…)');
    if (missing.length) {
      throw new BadRequestException(`برای پرداخت با اسنپ‌پی این موارد لازم است: ${missing.join('، ')}`);
    }
  }

  /** ساخت سبد اسنپ‌پی از سفارش + بررسی تطابق مبلغ با totalAmount */
  private buildCart(order: {
    totalAmount: unknown;
    shippingCost: unknown;
    taxAmount: unknown;
    discountAmount: unknown;
    pointsUsed: number;
    items: {
      quantity: number;
      unitPrice: unknown;
      variantName: string | null;
      product: { title: string; category: { name: string } | null };
    }[];
  }) {
    const cartItems = order.items.map((i, idx) => ({
      id: idx + 1,
      name: `${i.product.title}${i.variantName ? ` - ${i.variantName}` : ''}`.slice(0, 120),
      category: i.product.category?.name || 'عمومی',
      count: i.quantity,
      amount: toRial(i.unitPrice as number),
      commissionType: 100,
    }));
    const itemsSum = cartItems.reduce((s, i) => s + i.amount * i.count, 0);
    const shipping = toRial(order.shippingCost as number);
    const tax = toRial(order.taxAmount as number);
    const cart: SnappPayCart = {
      cartId: 1,
      cartItems,
      isShipmentIncluded: false,
      isTaxIncluded: false,
      shippingAmount: shipping,
      taxAmount: tax,
      totalAmount: itemsSum + shipping + tax,
    };
    const discountAmount = toRial(order.discountAmount as number) + order.pointsUsed * 10;
    const amount = cart.totalAmount - discountAmount;
    if (amount !== toRial(order.totalAmount as number) || amount <= 0) {
      throw new Error(`cart total ${amount} != order total ${toRial(order.totalAmount as number)}`);
    }
    return { cart, discountAmount, amount };
  }

  /** ساخت توکن پرداخت و برگرداندن آدرس صفحه‌ی اسنپ‌پی */
  async startPayment(orderId: string): Promise<{ paymentUrl: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { phone: true } },
        items: { include: { product: { select: { title: true, category: { select: { name: true } } } } } },
      },
    });
    if (!order) throw new BadRequestException('سفارش پیدا نشد');

    const apiBase = (this.config.get<string>('PUBLIC_BASE_URL') || 'http://localhost:4000').replace(/\/+$/, '');
    try {
      const { cart, discountAmount, amount } = this.buildCart(order);
      const transactionId = await this.newTransactionId();
      const r = await this.run(order.tenantId, (t, c) =>
        this.client.createToken(c, t, {
          amount,
          discountAmount,
          externalSourceAmount: 0,
          mobile: this.formatMobile(order.customer.phone),
          // باید دقیقاً با آدرس ثبت‌شده نزد اسنپ‌پی یکی باشد؛ پس بدون query
          returnURL: `${apiBase}/api/storefront/payment/snappay/return`,
          transactionId,
          cartList: [cart],
        }),
      );
      if (!r.paymentToken || !r.paymentPageUrl) throw new SnappPayError('no paymentToken/paymentPageUrl', 502);
      await this.prisma.order.update({
        where: { id: order.id },
        data: {
          paymentGateway: SNAPPPAY,
          paymentAuthority: transactionId,
          paymentState: S.TOKEN_ISSUED,
          paymentMeta: { paymentToken: r.paymentToken } as any,
        },
      });
      return { paymentUrl: r.paymentPageUrl };
    } catch (e) {
      await this.prisma.order
        .update({ where: { id: order.id }, data: { paymentGateway: SNAPPPAY, paymentState: S.FAILED } })
        .catch(() => undefined);
      this.logger.warn(`token failed for order ${order.orderNumber}: ${this.describe(e)}`);
      throw new BadRequestException(`ایجاد پرداخت اسنپ‌پی ناموفق بود: ${this.describe(e)}`);
    }
  }

  // ─────────────────────────── بازگشت از اسنپ‌پی ───────────────────────────

  /**
   * اسنپ‌پی مشتری را با POST (transactionId, state=OK|FAILED, amount[ریال]) برمی‌گرداند.
   * callback قابل جعل است و paymentToken ندارد؛ سفارش را با transactionId پیدا می‌کنیم و
   * تعیین‌کننده، verify و settle سمت سرور با paymentToken ذخیره‌شده است.
   */
  async handleReturn(body: { transactionId?: string; state?: string; amount?: string | number }) {
    const txId = String(body?.transactionId ?? '').trim();
    const order = /^[A-Za-z0-9]{1,32}$/.test(txId)
      ? await this.prisma.order.findFirst({
          where: { paymentGateway: SNAPPPAY, paymentAuthority: txId },
          include: { items: true },
        })
      : null;
    if (!order) throw new BadRequestException('سفارش اسنپ‌پی پیدا نشد');
    const fresh = () => this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });

    if (order.paymentStatus === 'SUCCESS') return { ok: true, order };

    if (String(body.state ?? '').toUpperCase() !== 'OK') {
      await this.failInFlight(order.id);
      return { ok: false, reason: 'failed' as const, order: await fresh() };
    }
    // مبلغ callback باید با سفارش یکی باشد؛ وگرنه verify نمی‌کنیم (اسنپ‌پی خودش برمی‌گرداند)
    if (Math.round(Number(body.amount)) !== toRial(order.totalAmount)) {
      this.logger.warn(`amount mismatch for ${order.orderNumber}: ${body.amount} vs ${toRial(order.totalAmount)}`);
      await this.failInFlight(order.id);
      return { ok: false, reason: 'failed' as const, order: await fresh() };
    }

    // claim اتمیک TOKEN_ISSUED → VERIFYING (+ رزرو موجودی اگر آزاد شده بود)
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        const c = await tx.order.updateMany({
          where: { id: order.id, paymentStatus: 'PENDING', paymentState: S.TOKEN_ISSUED },
          data: {
            paymentState: S.VERIFYING,
            paymentMeta: { ...this.meta(order), callbackAt: new Date().toISOString() } as any,
            ...(order.stockApplied ? {} : { stockApplied: true }),
          },
        });
        if (!c.count) return false;
        if (!order.stockApplied) await applyStock(tx, order.items, 'decrement', { strict: true, orderId: order.id });
        return true;
      });
      if (!claimed) {
        const o = await fresh();
        const inFlight = o.paymentState === S.VERIFYING || o.paymentState === S.VERIFIED;
        return { ok: o.paymentStatus === 'SUCCESS', reason: inFlight ? ('pending' as const) : ('failed' as const), order: o };
      }
    } catch (e) {
      if (!(e instanceof OutOfStockError)) throw e;
      // verify نمی‌کنیم؛ اسنپ‌پی پرداخت تأییدنشده را خودکار برمی‌گرداند
      await this.prisma.order.updateMany({
        where: { id: order.id, paymentStatus: 'PENDING', paymentState: S.TOKEN_ISSUED },
        data: {
          paymentStatus: 'FAILED',
          status: 'CANCELLED',
          paymentState: S.FAILED,
          notes: this.appendNote(order.notes, 'لغو خودکار: موجودی کالا هنگام پرداخت اسنپ‌پی تمام شده بود'),
        },
      });
      return { ok: false, reason: 'out_of_stock' as const, order: await fresh() };
    }

    const outcome = await this.verifyAndFinalize(order.id);
    return { ok: outcome.ok, reason: outcome.reason, order: await fresh() };
  }

  private async failInFlight(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentStatus !== 'PENDING' || o.paymentState !== S.TOKEN_ISSUED) return;
    await failUnpaidOrder(this.prisma, orderId);
    await this.prisma.order.updateMany({
      where: { id: orderId, paymentState: S.TOKEN_ISSUED },
      data: { paymentState: S.FAILED },
    });
  }

  // ─────────────────────────── verify + settle ───────────────────────────

  /**
   * سفارش VERIFYING را verify و بعد settle می‌کند. idempotent؛ cron هم صدا می‌زند.
   * قواعد مستندات: timeout/خطا → استعلام وضعیت؛ VERIFY → settle؛ PENDING → دوباره verify.
   */
  private async verifyAndFinalize(orderId: string): Promise<Outcome> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) return { ok: false, reason: 'failed' };
    if (order.paymentStatus === 'SUCCESS') return { ok: true };
    if (order.paymentStatus !== 'PENDING') return { ok: false, reason: 'failed' };
    if (order.paymentState === S.VERIFIED) return this.settleAndFinalize(orderId);
    if (order.paymentState !== S.VERIFYING) return { ok: false, reason: 'failed' };

    const meta = this.meta(order);
    if (!meta.paymentToken) return this.giveUp(order.id, 'missing paymentToken');
    const age = meta.callbackAt ? Date.now() - new Date(meta.callbackAt).getTime() : 0;

    try {
      await this.run(order.tenantId, (t, c) => this.client.verify(c, t, meta.paymentToken!));
    } catch (e) {
      this.logger.warn(`verify problem for ${order.orderNumber}: ${this.describe(e)}`);
      const st = await this.statusOf(order.tenantId, meta.paymentToken);
      if (st === 'SETTLE') return this.finalize(order.id);
      if (st !== 'VERIFY') {
        if (st === 'REVERT' || st === 'CANCEL') return this.giveUp(order.id, `status ${st}`);
        if (st === 'PENDING' && age > PENDING_GIVE_UP_MS) return this.giveUp(order.id, 'still PENDING');
        if (st === null && age > UNKNOWN_GIVE_UP_MS) return this.giveUp(order.id, 'status unreachable');
        return { ok: false, reason: 'pending' };
      }
      // status = VERIFY: verify در واقع انجام شده بود
    }

    await this.prisma.order.updateMany({
      where: { id: order.id, paymentState: S.VERIFYING, paymentStatus: 'PENDING' },
      data: { paymentState: S.VERIFIED },
    });
    return this.settleAndFinalize(order.id);
  }

  /** settle اجباری بعد از verify. هیچ‌وقت صرفاً با گذشت زمان رها نمی‌شود. */
  private async settleAndFinalize(orderId: string): Promise<Outcome> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) return { ok: false, reason: 'failed' };
    if (order.paymentStatus === 'SUCCESS') return { ok: true };
    if (order.paymentState !== S.VERIFIED || order.paymentStatus !== 'PENDING') return { ok: false, reason: 'failed' };
    const meta = this.meta(order);
    if (!meta.paymentToken) return this.giveUp(order.id, 'missing paymentToken');

    try {
      await this.run(order.tenantId, (t, c) => this.client.settle(c, t, meta.paymentToken!));
    } catch (e) {
      this.logger.warn(`settle problem for ${order.orderNumber}: ${this.describe(e)}`);
      const st = await this.statusOf(order.tenantId, meta.paymentToken);
      if (st === 'SETTLE') return this.finalize(order.id);
      if (st === 'REVERT' || st === 'CANCEL') return this.giveUp(order.id, `status ${st}`);
      return { ok: false, reason: 'pending' }; // VERIFY/ناشناخته: cron دوباره settle می‌کند
    }
    return this.finalize(order.id);
  }

  /** پرداخت قطعی شد (settle انجام شد): سفارش پرداخت‌شده، امتیاز و پیامک */
  private async finalize(orderId: string): Promise<Outcome> {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) return { ok: false, reason: 'failed' };
    const c = await this.prisma.order.updateMany({
      where: {
        id: orderId,
        paymentStatus: 'PENDING',
        paymentState: { in: [S.VERIFYING, S.VERIFIED] },
      },
      data: {
        paymentStatus: 'SUCCESS',
        status: 'PROCESSING',
        paymentState: S.SETTLED,
        paymentRefId: order.paymentAuthority,
        paymentSettledAt: new Date(),
        stockApplied: true,
      },
    });
    if (!c.count) {
      const o = await this.prisma.order.findUnique({ where: { id: orderId } });
      return { ok: o?.paymentStatus === 'SUCCESS' };
    }
    const o = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    await this.loyalty.earnForOrder({
      id: o.id,
      tenantId: o.tenantId,
      customerId: o.customerId,
      totalAmount: o.totalAmount,
    });
    void this.notifications.orderConfirmed(o.id, { paid: true });
    return { ok: true };
  }

  /** پرداخت قطعاً ناموفق/برگشت‌خورده: سفارش بسته و موجودی آزاد می‌شود */
  private async giveUp(orderId: string, why: string): Promise<Outcome> {
    await failUnpaidOrder(this.prisma, orderId);
    await this.prisma.order.updateMany({
      where: { id: orderId, paymentState: { in: [S.VERIFYING, S.VERIFIED, S.TOKEN_ISSUED] } },
      data: { paymentState: S.FAILED },
    });
    this.logger.warn(`order ${orderId} failed: ${why}`);
    return { ok: false, reason: 'failed' };
  }

  // ─────────────────────────── لغو از سمت فروشنده ───────────────────────────

  /**
   * فروشنده سفارش اسنپ‌پی را لغو می‌کند (قبل از لغو محلی صدا زده می‌شود).
   * - پرداخت‌شده (settle شده): cancel اسنپ‌پی. اگر قطعاً رد شد، سفارش لغو نمی‌شود؛ اگر
   *   جوابی نرسید CANCEL_PENDING می‌ماند و cron تا تأیید ادامه می‌دهد.
   * - در جریان: FAILED می‌شود تا بازگشت دیرهنگام مشتری verify نشود.
   * - verify/settle در جریان: صبر کنید.
   */
  async refundOnCancel(orderId: string): Promise<{ refundPending: boolean }> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentGateway !== SNAPPPAY) return { refundPending: false };

    if (o.paymentState === S.VERIFYING || o.paymentState === S.VERIFIED) {
      throw new BadRequestException('پرداخت این سفارش در حال تأیید است؛ چند دقیقه بعد دوباره تلاش کنید');
    }
    if (o.paymentState === S.TOKEN_ISSUED && o.paymentStatus === 'PENDING') {
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.TOKEN_ISSUED, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'FAILED', paymentState: S.FAILED },
      });
      return { refundPending: false };
    }
    if (!(o.paymentStatus === 'SUCCESS' && o.paymentState === S.SETTLED)) return { refundPending: false };

    const c = await this.prisma.order.updateMany({
      where: { id: o.id, paymentStatus: 'SUCCESS', paymentState: S.SETTLED },
      data: { paymentStatus: 'REFUNDED', paymentState: S.CANCEL_PENDING },
    });
    if (!c.count) {
      throw new BadRequestException('وضعیت پرداخت همین حالا تغییر کرد؛ صفحه را تازه کنید و دوباره تلاش کنید');
    }
    const r = await this.settleCancel(o.id);
    if (r === 'rejected') {
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.CANCEL_PENDING },
        data: { paymentStatus: 'SUCCESS', paymentState: S.SETTLED },
      });
      throw new BadRequestException('اسنپ‌پی لغو این سفارش را نپذیرفت؛ سفارش لغو نشد');
    }
    return { refundPending: r !== 'done' };
  }

  /** @returns 'done' | 'retry' | 'rejected' */
  private async settleCancel(orderId: string): Promise<'done' | 'retry' | 'rejected'> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.CANCEL_PENDING) return 'done';
    const meta = this.meta(o);
    if (!meta.paymentToken) return 'rejected';
    const done = async () => {
      await this.prisma.order.updateMany({
        where: { id: o.id, paymentState: S.CANCEL_PENDING },
        data: { paymentState: S.CANCELED },
      });
      return 'done' as const;
    };
    try {
      await this.run(o.tenantId, (t, c) => this.client.cancel(c, t, meta.paymentToken!));
      return await done();
    } catch (e) {
      this.logger.warn(`cancel problem for ${o.orderNumber}: ${this.describe(e)}`);
      const st = await this.statusOf(o.tenantId, meta.paymentToken);
      if (st === 'CANCEL' || st === 'REVERT') return done();
      if (st === 'SETTLE' && e instanceof SnappPayError && e.isDefinitive) return 'rejected';
      return 'retry';
    }
  }

  private async markCancelFailed(orderId: string) {
    const o = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!o || o.paymentState !== S.CANCEL_PENDING) return;
    await this.prisma.order.updateMany({
      where: { id: o.id, paymentState: S.CANCEL_PENDING },
      data: {
        paymentState: S.CANCEL_FAILED,
        notes: this.appendNote(o.notes, 'هشدار: اسنپ‌پی لغو این سفارش را رد کرد؛ با پشتیبانی اسنپ‌پی پیگیری شود'),
      },
    });
    await this.prisma.paymentProvider
      .updateMany({
        where: { tenantId: o.tenantId, provider: SNAPPPAY },
        data: { lastError: `لغو سفارش ${o.orderNumber} توسط اسنپ‌پی رد شد` },
      })
      .catch(() => undefined);
    this.logger.error(`🚨 cancel REJECTED by SnappPay for order ${o.orderNumber} (${o.id}) — manual follow-up`);
  }

  // ─────────────────────────── تطبیق دوره‌ای ───────────────────────────

  /** هر ۲ دقیقه: VERIFYING → verify، VERIFIED → settle، CANCEL_PENDING → ادامه‌ی لغو (صف چرخشی) */
  @Cron('0 */2 * * * *')
  async reconcile() {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const twoMinAgo = new Date(Date.now() - 2 * 60_000);
      const orders = await this.prisma.order.findMany({
        where: {
          paymentGateway: SNAPPPAY,
          updatedAt: { lt: twoMinAgo },
          paymentState: { in: [S.VERIFYING, S.VERIFIED, S.CANCEL_PENDING] },
        },
        orderBy: { updatedAt: 'asc' },
        take: 50,
      });
      for (const o of orders) {
        try {
          if (o.paymentState === S.VERIFYING) await this.verifyAndFinalize(o.id);
          else if (o.paymentState === S.VERIFIED) await this.settleAndFinalize(o.id);
          else if ((await this.settleCancel(o.id)) === 'rejected') await this.markCancelFailed(o.id);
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

export interface EligibleResult {
  eligible: boolean;
  title?: string;
  description?: string;
}
