import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { AuditService } from '../../audit/audit.service';
import { applyStock, OutOfStockError } from '../../../common/utils/stock';
import { resolveStoreBaseUrl } from '../../../common/utils/store-url';

export const CARD_TO_CARD = 'CARD_TO_CARD';

/**
 * چرخه‌ی paymentState برای سفارش کارت‌به‌کارت:
 *   AWAITING_CARD → (مشتری ۴ رقم آخر کارتش را می‌زند) → SUBMITTED → (فروشنده) → CONFIRMED | REJECTED
 *   AWAITING_CARD → (cron بعد از expireHours) → EXPIRED   [موجودی آزاد؛ فروشنده هنوز می‌تواند تأییدش کند]
 */
export type CardState = 'AWAITING_CARD' | 'SUBMITTED' | 'CONFIRMED' | 'REJECTED' | 'EXPIRED';

const MAX_SUBMITS = 5;

export interface CardSettingsInput {
  enabled?: boolean;
  cardNumber?: string;
  holderName?: string;
  bankName?: string;
  note?: string;
  expireHours?: number;
}

export interface Actor {
  userId?: string;
  email?: string;
  role?: string;
}

const toEn = (v: unknown) =>
  String(v ?? '')
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** فقط ارقام (فاصله، خط تیره و ارقام فارسی/عربی پذیرفته و نرمال می‌شوند) */
export const digitsOnly = (v: unknown) => toEn(v).replace(/\D/g, '');

/** الگوریتم Luhn — خطای تایپ شماره کارت (که پول مشتری را به حساب اشتباه می‌فرستد) را می‌گیرد */
export function luhnValid(num: string) {
  let sum = 0;
  for (let i = 0; i < num.length; i++) {
    let d = Number(num[num.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

@Injectable()
export class CardToCardService {
  private readonly logger = new Logger(CardToCardService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  // ───────────── تنظیمات فروشنده ─────────────

  async getSettings(tenantId: string) {
    const s = await this.prisma.cardPaymentSetting.findUnique({ where: { tenantId } });
    return {
      enabled: !!s?.enabled,
      cardNumber: s?.cardNumber ?? '',
      holderName: s?.holderName ?? '',
      bankName: s?.bankName ?? '',
      note: s?.note ?? '',
      expireHours: s?.expireHours ?? 24,
    };
  }

  async saveSettings(tenantId: string, dto: CardSettingsInput, actor?: Actor) {
    const prev = await this.prisma.cardPaymentSetting.findUnique({ where: { tenantId } });
    const cardNumber =
      dto.cardNumber !== undefined ? digitsOnly(dto.cardNumber) : (prev?.cardNumber ?? '');
    const holderName = (dto.holderName ?? prev?.holderName ?? '').trim();
    const enabled = dto.enabled ?? prev?.enabled ?? false;

    if (cardNumber && (cardNumber.length !== 16 || !luhnValid(cardNumber))) {
      throw new BadRequestException('شماره کارت معتبر نیست؛ ۱۶ رقم را دوباره بررسی کنید');
    }
    if (enabled) {
      if (!cardNumber) throw new BadRequestException('برای فعال‌سازی، شماره کارت را وارد کنید');
      if (!holderName) {
        throw new BadRequestException('نام صاحب کارت را وارد کنید (مشتری با آن مقصد واریز را تأیید می‌کند)');
      }
    }
    const expireHours = Math.max(1, Math.min(Number(dto.expireHours ?? prev?.expireHours ?? 24) || 24, 168));

    const data = {
      enabled,
      cardNumber: cardNumber || null,
      holderName: holderName || null,
      bankName: (dto.bankName ?? prev?.bankName ?? '').trim().slice(0, 60) || null,
      note: (dto.note ?? prev?.note ?? '').trim().slice(0, 300) || null,
      expireHours,
    };
    await this.prisma.cardPaymentSetting.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
    });

    // تغییر شماره کارت = تغییر مقصد پول مشتری‌ها → در لاگ حسابرسی ثبت می‌شود (بدون شماره کامل)
    const mask = (n?: string | null) => (n ? `${n.slice(0, 4)}…${n.slice(-4)}` : null);
    if ((prev?.cardNumber ?? null) !== data.cardNumber || (prev?.enabled ?? false) !== data.enabled) {
      void this.audit.log({
        actorId: actor?.userId,
        actorEmail: actor?.email,
        role: actor?.role,
        action: 'card_to_card.settings',
        targetType: 'tenant',
        targetId: tenantId,
        tenantId,
        meta: { from: mask(prev?.cardNumber), to: mask(data.cardNumber), enabled: data.enabled },
      });
    }
    return this.getSettings(tenantId);
  }

  async isEnabled(tenantId: string) {
    const s = await this.prisma.cardPaymentSetting.findUnique({
      where: { tenantId },
      select: { enabled: true, cardNumber: true },
    });
    return !!(s?.enabled && s.cardNumber);
  }

  // ───────────── لینک امضاشده برای صفحه‌ی پرداخت مشتری ─────────────

  private secret() {
    return (
      this.config.get<string>('INVOICE_LINK_SECRET') ||
      this.config.get<string>('JWT_SECRET') ||
      'nexcart-dev-secret'
    );
  }

  sig(orderId: string) {
    return createHmac('sha256', this.secret()).update(`cardpay:${orderId}`).digest('base64url').slice(0, 32);
  }

  private checkSig(orderId: string, sig: string) {
    const a = Buffer.from(this.sig(orderId));
    const b = Buffer.from(String(sig ?? ''));
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new NotFoundException('لینک پرداخت معتبر نیست');
    }
  }

  // ───────────── ساخت سفارش ─────────────

  /** بعد از ساخت سفارش صدا زده می‌شود: سفارش را «منتظر کارت‌به‌کارت» می‌کند و لینک صفحه‌ی پرداخت برمی‌گردد */
  async startPayment(tenantId: string, orderId: string): Promise<{ paymentUrl: string }> {
    await this.prisma.order.updateMany({
      where: { id: orderId, tenantId },
      data: { paymentGateway: CARD_TO_CARD, paymentState: 'AWAITING_CARD', paymentMeta: {} },
    });
    const base = await resolveStoreBaseUrl(this.prisma, this.config, tenantId);
    return { paymentUrl: `${base}/payment/card/${orderId}?sig=${this.sig(orderId)}` };
  }

  // ───────────── سمت مشتری ─────────────

  private async loadForCustomer(tenantId: string, orderId: string, sig: string) {
    if (!/^[0-9a-f-]{36}$/i.test(orderId ?? '')) throw new NotFoundException('سفارش پیدا نشد');
    this.checkSig(orderId, sig);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, paymentGateway: CARD_TO_CARD },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentStatus: true,
        paymentState: true,
        paymentMeta: true,
        totalAmount: true,
        createdAt: true,
      },
    });
    if (!order) throw new NotFoundException('سفارش پیدا نشد');
    return order;
  }

  /** اطلاعات صفحه‌ی «کارت‌به‌کارت» برای مشتری. شماره کارت فقط تا وقتی سفارش قابل پرداخت است برمی‌گردد. */
  async customerView(tenantId: string, orderId: string, sig: string) {
    const order = await this.loadForCustomer(tenantId, orderId, sig);
    const meta = (order.paymentMeta ?? {}) as { payerLast4?: string };
    const state = (order.paymentState ?? 'AWAITING_CARD') as CardState;
    const payable =
      order.status !== 'CANCELLED' &&
      order.paymentStatus === 'PENDING' &&
      (state === 'AWAITING_CARD' || state === 'SUBMITTED');
    const [setting, tenant] = await Promise.all([
      payable ? this.getSettings(tenantId) : null,
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    ]);
    const hours = setting?.expireHours ?? 24;
    return {
      storeName: tenant?.name ?? '',
      orderNumber: order.orderNumber,
      amount: Number(order.totalAmount),
      state,
      payerLast4: meta.payerLast4 ?? null,
      expiresAt:
        payable && state === 'AWAITING_CARD'
          ? new Date(order.createdAt.getTime() + hours * 3600_000).toISOString()
          : null,
      card: payable && setting
        ? {
            number: setting.cardNumber,
            holderName: setting.holderName,
            bankName: setting.bankName,
            note: setting.note,
          }
        : null,
    };
  }

  /** مشتری ۴ رقم آخر کارتِ پرداخت‌کننده را اعلام می‌کند */
  async submit(tenantId: string, orderId: string, sig: string, last4Raw: string) {
    const order = await this.loadForCustomer(tenantId, orderId, sig);
    const last4 = digitsOnly(last4Raw);
    if (last4.length !== 4) throw new BadRequestException('۴ رقم آخر شماره کارت را وارد کنید');

    const meta = (order.paymentMeta ?? {}) as { payerLast4?: string; submits?: number };
    if ((meta.submits ?? 0) >= MAX_SUBMITS) {
      throw new BadRequestException('تعداد دفعات ثبت بیش از حد مجاز است؛ با فروشگاه تماس بگیرید');
    }
    const nextMeta = {
      ...meta,
      payerLast4: last4,
      submits: (meta.submits ?? 0) + 1,
      submittedAt: new Date().toISOString(),
    };
    // فقط سفارشی که هنوز منتظر پرداخت است (لغو/تأیید/رد/منقضی‌شده قابل ثبت نیست)
    const r = await this.prisma.order.updateMany({
      where: {
        id: orderId,
        tenantId,
        paymentGateway: CARD_TO_CARD,
        paymentStatus: 'PENDING',
        status: { not: 'CANCELLED' },
        paymentState: { in: ['AWAITING_CARD', 'SUBMITTED'] },
      },
      data: { paymentState: 'SUBMITTED', paymentMeta: nextMeta },
    });
    if (!r.count) {
      throw new BadRequestException('این سفارش دیگر قابل پرداخت نیست؛ با فروشگاه تماس بگیرید');
    }
    // به فروشنده خبر بده — فقط بار اول یا وقتی ارقام عوض شده (جلوگیری از اسپم پیامک)
    if (meta.payerLast4 !== last4) void this.notifications.cardPaymentSubmitted(orderId, last4);
    return { ok: true, state: 'SUBMITTED' as const, payerLast4: last4 };
  }

  // ───────────── سمت فروشنده (tenant از OrdersService scoped می‌آید) ─────────────

  /** تأیید واریز: سفارش «پرداخت‌شده / در حال پردازش» می‌شود (کالای فایلی همین‌جا آزاد می‌شود) */
  async confirm(tenantId: string, orderId: string, actor?: Actor) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, paymentGateway: CARD_TO_CARD },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('سفارش کارت‌به‌کارت پیدا نشد');
    if (order.paymentStatus === 'SUCCESS') return { ok: true, already: true };
    if (order.paymentState === 'REJECTED') throw new BadRequestException('این پرداخت قبلاً رد شده است');
    if (order.status === 'CANCELLED' && order.paymentState !== 'EXPIRED') {
      throw new BadRequestException('این سفارش لغو شده است');
    }

    const meta = (order.paymentMeta ?? {}) as Record<string, unknown>;
    const nextMeta = {
      ...meta,
      confirmedAt: new Date().toISOString(),
      confirmedBy: actor?.email ?? actor?.userId ?? null,
    };
    try {
      const claimed = await this.prisma.$transaction(async (tx) => {
        // سفارش منقضی‌شده: موجودی آزاد شده بود → دوباره رزرو (strict: اگر تمام شده، تأیید نمی‌شود)
        if (!order.stockApplied) {
          const c = await tx.order.updateMany({
            where: { id: orderId, stockApplied: false },
            data: { stockApplied: true },
          });
          if (c.count) await applyStock(tx, order.items, 'decrement', { strict: true, orderId });
        }
        const claim = await tx.order.updateMany({
          where: { id: orderId, tenantId, paymentStatus: { not: 'SUCCESS' } },
          data: {
            paymentStatus: 'SUCCESS',
            status: 'PROCESSING',
            paymentState: 'CONFIRMED',
            paymentSettledAt: new Date(),
            paymentMeta: nextMeta as any,
          },
        });
        return claim.count > 0;
      });
      if (!claimed) return { ok: true, already: true };
    } catch (e) {
      if (e instanceof OutOfStockError) {
        throw new BadRequestException(
          'موجودی برخی اقلام این سفارش (که مهلتش تمام شده بود) دیگر کافی نیست؛ با مشتری هماهنگ و وجه را برگردانید',
        );
      }
      throw e;
    }

    await this.loyalty.earnForOrder({
      id: order.id,
      tenantId,
      customerId: order.customerId,
      totalAmount: order.totalAmount,
    });
    // فروشنده خودش تأیید کرده؛ پیامک «سفارش جدید» برای خودش لازم نیست
    void this.notifications.orderConfirmed(order.id, { paid: true, skipSeller: true });
    return { ok: true };
  }

  /** رد واریز (پول نیامده / مبلغ اشتباه): سفارش لغو و موجودی آزاد می‌شود */
  async reject(tenantId: string, orderId: string, reason: string | undefined, actor?: Actor) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId, paymentGateway: CARD_TO_CARD },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('سفارش کارت‌به‌کارت پیدا نشد');
    if (order.paymentStatus === 'SUCCESS') {
      throw new BadRequestException('پرداخت تأیید شده است؛ برای انصراف، سفارش را لغو و وجه را دستی برگردانید');
    }
    const cleanReason = (reason ?? '').trim().slice(0, 200) || undefined;
    const meta = {
      ...((order.paymentMeta ?? {}) as Record<string, unknown>),
      rejectedAt: new Date().toISOString(),
      rejectedBy: actor?.email ?? actor?.userId ?? null,
      ...(cleanReason ? { rejectReason: cleanReason } : {}),
    };
    const done = await this.prisma.$transaction(async (tx) => {
      const c = await tx.order.updateMany({
        where: { id: orderId, tenantId, paymentStatus: 'PENDING' },
        data: { paymentStatus: 'FAILED', status: 'CANCELLED', paymentState: 'REJECTED', paymentMeta: meta as any },
      });
      if (!c.count) return false;
      const rel = await tx.order.updateMany({
        where: { id: orderId, stockApplied: true },
        data: { stockApplied: false },
      });
      if (rel.count) await applyStock(tx, order.items, 'increment', { orderId });
      return true;
    });
    if (!done) throw new BadRequestException('وضعیت این سفارش تغییر کرده است؛ صفحه را تازه کنید');
    void this.notifications.cardPaymentRejected(orderId, cleanReason);
    return { ok: true };
  }

  // ───────────── انقضا ─────────────

  /**
   * سفارش کارت‌به‌کارتی که مشتری هرگز ۴ رقمش را نزده بعد از expireHours بسته می‌شود
   * (موجودی رزروشده آزاد). سفارش SUBMITTED عمداً دست نمی‌خورد — پول ممکن است واریز شده باشد
   * و تصمیمش با فروشنده است. فروشنده بعداً هم می‌تواند سفارش EXPIRED را تأیید کند (confirm).
   */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async expireUnpaid() {
    const candidates = await this.prisma.order.findMany({
      where: {
        paymentGateway: CARD_TO_CARD,
        paymentStatus: 'PENDING',
        paymentState: 'AWAITING_CARD',
        status: { not: 'CANCELLED' },
        createdAt: { lt: new Date(Date.now() - 3600_000) },
      },
      select: { id: true, tenantId: true, createdAt: true },
      take: 500,
    });
    if (!candidates.length) return;
    const settings = await this.prisma.cardPaymentSetting.findMany({
      where: { tenantId: { in: Array.from(new Set(candidates.map((c) => c.tenantId))) } },
      select: { tenantId: true, expireHours: true },
    });
    const hours = new Map(settings.map((s) => [s.tenantId, s.expireHours]));
    let n = 0;
    for (const o of candidates) {
      const h = hours.get(o.tenantId) ?? 24;
      if (o.createdAt.getTime() > Date.now() - h * 3600_000) continue;
      try {
        await this.prisma.$transaction(async (tx) => {
          const c = await tx.order.updateMany({
            where: { id: o.id, paymentStatus: 'PENDING', paymentState: 'AWAITING_CARD', status: { not: 'CANCELLED' } },
            data: { paymentStatus: 'FAILED', status: 'CANCELLED', paymentState: 'EXPIRED' },
          });
          if (!c.count) return;
          const rel = await tx.order.updateMany({
            where: { id: o.id, stockApplied: true },
            data: { stockApplied: false },
          });
          if (rel.count) {
            const items = await tx.orderItem.findMany({
              where: { orderId: o.id },
              select: { productId: true, variantId: true, quantity: true },
            });
            await applyStock(tx, items, 'increment', { orderId: o.id });
          }
          n++;
        });
      } catch (e: any) {
        this.logger.error(`انقضای سفارش کارت‌به‌کارت ${o.id} ناموفق: ${e?.message ?? e}`);
      }
    }
    if (n) this.logger.log(`${n} سفارش کارت‌به‌کارتِ بی‌پرداخت منقضی شد`);
  }
}
